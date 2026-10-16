import {env} from 'cloudflare:workers';import {CloudQueue,bearer,identities,body,handle,json,noContent} from '@/lib/queue';
export const dynamic='force-dynamic';
export const OPTIONS=noContent;
export function GET(request:Request){return handle(async()=>{if(!env.DB)throw new Error('D1 binding missing');return json(await new CloudQueue(env.DB).get(bearer(request),identities(request)));});}
export function POST(request:Request){return handle(async()=>{if(!env.DB)throw new Error('D1 binding missing');const input=await body(request);return json(await new CloudQueue(env.DB).apply(bearer(request),input.operations,identities(request)));});}
