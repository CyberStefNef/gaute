import http from 'node:http';
import {createReadStream} from 'node:fs';
import {stat,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {fileURLToPath} from 'node:url';

const release=JSON.parse(await readFile(new URL('../hosting/lib/android-release.json',import.meta.url),'utf8'));
const filename=release.filename;
const file=fileURLToPath(new URL('../artifacts/'+filename,import.meta.url));
const expected=release.sha256;
const hash=createHash('sha256');
for await(const chunk of createReadStream(file))hash.update(chunk);
if(hash.digest('hex')!==expected)throw Error('APK checksum mismatch');
const {size}=await stat(file);
http.createServer(async(req,res)=>{
 if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{Allow:'GET, HEAD'}).end();return;}
 if(!['/','/'+filename].includes(new URL(req.url,'http://localhost').pathname)){res.writeHead(404).end();return;}
 const headers={'Content-Type':'application/vnd.android.package-archive','Content-Disposition':`attachment; filename="${filename}"`,'Accept-Ranges':'bytes','Cache-Control':'public, max-age=3600','X-Content-Type-Options':'nosniff','X-APK-SHA256':expected};
 let start=0,end=size-1,status=200;
 if(req.headers.range){
  const match=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
  if(!match||(!match[1]&&!match[2])){res.writeHead(416,{'Content-Range':`bytes */${size}`}).end();return;}
  if(match[1]){start=Number(match[1]);if(match[2])end=Math.min(Number(match[2]),size-1);}
  else start=Math.max(0,size-Number(match[2]));
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end||start>=size){res.writeHead(416,{'Content-Range':`bytes */${size}`}).end();return;}
  status=206;headers['Content-Range']=`bytes ${start}-${end}/${size}`;
 }
 res.writeHead(status,{...headers,'Content-Length':end-start+1});
 if(req.method==='HEAD'){res.end();return;}
 try{await pipeline(createReadStream(file,{start,end}),res);console.log(new Date().toISOString(),status,'APK download completed',end-start+1);}
 catch(error){console.error('Download interrupted:',error.code||error.message);res.destroy();}
}).listen(4785,'127.0.0.1',()=>console.log('Verified APK download listening on 127.0.0.1:4785'));
