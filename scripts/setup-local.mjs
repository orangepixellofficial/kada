import readline from 'node:readline/promises';
import {emitKeypressEvents} from 'node:readline';
import {spawnSync} from 'node:child_process';
import {stdin,stdout} from 'node:process';
import {validCode,validUser,validPassword,normalize} from '../standalone/auth.mjs';
if(Number(process.versions.node.split('.')[0])<24)throw Error('Install Node.js 24 or later.');
if(!stdin.isTTY||!stdout.isTTY)throw Error('Run setup interactively in a terminal.');
const rl=readline.createInterface({input:stdin,output:stdout});
let code,name,username;
try{
 code=normalize(await rl.question('Shop code (e.g. my-kada): '));
 name=(await rl.question('Shop name: ')).trim();
 username=normalize(await rl.question('Owner username: '));
}finally{rl.close()}
if(!validCode(code)||!validUser(username)||!name||name.length>100)throw Error('Invalid shop code, shop name or username. Use 3–32 lowercase letters/numbers/hyphens for shop code and 3–40 letters/numbers/dot/underscore/hyphen for username.');
function secret(prompt){return new Promise((resolve,reject)=>{let value='';stdout.write(prompt);emitKeypressEvents(stdin);stdin.setRawMode(true);stdin.resume();const done=(e)=>{stdin.removeListener('keypress',key);stdin.setRawMode(false);stdin.pause();stdout.write('\n');if(e)reject(e);else resolve(value)};const key=(str,k={})=>{if(k.ctrl&&k.name==='c')return done(Error('Cancelled'));if(k.name==='return'||k.name==='enter')return done();if(k.name==='backspace'){if(value){value=value.slice(0,-1);stdout.write('\b \b')}return}if(str&&!k.ctrl&&!k.meta&&str>=' '&&value.length<128){value+=str;stdout.write('*'.repeat(str.length))}};stdin.on('keypress',key)})}
let password=await secret('Owner password (10–128 characters): ');
if(!validPassword(password))throw Error('Password must contain 10–128 characters.');
let confirm=await secret('Confirm password: ');if(password!==confirm)throw Error('Passwords do not match.');
let r=spawnSync(process.execPath,['standalone/server.mjs','init'],{input:JSON.stringify({code,name,username,password}),encoding:'utf8',env:process.env});
password=confirm='';
if(r.status!==0){console.error('Setup failed. The shop code may already exist or the values may be invalid.');process.exitCode=1}else{console.log('Owner created. Shop code:',code);console.log('Start with npm start, then open http://127.0.0.1:4174');}
