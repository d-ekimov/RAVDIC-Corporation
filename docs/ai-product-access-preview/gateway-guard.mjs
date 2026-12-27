// Isolated adapter only; do not wire to production before reviewed entitlement rollout.
// A disabled or unavailable gate is not proof of authorization.
const reasons=new Set(['session_required','account_unavailable','mfa_required','entitlement_required']);
export async function inspectPaidAccess({active,supabaseUrl,anonymousKey,authorization,fetcher}){
 if(active!==true)return {state:'not_enabled'};
 if(typeof fetcher!=='function'||typeof authorization!=='string'||!/^Bearer [\w.-]+$/.test(authorization)||typeof anonymousKey!=='string'||!anonymousKey)return {state:'unavailable'};
 let url;try{url=new URL(supabaseUrl);}catch{return {state:'unavailable'};}
 if(url.protocol!=='https:'||!/^([a-z0-9-]+)\.supabase\.co$/.test(url.hostname)||url.pathname!=='/'||url.port||url.search||url.hash||url.username||url.password)return {state:'unavailable'};
 try{
  const result=await fetcher(url.origin+'/rest/v1/rpc/ravdic_ai_service_guard_v1',{method:'POST',headers:{authorization,apikey:anonymousKey,'Content-Type':'application/json'},body:'{}',redirect:'error',signal:AbortSignal.timeout(10000)});
  if(!result.ok)return result.status===401?{state:'denied',reason:'session_required'}:{state:'unavailable'};
  const x=await result.json();
  if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).length!==3||x.version!==1||typeof x.allowed!=='boolean'||(x.allowed?x.reason!==null:!reasons.has(x.reason)))return {state:'unavailable'};
  return x.allowed?{state:'allowed'}:{state:'denied',reason:x.reason};
 }catch{return {state:'unavailable'};}
}
// Explicitly fail closed immediately before a synthetic dispatch. The caller must handle
// already-reserved or already-claimed states using reviewed rules; no automatic retry/refund.
export async function onlyIfGuarded(options,dispatch){
 const result=await inspectPaidAccess(options);
 if(result.state!=='allowed')return result;
 return {state:'dispatched',result:await dispatch()};
}
