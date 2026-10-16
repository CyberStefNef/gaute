import {env} from 'cloudflare:workers';import {CloudQueue,bearer,identities,body,handle,json,noContent} from '@/lib/queue';
export const dynamic='force-dynamic';export const OPTIONS=noContent;
export function POST(request:Request){return handle(async()=>{if(!env.DB)throw new Error('D1 binding missing');const input=await body(request,65536);return json(await new CloudQueue(env.DB).presence(bearer(request),input,identities(request)));});}
