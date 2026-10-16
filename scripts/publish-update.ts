import { execFileSync } from 'node:child_process';
import { readFileSync,writeFileSync,mkdirSync,copyFileSync,renameSync,existsSync } from 'node:fs';
import { createHash,randomUUID,sign } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
execFileSync('npx',['expo','export','--platform','android','--output-dir','dist-update'],{stdio:'inherit',env:{...process.env,CI:'1',NODE_ENV:'production'}});
const expoClient=JSON.parse(execFileSync('npx',['expo','config','--type','public','--json'],{encoding:'utf8',env:{...process.env,NODE_ENV:'production'}}));
const metadata=JSON.parse(readFileSync('dist-update/metadata.json','utf8'));
const platform=metadata.fileMetadata.android;
mkdirSync('updates/assets',{recursive:true});
const origin='https://gaute.beer';
function asset(p:string,ext?:string,launch=false){
  const bytes=readFileSync(path.join('dist-update',p));const hash=createHash('sha256').update(bytes).digest('base64url');
  const key=launch?hash:path.basename(p).replace(/\.[^.]+$/,'');
  const suffix=launch?(p.endsWith('.hbc')?'.hbc':'.js'):(ext?'.'+ext:path.extname(p));
  const name=hash+suffix;copyFileSync(path.join('dist-update',p),path.join('updates/assets',name));
  return {key,hash,contentType:launch?'application/javascript':ext==='png'?'image/png':ext==='ttf'?'font/ttf':'application/octet-stream',...(launch?{}:{fileExtension:suffix}),url:origin+'/assets/'+name};
}
const runtimeVersion=expoClient.runtimeVersion;
if(typeof runtimeVersion!=='string'||!/^[-a-zA-Z0-9_.]+$/.test(runtimeVersion))throw new Error('A concrete runtime version is required');
const manifest=JSON.stringify({id:randomUUID(),createdAt:new Date().toISOString(),runtimeVersion,launchAsset:asset(platform.bundle,undefined,true),assets:platform.assets.map((a:{path:string;ext:string})=>asset(a.path,a.ext)),metadata:{channel:'personal'},extra:{expoClient}});
const key=readFileSync(process.env.PILS_UPDATE_KEY||path.join(os.homedir(),'.local/share/pils-oslo/signing/update-key.pem'));
const signature=sign('RSA-SHA256',Buffer.from(manifest),key).toString('base64');
mkdirSync('updates/runtimes',{recursive:true});
if(existsSync('updates/current.json')){const previous=JSON.parse(readFileSync('updates/current.json','utf8'));const previousRuntime=JSON.parse(previous.manifest).runtimeVersion;if(typeof previousRuntime==='string'&&/^[-a-zA-Z0-9_.]+$/.test(previousRuntime))writeFileSync('updates/runtimes/'+previousRuntime+'.json',JSON.stringify(previous));}
const payload=JSON.stringify({manifest,signature});
writeFileSync('updates/runtimes/'+runtimeVersion+'.tmp',payload);renameSync('updates/runtimes/'+runtimeVersion+'.tmp','updates/runtimes/'+runtimeVersion+'.json');
writeFileSync('updates/current.tmp',payload);renameSync('updates/current.tmp','updates/current.json');
console.log('Signed OTA published:',JSON.parse(manifest).id);

if(process.env.GAUTE_UPDATE_DEPLOY){
 const host=process.env.GAUTE_UPDATE_DEPLOY;
 if(!/^[a-zA-Z0-9_.-]+$/.test(host))throw new Error('Use an SSH host alias for GAUTE_UPDATE_DEPLOY');
 // Referenced assets arrive before either atomic manifest replacement.
 const published=JSON.parse(manifest);
 const referenced=[...new Set<string>([published.launchAsset,...published.assets].map(a=>path.basename(new URL(a.url).pathname)))];
 execFileSync('rsync',['-a',...referenced.map(name=>path.join('updates/assets',name)),host+':/var/lib/gaute/updates/assets/'],{stdio:'inherit'});
 execFileSync('rsync',['-a','updates/runtimes/'+runtimeVersion+'.json',host+':/var/lib/gaute/updates/runtimes/'],{stdio:'inherit'});
 execFileSync('rsync',['-a','updates/current.json',host+':/var/lib/gaute/updates/current.json'],{stdio:'inherit'});
 console.log('Signed update deployed to gaute.beer');
}
