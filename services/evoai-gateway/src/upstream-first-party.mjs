// Server-only first-party Auth transport. Never serialize returned credentials to a browser or desktop.
// This module is deliberately not registered in the production listener.
import {randomBytes,createHash} from 'node:crypto';
import {passwordGrantBody} from './password-input.mjs';
import {createBrowserBearerVerifier} from './gateway-pg-runtime.mjs';
const verifierRe=/^[A-Za-z0-9_-]{43}$/;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const tokenRe=/^[A-Za-z0-9._~-]{8,8192}$/;
export function createUpstreamFirstParty({authBase,publicKey,callbackUrl,localFixture=false,fetchImpl=fetch}){
 const base=new URL(authBase),callback=new URL(callbackUrl);
 const local=u=>u.protocol==='http:'&&['127.0.0.1','localhost'].includes(u.hostname);
 const verify=createBrowserBearerVerifier({authBase,publicKey,localFixture,fetchImpl});
 if(callback.username||callback.password||callback.hash||callback.search||callback.pathname!=='/evoai/auth/callback'||(localFixture?!local(callback):callback.protocol!=='https:'))throw Error('Fixed callback required');
 const token=v=>typeof v==='string'&&tokenRe.test(v);
 const same=(a,b)=>a&&b&&a.subject===b.subject&&a.session===b.session;
 async function call(path,body,bearer){
   try{
    const r=await fetchImpl(base.toString()+path,{method:'POST',headers:{apikey:publicKey,authorization:'Bearer '+(bearer??publicKey),'content-type':'application/json'},body:JSON.stringify(body),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
    if(!r.ok)return null;return await r.json();
   }catch{return null;}
 }
 async function verified(data,prior,requiredAal){
  if(!data||!token(data.access_token)||!token(data.refresh_token))return null;
  const proof=await verify(data.access_token);
  if(!proof||prior&&!same(prior,proof)||requiredAal&&proof.aal!==requiredAal)return null;
  return {proof,access:data.access_token,refresh:data.refresh_token};
 }
 function newFlow(){
  const verifier=randomBytes(32).toString('base64url'),challenge=createHash('sha256').update(verifier).digest('base64url');
  const u=new URL(base.toString()+'/authorize');
  u.searchParams.set('provider','google');u.searchParams.set('redirect_to',callback.toString());u.searchParams.set('code_challenge',challenge);u.searchParams.set('code_challenge_method','s256');u.searchParams.set('prompt','select_account');
  // Verifier belongs in encrypted server flow storage keyed to the browser consent nonce, not URL or client.
  return {verifier,challenge,authorizationUrl:u.toString()};
 }
 async function exchange(code,verifier){
  if(typeof code!=='string'||!uuid.test(code)||typeof verifier!=='string'||!verifierRe.test(verifier))return null;
  return verified(await call('/token?grant_type=pkce',{auth_code:code,code_verifier:verifier}));
 }
 async function password(credentials){
  try{return verified(await call('/token?grant_type=password',passwordGrantBody(credentials)));}catch{return null;}
 }
 async function challengeMfa(session,factor){
  if(!session?.proof||!token(session.access)||!uuid.test(factor??'')||!same(session.proof,await verify(session.access)))return null;
  const data=await call('/factors/'+factor+'/challenge',{},session.access);return uuid.test(data?.id??'')?data.id:null;
 }
 async function verifyMfa(session,factor,challenge,code){
  if(!session?.proof||!token(session.access)||!uuid.test(factor??'')||!uuid.test(challenge??'')||typeof code!=='string'||!/^\d{6}$/.test(code)||!same(session.proof,await verify(session.access)))return null;
  return verified(await call('/factors/'+factor+'/verify',{challenge_id:challenge,code},session.access),session.proof,'aal2');
 }
 async function refresh(session){
  if(!session?.proof||!token(session.refresh)||!['aal1','aal2'].includes(session.proof.aal))return null;
  // Do not retry on ambiguous failure. Caller must claim durable single-use lease before this call.
  return verified(await call('/token?grant_type=refresh_token',{refresh_token:session.refresh}),session.proof,session.proof.aal);
 }
 async function info(session){
  if(!session?.proof||!token(session.access))return null;
  const proof=await verify(session.access);if(!same(proof,session.proof)||proof.aal!==session.proof.aal)return null;
  try{
   const r=await fetchImpl(base.toString()+'/user',{headers:{apikey:publicKey,authorization:'Bearer '+session.access},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)});if(!r.ok)return null;
   const u=await r.json();if(u.id!==proof.subject)return null;
   const verified=Array.isArray(u.factors)?u.factors.filter(f=>f.status==='verified'):[];const factors=verified.filter(f=>f.factor_type==='totp'&&uuid.test(f.id??'')).map(f=>({id:f.id,type:'totp'}));
   const email=typeof u.email==='string'&&u.email.length<=254&&u.email.includes('@')?u.email.slice(0,1)+'***@'+u.email.split('@').at(-1):null;
   return {proof,accountHint:email,requiresMfa:proof.aal!=='aal2'&&verified.length>0,unsupportedMfa:proof.aal!=='aal2'&&verified.length>0&&factors.length===0,factors};
  }catch{return null;}
 }
 return Object.freeze({newFlow,exchange,password,challengeMfa,verifyMfa,refresh,verify,info});
}
