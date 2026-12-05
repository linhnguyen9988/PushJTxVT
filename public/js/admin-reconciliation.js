'use strict';
(()=>{
  const el=id=>document.getElementById('reconciliation'+id);if(!el('Form'))return;
  const number=new Intl.NumberFormat('vi-VN',{maximumFractionDigits:3}),money=new Intl.NumberFormat('vi-VN',{maximumFractionDigits:2});
  let report=null,page=0,sourceName='';const pageSize=50;
  const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
  const line=(parent,text,small=false)=>parent.appendChild(node(small?'small':'div',text,small?'d-block':''));
  const formatted=(value,unit)=>value===null||value===undefined?'Chưa có dữ liệu':unit==='đ'?money.format(value)+' đ':unit==='kg'?number.format(value)+' kg':String(value);
  function rowView(r){
    const tr=node('tr'),bill=node('td'),shop=node('td'),customer=node('td'),details=node('td'),o=r.order;
    bill.appendChild(node('strong',r.bill));line(bill,r.sheet+' · dòng '+r.row,true);if(o){line(bill,o.code||'',true);line(bill,o.statusText);if(o.parentBill)line(bill,'Đơn hoàn của '+o.parentBill,true);}
    if(o){line(shop,o.shop);line(shop,o.username,true);line(customer,o.name||r.fileCustomer.name||'');line(customer,o.phone||r.fileCustomer.phone||'');line(customer,o.address||r.fileCustomer.address||'',true);line(customer,'COD hiện tại: '+formatted(o.cod,'đ'),true);line(customer,'COD gốc: '+formatted(o.originalCod,'đ')+' · '+formatted(o.weight,'kg'),true);}
    else{line(shop,'Chưa xác định shop');line(customer,r.fileCustomer.name||'');line(customer,r.fileCustomer.phone||'');line(customer,r.fileCustomer.address||'',true);}
    if(r.differences.length){const head=node('div',undefined,'rec-diff rec-diff-head');for(const title of ['Mục','Excel','TVShip','Lệch Excel − TVShip'])head.appendChild(node('span',title));details.appendChild(head);for(const d of r.differences){const diff=node('div',undefined,'rec-diff');diff.appendChild(node('strong',d.label));diff.appendChild(node('span',formatted(d.file,d.unit)));diff.appendChild(node('span',formatted(d.system,d.unit)));diff.appendChild(node('span',d.delta===null?'—':(d.delta>0?'+':'')+formatted(d.delta,d.unit)));details.appendChild(diff);}}
    for(const message of r.problems)details.appendChild(node('div',message,'rec-problem'));
    for(const candidate of r.candidates||[])line(details,candidate.shop+' · '+candidate.username+' · '+candidate.code+' · '+candidate.bill+' · '+candidate.statusText,true);
    tr.append(bill,shop,customer,details);return tr;
  }
  function filteredRows(){
    if(!report)return [];const search=el('Search').value.trim().toLocaleLowerCase('vi-VN'),filter=el('Filter').value;
    return report.rows.filter(r=>{const field=filter==='money'?r.differences.some(d=>['cod','fee'].includes(d.field)):['status','weight'].includes(filter)?r.differences.some(d=>d.field===filter):filter==='all'||r.kind===filter;const hay=[r.bill,r.code,r.order?.shop,r.order?.username,r.order?.name,r.order?.phone,r.fileCustomer.name,r.fileCustomer.phone,...(r.candidates||[]).map(c=>c.shop+' '+c.username+' '+c.code+' '+c.bill)].join(' ').toLocaleLowerCase('vi-VN');return field&&(!search||hay.includes(search));});
  }
  function render(){
    if(!report)return;const rows=filteredRows();
    if(el('Export')){el('Export').disabled=!rows.length;el('Export').textContent='Xuất Excel ('+number.format(rows.length)+' dòng)';}
    page=Math.min(page,Math.max(0,Math.ceil(rows.length/pageSize)-1));el('Rows').replaceChildren(...rows.slice(page*pageSize,(page+1)*pageSize).map(rowView));
    if(!rows.length){const tr=node('tr'),td=node('td',report.rows.length?'Không có dòng phù hợp bộ lọc.':'Không có chênh lệch trong các trường đã so sánh.');td.colSpan=4;tr.appendChild(td);el('Rows').appendChild(tr);}
    el('Page').textContent=rows.length?'Dòng '+(page*pageSize+1)+'–'+Math.min((page+1)*pageSize,rows.length)+' / '+rows.length+' dòng cần kiểm tra':'0 dòng cần kiểm tra';el('Prev').disabled=page===0;el('Next').disabled=(page+1)*pageSize>=rows.length;
  }
  el('Form').addEventListener('submit',async event=>{
    event.preventDefault();const file=el('File').files[0];if(!file)return;report=null;el('Result').hidden=true;el('Message').textContent='Đang đọc file và đối chiếu đơn hàng…';el('Submit').disabled=true;
    const timeout=new AbortController(),timer=setTimeout(()=>timeout.abort(),60000);
    try{if(file.size>10*1024*1024)throw Error('File vượt quá 10 MB.');const form=new FormData();form.append('file',file);const response=await fetch('/api/admin/reconciliation',{method:'POST',headers:{'X-Requested-With':'XMLHttpRequest'},body:form,signal:timeout.signal});const data=await response.json();if(!response.ok||!data.success)throw Error(data.message||'Không đối soát được file.');report=data;sourceName=file.name;page=0;el('Search').value='';el('Filter').value='all';const s=data.summary;el('Summary').replaceChildren(...[['Tổng dòng',s.total],['Tìm thấy',s.matched],['Khớp các trường đã so',s.equal],['Có khác biệt / cần xem',s.different],['Không tìm thấy',s.missing],['Mã chưa xác định',s.ambiguous],['Dòng trùng mã',s.duplicate]].map(([label,value])=>node('span',label+': '+number.format(value))));el('Warnings').replaceChildren(...data.warnings.map(message=>node('div',message,'rec-problem')));el('Message').textContent='Đối soát xong lúc '+new Date(data.comparedAt).toLocaleString('vi-VN')+'.';el('Result').hidden=false;render();}
    catch(error){el('Message').textContent=error.name==='AbortError'?'Đối soát quá lâu, hãy chia nhỏ file và thử lại.':error.message;}
    finally{clearTimeout(timer);el('Submit').disabled=false;}
  });
  el('Export')?.addEventListener('click',()=>{
    if(!report)return;
    try{
      if(!window.XLSX||!window.TVShipReconciliationExport)throw Error('Chưa tải được công cụ Excel. Hãy tải lại trang admin và thử lại.');
      const rows=filteredRows(),book=window.TVShipReconciliationExport.createWorkbook(window.XLSX,report,rows,{sourceName,search:el('Search').value.trim(),filterLabel:el('Filter').selectedOptions[0].textContent});
      const stamp=new Date(Date.now()+7*3600000).toISOString().slice(0,19).replace(/[-:T]/g,'');
      window.XLSX.writeFile(book,'TVShip_Chenh_lech_'+stamp+'.xlsx',{compression:true});
      el('Message').textContent='Đã xuất '+number.format(rows.length)+' dòng theo bộ lọc hiện tại, bao gồm mọi trang.';
    }catch(error){el('Message').textContent=error.message;}
  });
  for(const name of ['Search','Filter'])el(name).addEventListener(name==='Search'?'input':'change',()=>{page=0;render();});
  el('Prev').addEventListener('click',()=>{page--;render();});el('Next').addEventListener('click',()=>{page++;render();});
})();
