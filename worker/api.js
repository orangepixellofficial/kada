import {checkout,uid,round} from '../web/core.js';
const json=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
const err=(message,status=400)=>json({error:message},status);
const first=(db,q,...v)=>db.prepare(q).bind(...v).first();
const all=async(db,q,...v)=>(await db.prepare(q).bind(...v).all()).results||[];
const run=(db,q,...v)=>db.prepare(q).bind(...v).run();
const changes=r=>r.meta?.changes??0;
const stmt=(db,q,...v)=>db.prepare(q).bind(...v);
const now=()=>new Date().toISOString();
const emailNorm=s=>String(s||'').trim().toLowerCase();
export async function identity(req,db){
 const user=req.headers.get('oai-authenticated-user-id');const email=emailNorm(req.headers.get('oai-authenticated-user-email'));
 if(!user)return null;
 let shop=await first(db,'SELECT * FROM shops WHERE owner_id=?',user);
 const registration=async id=>first(db,'SELECT * FROM shop_registrations WHERE shop_id=?',id);
 if(!shop&&email){
   const invite=await first(db,'SELECT * FROM shop_registrations WHERE owner_email=? AND active=1',email);
   if(invite){
      await run(db,'UPDATE shops SET owner_id=? WHERE id=? AND owner_id=?',user,invite.shop_id,'pending:'+invite.shop_id);
      shop=await first(db,'SELECT * FROM shops WHERE id=? AND owner_id=?',invite.shop_id,user);
   }
 }
 if(shop){
  const reg=await registration(shop.id);
  if(reg&&reg.active!==1)return null;
  return {user,email,shop,role:'owner',name:email||'Owner',platformAdmin:shop.id==='kada-primary',shopName:reg?.shop_name||'My Grocery'};
 }
 let staff=await first(db,'SELECT st.* FROM shop_staff st LEFT JOIN shop_registrations sr ON sr.shop_id=st.shop_id WHERE st.active=1 AND (sr.shop_id IS NULL OR sr.active=1) AND (st.user_id=? OR (st.user_id IS NULL AND st.email=?)) LIMIT 1',user,email);
 if(staff){if(!staff.user_id){await run(db,'UPDATE shop_staff SET user_id=? WHERE id=? AND user_id IS NULL',user,staff.id);staff=await first(db,'SELECT * FROM shop_staff WHERE id=?',staff.id)}if(staff.user_id!==user)return null;shop=await first(db,'SELECT * FROM shops WHERE id=?',staff.shop_id);if(shop)return {user,email,shop,role:'staff',name:staff.name,platformAdmin:false,shopName:(await registration(shop.id))?.shop_name||'My Grocery'}}
 let existing=await first(db,'SELECT id FROM shops LIMIT 1');
 if(existing)return null;
 // This bootstrap runs only on the owner-private initial Site.
 await run(db,'INSERT OR IGNORE INTO shops(id,owner_id,data,revision,created_at) VALUES(?,?,NULL,0,?)','kada-primary',user,now());
 shop=await first(db,'SELECT * FROM shops WHERE owner_id=?',user);
 return shop?{user,email,shop,role:'owner',name:email||'Owner',platformAdmin:true,shopName:'My Grocery'}:null;
}
const stripBill=b=>({id:b.id,number:b.number,date:b.date,items:b.items.map(({id,product,name,qty,price,unit})=>({id,product,name,qty,price,unit})),subtotal:b.subtotal,discount:b.discount,total:b.total,payment:b.payment,due:b.due,shop:b.shop,actor_name:b.actor_name});
function staffData(data,person){if(!data)return null;return {version:1,shop:data.shop,demo:data.demo,nextBill:data.nextBill,products:data.products.map(({id,name,cat,unit,mrp,price,stock,barcode,emoji,low,expiry})=>({id,name,cat,unit,mrp,price,stock,barcode,emoji,low,expiry})),bills:data.bills.filter(b=>b.actor===person.user).map(stripBill),customers:[],credit:[],expenses:[],orders:[],suppliers:[]}}
function managerData(d,p){if(!d)return null;let safe=staffData(d,p);safe.bills=d.bills.map(stripBill);safe.expenses=d.expenses.map(({id,date,note,amount})=>({id,date,note,amount}));return safe}
function viewData(d,p){return p.role==='owner'?d:p.role==='manager'?managerData(d,p):staffData(d,p)}
function validState(d){return d&&d.version===1&&d.shop&&typeof d.shop.name==='string'&&d.shop.name.trim()&&Number.isInteger(d.nextBill)&&d.nextBill>0&&['products','bills','customers','credit','expenses','orders','suppliers'].every(k=>Array.isArray(d[k]))&&d.products.every(p=>typeof p.id==='string'&&typeof p.name==='string'&&[p.stock,p.cost,p.mrp,p.price,p.low].every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0)&&(p.mrp===0||p.price<=p.mrp))}
async function audit(db,person,action,detail){try{await run(db,'INSERT INTO shop_audit(id,shop_id,actor_id,actor_name,action,detail,created_at) VALUES(?,?,?,?,?,?,?)',uid(),person.shop.id,person.user,person.name,action,detail,new Date().toISOString())}catch(e){console.error('Audit write failed',e.message)}}
async function body(req){const raw=await req.text();if(raw.length>1000000)throw Error('Request too large');return JSON.parse(raw)}
function snapshot(person){let d=person.shop.data?JSON.parse(person.shop.data):null;return {role:person.role,name:person.name,shopId:person.shop.id,shopName:person.shopName,platformAdmin:person.platformAdmin,revision:person.shop.revision,authMode:person.authMode||'sites',shopCode:person.shopCode||'',data:viewData(d,person)}}
export async function api(req,env,verifiedPerson){
 if(!env.DB)return err('Database binding unavailable',503);
 const db=env.DB;const path=new URL(req.url).pathname;
 // Prevent cross-origin writes even if browser includes authenticated cookies.
 if(req.method!=='GET'&&req.headers.get('origin')!==new URL(req.url).origin)return err('Invalid request origin',403);
 const person=verifiedPerson===undefined?await identity(req,db):verifiedPerson;if(!person)return err('You do not have access to this shop.',403);
 try{
 if(path==='/api/workspace'&&req.method==='GET')return json(snapshot(person));
 if(path==='/api/workspace'&&req.method==='PUT'){
  if(person.role!=='owner')return err('Owner permission required.',403);
  const payload=await body(req);if(!validState(payload.data))return err('Invalid workspace records.');
  const data=JSON.stringify(payload.data);if(data.length>900000)return err('Workspace storage limit reached; contact support.',413);
  // Existing revision must match; refuse to overwrite staff changes or a concurrent owner save.
  if(!Number.isInteger(payload.revision)||payload.revision<0)return err('Invalid revision.');
  let [saved]=await db.batch([
   stmt(db,'UPDATE shops SET data=?,revision=revision+1 WHERE id=? AND revision=?',data,person.shop.id,payload.revision),
   stmt(db,'INSERT INTO shop_audit(id,shop_id,actor_id,actor_name,action,detail,created_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1',uid(),person.shop.id,person.user,person.name,'workspace_update','Owner updated shop records',now())
  ]);
  if(!changes(saved))return err('Another device changed the workspace. Refresh and try again.',409);
  return json({revision:payload.revision+1});
 }
 if(path==='/api/checkout'&&req.method==='POST'){
  const payload=await body(req);if(!person.shop.data)return err('Owner has not set up the shop.');
  const requestId=String(payload.requestId||'');
  if(!/^[a-zA-Z0-9_-]{12,96}$/.test(requestId))return err('A valid checkout request ID is required.');
  const fingerprint=JSON.stringify({cart:payload.cart,payment:payload.payment,discount:payload.discount,customer:payload.customer,paid:payload.paid});
  async function replay(){const existing=await first(db,'SELECT * FROM checkout_requests WHERE shop_id=? AND request_id=?',person.shop.id,requestId);if(!existing)return null;if(existing.actor_id!==person.user||existing.fingerprint!==fingerprint)return err('Checkout request ID already used.',409);const shop=await first(db,'SELECT * FROM shops WHERE id=?',person.shop.id);let current=JSON.parse(shop.data);let b=JSON.parse(existing.bill_json);return json({bill:person.role==='owner'?b:stripBill(b),revision:shop.revision,data:viewData(current,person),replayed:true})}
  let existing=await replay();if(existing)return existing;
  const data=JSON.parse(person.shop.data);
  if(!Array.isArray(payload.cart)||!payload.cart.length||payload.cart.length>200)return err('Invalid cart.');
  let cart=[];
  for(let item of payload.cart){
    if(!Number.isFinite(item.qty)||item.qty<=0)return err('Invalid quantity.');
    const p=data.products.find(p=>p.id===item.product);
    if(p){cart.push({id:uid(),product:p.id,name:p.name,unit:p.unit,qty:item.qty,price:p.price,cost:p.cost});}
    else if(person.role==='owner'&&!item.product&&typeof item.name==='string'&&item.name.trim()&&Number.isFinite(item.price)&&item.price>=0&&Number.isFinite(item.cost)&&item.cost>=0){cart.push({id:uid(),name:item.name.slice(0,150),unit:'item',qty:item.qty,price:item.price,cost:item.cost})}
    else return err('Item is unavailable or not permitted.');
  }
  if(person.role!=='owner'&&(!['Cash','UPI'].includes(payload.payment)||Number(payload.discount)!==0))return err('Staff may record cash or UPI sales at the listed price.',403);
  let bill=checkout(data,cart,{payment:payload.payment,discount:person.role==='owner'?payload.discount:0,customer:payload.customer,paid:payload.paid});
  bill.actor=person.user;bill.actor_name=person.name;
  // Compare-and-swap keeps inventory and bills atomic as a single workspace revision.
  const serialized=JSON.stringify(data);if(serialized.length>900000)return err('Workspace storage limit reached.',413);
  let saved;
  try {
   [saved]=await db.batch([
    stmt(db,'UPDATE shops SET data=?,revision=revision+1 WHERE id=? AND revision=?',serialized,person.shop.id,person.shop.revision),
    stmt(db,'INSERT INTO checkout_requests(shop_id,request_id,actor_id,fingerprint,bill_id,bill_json,created_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1',person.shop.id,requestId,person.user,fingerprint,bill.id,JSON.stringify(bill),now()),
    stmt(db,'INSERT INTO shop_audit(id,shop_id,actor_id,actor_name,action,detail,created_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1',uid(),person.shop.id,person.user,person.name,'sale','Bill #'+bill.number+' · ₹'+bill.total,now())
   ]);
  }catch(e){const again=await replay();if(again)return again;throw e}
  if(!changes(saved)){const again=await replay();if(again)return again;return err('Stock changed on another device. Refresh and try again.',409)}
  return json({bill:person.role==='owner'?bill:stripBill(bill),revision:person.shop.revision+1,data:viewData(data,person)});
 }
 if(path==='/api/team'&&req.method==='GET'){
  if(person.role!=='owner')return err('Owner permission required.',403);
  const staff=await all(db,'SELECT id,email,name,active,created_at,user_id IS NOT NULL AS connected FROM shop_staff WHERE shop_id=? ORDER BY created_at DESC',person.shop.id);
  const auditRows=await all(db,'SELECT actor_name,action,detail,created_at FROM shop_audit WHERE shop_id=? ORDER BY created_at DESC LIMIT 40',person.shop.id);
  return json({staff,audit:auditRows});
 }
 if(path==='/api/team'&&req.method==='POST'){
  if(person.role!=='owner')return err('Owner permission required.',403);
  let p=await body(req),email=emailNorm(p.email),name=String(p.name||'').trim();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!name||name.length>80||email===person.email)return err('Enter a valid staff name and email.');
  let other=await first(db,'SELECT shop_id FROM shop_staff WHERE email=? AND shop_id<>? LIMIT 1',email,person.shop.id);
  if(other||await first(db,'SELECT shop_id FROM shop_registrations WHERE owner_email=?',email))return err('This email is assigned to another account.',409);
  await run(db,'INSERT INTO shop_staff(id,shop_id,email,name,active,created_at) VALUES(?,?,?,?,1,?) ON CONFLICT(shop_id,email) DO UPDATE SET name=excluded.name,active=1',uid(),person.shop.id,email,name,new Date().toISOString());
  await audit(db,person,'staff_update','Added or enabled staff role: '+email);
  return json({ok:true});
 }
 if(path==='/api/team'&&req.method==='PATCH'){
  if(person.role!=='owner')return err('Owner permission required.',403);
  let p=await body(req);let r=await run(db,'UPDATE shop_staff SET active=? WHERE id=? AND shop_id=?',p.active?1:0,String(p.id),person.shop.id);
  if(!changes(r))return err('Staff account not found',404);
  await audit(db,person,'staff_update',p.active?'Enabled staff role':'Disabled staff role');
  return json({ok:true});
 }
 if(path==='/api/platform/shops'&&req.method==='GET'){
  if(!person.platformAdmin)return err('Platform administrator permission required.',403);
  const registrations=await all(db,'SELECT r.shop_id,r.owner_email,r.shop_name,r.active,r.created_at, CASE WHEN s.owner_id LIKE \'pending:%\' THEN 0 ELSE 1 END AS connected FROM shop_registrations r JOIN shops s ON s.id=r.shop_id ORDER BY r.created_at DESC');
  return json({shops:registrations});
 }
 if(path==='/api/platform/shops'&&req.method==='POST'){
  if(!person.platformAdmin)return err('Platform administrator permission required.',403);
  const v=await body(req);let email=emailNorm(v.email),name=String(v.name||'').trim();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!name||name.length>100||email===person.email)return err('Enter a valid shop name and a different owner email.');
  if(await first(db,'SELECT shop_id FROM shop_registrations WHERE owner_email=?',email)||await first(db,'SELECT shop_id FROM shop_staff WHERE email=?',email))return err('Email already assigned.',409);
  const id=uid(),date=now();
  await db.batch([
   stmt(db,'INSERT INTO shops(id,owner_id,data,revision,created_at) VALUES(?,?,NULL,0,?)',id,'pending:'+id,date),
   stmt(db,'INSERT INTO shop_registrations(shop_id,owner_email,shop_name,active,created_at) VALUES(?,?,?,1,?)',id,email,name,date),
   stmt(db,'INSERT INTO shop_audit(id,shop_id,actor_id,actor_name,action,detail,created_at) VALUES(?,?,?,?,?,?,?)',uid(),person.shop.id,person.user,person.name,'shop_registration','Created shop registration '+name,date)
  ]);
  return json({id,ok:true},201);
 }
 if(path==='/api/platform/shops'&&req.method==='PATCH'){
  if(!person.platformAdmin)return err('Platform administrator permission required.',403);
  const p=await body(req);if(typeof p.active!=='boolean')return err('Invalid shop status.');
  const result=await run(db,'UPDATE shop_registrations SET active=? WHERE shop_id=?',p.active?1:0,String(p.id));
  if(!changes(result))return err('Shop registration not found.',404);
  await audit(db,person,'shop_status',p.active?'Enabled shop registration':'Suspended shop registration');
  return json({ok:true});
 }
 return err('Not found',404);
 }catch(e){console.error('KADA API',e?.message);return err(e?.message?.startsWith('Insufficient stock')||e?.message?.startsWith('Select a credit')?e.message:'Unable to complete this request.',400)}
}
