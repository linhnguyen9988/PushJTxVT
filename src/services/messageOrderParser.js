'use strict';
const fold=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/gi,'d').toLowerCase().replace(/\s+/g,' ').trim();
const phonePattern=/(?<!\d)(?:(?:\+?84)[ .()-]*[35789](?:[ .()-]*\d){8}|0[ .()-]*[35789](?:[ .()-]*\d){8})(?!\d)/g;
const keys={name:['tên','họ và tên','họ tên','tên người nhận','người nhận','khách hàng','tên khách','name','ten','ho ten'],phone:['số điện thoại người nhận','sđt người nhận','số điện thoại','sdt','sđt','đt','điện thoại','so dt','phone','tel'],address:['địa chỉ nhận hàng','địa chỉ giao hàng','địa chỉ','dia chi','đ/c','đc','dc','address'],product:['tên sản phẩm','tên hàng','sản phẩm','mặt hàng','hàng hóa','ten hang','sp','product'],cod:['tiền cod','cod','thu hộ','thu ho','còn thu','tổng thu','tổng tiền','tổng cộng','thành tiền','tong tien','tien cod','số tiền','tiền','tien','tổng cod'],ignore:['ghi chú','note','cân nặng','trọng lượng','tên shop','sđt shop','sdt shop','người gửi','ngày giao']};
const mapping=new Map(Object.entries(keys).flatMap(([key,labels])=>labels.map(label=>[fold(label),key])));
const escaped=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const moneyPattern=/(?<![\p{L}\d])\d+(?:[., ]\d+)*(?:\s*(?:triệu|trieu|tr)(?:\s*\d{1,3}(?:\s*(?:k|nghìn|ngàn))?)?|\s*(?:k|nghìn|ngàn|nghin|ngan|vnđ|vnd|đồng|dong|đ|₫))(?![\p{L}\d])/giu;
function phones(text){return [...new Set((text.match(phonePattern)||[]).map(x=>{x=x.replace(/\D/g,'');return x.startsWith('84')?'0'+x.slice(2):x;}))];}
function money(value){
 const s=fold(value).replace(/[₫đ]/g,'d').trim();if(/^(?:khong thu|khong cod|mien thu|da thanh toan du|da chuyen khoan du)(?:\s|$)/.test(s))return 0;
 const m=s.match(/^(\d+(?:[., ]\d+)*)(?:\s*(trieu|tr|k|nghin|ngan|vnd|dong|d))?(?:\s*(\d{1,3})(?:\s*(?:k|nghin|ngan))?)?/);if(!m)return null;
 let raw=m[1].replace(/ /g,''),amount,unit=m[2]||'';
 if(['trieu','tr','k','nghin','ngan'].includes(unit))amount=Number(raw.replace(',','.'))*(unit==='trieu'||unit==='tr'?1000000:1000);
 else if(/^\d{1,3}(?:[.,]\d{3})+$/.test(raw))amount=Number(raw.replace(/[.,]/g,''));
 else if(/^\d+$/.test(raw))amount=Number(raw);else return null;
 if(m[3]&&['trieu','tr'].includes(unit))amount+=Number(m[3])*10**(6-m[3].length);
 return Number.isSafeInteger(amount)&&amount>=0&&amount<=1000000000?amount:null;
}
function looksName(value){const s=value.replace(/^[\s,;|\-]+|[\s,;|\-]+$/g,'').trim();return /^[\p{L}][\p{L} .'-]{1,79}$/u.test(s)&&s.split(/\s+/).length>=2&&s.split(/\s+/).length<=8&&!/(?:chot don|gui hang|thong tin|da gui|hom nay|cam on|dia chi|san pham|thu ho|tong tien|facebook|tiktok|zalo)/.test(fold(s));}
function parseMessage(input,{isRegion=()=>false}={}){
 if(typeof input!=='string'||!input.trim())throw Error('Dán tin nhắn chốt đơn trước nhé.');if(input.length>12000)throw Error('Chỉ dán thông tin một đơn, tối đa 12.000 ký tự.');
 const text=input.normalize('NFC').replace(/\r\n?/g,'\n').replace(/[\u200B-\u200D\uFEFF]/g,'').replace(/[,;|]/g,(mark,index,all)=>mark===','&&/\d/.test(all[index-1]||'')&&/\d/.test(all[index+1]||'')?',':'\n').trim(),normalized=fold(text);
 const rawFields={},warnings=[],used=new Set();
 const labeled=[];const rawLabels=[...new Set([...Object.values(keys).flat(),...Object.values(keys).flat().map(fold)])].sort((a,b)=>b.length-a.length);
 const rawPattern=new RegExp('(?<![\\p{L}\\p{N}])('+rawLabels.map(escaped).join('|')+')\\s*[:：=]\\s*','giu');
 const labels=[...text.matchAll(rawPattern)];
 for(let i=0;i<labels.length;i++){const hit=labels[i],key=mapping.get(fold(hit[1]));const fullEnd=i+1<labels.length?labels[i+1].index:text.length;const lineEnd=text.indexOf('\n',hit.index+hit[0].length);const end=key!=='address'&&lineEnd>=0?Math.min(lineEnd,fullEnd):fullEnd;const value=text.slice(hit.index+hit[0].length,end).trim().replace(/^[;|\s]+|[;|\s]+$/g,'');labeled.push({key,value,start:hit.index,end});if(key!=='ignore'&&value){rawFields[key]??=[];rawFields[key].push(value);}}
 const fields={name:null,phone:null,address:null,product:null,cod:null};
 const explicitPhones=(rawFields.phone||[]).flatMap(phones),allPhones=explicitPhones.length?[...new Set(explicitPhones)]:phones(text.replace(/(?:sđt shop|sdt shop|người gửi)\s*[:=][^\n]+/giu,''));
 if(allPhones.length>1)return {fields,missing:Object.keys(fields),warnings:['Có nhiều số điện thoại người nhận. Hãy dán riêng thông tin từng đơn.'],multiple:true};
 fields.phone=allPhones[0]||null;
 for(const key of ['name','address','product']){const values=[...new Set(rawFields[key]||[])];if(values.length===1)fields[key]=(key==='address'?values[0].replace(/\s*\n\s*/g,', '):values[0]).slice(0,key==='address'?1000:255);else if(values.length>1)warnings.push('Có nhiều giá trị '+({name:'họ tên',address:'địa chỉ',product:'tên hàng'}[key])+', hãy kiểm tra lại.');}
 if(fields.name&&(/\d/.test(fields.name)||fields.name.length>100)){warnings.push('Chưa tách chắc chắn họ tên.');fields.name=null;}
 if(rawFields.cod){const amounts=[...new Set(rawFields.cod.map(value=>{const candidates=[...value.matchAll(moneyPattern)];return candidates.length>1?null:money(value);}).filter(x=>x!==null))];if(amounts.length===1)fields.cod=amounts[0];else warnings.push('Số tiền COD chưa rõ hoặc có nhiều số tiền, hãy nhập lại.');}
 const lines=text.split(/\n+/).map(x=>x.trim()).filter(Boolean),unlabeled=[];
 let offset=0;for(const line of lines){const start=text.indexOf(line,offset);offset=start+line.length;if(labeled.some(x=>start>=x.start&&start<x.end))continue;if(/^\[?\d{1,2}[:/]\d{2}/.test(line)||/^(?:hôm nay|hôm qua|đã xem|đã gửi|tin nhắn|chốt đơn|thông tin nhận hàng)\s*[:.!]?$/iu.test(line))continue;unlabeled.push(line);}
 if(!fields.name&&!rawFields.name){for(const line of unlabeled){const hit=phones(line);let candidate=hit.length?line.split(/(?:\+?84|0)[ .()-]*[35789]/)[0]:line;candidate=candidate.replace(/^[\s,;|\-]+|[\s,;|\-]+$/g,'').trim();if(looksName(candidate)&&!isRegion(candidate)&&!/(?:duong|phuong|xa |quan |huyen|tinh |thanh pho|ap |thon |to |khu pho|kp\b|ao |vai |quan ao|vay |giay |dep |san pham)/.test(fold(candidate))){fields.name=candidate;used.add(line);break;}}}
 const addressLines=unlabeled.filter(line=>{if(used.has(line))return false;const plain=fold(line),noPhone=line.replace(phonePattern,'').trim();if(!noPhone)return false;if(/(?:\bquan ao\b|\bao dai\b|\bvay\b|\bgiay\b|\bdep\b|\bmy pham\b)/.test(plain)&&!/(?:đường|phường|xã|quận|huyện|tỉnh|thôn|ấp|duong|phuong|huyen)/iu.test(line))return false;return isRegion(line)||/(?:dia chi|\bduong\b|\bphuong\b|\bxa\b|\bquan\b|\bhuyen\b|\btinh\b|\bthon\b|\bap\b|\bkp\b|\bthanh pho\b|\btp\b|\bq\.?\s*\d|\bp\.?\s*\d|bien hoa|dong nai|ho chi minh|ha noi|da nang)/.test(plain)||(/^\d+[\w/.-]*\s+\p{L}/u.test(noPhone)&&!/^\d+\s*(?:ao|bo|cai|vay|doi|m|kg)\b/.test(fold(noPhone)));});
 if(!fields.address&&!rawFields.address&&addressLines.length){fields.address=addressLines.map(line=>line.replace(phonePattern,'').replace(/^[,;|\s-]+|[,;|\s-]+$/g,'')).join(', ').slice(0,1000);addressLines.forEach(line=>used.add(line));}
 if(fields.cod===null&&!rawFields.cod){const codHit=text.match(/(?:\bcod\b|thu hộ|thu ho|còn thu)\s*[:=]?\s*([^\n;]+)/iu);if(codHit)fields.cod=money(codHit[1]);else{const amounts=[...text.matchAll(moneyPattern)];if(amounts.length===1&&!/\b(?:[2-9]\d*|hai|ba)\s*(?:ao|bo|cai|doi|m|kg)\b/.test(normalized)&&!/(?:dat coc|da coc|don gia|moi cai|moi ao)/.test(normalized))fields.cod=money(amounts[0][0]);}}
 if(fields.cod===null&&!rawFields.cod){const bare=unlabeled.filter(line=>!used.has(line)&&!phones(line).length&&/^(?:\d{4,9}|\d{1,3}(?:[.,]\d{3})+)$/.test(line));if(bare.length===1&&!/(?:dat coc|da coc|don gia|moi cai|moi ao)/.test(normalized))fields.cod=money(bare[0]);}
 if(!fields.product&&!rawFields.product){const candidates=unlabeled.filter(line=>!used.has(line)&&/(?:\bao\b|\bquan\b|\bvay\b|\bvai\b|\bgiay\b|\bdep\b|\btui\b|\bmy pham\b|\bsan pham\b|\bhang\b)/.test(fold(line))&&!phones(line).length);if(candidates.length===1)fields.product=candidates[0].replace(moneyPattern,'').replace(/(?:cod|tổng|thu hộ)\s*[:=]?\s*$/iu,'').replace(/[\s,;|+-]+$/g,'').trim().slice(0,255);}
 if(!fields.phone&&/\b0?2[ .-]*\d/.test(text))warnings.push('Chưa nhận diện được SĐT di động 10 số; hãy nhập số người nhận để TVShip lên đơn.');
 const missing=Object.keys(fields).filter(key=>fields[key]===null||fields[key]==='');
 return {fields,missing,warnings,multiple:false};
}
module.exports={parseMessage,phones,money,fold};
