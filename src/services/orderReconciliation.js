'use strict';

const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { STATUS_MAP } = require('../config/constants');
const MAX_ROWS = 10000, MAX_BYTES = 10 * 1024 * 1024;
const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const aliases = {
  bill: ['mã vận đơn','mã j&t','mã jt','billcode','bill code','realjtbillcode','mã bưu gửi'],
  code: ['mã đơn kh','mã đơn khách hàng','mã nội bộ','order code','order_code'],
  cod: ['tiền cod đã ký nhận','tiền cod','cod','tiền thu hộ','số tiền thu hộ','cod hiện tại'],
  weight: ['số ký','số kg','kl kg','trọng lượng','trọng lượng kg','khối lượng','khối lượng kg','weight','weight kg','trọng lượng g','khối lượng g','weight g'],
  status: ['trạng thái','trạng thái đơn hàng','trạng thái vận đơn','status','mã trạng thái'],
  fee: ['cước nội bộ','cước tvship','cước tv ship','internal fee'],
  name: ['tên người nhận','khách hàng','người nhận'],
  phone: ['số điện thoại người nhận','sđt','sđt người nhận'],
  address: ['địa chỉ người nhận','địa chỉ'],
  carrierFee: ['tiền cước pp pm','cước hãng','cước vận chuyển'],
};
const aliasMap = new Map(Object.entries(aliases).flatMap(([key, names]) => names.map(name => [normalize(name), key])));
const fields = { cod: { label:'COD', unit:'đ', column:'price' }, weight: { label:'Số ký', unit:'kg', column:'weight' }, status: { label:'Trạng thái', unit:'', column:'status' }, fee: { label:'Cước nội bộ TVShip', unit:'đ', column:'internal_fee' } };
const statusAliases = {};
for (const [state, info] of Object.entries(STATUS_MAP)) for (const text of [state, info.text]) statusAliases[normalize(text)] = state;
for (const [state, names] of Object.entries({ pending:['103','tạo đơn thành công'],cancel:['105','đã hủy','hủy'],picked_up:['106','bưu tá đã lấy hàng','nhận từ bưu tá bưu cục gốc','đã quét nhận'],delivering:['109','110','xuất kho trung chuyển','hàng đã đến bưu cục'],out_for_delivery:['112'],completed:['113','giao hàng thành công','giao thành công','đã giao','hoàn thành','thành công giao thành công'],returning:['116','đang chuyển hoàn'],returned:['117','đã ký nhận hoàn trả','hoàn thành công','chuyển trả người gửi','thành công chuyển trả người gửi'],issue:['118','120','kiện vấn đề giao','kiện vấn đề hoàn'] })) for (const name of names) statusAliases[normalize(name)] = state;

function valueOf(cell) {
  const value = cell.value;
  if (value && typeof value === 'object') {
    if ('formula' in value || 'sharedFormula' in value) return value.result ?? null;
    if (value.richText) return value.richText.map(part => part.text).join('');
    if ('text' in value) return value.text;
    if (value.error) throw new Error('Ô Excel có lỗi công thức.');
  }
  return value;
}
function identifier(value) {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number' && (!Number.isSafeInteger(value) || value >= 1e15)) throw new Error('Mã vận đơn dạng số quá dài; hãy lưu mã dưới dạng văn bản.');
  const text = String(value).trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9._\/-]{2,79}$/.test(text)) throw new Error('Mã vận đơn hoặc mã đơn không hợp lệ.');
  return text;
}
function numeric(value, weight = false) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') { if (!Number.isFinite(value) || value < 0) throw new Error('Số tiền/số ký không hợp lệ.'); return value; }
  let s = String(value).trim().replace(/(?:vnd|vnđ|đ|₫|kg|gam|grams?|g)\s*$/iu, '').replace(/[\s\u00a0]/g,'');
  if (!/^\d[\d.,]*$/.test(s)) throw new Error('Không đọc được số tiền/số ký.');
  const dots = (s.match(/\./g)||[]).length, commas = (s.match(/,/g)||[]).length;
  if (dots && commas) { const decimal = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ','; s=s.split(decimal==='.'?',':'.').join('').replace(decimal,'.'); }
  else if (dots || commas) { const sep=dots?'.':','; if (!weight && new RegExp('^\\d{1,3}(\\'+sep+'\\d{3})+$').test(s)) s=s.split(sep).join(''); else { if ((dots||commas)>1) throw new Error('Định dạng số không rõ ràng.'); s=s.replace(',','.'); } }
  const n=Number(s);if (!Number.isFinite(n)||n<0||n>1e12) throw new Error('Số tiền/số ký vượt giới hạn.');return n;
}
function preflight(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22 || buffer.length > MAX_BYTES || buffer.readUInt32LE(0)!==0x04034b50) throw new Error('Vui lòng chọn file Excel .xlsx hợp lệ, tối đa 10 MB.');
  let eocd=-1;for(let i=buffer.length-22;i>=Math.max(0,buffer.length-65557);i--)if(buffer.readUInt32LE(i)===0x06054b50 && i+22+buffer.readUInt16LE(i+20)===buffer.length){eocd=i;break;}
  if(eocd<0)throw new Error('File Excel bị hỏng.');
  const count=buffer.readUInt16LE(eocd+10),offset=buffer.readUInt32LE(eocd+16);if(count>2000||count===65535)throw new Error('File Excel quá phức tạp.');
  let p=offset,total=0,workbook=false;
  for(let i=0;i<count;i++){if(p+46>eocd||buffer.readUInt32LE(p)!==0x02014b50)throw new Error('Cấu trúc Excel không hợp lệ.');const n=buffer.readUInt16LE(p+28),extra=buffer.readUInt16LE(p+30),comment=buffer.readUInt16LE(p+32),size=buffer.readUInt32LE(p+24);total+=size;if(size===0xffffffff||total>80*1024*1024)throw new Error('Dữ liệu giải nén của Excel quá lớn.');if(buffer.subarray(p+46,p+46+n).toString()==='xl/workbook.xml')workbook=true;p+=46+n+extra+comment;}
  if(!workbook)throw new Error('Đây không phải file Excel .xlsx.');
}
async function parseBuffer(buffer) {
  preflight(buffer);const ExcelJS=require('exceljs'),book=new ExcelJS.Workbook();await book.xlsx.load(buffer);
  const records=[],sheets=[],warnings=[];let examined=0;
  for(const sheet of book.worksheets){
    if(sheet.rowCount>MAX_ROWS+100||sheet.columnCount>100)throw new Error('Mỗi file hỗ trợ tối đa 10.000 dòng và 100 cột.');
    let header=0,columns={};
    for(let n=1;n<=Math.min(40,sheet.rowCount);n++){const found={};sheet.getRow(n).eachCell((cell,index)=>{const key=aliasMap.get(normalize(cell.text));if(key){if(found[key])found[key].duplicate=true;else found[key]={index,label:cell.text,grams:key==='weight'&&/\bg\b/.test(normalize(cell.text))};}});if(found.bill&&!found.bill.duplicate){columns=found;header=n;break;}}
    if(!header){warnings.push('Sheet “'+sheet.name+'” không có cột Mã vận đơn, đã bỏ qua.');continue;}
    for(const key of Object.keys(columns))if(columns[key].duplicate)throw new Error('Sheet “'+sheet.name+'” có nhiều cột '+key+'; cần giữ một cột rõ ràng.');
    const comparable=Object.keys(fields).filter(key=>columns[key]);if(!comparable.length)throw new Error('Không tìm thấy cột COD, trạng thái, số ký hoặc cước nội bộ để so sánh.');
    const missing=Object.keys(fields).filter(key=>!columns[key]);
    if(missing.length)warnings.push('Sheet “'+sheet.name+'”: thiếu '+missing.map(key=>fields[key].label).join(', ')+', các mục này không được so sánh.');
    if(columns.cod && normalize(columns.cod.label)==='tien cod da ky nhan')warnings.push('COD trong file là tiền đã ký nhận của kỳ đối soát; giá trị TVShip là COD hiện tại. Chênh lệch có thể do khác thời điểm thu tiền hoặc COD đã được sửa, cần kiểm tra trước khi kết luận.');
    if(columns.carrierFee)warnings.push('“'+columns.carrierFee.label+'” là cước hãng, không so với cước nội bộ TVShip vì khác loại phí.');
    let count=0;
    for(let n=header+1;n<=sheet.rowCount;n++){
      const row=sheet.getRow(n),rawBill=row.getCell(columns.bill.index).text.trim();
      if(!rawBill || /^(tổng|tổng cộng|total|grand total)$/iu.test(rawBill)||normalize(rawBill)===normalize(columns.bill.label))continue;
      if(++examined>MAX_ROWS)throw new Error('Mỗi lần đối soát hỗ trợ tối đa 10.000 dòng.');
      const record={sheet:sheet.name,row:n,bill:rawBill.slice(0,100),code:'',values:{},errors:[],fileCustomer:{}};
      for(const key of ['bill','code'])if(columns[key])try{record[key]=identifier(valueOf(row.getCell(columns[key].index)));}catch(e){record.errors.push(e.message);}
      for(const key of comparable)try{const raw=valueOf(row.getCell(columns[key].index));if(raw===null||raw===undefined||raw===''){record.errors.push('Thiếu '+fields[key].label+' tại dòng này.');continue;}if(key==='status'){const status=statusAliases[normalize(raw)];if(!status)throw new Error('Chưa nhận diện trạng thái “'+String(raw).slice(0,100)+'”.');record.values.status=status;record.fileStatus=String(raw);}else{let value=numeric(raw,key==='weight');if(key==='weight'&&columns.weight.grams)value/=1000;record.values[key]=value;}}catch(e){record.errors.push(fields[key].label+': '+e.message);}
      for(const key of ['name','phone','address'])if(columns[key])record.fileCustomer[key]=row.getCell(columns[key].index).text.slice(0,1000);
      records.push(record);count++;
    }
    sheets.push({name:sheet.name,headerRow:header,count,columns:Object.fromEntries(comparable.map(key=>[key,columns[key].label])),missing});
  }
  if(!records.length)throw new Error('Không tìm thấy dòng vận đơn để đối soát.');
  return {records,sheets,warnings};
}
let parsers=0;
function parseUpload(buffer) {
  if(parsers>=2)return Promise.reject(Object.assign(new Error('Đang xử lý file khác, vui lòng thử lại sau.'),{status:429}));
  return new Promise((resolve,reject)=>{parsers++;let done=false,worker,timer;
    const finish=(error,data)=>{if(done)return;done=true;parsers--;clearTimeout(timer);if(worker)worker.terminate();error?reject(error):resolve(data);};
    try{const bytes=Uint8Array.from(buffer);worker=new Worker(__filename,{workerData:{reconciliation:true,buffer:bytes},transferList:[bytes.buffer],resourceLimits:{maxOldGenerationSizeMb:192}});timer=setTimeout(()=>finish(new Error('File xử lý quá lâu. Hãy chia nhỏ file và thử lại.')),25000);worker.once('message',m=>m.error?finish(new Error(m.error)):finish(null,m.data));worker.once('error',()=>finish(new Error('Không đọc được file Excel.')));worker.once('exit',()=>finish(new Error('Không đọc được file Excel.')));}catch(e){finish(e);}
  });
}
function buildReport(parsed, orders) {
  const billMap=new Map(),codeMap=new Map(),counts=new Map();
  const add=(map,key,order)=>{key=String(key||'').trim().toUpperCase();if(key){if(!map.has(key))map.set(key,[]);map.get(key).push(order);}};
  for(const order of orders){add(billMap,order.realjtbillcode,order);add(codeMap,order.order_code,order);}
  for(const r of parsed.records)counts.set(r.bill,(counts.get(r.bill)||0)+1);
  const rows=[],summary={total:parsed.records.length,matched:0,equal:0,different:0,missing:0,ambiguous:0,invalid:0,duplicate:0};
  const compact=o=>({id:o.id,userId:o.user_id,shop:o.shopname||('Shop #'+o.user_id),username:o.username||'',bill:o.realjtbillcode||'',code:o.order_code,name:o.customer_name,phone:o.customer_phone,address:o.customer_address,status:o.status,statusText:STATUS_MAP[o.status]?.text||o.status,weight:o.weight,cod:o.price,originalCod:o.original_cod,fee:o.internal_fee,provider:o.provider,createdAt:o.created_at,parentBill:o.parent_billcode||null});
  for(const record of parsed.records){
    if(record.errors.length)summary.invalid++;
    const result={...record,kind:'different',order:null,differences:[],problems:[...record.errors]};let candidates=billMap.get(record.bill)||codeMap.get(record.bill)||[];
    if(counts.get(record.bill)>1){summary.duplicate++;result.problems.push('Mã lặp lại trong file; cần kiểm tra các dòng này.');}
    if(!candidates.length&&record.code){const possible=codeMap.get(record.code)||[];if(possible.length){result.candidates=possible.map(compact);result.problems.push('Mã đơn KH có trong TVShip nhưng mã vận đơn không khớp. Không tự ghép với đơn gốc hoặc đơn -001.');result.kind='ambiguous';summary.ambiguous++;rows.push(result);continue;}}
    if(!candidates.length){summary.missing++;result.kind='missing';result.problems.push('Không tìm thấy vận đơn trong TVShip.');rows.push(result);continue;}
    if(candidates.length!==1){summary.ambiguous++;result.kind='ambiguous';result.candidates=candidates.map(compact);result.problems.push('Có nhiều đơn cùng mã trong TVShip; không tự chọn một đơn.');rows.push(result);continue;}
    summary.matched++;const order=candidates[0];result.order=compact(order);
    if(record.code&&record.code!==String(order.order_code||'').trim().toUpperCase())result.problems.push('Mã đơn KH trong file khác mã nội bộ TVShip.');
    for(const [key,fileValue]of Object.entries(record.values)){const f=fields[key],raw=order[f.column];if(raw===null||raw===undefined||raw===''){result.differences.push({field:key,label:f.label,file:fileValue,system:null,delta:null,unit:f.unit});continue;}if(key==='status'){if(fileValue!==raw)result.differences.push({field:key,label:f.label,file:record.fileStatus||fileValue,system:STATUS_MAP[raw]?.text||raw,delta:null,unit:''});}else{const system=Number(raw),delta=key==='weight'?Math.round((fileValue-system)*1000)/1000:Math.round(fileValue*100)-Math.round(system*100);if(!Number.isFinite(system)||Math.abs(delta)>(key==='weight'?0.001:0))result.differences.push({field:key,label:f.label,file:fileValue,system:Number.isFinite(system)?system:null,delta:Number.isFinite(system)?(key==='weight'?delta:delta/100):null,unit:f.unit});}}
    if(result.problems.length||result.differences.length){summary.different++;rows.push(result);}else summary.equal++;
  }
  return {summary,rows,sheets:parsed.sheets,warnings:[...parsed.warnings,'Trạng thái được so với TVShip hiện tại; có thể khác thời điểm hãng lập file.'],comparedAt:new Date().toISOString()};
}
async function reconcile(buffer, database) {
  const parsed=await parseUpload(buffer),bills=[...new Set(parsed.records.map(r=>r.bill).filter(x=>/^[A-Z0-9._\/-]{3,80}$/.test(x)))],codes=[...new Set(parsed.records.map(r=>r.code).filter(Boolean))];
  const orders=new Map(),keys=[...new Set([...bills,...codes])];
  for(let i=0;i<keys.length;i+=300){const batch=keys.slice(i,i+300);const [found]=await database.query(`SELECT o.id,o.user_id,o.order_code,o.realjtbillcode,o.provider,o.customer_name,o.customer_phone,o.customer_address,o.weight,o.price,o.original_cod,o.internal_fee,o.status,o.created_at,o.parent_billcode,u.shopname,u.username FROM orders o LEFT JOIN users u ON u.id=o.user_id WHERE o.realjtbillcode IN (?) OR o.order_code IN (?)`,[batch,batch]);for(const order of found)orders.set(String(order.id),order);}
  return buildReport(parsed,[...orders.values()]);
}
if(!isMainThread&&workerData?.reconciliation)parseBuffer(Buffer.from(workerData.buffer)).then(data=>parentPort.postMessage({data})).catch(e=>parentPort.postMessage({error:e.message}));
module.exports={parseBuffer,parseUpload,buildReport,reconcile,numeric,identifier,MAX_BYTES};
