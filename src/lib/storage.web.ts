// Browser preview adapter; Android uses the SQLite implementation beside this file.
export async function readState<T>(key:string):Promise<T|null>{const s=localStorage.getItem('pils:'+key);return s?JSON.parse(s):null;}
export async function writeState(key:string,value:unknown){localStorage.setItem('pils:'+key,JSON.stringify(value));}
