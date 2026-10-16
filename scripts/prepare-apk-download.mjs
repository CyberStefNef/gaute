import {readFile,mkdir,writeFile,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';

const release=JSON.parse(await readFile(new URL('../hosting/lib/android-release.json',import.meta.url),'utf8'));
const apk=await readFile(new URL('../artifacts/'+release.filename,import.meta.url));
if(apk.length!==release.bytes||createHash('sha256').update(apk).digest('hex')!==release.sha256)throw Error('Signed APK does not match the pinned public release');
const directory=new URL('../hosting/public'+release.directory+'/',import.meta.url);
// Only the current release parts belong in each immutable hosting build.
await rm(new URL('../hosting/public/android/',import.meta.url),{recursive:true,force:true});
await mkdir(directory,{recursive:true});
let count=0;
for(let offset=0;offset<apk.length;offset+=release.partBytes){
 await writeFile(new URL('part-'+count+'.bin',directory),apk.subarray(offset,offset+release.partBytes));
 count++;
}
console.log(`Prepared ${count} public APK assets (${apk.length} bytes, SHA256 ${release.sha256})`);
