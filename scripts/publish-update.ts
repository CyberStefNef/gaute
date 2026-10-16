import { execFileSync } from 'node:child_process';
import { readFileSync,writeFileSync,mkdirSync,copyFileSync,renameSync } from 'node:fs';
import { createHash,randomUUID,sign } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
execFileSync('npx',['expo','export','--platform','android','--output-dir','dist-update'],{stdio:'inherit',env:{...process.env,CI:'1',NODE_ENV:'production'}});
const expoClient=JSON.parse(execFileSync('npx',['expo','config','--type','public','--json'],{encoding:'utf8',env:{...process.env,NODE_ENV:'production'}}));
const metadata=JSON.parse(readFileSync('dist-update/metadata.json','utf8'));
const platform=metadata.fileMetadata.android;
mkdirSync('updates/assets',{recursive:true});
const origin='https://stef-laptop.tail2c84a9.ts.net:8443';
function asset(p:string,ext?:string,launch=false){
  const bytes=readFileSync(path.join('dist-update',p));const hash=createHash('sha256').update(bytes).digest('base64url');
  const key=launch?hash:path.basename(p).replace(/\.[^.]+$/,'');
  const suffix=launch?(p.endsWith('.hbc')?'.hbc':'.js'):(ext?'.'+ext:path.extname(p));
  const name=hash+suffix;copyFileSync(path.join('dist-update',p),path.join('updates/assets',name));
  return {key,hash,contentType:launch?'application/javascript':ext==='png'?'image/png':ext==='ttf'?'font/ttf':'application/octet-stream',...(launch?{}:{fileExtension:suffix}),url:origin+'/assets/'+name};
}
const manifest=JSON.stringify({id:randomUUID(),createdAt:new Date().toISOString(),runtimeVersion:'gautesbeercorner-native-1',launchAsset:asset(platform.bundle,undefined,true),assets:platform.assets.map((a:{path:string;ext:string})=>asset(a.path,a.ext)),metadata:{channel:'personal'},extra:{expoClient}});
const key=readFileSync(process.env.PILS_UPDATE_KEY||path.join(os.homedir(),'.local/share/pils-oslo/signing/update-key.pem'));
const signature=sign('RSA-SHA256',Buffer.from(manifest),key).toString('base64');
writeFileSync('updates/current.tmp',JSON.stringify({manifest,signature}));renameSync('updates/current.tmp','updates/current.json');
console.log('Signed OTA published:',JSON.parse(manifest).id);
