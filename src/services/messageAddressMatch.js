'use strict';
const {fold}=require('./messageOrderParser');
function clean(value){return fold(value).replace(/-[a-z0-9]{5,}$/,'').replace(/^(?:tinh|thanh pho|thi xa|thi tran|phuong|huyen|quan|xa|tp\.?|tt\.?)\s+/,'').replace(/[^a-z0-9]+/g,' ').replace(/\b0+(\d+)\b/g,'$1').trim();}
function searchable(value){return fold(value).replace(/[^a-z0-9]+/g,' ').replace(/\b0+(\d+)\b/g,'$1').trim().replace(/\b(?:tp hcm|tphcm|tp ho chi minh|sai gon|saigon|hcm)\b/g,'ho chi minh').replace(/\bhn\b/g,'ha noi').replace(/\bbrvt\b/g,'ba ria vung tau').replace(/\bdc\b/g,'dia chi').replace(/\bp\s*(?=\d)/g,'phuong ').replace(/\bq\s*(?=\d)/g,'quan ');}
const escaped=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
function score(text,name,level){
 if(!name||!(' '+text+' ').includes(' '+name+' '))return 0;
 const prefix=level==='prov'?'(?:tinh|thanh pho|tp)':level==='district'?'(?:quan|huyen|thi xa|thanh pho|q|h|tp)':'(?:phuong|xa|thi tran|p|x|tt)';
 if(new RegExp('(?:^| )'+prefix+' '+escaped(name)+'(?: |$)').test(text))return 3;
 if(/^\d+$/.test(name))return 0;
 if(new RegExp('(?:duong|dai lo|pho) '+escaped(name)+'(?: |$)').test(text))return 0;
 return 1;
}
function createMatcher(source){
 const unique=new Map(),conflicts=new Set();for(const row of source){if(row.prov&&row.district&&row.ward){const key=[row.prov,row.district,row.ward].join('|'),old=unique.get(key);if(old&&(old.newprov!==row.newprov||old.newward!==row.newward))conflicts.add(key);unique.set(key,row);}}for(const key of conflicts){const row=unique.get(key);unique.set(key,{...row,newprov:null,newward:null});}
 const rows=[...unique.values()].map(row=>({...row,p:clean(row.prov),np:clean(row.newprov),d:clean(row.district),w:clean(row.ward),nw:clean(row.newward)}));
 const names=new Set(rows.flatMap(r=>[r.p,r.np,r.d,r.w,r.nw]));
 const distinct=(items,key)=>[...new Set(items.map(r=>r[key]).filter(Boolean))];
 function match(address){
  if(!address)return {ready:false,hint:{},message:'Chưa có địa chỉ. Bạn nhập địa chỉ và chọn tỉnh/huyện/xã.'};
  const text=searchable(address);let candidates=rows;
  const higherNames=new Set();
  const narrow=(items,keys,level)=>{const ranked=items.map(r=>({r,s:Math.max(...keys.map(k=>{const n=score(text,r[k],level);return n===1&&higherNames.has(r[k])?0:n;}))}));const highest=Math.max(0,...ranked.map(x=>x.s));return highest?ranked.filter(x=>x.s===highest).map(x=>x.r):null;};
  const provinces=narrow(candidates,['p','np'],'prov');if(provinces){candidates=provinces;for(const r of candidates)for(const key of ['p','np'])if(score(text,r[key],'prov'))higherNames.add(r[key]);}
  const districts=narrow(candidates,['d'],'district');if(districts){candidates=districts;for(const r of candidates)if(score(text,r.d,'district'))higherNames.add(r.d);}
  const wards=(districts?narrow(candidates,['w'],'ward'):null)||narrow(candidates,['w','nw'],'ward');if(wards)candidates=wards;
  const hint={};const prov=distinct(candidates,'prov');if((provinces||districts||wards)&&prov.length===1)hint.prov=prov[0];const district=distinct(candidates,'district');if(hint.prov&&district.length===1&&(districts||wards))hint.district=district[0];
  if(wards&&candidates.length===1){const r=candidates[0];if(r.newward&&r.newprov)return {ready:true,hint,data:{prov:r.prov,district:r.district,ward:r.ward,newprov:r.newprov,newward:r.newward},message:'Đã nhận diện vùng giao hàng. Bạn kiểm tra lại địa chỉ trước khi lên đơn.'};}
  return {ready:false,hint,message:!hint.prov?'Chưa xác định chắc chắn tỉnh/thành phố. Bạn chọn vùng giao hàng.':!hint.district?'Đã nhận diện tỉnh; bạn chọn huyện/quận và xã/phường.':'Đã nhận diện tỉnh và huyện; bạn chọn xã/phường.'};
 }
 return {match,isRegion:value=>names.has(clean(searchable(value)))};
}
module.exports={createMatcher};
