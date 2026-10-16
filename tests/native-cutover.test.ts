import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {removeRetiredLinks}=createRequire(import.meta.url)('../scripts/with-gaute-cutover.cjs');
test('prebuild cutover removes merged retired links while preserving Gaute, HTTPS and launcher filters idempotently',()=>{
 const launcher={action:[{$:{'android:name':'android.intent.action.MAIN'}}]},current={data:[{$:{'android:scheme':'gaute'}}]},https={data:[{$:{'android:scheme':'https','android:host':'gaute.beer','android:pathPrefix':'/join'}}]};
 const activity={'intent-filter':[launcher,{data:[{$:{'android:scheme':'gautesbeercorner'}}]},current,{data:[{$:{'android:scheme':'https','android:host':'gautesbeercorner.stef-mue02.chatgpt.site'}}]},https]};
 const manifest={manifest:{application:[{activity:[activity]}]}};
 removeRetiredLinks(manifest);assert.deepEqual(activity['intent-filter'],[launcher,current,https]);const first=structuredClone(manifest);removeRetiredLinks(manifest);assert.deepEqual(manifest,first);
});
