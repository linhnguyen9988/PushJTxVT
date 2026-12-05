'use strict';
(()=>{const input=document.getElementById('adminMessagePasteSwitch'),status=document.getElementById('adminMessagePasteStatus');if(!input)return;
 async function refresh(){try{const r=await fetch('/api/orders/message-paste',{cache:'no-store'});if(!r.ok)throw Error();const d=await r.json();input.checked=d.enabled;input.disabled=false;status.textContent=d.enabled?'Đang bật':'Đang tắt';}catch(_){input.disabled=true;status.textContent='Chưa tải được cài đặt.';}}
 input.addEventListener('change',async()=>{const before=!input.checked,next=input.checked;input.disabled=true;
  try{const code=await open2FAModal();if(!code){input.checked=before;return;}const r=await fetch('/api/admin/message-paste',{method:'PUT',headers:{'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest'},body:JSON.stringify({enabled:next,totpCode:code})});const d=await r.json();if(!r.ok||!d.success)throw Error(d.message||'Không lưu được cài đặt.');input.checked=d.enabled;status.textContent=d.enabled?'Đang bật':'Đang tắt';}
  catch(e){input.checked=before;status.textContent=e.message;}finally{input.disabled=false;}
 });refresh();window.addEventListener('focus',refresh);
})();
