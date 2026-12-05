'use strict';
const router=require('express').Router();
const multer=require('multer');
const {db}=require('../lib/db');
const {reconcile,MAX_BYTES}=require('../services/orderReconciliation');
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:MAX_BYTES,files:1,fields:0},fileFilter:(_req,file,cb)=>cb(/\.xlsx$/i.test(file.originalname)?null:new Error('Chỉ hỗ trợ Excel .xlsx. Hãy lưu lại file .xls thành .xlsx.'),/\.xlsx$/i.test(file.originalname))}).single('file');
router.post('/api/admin/reconciliation',(req,res,next)=>{
  res.set('Cache-Control','no-store');
  if(req.app_role!=='admin')return res.status(403).json({success:false,message:'Chỉ admin được đối soát toàn hệ thống.'});
  if(req.get('X-Requested-With')!=='XMLHttpRequest')return res.status(403).json({success:false,message:'Yêu cầu đối soát không hợp lệ.'});
  next();
},(req,res)=>upload(req,res,async error=>{
  if(error)return res.status(400).json({success:false,message:error.code==='LIMIT_FILE_SIZE'?'File vượt quá 10 MB.':error.message});
  if(!req.file)return res.status(400).json({success:false,message:'Vui lòng chọn file đối soát .xlsx.'});
  try{return res.json({success:true,...await reconcile(req.file.buffer,db.promise())});}
  catch(e){const known=!e.code||e.status; if(!known)console.error('[Đối soát admin]',e.code);return res.status(e.status|| (known?400:500)).json({success:false,message:known?e.message:'Không đọc được dữ liệu đơn hàng. Vui lòng thử lại.'});}
}));
module.exports=router;
