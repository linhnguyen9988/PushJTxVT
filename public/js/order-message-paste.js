'use strict';
(()=>{
 const box=document.getElementById('messagePasteBox'),form=document.getElementById('createOrderForm');if(!box||!form)return;
 const input=document.getElementById('messagePasteText'),run=document.getElementById('messagePasteRun'),status=document.getElementById('messagePasteStatus');
 const targets={name:form.querySelector('[name="customer_name"]'),phone:form.querySelector('[name="customer_phone"]'),address:form.querySelector('[name="address"]'),product:form.querySelector('[name="product_name"]'),cod:form.querySelector('[name="cod"]')};
 const names={name:'Họ tên',phone:'SĐT',address:'Địa chỉ',product:'Tên hàng',cod:'Tiền COD'};const hidden=['cust_prov','cust_district','cust_ward','newprov','newward'];
 let enabled=false,active=false,sequence=0,controller=null,stream=null,autoTimer=null,picker=null,stopped=false;
 const snapshot=()=>Object.values(targets).map(el=>el?.value||'').join('\u0000');
 function clearRegion(){for(const id of hidden){const el=document.getElementById(id);if(el)el.value='';}const old=document.getElementById('addr_status_msg');if(old)old.textContent='';}
 function setState(value){enabled=value===true;box.hidden=!enabled;if(!enabled){sequence++;controller?.abort();clearTimeout(autoTimer);run.disabled=false;}}
 async function refresh(){try{const r=await fetch('/api/orders/message-paste',{cache:'no-store'});if(!r.ok)throw Error();setState((await r.json()).enabled);}catch(_){setState(false);}}
 function missing(){const absent=Object.keys(targets).filter(k=>!targets[k]?.value.trim());for(const [key,el]of Object.entries(targets))el?.classList.toggle('message-paste-missing',active&&absent.includes(key));return absent;}
 function applyRegion(data){for(const [id,key]of Object.entries({cust_prov:'prov',cust_district:'district',cust_ward:'ward',newprov:'newprov',newward:'newward'})){const el=document.getElementById(id);if(el)el.value=data[key]||'';}const msg=document.getElementById('addr_status_msg');if(msg){msg.textContent='Đã nhận diện: '+[data.ward,data.district,data.prov].filter(Boolean).join(', ')+'. Bạn kiểm tra lại địa chỉ trước khi lên đơn.';msg.classList.add('text-success');}document.getElementById('btn_fix_addr')?.classList.add('d-none');}
 function showPicker(hint,message){
  if(!picker&&window.JtAddressPicker)picker=JtAddressPicker.create(document.getElementById('messagePasteAddressPicker'),{onReset:clearRegion,onSelect:async selection=>{
   clearRegion();const version=++sequence,before=targets.address.value;status.textContent='Đang xác nhận vùng đã chọn…';
   try{const r=await fetch('/api/orders/message-paste/address',{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest'},body:JSON.stringify(selection)}),data=await r.json();if(version!==sequence||before!==targets.address.value||!enabled)return;if(!r.ok||!data.success){if(data.disabled)setState(false);throw Error(data.message||'Chưa xác nhận được vùng.');}applyRegion(data.data);status.textContent='Đã chọn vùng giao hàng. Bạn bổ sung các ô còn thiếu và kiểm tra trước khi lên đơn.';missing();}
   catch(e){if(version===sequence)status.textContent=e.message;}
  }});
  picker?.show(hint||{},message);
 }
 async function parse(){
  if(!enabled||!input.value.trim())return;controller?.abort();controller=new AbortController();const version=++sequence,before=snapshot(),text=input.value;run.disabled=true;status.textContent='Đang bóc tách tin nhắn…';
  try{const r=await fetch('/api/orders/message-paste/parse',{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest'},body:JSON.stringify({text}),signal:controller.signal}),data=await r.json();if(version!==sequence||!enabled)return;if(!r.ok||!data.success){if(data.disabled)setState(false);throw Error(data.message||'Chưa bóc tách được tin nhắn.');}if(data.multiple){status.textContent=data.warnings.join('\n');return;}if(before!==snapshot()||text!==input.value||document.getElementById('custom-popup-overlay')?.style.display==='none'){status.textContent='Form đã được sửa hoặc đóng trong lúc bóc tách. Bấm lại nếu muốn điền từ tin nhắn.';return;}
   if(typeof checkAddressChange==='function')checkAddressChange();clearRegion();picker?.hide();active=true;
   for(const [key,el]of Object.entries(targets)){if(!el)continue;const value=data.fields[key];el.value=value===null||value===undefined?'':key==='cod'?new Intl.NumberFormat('vi-VN').format(value):value;}
   if(typeof showCustTagWarning==='function'){try{const items=JSON.parse(document.getElementById('customers-data')?.textContent||'[]'),found=items.find(c=>String(c.phone)===targets.phone.value);showCustTagWarning(found?.tag||null);}catch(_){showCustTagWarning(null);}}
   if(typeof updatePreviewFee==='function')updatePreviewFee();
   const absent=missing(),messages=['Đã điền các thông tin nhận diện được. Bạn kiểm tra lại trước khi lên đơn.'];if(absent.length)messages.push('Cần nhập/chọn: '+absent.map(k=>names[k]).join(', ')+'.');messages.push(...(data.warnings||[]));
   if(data.addressMatch?.ready)applyRegion(data.addressMatch.data);else{messages.push(data.addressMatch?.message||'Bạn chọn vùng giao hàng.');showPicker(data.addressMatch?.hint,'Chọn tiếp phần địa chỉ chưa xác định:');}
   status.textContent=messages.join('\n');
  }catch(e){if(e.name!=='AbortError'&&version===sequence)status.textContent=e.message;}
  finally{if(version===sequence)run.disabled=false;}
 }
 input.addEventListener('input',()=>{sequence++;controller?.abort();run.disabled=false;});input.addEventListener('paste',()=>{clearTimeout(autoTimer);autoTimer=setTimeout(parse,350);});run.addEventListener('click',parse);
 document.getElementById('messagePasteClear').addEventListener('click',()=>{sequence++;controller?.abort();clearTimeout(autoTimer);input.value='';status.textContent='';run.disabled=false;input.focus();});
 for(const el of Object.values(targets))el?.addEventListener('input',()=>{if(active)missing();});
 targets.address?.addEventListener('input',()=>{if(active){sequence++;clearRegion();picker?.hide();}});
 form.addEventListener('reset',()=>{active=false;sequence++;controller?.abort();clearTimeout(autoTimer);picker?.hide();status.textContent='';for(const el of Object.values(targets))el?.classList.remove('message-paste-missing');});
 window.TVShipMessagePaste={canSubmit(){if(!active)return true;const absent=missing();if(absent.length){const message='Bổ sung '+absent.map(k=>names[k]).join(', ')+' trước khi lên đơn.';if(typeof showNotice==='function')showNotice('Thiếu thông tin',message,'warning');else status.textContent=message;targets[absent[0]]?.focus();return false;}if(!/^0[35789]\d{8}$/.test(targets.phone.value.trim())){if(typeof showNotice==='function')showNotice('Kiểm tra SĐT','Nhập SĐT di động 10 số bắt đầu bằng 0.','warning');targets.phone.focus();return false;}if(!/^\d+(?:\.\d{3})*$/.test(targets.cod.value.trim())){if(typeof showNotice==='function')showNotice('Kiểm tra COD','Nhập số tiền COD hợp lệ, hoặc nhập 0 nếu không thu.','warning');targets.cod.focus();return false;}if(hidden.some(id=>!document.getElementById(id)?.value)){if(typeof showNotice==='function')showNotice('Địa chỉ chưa đủ','Chọn đủ tỉnh/huyện/xã hoặc bấm Kiểm tra địa chỉ.','warning');return false;}return true;}};
 function connect(){if(stopped||stream||!window.EventSource)return;stream=new EventSource('/api/orders/message-paste/events');stream.onmessage=event=>{try{setState(JSON.parse(event.data).enabled);}catch(_){}};}
 window.addEventListener('focus',refresh);window.addEventListener('pageshow',()=>{stopped=false;refresh();connect();});window.addEventListener('pagehide',()=>{stopped=true;sequence++;controller?.abort();stream?.close();stream=null;clearTimeout(autoTimer);});
 if(!window.EventSource)setInterval(()=>{if(!stopped)refresh();},30000);refresh();connect();
})();
