import {backup} from 'node:sqlite';
import {writeFileSync} from 'node:fs';
import path from 'node:path';
import {db,catalogue,dataDir} from '../server/db';
async function main(){
const integrity=db.prepare('PRAGMA integrity_check').get();
if(integrity?.integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length)throw new Error('Database integrity check failed');
await backup(db,path.join(dataDir,'catalogue.sqlite'));
writeFileSync('src/data/catalogue.json',JSON.stringify(catalogue()));
console.log('Standalone SQLite snapshot and offline app catalogue saved.');

}
main().catch(e=>{console.error(e);process.exitCode=1;});
