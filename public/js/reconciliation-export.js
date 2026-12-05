'use strict';
((root)=>{
  const num=value=>value===null||value===undefined||value===''?null:Number.isFinite(Number(value))?Number(value):null;
  const delta=(file,system,places)=>{const a=num(file),b=num(system);return a===null||b===null?null:Math.round((a-b)*10**places)/10**places;};
  const text=value=>value===null||value===undefined?'':String(value);
  function createWorkbook(XLSX,report,rows,context={}){
    if(!report||!Array.isArray(rows)||!rows.length)throw Error('Không có dòng chênh lệch để xuất.');
    const headers=['STT','Mã vận đơn','Mã đơn KH trong file','Mã nội bộ TVShip','Shop','Tài khoản shop','Người nhận','SĐT người nhận','Địa chỉ','Nội dung cần kiểm tra','COD Excel','COD TVShip hiện tại','Chênh COD (Excel − TVShip)','Trạng thái Excel','Trạng thái TVShip','Số ký Excel (kg)','Số ký TVShip (kg)','Chênh số ký (kg)','Cước nội bộ Excel','Cước nội bộ TVShip','Chênh cước nội bộ','COD gốc TVShip','Phân loại','Các đơn có thể liên quan','Sheet nguồn','Dòng nguồn'];
    const kinds={different:'Có khác biệt / cần xem',missing:'Không tìm thấy trong TVShip',ambiguous:'Mã chưa xác định'};
    const values=rows.map((r,index)=>{const o=r.order||{},v=r.values||{},customer=r.fileCustomer||{};return [index+1,text(r.bill),text(r.code),text(o.code),text(o.shop),text(o.username),text(o.name||customer.name),text(o.phone||customer.phone),text(o.address||customer.address),[...(r.differences||[]).map(d=>d.label),...(r.problems||[])].join('; '),num(v.cod),num(o.cod),delta(v.cod,o.cod,2),text(r.fileStatus||v.status),text(o.statusText),num(v.weight),num(o.weight),delta(v.weight,o.weight,3),num(v.fee),num(o.fee),delta(v.fee,o.fee,2),num(o.originalCod),kinds[r.kind]||text(r.kind),(r.candidates||[]).map(c=>[c.shop,c.username,c.code,c.bill,c.statusText].filter(Boolean).join(' · ')).join('\n'),text(r.sheet),r.row];});
    const sheet=XLSX.utils.aoa_to_sheet([headers,...values]);
    sheet['!cols']=[7,19,23,23,27,20,26,18,45,65,21,23,26,27,26,20,22,22,23,25,25,22,30,70,22,14].map(wch=>({wch}));
    sheet['!autofilter']={ref:XLSX.utils.encode_range({s:{r:0,c:0},e:{r:values.length,c:headers.length-1}})};
    for(let row=1;row<=values.length;row++){
      for(const col of [10,11,12,18,19,20,21]){const cell=sheet[XLSX.utils.encode_cell({r:row,c:col})];if(cell?.t==='n')cell.z=Number.isInteger(cell.v)?'#,##0" đ";[Red]-#,##0" đ"':'#,##0.00" đ";[Red]-#,##0.00" đ"';}
      for(const col of [15,16,17]){const cell=sheet[XLSX.utils.encode_cell({r:row,c:col})];if(cell?.t==='n')cell.z='0.000';}
    }
    const s=report.summary||{},time=value=>value?new Date(value).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}):'';
    const overview=[['THÔNG TIN ĐỐI SOÁT','Giá trị'],['File nguồn',text(context.sourceName)],['Thời điểm đối soát (GMT+7)',time(report.comparedAt)],['Thời điểm xuất (GMT+7)',time(context.exportedAt||new Date().toISOString())],['Tìm kiếm đang áp dụng',text(context.search)||'Không'],['Bộ lọc đang áp dụng',text(context.filterLabel)||'Tất cả cần kiểm tra'],['Số dòng được xuất',rows.length],['Tổng dòng file',s.total??0],['Tìm thấy trong TVShip',s.matched??0],['Khớp các trường đã so',s.equal??0],['Có khác biệt / cần xem',s.different??0],['Không tìm thấy',s.missing??0],['Mã chưa xác định',s.ambiguous??0],['Dòng trùng mã',s.duplicate??0],[],['LƯU Ý','Kết quả được giữ đúng tại thời điểm đối soát, không đọc lại DB khi xuất.'],['Phạm vi','Xuất tất cả dòng phù hợp bộ lọc, bao gồm mọi trang.'],['Cách đọc chênh lệch','Excel trừ TVShip; ô trống là không có dữ liệu, khác số 0.'],['Bố cục','Mỗi vận đơn/dòng file có một dòng kết quả, dù khác nhiều trường.'],...(report.warnings||[]).map(note=>['Lưu ý đối soát',text(note)])];
    for(const source of report.sheets||[])overview.push(['Cột đã so · '+source.name,Object.values(source.columns||{}).join('; ')]);
    const notes=XLSX.utils.aoa_to_sheet(overview);notes['!cols']=[{wch:40},{wch:125}];
    const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,sheet,'Chênh lệch');XLSX.utils.book_append_sheet(book,notes,'Thông tin đối soát');return book;
  }
  const api={createWorkbook};if(typeof module==='object'&&module.exports)module.exports=api;else root.TVShipReconciliationExport=api;
})(typeof window==='object'?window:globalThis);
