import release from './android-release.json';

// Static assets have a per-file size limit. Stream bounded release parts as one
// ordinary APK download, without holding the complete file in Worker memory.
export async function downloadApk(request: Request, assets?: Fetcher): Promise<Response> {
  if (!assets) return new Response('Download unavailable', {status:503});
  if (!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405,headers:{Allow:'GET, HEAD'}});
  let start=0,end=release.bytes-1,status=200;
  const range=request.headers.get('range');
  if(range){
    const match=/^bytes=(\d*)-(\d*)$/.exec(range);
    if(!match||(!match[1]&&!match[2]))return invalidRange();
    if(match[1]){start=Number(match[1]);if(match[2])end=Math.min(Number(match[2]),end);}
    else start=Math.max(0,release.bytes-Number(match[2]));
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end||start>=release.bytes)return invalidRange();
    status=206;
  }
  const headers:Record<string,string>={
    'Content-Type':'application/vnd.android.package-archive',
    'Content-Disposition':`attachment; filename="${release.filename}"`,
    'Content-Length':String(end-start+1),
    'Accept-Ranges':'bytes',
    'Cache-Control':'public, max-age=3600',
    'X-Content-Type-Options':'nosniff',
    'X-APK-SHA256':release.sha256,
  };
  if(status===206)headers['Content-Range']=`bytes ${start}-${end}/${release.bytes}`;
  if(request.method==='HEAD')return new Response(null,{status,headers});
  async function* chunks(){
    for(let index=Math.floor(start/release.partBytes);index<=Math.floor(end/release.partBytes);index++){
      const offset=index*release.partBytes;
      const partSize=Math.min(release.partBytes,release.bytes-offset);
      const localStart=Math.max(0,start-offset),localEnd=Math.min(partSize-1,end-offset);
      const partial=localStart!==0||localEnd!==partSize-1;
      const response=await assets!.fetch(new Request(new URL(`${release.directory}/part-${index}.bin`,request.url),{
        headers:partial?{Range:`bytes=${localStart}-${localEnd}`}:{},
      }));
      if((response.status!==200&&!(partial&&response.status===206))||!response.body)throw Error('Release asset unavailable');
      const reader=response.body.getReader();
      let position=response.status===206?localStart:0,emitted=0;
      try{
        while(true){
          const next=await reader.read();
          if(next.done)break;
          // Some asset bindings return 200 despite Range. Slice incrementally
          // so resume still works without buffering an entire part.
          const from=Math.max(0,localStart-position);
          const to=Math.min(next.value.byteLength,localEnd+1-position);
          position+=next.value.byteLength;
          if(to>from){const bytes=next.value.subarray(from,to);emitted+=bytes.byteLength;yield bytes;}
          if(position>localEnd)break;
        }
        if(emitted!==localEnd-localStart+1)throw Error('Incomplete release asset');
      } finally {await reader.cancel();reader.releaseLock();}
    }
  }
  const iterator=chunks();
  // Resolve the first asset before sending successful download headers.
  let first:IteratorResult<Uint8Array>;
  try{first=await iterator.next();}catch{return new Response('Download unavailable',{status:503});}
  let pending:IteratorResult<Uint8Array>|undefined=first;
  const body=new ReadableStream<Uint8Array>({
    async pull(controller){
      try{
        const next=pending??await iterator.next();pending=undefined;
        if(next.done)controller.close();else controller.enqueue(next.value);
      }catch(error){controller.error(error);}
    },
    async cancel(){await iterator.return(undefined);},
  },{highWaterMark:0});
  return new Response(body,{status,headers});
}

function invalidRange(){return new Response(null,{status:416,headers:{'Content-Range':`bytes */${release.bytes}`}});}
