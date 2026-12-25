import {promisify} from 'node:util';
import {randomBytes,scrypt,timingSafeEqual,createHash,randomUUID} from 'node:crypto';
const derive=promisify(scrypt);
const digest=s=>createHash('sha256').update(s).digest('hex');
const ms=()=>Date.now();
const options={N:32768,r:8,p:1,maxmem:64*1024*1024};
const roles=['owner','manager','staff'];
export const normalize=s=>String(s||'').trim().toLowerCase();
export function validCode(s){return /^[a-z0-9][a-z0-9-]{2,31}$/.test(s)}
export function validUser(s){return /^[a-z0-9][a-z0-9_.-]{2,39}$/.test(s)}
export function validPassword(s){return typeof s==='string'&&s.length>=10&&s.length<=128}
export async function hashPassword(password){
 if(!validPassword(password))throw Error('Use a password of 10–128 characters.');
 const salt=randomBytes(16).toString('hex');
 const key=await derive(password,salt,64,options);
 return 'scrypt$'+salt+'$'+key.toString('hex');
}
export async function verifyPassword(password,stored){
 if(typeof password!=='string'||password.length>128)return false;
 const [,salt,hex]=String(stored).split('$');
 if(!salt||!hex||!/^[a-f0-9]{128}$/.test(hex))return false;
 const key=await derive(password,salt,64,options);
 return timingSafeEqual(key,Buffer.from(hex,'hex'));
}
export function setupAuth(sql){
 sql.exec(`CREATE TABLE IF NOT EXISTS kada_local_shops(code TEXT PRIMARY KEY, shop_id TEXT UNIQUE NOT NULL REFERENCES shops(id));
 CREATE TABLE IF NOT EXISTS kada_local_accounts(id TEXT PRIMARY KEY,shop_id TEXT NOT NULL REFERENCES shops(id),username TEXT NOT NULL,name TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('owner','manager','staff')),password_hash TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,UNIQUE(shop_id,username));
 CREATE TABLE IF NOT EXISTS kada_local_sessions(token_hash TEXT PRIMARY KEY,account_id TEXT NOT NULL REFERENCES kada_local_accounts(id),expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS kada_local_attempts(key TEXT PRIMARY KEY,attempts INTEGER NOT NULL,expires INTEGER NOT NULL);`);
}
export function createAuth(sql,{now=ms}={}){
 setupAuth(sql);
 const get=(q,...a)=>sql.prepare(q).get(...a)||null;
 const run=(q,...a)=>sql.prepare(q).run(...a);
 const all=(q,...a)=>sql.prepare(q).all(...a);
 const dummy='scrypt$00000000000000000000000000000000$'+'0'.repeat(128);
 function accountFor(code,user){return get('SELECT a.* FROM kada_local_accounts a JOIN kada_local_shops s ON s.shop_id=a.shop_id WHERE s.code=? AND a.username=?',normalize(code),normalize(user))}
 async function createShop({code,name,username,password}){
  code=normalize(code);username=normalize(username);name=String(name||'').trim();
  if(!validCode(code)||!validUser(username)||!name||name.length>100)throw Error('Invalid shop code, name or username.');
  const hash=await hashPassword(password),id=randomUUID(),owner=randomUUID(),date=new Date(now()).toISOString();
  sql.exec('BEGIN');try{run('INSERT INTO shops(id,owner_id,data,revision,created_at) VALUES(?,?,NULL,0,?)',id,owner,date);run('INSERT INTO kada_local_shops VALUES(?,?)',code,id);run('INSERT INTO kada_local_accounts VALUES(?,?,?,?,?,?,1,?)',owner,id,username,name,'owner',hash,date);sql.exec('COMMIT')}catch(e){sql.exec('ROLLBACK');throw e}return {shopId:id,ownerId:owner,code};
 }
 async function login({code,username,password},ip='local'){
  code=normalize(code);username=normalize(username);
  if(!validCode(code)||!validUser(username)||typeof password!=='string'||password.length>128)return null;
  const key=digest(code+'\\0'+username),network=digest('network\\0'+ip);
  for(const k of [key,network]){const row=get('SELECT * FROM kada_local_attempts WHERE key=?',k);if(row&&row.expires>now()&&row.attempts>=(k===network?60:5))return {limited:true};}
  const account=accountFor(code,username);
  const match=await verifyPassword(password,account?.password_hash||dummy);
  if(!match||!account?.active){
   for(const k of [key,network])run('INSERT INTO kada_local_attempts VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN expires<=? THEN 1 ELSE attempts+1 END,expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END',k,now()+15*60*1000,now(),now());
   return null;
  }
  run('DELETE FROM kada_local_attempts WHERE key=?',key);
  run('DELETE FROM kada_local_sessions WHERE expires<=?',now());
  const token=randomBytes(32).toString('base64url');run('INSERT INTO kada_local_sessions VALUES(?,?,?)',digest(token),account.id,now()+12*60*60*1000);return {token,role:account.role};
 }
 function session(token){
  if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))return null;
  const a=get('SELECT a.*,s.code FROM kada_local_sessions k JOIN kada_local_accounts a ON a.id=k.account_id JOIN kada_local_shops s ON s.shop_id=a.shop_id WHERE k.token_hash=? AND k.expires>? AND a.active=1',digest(token),now());
  if(!a)return null;const shop=get('SELECT * FROM shops WHERE id=?',a.shop_id);if(!shop)return null;
  return {user:a.id,email:'',name:a.name,role:a.role,shop,shopName:a.code,platformAdmin:false,authMode:'standalone',username:a.username,shopCode:a.code};
 }
 function logout(token){if(token)run('DELETE FROM kada_local_sessions WHERE token_hash=?',digest(token))}
 function members(person){if(person.role!=='owner')throw Error('Owner permission required.');return all('SELECT id,username,name,role,active,created_at,EXISTS(SELECT 1 FROM kada_local_sessions s WHERE s.account_id=a.id AND s.expires>?) AS connected FROM kada_local_accounts a WHERE shop_id=? AND role<>\'owner\' ORDER BY created_at DESC',now(),person.shop.id)}
 async function addMember(person,{username,name,role,password}){
  if(person.role!=='owner')throw Error('Owner permission required.');
  username=normalize(username);name=String(name||'').trim();
  if(!validUser(username)||!name||name.length>80||!['manager','staff'].includes(role))throw Error('Invalid staff name, username or role.');
  const hash=await hashPassword(password),id=randomUUID();run('INSERT INTO kada_local_accounts VALUES(?,?,?,?,?,?,1,?)',id,person.shop.id,username,name,role,hash,new Date(now()).toISOString());return id;
 }
 function toggleMember(person,id,active){
  if(person.role!=='owner'||typeof active!=='boolean')throw Error('Owner permission required.');
  const a=get('SELECT * FROM kada_local_accounts WHERE id=? AND shop_id=? AND role<>\'owner\'',id,person.shop.id);if(!a)throw Error('Staff account not found.');
  run('UPDATE kada_local_accounts SET active=? WHERE id=?',active?1:0,id);if(!active)run('DELETE FROM kada_local_sessions WHERE account_id=?',id);
 }
 async function resetPassword(person,id,password){
  if(person.role!=='owner')throw Error('Owner permission required.');
  const a=get('SELECT id FROM kada_local_accounts WHERE id=? AND shop_id=? AND role<>\'owner\'',id,person.shop.id);if(!a)throw Error('Staff account not found.');
  const hash=await hashPassword(password);run('UPDATE kada_local_accounts SET password_hash=? WHERE id=?',hash,id);run('DELETE FROM kada_local_sessions WHERE account_id=?',id);
 }
 return {createShop,login,session,logout,members,addMember,toggleMember,resetPassword};
}
