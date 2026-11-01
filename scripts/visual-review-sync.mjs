export function reviewSyncScript() {
  return String.raw`
const pendingSaves=new Map(),revisions=new Map(Object.entries(saved).map(([k,v])=>[k,v.revision||0]));
const remoteEntries=new Map(Object.entries(saved));
const draftKey='gaute-review-drafts:'+D.reviewId;
let saveTimer,inFlight=false,saveError='',saveConflict=null,draftsAvailable=true;
const operationId=()=>crypto.randomUUID();
function keepDrafts(){if(!D.feedbackApi)return;try{localStorage.setItem(draftKey,JSON.stringify(Object.fromEntries(pendingSaves)))}catch{draftsAvailable=false}}
function syncStatus(){
  $('sync-panel').hidden=!D.feedbackApi;
  if(!D.feedbackApi)return;
  $('save-status').textContent=saveConflict?'This comment changed in another tab.':saveError||(pendingSaves.size?'Saving…':'All changes saved');
  $('retry-save').hidden=!saveError||!!saveConflict;
  $('save-conflict').hidden=!saveConflict;
  if(saveConflict){
    $('remote-note').textContent=saveConflict.entry?.note||'(No comment)';
    $('local-note').textContent=pendingSaves.get(saveConflict.key)?.note||'(No comment)';
  }
}
function queueReviewSave(c){
  if(!D.feedbackApi)return;
  const k=key(c),r=decision(c);
  pendingSaves.set(k,{id:c.id,imageSha256:c.sha256||null,decision:r.decision,note:r.note,expectedRevision:revisions.get(k)||0,operationId:operationId()});
  keepDrafts();clearTimeout(saveTimer);saveError='';syncStatus();
  saveTimer=setTimeout(flushReviewSaves,550);
}
async function flushReviewSaves(){
  if(!D.feedbackApi||inFlight||saveConflict)return;
  clearTimeout(saveTimer);inFlight=true;
  try{
    while(pendingSaves.size){
      const [k,value]=pendingSaves.entries().next().value;
      if(value.expectedRevision!==(revisions.get(k)||0)){saveConflict={key:k,entry:remoteEntries.get(k)||null};break;}
      const submitted={...value};keepDrafts();syncStatus();
      const response=await fetch(D.feedbackApi,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(submitted),signal:AbortSignal.timeout(15000)});
      const result=await response.json();
      if(response.status===409&&result.conflict){remoteEntries.set(k,result.entry);saveConflict={key:k,entry:result.entry};break;}
      if(!response.ok)throw Error(result.error||'Could not save.');
      revisions.set(k,result.entry.revision);remoteEntries.set(k,result.entry);
      if(pendingSaves.get(k)?.operationId===submitted.operationId)pendingSaves.delete(k);else pendingSaves.get(k).expectedRevision=result.entry.revision;
      saved[k]={...result.entry,decision:saved[k].decision,note:saved[k].note};
      saveError='';keepDrafts();
    }
  }catch(error){saveError=(draftsAvailable?'Not saved yet. Your draft is kept. ':'Not saved. Keep this page open. ')+(error.name==='TimeoutError'?'Connection timed out.':'Retry when connected.');}
  finally{inFlight=false;syncStatus();}
}
function resolveSaveConflict(keepLocal){
  const c=saveConflict;if(!c)return;
  revisions.set(c.key,c.entry?.revision||0);
  if(keepLocal){const draft=pendingSaves.get(c.key);draft.expectedRevision=c.entry?.revision||0;draft.operationId=operationId();}
  else{saved[c.key]=c.entry||{decision:'unreviewed',note:''};pendingSaves.delete(c.key);}
  saveConflict=null;saveError='';keepDrafts();syncStatus();
  if(selected&&key(selected)===c.key)open(selected,false);else render();
  void flushReviewSaves();
}
if(D.feedbackApi){
  $('copy').hidden=true;
  try{
    const drafts=JSON.parse(localStorage.getItem(draftKey)||'{}');
    for(const [k,v]of Object.entries(drafts)){
      const card=D.cards.find(c=>key(c)===k);
      if(!card||!v||typeof v.note!=='string'||!['unreviewed','changes','approved'].includes(v.decision))continue;
      if(saved[k]?.operationId===v.operationId)continue;
      pendingSaves.set(k,v);
      if((v.expectedRevision||0)!==(revisions.get(k)||0))saveConflict={key:k,entry:remoteEntries.get(k)||null};
      saved[k]={...saved[k],decision:v.decision,note:v.note};
    }
  }catch{draftsAvailable=false;}
  keepDrafts();
  $('retry-save').onclick=()=>{saveError='';void flushReviewSaves()};
  $('use-remote').onclick=()=>resolveSaveConflict(false);
  $('keep-local').onclick=()=>resolveSaveConflict(true);
  window.addEventListener('online',()=>void flushReviewSaves());
  window.addEventListener('beforeunload',e=>{if(pendingSaves.size){keepDrafts();e.preventDefault();e.returnValue='';}});
  if(pendingSaves.size&&!saveConflict)saveTimer=setTimeout(flushReviewSaves,100);
}
syncStatus();
`;
}
