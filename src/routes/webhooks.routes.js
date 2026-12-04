const express = require('express');
const { logPartReturnEvent, logPartSignToFile } = require('../lib/logger');
const { createPartReturnOrder, isPartReturnBill, syncPartReturnPhotos, upsertPartJourneyRow } = require('../services/partReturn');
const { db } = require('../lib/db');
const { mapJtStatusByCode, toJourneyRow } = require('../services/jt');

const path = require('node:path');
const os = require('node:os');
const { createWebhookInbox } = require('../services/jtWebhookInbox');
const router = express.Router();
const jtInbox = createWebhookInbox({
    directory: process.env.JT_WEBHOOK_QUEUE_DIR || path.join(os.homedir(), '.local', 'state', 'tvship', 'jt-webhooks'),
    handle: processJtWebhook
});

router.post('/ghn', function (req, res) {
    console.log(req.body)
    res.sendStatus(200);
});

router.post('/jtex', async function (req, res) {
    let data;
    try {
        if (typeof req.body?.bizContent !== 'string') return res.status(400).json({ code: '0', msg: 'Missing bizContent', data: null });
        data = JSON.parse(req.body.bizContent);
        if (data && Number.isSafeInteger(data.billCode) && data.billCode > 0) data.billCode = String(data.billCode);
        if (data && typeof data.billCode === 'string') data.billCode = data.billCode.trim();
        if (!data || typeof data.billCode !== 'string' || !/^\d+(?:-\d{3})?$/.test(data.billCode) ||
            !Array.isArray(data.details) || !data.details[0] || Array.isArray(data.details[0]) || typeof data.details[0] !== 'object' ||
            typeof data.details[0].scanTime !== 'string' || !data.details[0].scanTime.trim()) {
            return res.status(400).json({ code: '0', msg: 'Invalid billCode or details', data: null });
        }
    } catch (_) { return res.status(400).json({ code: '0', msg: 'Invalid bizContent JSON', data: null }); }
    try {
        await jtInbox.enqueue(data);
        return res.json({ code: '1', msg: 'success', data: null });
    } catch (error) {
        console.error('[Webhook J&T] Chưa lưu được webhook vào hàng chờ:', error.code || error.name);
        return res.status(503).json({ code: '0', msg: 'Please retry later', data: null });
    }
});

async function processJtWebhook(data) {
        const billCode = data.billCode;
        const details = data.details[0];
        const partSign = Number(details?.partSign?? data?.partSign?? 0)
        if (partSign === 1) {
            //console.log(`[Webhook J&T] KÝ NHẬN 1 PHẦN (partSign=1) - Bill: ${billCode}`);
            //logPartSignToFile(billCode, partSign, details);
            if (!isPartReturnBill(billCode)) await createPartReturnOrder(billCode, { throwOnError: true });
        }
        //console.log('nhan wh: '+billCode) //lau lau no ko nhan dc webhook vi chay node app.js chua hieu tai sao
        const statusMapVn = {
            103: "Tạo đơn thành công",
            105: "Đã hủy đơn",
            106: "Bưu tá đã lấy hàng",
            109: "Xuất kho trung chuyển",
            110: "Hàng đã đến bưu cục",
            112: "Đang giao hàng",
            113: "Giao hàng thành công",
            116: "Đang chuyển hoàn",
            117: "Đã ký nhận hoàn trả",
            118: "Kiện vấn đề (Giao)",
            120: "Kiện vấn đề (Hoàn)"
        };
        let currentTypeName = statusMapVn[details.scanTypeCode] || details.scanTypeName || "Hành trình mới";
        if (currentTypeName == '中心到件') currentTypeName = 'Hàng đến TTKT';
        else if (currentTypeName == '取件失败') currentTypeName = 'Nhận hàng không thành công';

        let scanbyphone = details.staffContact || details.scanByContact || null;
        if (scanbyphone) scanbyphone = scanbyphone.replace("+84", "0");

        let picsArr = [];
        if (Array.isArray(details.pictureUrl)) picsArr = details.pictureUrl;
        else if (details.pictureUrl) picsArr = [details.pictureUrl];
        else if (Array.isArray(details.sigPicUrl)) picsArr = details.sigPicUrl;
        else if (details.sigPicUrl) picsArr = [details.sigPicUrl];
        picsArr = picsArr.filter(u => typeof u === 'string' && u.trim() !== '');
        const sigpicValue = picsArr.length > 0 ? JSON.stringify(picsArr) : null;

        const waybillParams = [
            billCode,
            details.scanByCode || null,
            scanbyphone,
            details.staffName || details.scanByName || null,
            details.scanNetworkArea || null,
            details.scanNetworkCity || null,
            details.scanNetworkProvince || null,
            details.scanNetworkName || null,
            details.scanTime,
            currentTypeName,
            details.reason || details.abnormalPieceName || null,
            sigpicValue,
        ];
        
        const sqlInsertWaybill = `INSERT INTO jtwaybill
            (billcode, scanbycode, scanbycontact, scanbyname, scanward, scancity, scanprov, scanpost, scantime, scantypename, issuename, sigpic)
            SELECT ?,?,?,?,?,?,?,?,?,?,?,? FROM DUAL
            WHERE NOT EXISTS (SELECT 1 FROM jtwaybill WHERE
              billcode <=> ? AND scanbycode <=> ? AND scanbycontact <=> ? AND scanbyname <=> ?
              AND scanward <=> ? AND scancity <=> ? AND scanprov <=> ? AND scanpost <=> ?
              AND scantime <=> ? AND scantypename <=> ? AND issuename <=> ? AND sigpic <=> ?)`;

        if (!isPartReturnBill(billCode)) {
            await db.promise().query(sqlInsertWaybill, [...waybillParams, ...waybillParams]);
        } else {
            await upsertPartJourneyRow(billCode, toJourneyRow(details));
        }

        const scanCode = Number(details.scanTypeCode);
        let updateSql = "";
        let params = [];

        switch (scanCode) {
            case 103:
                updateSql = "UPDATE orders SET status = 'pending' WHERE realjtbillcode =?";
                params = [billCode];
                break;

            case 105:
                updateSql = "UPDATE orders SET status = 'cancel' WHERE realjtbillcode =?";
                params = [billCode];
                break;

            case 106:
                updateSql = "UPDATE orders SET status = 'picked_up', pickup_date = COALESCE(pickup_date, NOW()) WHERE realjtbillcode =?";
                params = [billCode];
                //updateSql = "UPDATE orders SET status = 'picked_up', weight =?, pickup_date = NOW() WHERE realjtbillcode =?";
                //params = [details.weight || 0, billCode];
                break;

            case 109:
            case 110:
                updateSql = `UPDATE orders
                    SET status = 'delivering', issue = null,
                        pickup_date = COALESCE(pickup_date, NOW())
                    WHERE realjtbillcode =? AND status NOT IN ('completed', 'cancel', 'returned')`;
                params = [billCode];
                break;

            case 112:
                updateSql = `UPDATE orders
                    SET status = 'out_for_delivery', issue = null
                    WHERE realjtbillcode =? AND status NOT IN ('completed', 'cancel', 'returned')`;
                params = [billCode];
                break;

            case 113:
                updateSql = `UPDATE orders
                    SET status = 'completed', issue = null WHERE realjtbillcode =?`;
                params = [billCode];
                break;

            case 116:
                updateSql = `UPDATE orders
                    SET status = 'returning', issue = null
                    WHERE realjtbillcode =? AND status NOT IN ('completed', 'cancel', 'returned')`;
                params = [billCode];
                break;

            case 117:
                updateSql = `UPDATE orders
                    SET status = 'returned', issue = null
                    WHERE realjtbillcode =?`;
                params = [billCode];
                break;

            case 118:
            case 120:
                updateSql = `UPDATE orders
                    SET status = 'issue', issue =?
                    WHERE realjtbillcode =?`;
                params = [details.abnormalPieceName, billCode];
                break;

            default:
            //console.log(details.scanTypeName);
        }
        
        if (isPartReturnBill(billCode)) {
            logPartReturnEvent('webhook', billCode, {
                scanTypeCode: details.scanTypeCode, scanTypeName: details.scanTypeName, desc: details.desc,
                mappedStatus: mapJtStatusByCode(details.scanTypeCode, details.scanTypeName, details.desc),
                switchHandled: !!updateSql, raw: details
            });
        }

        if (updateSql) {
            const [result] = await db.promise().query(updateSql, params);
            if (isPartReturnBill(billCode)) {
                logPartReturnEvent('webhook-update', billCode, { err: null, affectedRows: result.affectedRows });
            }
            if (result.affectedRows === 0) {
                // A guarded UPDATE may skip an existing terminal order.
                const [found] = await db.promise().query('SELECT id FROM orders WHERE realjtbillcode = ? LIMIT 1', [billCode]);
                if (!found.length) console.warn(`[Webhook J&T] KHÔNG TÌM THẤY đơn hàng. Bill: ${billCode}`);
            }
        }
        
        if (isPartReturnBill(billCode) && (scanCode === 113 || scanCode === 117)) {
            if (!toJourneyRow(details).sigpic) setTimeout(() => syncPartReturnPhotos(billCode).catch(error => console.error('[Webhook J&T] Chưa đồng bộ được ảnh:', error.code || error.name)), 3000);
        }

        if (scanCode >= 106 && scanCode !== 105) {
            await db.promise().query(
                "UPDATE orders SET pickup_date = COALESCE(pickup_date, NOW()) WHERE realjtbillcode =? AND pickup_date IS NULL",
                [billCode]
            );
        }

}

module.exports = router;
