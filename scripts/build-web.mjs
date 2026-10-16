import {spawnSync} from 'node:child_process';
import {cp,readdir,rm,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
const result=spawnSync('npx',['expo','export','--platform','web','--output-dir','web-build'],{cwd:root,stdio:'inherit',env:{...process.env,CI:'1',NODE_ENV:'production'}});
if(result.error)throw result.error;
if(result.status!==0)process.exit(result.status??1);
const source=path.join(root,'web-build'),publicDirectory=path.join(root,'hosting/public');
const index=path.join(source,'index.html');
await writeFile(index,(await readFile(index,'utf8')).replace('</head>','<meta name="referrer" content="no-referrer"></head>'));
for(const name of ['_expo','assets','index.html','favicon.ico'])await rm(path.join(publicDirectory,name),{recursive:true,force:true});
for(const entry of await readdir(source))await cp(path.join(source,entry),path.join(publicDirectory,entry),{recursive:true});
console.log('Full Expo web app staged for public hosting');
