'use strict';
const axios=require('axios');
const {db}=require('../lib/db');
const base='https://partner.viettelpost.vn/v2';
function expandAddress(address){return address.replace(/\bcmt\s*8\b/gi,'Cách Mạng Tháng 8').replace(/\bp\.?\s*(?=\d)/gi,'phường ').replace(/\bq\.?\s*(?=\d)/gi,'quận ');}
// Address-only preview: no customer upsert and no shipment creation.
async function previewViettelAddress(address,catalog){
 const local=catalog.match(address);
 if(!address)return local;
 try{
  const [[account]]=await db.promise().query('SELECT vtp_token FROM viettel_connect LIMIT 1');
  if(!account?.vtp_token)return {...local,source:'catalog'};
  const {data:body}=await axios.post(base+'/order/getPriceAllNlp',{SENDER_ADDRESS:'Long Bình, Biên Hòa, Đồng Nai',RECEIVER_ADDRESS:expandAddress(address),PRODUCT_TYPE:'HH',PRODUCT_WEIGHT:100,TYPE:1},{headers:{'Content-Type':'application/json',token:account.vtp_token},timeout:8000,maxContentLength:1024*1024});
  const region=body?.RECEIVER_ADDRESS;
  if(body?.error===true||!region||![region.PROVINCE_ID,region.DISTRICT_ID,region.WARD_ID].every(x=>/^\d+$/.test(String(x))))return {...local,source:'catalog'};
  const options={timeout:4000,maxContentLength:1024*1024};
  const [p,d,w]=await Promise.all([
   axios.get(base+'/categories/listProvinceById',{...options,params:{provinceId:region.PROVINCE_ID}}),
   axios.get(base+'/categories/districtByIdAndProvince',{...options,params:{districtId:region.DISTRICT_ID,provinceById:region.PROVINCE_ID}}),
   axios.get(base+'/categories/wardByDistrictAndId',{...options,params:{districtId:region.DISTRICT_ID,wardsId:region.WARD_ID}})
  ]);
  const province=p.data?.data?.[0]?.PROVINCE_NAME,district=d.data?.data?.DISTRICT_NAME,ward=w.data?.data?.WARDS_NAME;
  if(![province,district,ward].every(x=>typeof x==='string'&&x.trim()))return {...local,source:'catalog'};
  const result=catalog.match([ward,district,province].join(', '));
  // Never silently replace a complete, explicitly matched input with another region.
  if(local.ready&&result.ready&&['prov','district','ward'].some(key=>local.data[key]!==result.data[key]))return {ready:false,hint:local.hint,source:'viettel',message:'Vùng Viettel nhận diện khác vùng trong tin nhắn. Bạn chọn lại tỉnh/huyện/xã để xác nhận.'};
  if(!result.ready&&local.ready)return {...local,source:'catalog'};
  return {...result,source:'viettel',message:result.ready?'Đã nhận diện vùng bằng Viettel. Bạn kiểm tra lại địa chỉ trước khi lên đơn.':result.message};
 }catch(_){return {...local,source:'catalog',message:local.ready?local.message:'Viettel chưa nhận diện được hoặc đang bận. Bạn chọn vùng giao hàng còn thiếu.'};}
}
module.exports={previewViettelAddress,expandAddress};
