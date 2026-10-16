import * as SQLite from 'expo-sqlite';
let opened:Promise<SQLite.SQLiteDatabase>|undefined;
async function database(){if(!opened)opened=(async()=>{const db=await SQLite.openDatabaseAsync('pils-oslo.sqlite');await db.execAsync('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL);');return db;})();return opened;}
export async function readState<T>(key:string):Promise<T|null>{const db=await database();const r=await db.getFirstAsync<{value:string}>('SELECT value FROM state WHERE key=?',key);return r?JSON.parse(r.value):null;}
export async function writeState(key:string,value:unknown){const db=await database();await db.runAsync('INSERT OR REPLACE INTO state(key,value) VALUES(?,?)',key,JSON.stringify(value));}
