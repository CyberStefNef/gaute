import {spawn,execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readFile,writeFile,rename} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import process from 'node:process';
import http from 'node:http';

const root=fileURLToPath(new URL('../',import.meta.url));
const release=JSON.parse(await readFile(path.join(root,'hosting/lib/android-release.json'),'utf8'));
const apk=path.join(root,'artifacts',release.filename);
const receipt=path.join(root,'artifacts/taildrop-receipt.json');
const expectedHash=release.sha256;
const phoneId='ngL9LZnBSx11CNTRL';
const deadline=Date.now()+60*60*1000;
const hash=createHash('sha256');let bytes=0;
for await(const chunk of createReadStream(apk)){hash.update(chunk);bytes+=chunk.length;}
if(hash.digest('hex')!==expectedHash)throw Error('APK changed; refusing to send an unverified build.');
let record={};try{record=JSON.parse(await readFile(receipt,'utf8'));}catch{}
record={...record,version:release.version,runtime:'gautesbeercorner-native-2',file:path.basename(apk),bytes,sha256:expectedHash,delivered:false,queuedUntil:new Date(deadline).toISOString(),transferAttempts:0};
async function save(status,error){record={...record,status,lastCheckAt:new Date().toISOString(),error};await writeFile(receipt+'.tmp',JSON.stringify(record,null,2));await rename(receipt+'.tmp',receipt);}
function receiverResponds(origin){return new Promise(resolve=>{
 // PeerAPI uses port 1 on Android, which the web Fetch API forbids.
 const timer=setTimeout(()=>request.destroy(Error('PeerAPI connection timed out')),3000);
 const request=http.get(new URL(origin+'/'),{agent:false},response=>{clearTimeout(timer);response.destroy();resolve(true);});
 request.on('error',()=>{clearTimeout(timer);resolve(false);});
});}
async function transfer(ip){return new Promise((resolve,reject)=>{
 const child=spawn('tailscale',['file','cp','--verbose','--update-interval=0',apk,ip+':'],{stdio:'inherit',timeout:15*60*1000});
 child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}));
});}
while(Date.now()<deadline){
 try{
  const status=JSON.parse(execFileSync('tailscale',['status','--json'],{encoding:'utf8',timeout:10000}));
  const phone=Object.values(status.Peer||{}).find(p=>p.ID===phoneId);
  if(!phone||phone.UserID!==status.Self.UserID)throw Error('The original phone is unavailable or ownership changed.');
  record.target='Pixel 10';record.targetIp=phone.TailscaleIPs.find(ip=>!ip.includes(':'));
  let reachable=false;
  for(const origin of phone.PeerAPIURL||[]){
   if(await receiverResponds(origin)){reachable=true;break;}
  }
  if(!reachable)throw Error('Phone is connected, but its Taildrop receiver is not responding.');
  record.transferAttempts++;await save('sending');
  console.log(new Date().toISOString(),'Receiver responding; sending verified APK.');
  const result=await transfer(record.targetIp);
  record.cliExitCode=result.code;
  if(result.code!==0)throw Error('Taildrop did not complete: '+(result.signal||result.code));
  record.delivered=true;record.sentAt=new Date().toISOString();await save('delivered');
  console.log(new Date().toISOString(),'APK delivered successfully to Pixel 10.');
  process.exit(0);
 }catch(error){await save('waiting_for_receiver',error.message);console.log(new Date().toISOString(),error.message);}
 await new Promise(resolve=>setTimeout(resolve,30000));
}
await save('receiver_unavailable','One-hour retry window ended without delivery.');
process.exitCode=1;
