// Standalone Node deployment: no trusted Site headers accepted; session cookie only.
import http from 'node:http';import fs from 'node:fs';import path from 'node:path';import {DatabaseSync} from 'node:sqlite';import {createAuth} from './auth.mjs';import {api} from '../worker/api.js';import {seed,uid,round} from '../web/core.js';
const local=process.env.KADA_ORIGIN||'http://127.0.0.1:4174',origin=new URL(local).origin,secure=origin.startsWith('https://');
if(!secure&&!['127.0.0.1','localhost'].includes(new URL(origin).hostname))throw Error('HTTPS required outside loopback');
const dbFile=process.env.KADA_DB||'standalone/kada.local';const sql=new DatabaseSync(dbFile);sql.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
sql.exec('CREATE TABLE IF NOT EXISTS local_migrations(name TEXT PRIMARY KEY)');
for(const f of fs.readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())if(!sql.prepare('SELECT 1 FROM local_migrations WHERE name=?').get(f)){sql.exec('BEGIN');try{sql.exec(fs.readFileSync('drizzle/'+f,'utf8'));sql.prepare('INSERT INTO local_migrations VALUES(?)').run(f);sql.exec('COMMIT')}catch(e){sql.exec('ROLLBACK');throw e}}
const auth=createAuth(sql);
const run=(q,...v)=>sql.prepare(q).run(...v),get=(q,...v)=>sql.prepare(q).get(...v),all=(q,...v)=>sql.prepare(q).all(...v);
const DB={prepare(q){let v=[];return {bind(...args){v=args;return this},async first(){return get(q,...v)||null},async all(){return {results:all(q,...v)}},async run(){return {meta:{changes:Number(run(q,...v).changes)}}}}},async batch(stmts){sql.exec('BEGIN');try{let r=[];for(let s of stmts)r.push(await s.run());sql.exec('COMMIT');return r}catch(e){sql.exec('ROLLBACK');throw e}}};
const cookie=(token,max=43200)=>'kada_session='+token+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+max+(secure?'; Secure':'');
const json=(d,status=200,headers={})=>Response.json(d,{status,headers:{'Cache-Control':'no-store',...headers}});
function audit(p,action,detail){run('INSERT INTO shop_audit VALUES(?,?,?,?,?,?,?)',uid(),p.shop.id,p.user,p.name,action,detail,new Date().toISOString())}
async function routes(req,ip){const pth=new URL(req.url).pathname,method=req.method,token=req.headers.get('cookie')?.match(/(?:^|;\s*)kada_session=([^;]*)/)?.[1];if(!['GET','HEAD'].includes(method)&&req.headers.get('origin')!==origin)return json({error:'Invalid origin'},403);
 if(pth==='/api/auth/login'&&method==='POST'){let r=await auth.login(await req.json(),ip);if(r?.limited)return json({error:'Too many attempts. Try again in 15 minutes.'},429);if(!r)return json({error:'Invalid credentials'},401);return json({role:r.role},200,{'Set-Cookie':cookie(r.token)})}
 if(pth==='/api/auth/logout'&&method==='POST'){auth.logout(token);return json({ok:true},200,{'Set-Cookie':cookie('',0)})}
 let p=auth.session(token);
 if(pth==='/api/auth/session')return p?json({role:p.role,shopCode:p.shopCode,name:p.name}):json({error:'Sign in'},401);
 if(!p)return json({error:'Sign in'},401);
 if(pth==='/api/team'){
  if(p.role!=='owner')return json({error:'Owner permission required'},403);
  if(method==='GET')return json({staff:auth.members(p).map(r=>({...r,email:r.username})),audit:all('SELECT actor_name,action,detail,created_at FROM shop_audit WHERE shop_id=? ORDER BY created_at DESC LIMIT 40',p.shop.id)});
  const body=await req.json();if(method==='POST'){await auth.addMember(p,body);audit(p,'staff_update','Created '+body.role+' '+body.name)}else if(method==='PATCH'){if(body.password)await auth.resetPassword(p,body.id,body.password);else auth.toggleMember(p,body.id,body.active);audit(p,'staff_update','Updated staff access')}else return json({error:'Not found'},404);return json({ok:true});
 }
 if(pth.startsWith('/api/manager/')){
  if(p.role!=='manager')return json({error:'Manager permission required'},403);
  const data=JSON.parse(p.shop.data||'null');if(!data)return json({error:'Owner must set up shop'},400);
  if(method!=='POST')return json({error:'Not found'},404);
  const v=await req.json();if(pth==='/api/manager/stock'){let product=data.products.find(x=>x.id===v.id);if(!product||!Number.isFinite(v.qty)||v.qty<=0||v.qty>1000000)return json({error:'Invalid stock quantity'},400);product.stock=Math.round((product.stock+v.qty)*1000)/1000;}
  else if(pth==='/api/manager/expense'){if(typeof v.note!=='string'||!v.note.trim()||v.note.length>200||!Number.isFinite(v.amount)||v.amount<=0||v.amount>1e9)return json({error:'Invalid expense'},400);data.expenses.unshift({id:uid(),note:v.note.trim(),amount:round(v.amount),date:new Date().toISOString(),actor:p.user});}
  else return json({error:'Not found'},404);
  if(JSON.stringify(data).length>900000)return json({error:'Workspace storage limit reached'},413);let r=run('UPDATE shops SET data=?,revision=revision+1 WHERE id=? AND revision=?',JSON.stringify(data),p.shop.id,p.shop.revision);if(!r.changes)return json({error:'Records changed. Refresh and try again.'},409);audit(p,'workspace_update',pth.endsWith('stock')?'Manager received stock':'Manager recorded expense');return json({ok:true});
 }
 return api(req,{DB},p);
}
if(process.argv[2]==='init'){let chunks=[];for await(const c of process.stdin)chunks.push(c);const v=JSON.parse(Buffer.concat(chunks).toString());const r=await auth.createShop(v);let d=seed();d.demo=false;d.products=[];d.shop={name:v.name,phone:'',address:''};run('UPDATE shops SET data=? WHERE id=?',JSON.stringify(d),r.shopId);console.log('Shop created: '+r.code);process.exit(0)}
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.webmanifest':'application/manifest+json'};
const server=http.createServer(async(req,res)=>{try{const url=new URL(req.url,origin);let r;
 if(url.pathname.startsWith('/api/')){const chunks=[];let n=0;for await(const c of req){n+=c.length;if(n>1000000){res.writeHead(413);res.end();return}chunks.push(c)}const headers=new Headers(req.headers);headers.delete('oai-authenticated-user-id');headers.delete('oai-authenticated-user-email');r=await routes(new Request(url,{method:req.method,headers,body:['GET','HEAD'].includes(req.method)?undefined:Buffer.concat(chunks)}),req.socket.remoteAddress);}
 else if(url.pathname==='/workspace'&&!auth.session(req.headers.cookie?.match(/(?:^|;\s*)kada_session=([^;]*)/)?.[1])){r=new Response(null,{status:302,headers:{Location:'/'}})}
 else{let file=url.pathname==='/'?'standalone/login.html':url.pathname==='/workspace'?'web/index.html':url.pathname==='/login.js'?'standalone/login.js':'web'+url.pathname;if(!/^((web|standalone)\/)[A-Za-z0-9_./-]+$/.test(file)||file.includes('..')||!fs.existsSync(file)||!fs.statSync(file).isFile())r=new Response('Not found',{status:404});else r=new Response(fs.readFileSync(file),{headers:{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'}})}
 res.writeHead(r.status,{...Object.fromEntries(r.headers),'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; form-action 'self'; base-uri 'none'"});res.end(Buffer.from(await r.arrayBuffer()));}catch(e){console.error('Standalone request failed:',e.code||e.name);res.writeHead(400,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({error:'Unable to complete request. Check values or account already exists.'}))}});
server.listen(Number(process.env.PORT||new URL(origin).port||4174),secure?'0.0.0.0':'127.0.0.1',()=>console.log('KADA independent server: '+origin));
