import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
const source=process.env.KADA_DB||'standalone/kada.local';
if(!fs.existsSync(source))throw Error('No database found. Create your shop first.');
fs.mkdirSync('backups',{recursive:true,mode:0o700});
const dest=path.resolve('backups','kada-'+new Date().toISOString().replace(/[:.]/g,'-')+'.db');
const db=new DatabaseSync(source,{readOnly:true});
try{db.prepare('VACUUM INTO ?').run(dest)}finally{db.close()}
console.log('Database backup created:',dest);
