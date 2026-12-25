// Practical, role-aware assistance; no AI service or network dependency.
export function setupProgress(db){
 const live=!db.demo;
 return [
  {label:'Set your shop details',done:live&&!!db.shop.name?.trim()&&!!(db.shop.phone?.trim()||db.shop.address?.trim()),page:'settings',icon:'settings'},
  {label:'Add your products',done:live&&db.products.length>0,page:'inventory',icon:'inventory'},
  {label:'Create your first bill',done:live&&db.bills.length>0,page:'billing',icon:'billing'}
 ];
}
export function cashChange(total,tender){
 const due=Math.round(Math.max(0,Number(total)||0)*100);
 if(tender===''||tender===null||tender===undefined)return null;
 const n=Number(tender);if(!Number.isFinite(n)||n<0||!Number.isSafeInteger(Math.round(n*100)))return null;
 const paid=Math.round(n*100);return {short:Math.max(0,due-paid)/100,change:Math.max(0,paid-due)/100};
}
export function searchMatch(products,query){
 const q=String(query).trim().toLowerCase();
 if(!q)return null;
 const exact=products.find(p=>p.barcode&&String(p.barcode).toLowerCase()===q);
 if(exact)return exact;
 const matches=products.filter(p=>p.name.toLowerCase().includes(q));
 return matches.length===1?matches[0]:null;
}
