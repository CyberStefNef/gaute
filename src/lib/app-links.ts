import {SHARED_BASE_URL,parseInvite,isViewToken,inviteUrl} from './shared-protocol';
export type QueueJoinParams={invite?:string;session?:string;view?:string;route?:string;'#'?:string};

/** Hash invitations stay out of HTTP requests and remain compatible with older links. */
export function joinParameters(params:QueueJoinParams,hash=''){
 const fragment=new URLSearchParams((hash||params['#']||'').replace(/^#/,'')),hasView=fragment.has('view')||params.view!==undefined;
 const view=fragment.has('view')?fragment.get('view')||'':params.view||'';
 const invite=params.invite??(fragment.has('invite')?fragment.get('invite')||'':undefined);
 return {session:hasView?view:fragment.get('session')||params.session||'',route:fragment.get('route')||params.route||'',...(hasView?{view}:{}),...(invite!==undefined?{invite}:{})};
}
function routeId(value:string){if(value&&!/^[A-Za-z0-9_-]{1,100}$/.test(value))throw new Error('Invalid saved route.');return value;}
function queueLink(value:string){
 const {baseUrl,token}=parseInvite(value);let route='';
 if(value.includes('://')){const url=new URL(value);route=routeId(new URLSearchParams(url.hash.slice(1)).get('route')||url.searchParams.get('route')||'');}
 return {baseUrl,token,route};
}
/** Used on every render so warm Android intents replace the previous target too. */
export function queueJoinTarget(params:QueueJoinParams,hash='',nativeURL:string|null=null){
 // Android intents carry fragments in the raw URL even when Router omits its hash parameter.
 if(nativeURL){const url=new URL(nativeURL);if(url.protocol==='https:'&&url.pathname==='/join'&&!params.invite)params={invite:nativeURL};}
 const incoming=joinParameters(params,hash);
 const value=incoming.invite??(incoming.view!==undefined?SHARED_BASE_URL+'/join#view='+encodeURIComponent(incoming.view):incoming.session);
 const target=queueLink(value),route=target.route||routeId(incoming.route);
 return {...target,route,viewer:isViewToken(target.token),invite:inviteUrl(target.baseUrl,target.token)+(route?'&route='+encodeURIComponent(route):'')};
}
/** Only public invite capability and route survive; member/admin query fields are discarded. */
export function nativeQueueLink(invite:string){
 const target=queueJoinTarget({invite}),params=new URLSearchParams({invite:target.invite});
 return 'gaute:///join?'+params;
}
