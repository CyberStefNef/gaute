import React,{useState} from 'react';
import {View,Share,Platform} from 'react-native';
import {Users,Share2,ChevronDown,ChevronUp,RefreshCw} from 'lucide-react-native';
import {Text} from './ui/text';
import {Input} from './ui/input';
import {Button} from './ui/button';
import {useStore} from '@/lib/store';
import {GroupRatings} from './group-ratings';
import {LEGACY_SHARED_BASE_URL} from '@/lib/shared-protocol';

export function SharedQueueControls(){
 const s=useStore(),[invite,setInvite]=useState(''),[expanded,setExpanded]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[showLink,setShowLink]=useState(false),[moved,setMoved]=useState(false),[nameDraft,setNameDraft]=useState<{member?:string;value:string}>({value:''});
 const name=nameDraft.member===s.currentMemberId?nameDraft.value:s.memberName;
 const setName=(value:string)=>setNameDraft({member:s.currentMemberId,value});
 const run=async(fn:()=>Promise<void>)=>{setBusy(true);setError('');try{await fn();}catch(e){setError(e instanceof TypeError?'Sharing unavailable. Check your connection and try again.':e instanceof Error?e.message:'Could not connect');}finally{setBusy(false);}};
 async function share(){if(Platform.OS==='web'&&typeof navigator!=='undefined'&&!navigator.share){setShowLink(true);return;}await Share.share({message:s.shareUrl,url:s.shareUrl});}
 return <View className="mb-4 mt-2 rounded-2xl border border-border bg-card p-4">
  <View className="flex-row items-center justify-between gap-2"><Button variant="ghost" className="flex-1 justify-start px-0" accessibilityState={{expanded}} onPress={()=>setExpanded(!expanded)}><Users size={18} color="#17382E"/><Text>{s.shared?'Shared queue':'Plan with friends'}</Text>{expanded?<ChevronUp size={16} color="#737C75"/>:<ChevronDown size={16} color="#737C75"/>}</Button>{s.shared&&<Button variant="outline" size="sm" disabled={busy} onPress={()=>void run(share)}><Share2 size={15} color="#17382E"/><Text>Invite</Text></Button>}</View>
  {s.shared&&<Text className="mt-2 text-xs text-muted-foreground">{s.groupMembers.map(m=>m.name).join(' · ')||'Shared group'}{s.isGroupAdmin?' · You are the creator':''}</Text>}
  {s.shared&&s.sharedStatus!=='synced'&&<Text className="mt-1 text-xs text-muted-foreground">{s.sharedStatus==='syncing'?'Syncing…':s.sharedError||'Offline · changes saved here'}{s.pendingChanges?' · '+s.pendingChanges+' pending':''}</Text>}
  {s.shared&&s.shareUrl.startsWith(LEGACY_SHARED_BASE_URL)&&<View className="mt-3 gap-2"><Button variant="outline" disabled={busy||!!s.pendingChanges} onPress={()=>void run(async()=>{await s.moveQueueOnline();setMoved(true);setShowLink(false);})}><Text>Move queue online</Text></Button><Text className="text-xs text-muted-foreground">{s.pendingChanges?'Sync pending changes before moving.':'Creates a new group and invite. Your existing group stays available.'}</Text></View>}
  {moved&&s.shared&&<Text className="mt-3 text-sm text-muted-foreground">Queue moved online. Use Invite to share the new link.</Text>}
  {showLink&&s.shared&&<View className="mt-3 rounded-xl bg-background p-3"><Text selectable className="text-xs">{s.shareUrl}</Text><Text className="mt-2 text-xs text-muted-foreground">Anyone with this link can edit.</Text></View>}
  {expanded&&<View className="mt-3 gap-3"><Text className="text-xs leading-5 text-muted-foreground">Anyone with the invite can edit. Friends can join in their browser.</Text>
   <Input accessibilityLabel="Your name in this group" value={name} onChangeText={setName} placeholder={s.shared?'Your name':'Your name (optional)'} maxLength={40} autoCorrect={false}/>
   {s.shared&&<Button variant="outline" size="sm" disabled={busy||!name.trim()||name.trim()===s.memberName} onPress={()=>void run(()=>s.renameMember(name))}><Text>Save name</Text></Button>}
   {s.shared?<View className="flex-row flex-wrap gap-2">{s.sharedStatus==='offline'&&<Button variant="outline" size="sm" disabled={busy} onPress={()=>void run(s.syncShared)}><RefreshCw size={14} color="#17382E"/><Text>Retry connection</Text></Button>}<Button variant="outline" size="sm" disabled={!!s.pendingChanges||busy} onPress={()=>void run(s.leaveShared)}><Text>Personal queue</Text></Button></View>:<Button disabled={busy||!s.ready} onPress={()=>void run(()=>s.createShared(name.trim()||'Host'))}><Text>{busy?'Connecting…':'Share Tonight’s queue'}</Text></Button>}
   <Input accessibilityLabel="Friend invite link" value={invite} onChangeText={setInvite} placeholder="Paste an invite link" autoCapitalize="none" autoCorrect={false} keyboardType="url"/>
   {!!invite&&<Button variant="outline" disabled={busy||!s.ready||!!s.pendingChanges} onPress={()=>void run(async()=>{await s.joinShared(invite,name.trim()||undefined);setInvite('');})}><Text>{busy?'Joining…':'Join queue'}</Text></Button>}
  </View>}
  {!!error&&<Text accessibilityRole="alert" className="mt-3 text-sm text-destructive">{error}</Text>}
  <GroupRatings/>
 </View>;
}
