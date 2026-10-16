import {env} from 'cloudflare:workers';import {CloudQueue,body,handle,json,noContent} from '@/lib/queue';
export const dynamic='force-dynamic';export const OPTIONS=noContent;
export function POST(request:Request){return handle(async()=>{if(!env.DB)throw new Error('D1 binding missing');const input=request.body?await body(request):{};return json(await new CloudQueue(env.DB).create(input.name),201);});}
