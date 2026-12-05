'use strict';
const router=require('express').Router();
const {db}=require('../lib/db');
const {require2FA}=require('../middleware/require2fa');
const {parseMessage}=require('../services/messageOrderParser');
const {createMatcher}=require('../services/messageAddressMatch');
const {previewViettelAddress}=require('../services/messageViettelAddress');
const clients=new Set();let catalog=null,catalogAt=0,loading=null;
async function enabled(){const [[r]]=await db.promise().query('SELECT message_paste_enabled FROM app_settings WHERE id=1');return Boolean(Number(r?.message_paste_enabled));}
async function matcher(){if(catalog&&Date.now()-catalogAt<300000)return catalog;if(!loading)loading=db.promise().query('SELECT prov,district,ward,newprov,newward FROM jtaddress').then(([rows])=>{catalog=createMatcher(rows);catalogAt=Date.now();return catalog;}).finally(()=>{loading=null;});return loading;}
const api=(req,res,next)=>{res.set('Cache-Control','no-store');if(req.method!=='GET'&&!req.body)req.body={};if(req.method!=='GET'&&req.get('X-Requested-With')!=='XMLHttpRequest')return res.status(403).json({success:false,message:'Yêu cầu không hợp lệ.'});next();};
async function feature(req,res,next){try{if(!await enabled())return res.status(403).json({success:false,disabled:true,message:'Admin đã tắt chức năng dán tin nhắn.'});next();}catch(_){return res.status(503).json({success:false,message:'Chưa đọc được cài đặt chức năng.'});}}
router.get('/api/orders/message-paste',api,async(_req,res)=>{try{res.json({enabled:await enabled()});}catch(_){res.status(503).json({enabled:false});}});
router.get('/api/orders/message-paste/events',async(req,res)=>{
 let state;try{state=await enabled();}catch(_){return res.status(503).end();}
 res.set({'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'});res.flushHeaders();
 let heartbeat,lifetime,closed=false;const client={send:value=>{if(!closed){try{if(!res.write('data: '+JSON.stringify({enabled:value})+'\n\n'))close();}catch(_){close();}}}};
 function close(){if(closed)return;closed=true;clients.delete(client);clearInterval(heartbeat);clearTimeout(lifetime);res.end();}
 clients.add(client);res.on('close',close);res.on('error',close);res.write('retry: 2000\n\n');client.send(state);heartbeat=setInterval(()=>{if(!closed)try{res.write(': heartbeat\n\n');}catch(_){close();}},15000);lifetime=setTimeout(close,60000);
});
router.post('/api/orders/message-paste/parse',api,feature,async(req,res)=>{
 try{const text=req.body?.text;if(typeof text!=='string'||text.length>12000||!text.trim())return res.status(400).json({success:false,message:'Dán thông tin một đơn, tối đa 12.000 ký tự.'});const catalog=await matcher();const parsed=parseMessage(text,{isRegion:catalog.isRegion});const addressMatch=parsed.multiple?null:await previewViettelAddress(parsed.fields.address,catalog);if(!await enabled())return res.status(403).json({success:false,disabled:true,message:'Admin đã tắt chức năng dán tin nhắn.'});res.json({success:true,...parsed,addressMatch});}
 catch(e){res.status(400).json({success:false,message:e.code?'Chưa đọc được danh mục địa chỉ. Bạn vẫn có thể nhập đơn bằng tay.':e.message});}
});
router.post('/api/orders/message-paste/address',api,feature,async(req,res)=>{
 const {prov,district,ward}=req.body||{};if(![prov,district,ward].every(x=>typeof x==='string'&&x.length>0&&x.length<255))return res.status(400).json({success:false,message:'Chọn đủ tỉnh, huyện và xã.'});
 try{const [rows]=await db.promise().query('SELECT prov,district,ward,newprov,newward FROM jtaddress WHERE prov=? AND district=? AND ward=? LIMIT 2',[prov,district,ward]);if(rows.length!==1||!rows[0].newward||!rows[0].newprov)return res.status(400).json({success:false,message:'Vùng này chưa đủ dữ liệu giao hàng. Bạn chọn lại hoặc dùng Kiểm tra địa chỉ.'});res.json({success:true,data:rows[0]});}catch(_){res.status(503).json({success:false,message:'Chưa tải được vùng giao hàng.'});}
});
router.put('/api/admin/message-paste',api,(req,res,next)=>req.app_role==='admin'?next():res.status(403).json({success:false,message:'Chỉ admin được đổi cài đặt.'}),require2FA,async(req,res)=>{
 if(typeof req.body?.enabled!=='boolean')return res.status(400).json({success:false,message:'Trạng thái không hợp lệ.'});
 try{await db.promise().query('UPDATE app_settings SET message_paste_enabled=? WHERE id=1',[req.body.enabled?1:0]);const value=await enabled();for(const client of clients)client.send(value);res.json({success:true,enabled:value});}catch(_){res.status(503).json({success:false,message:'Không lưu được cài đặt.'});}
});
module.exports=router;
