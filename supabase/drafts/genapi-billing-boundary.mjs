// Isolated, default-disabled orchestration rehearsal. No provider/network/database implementation.
// Injected functions must be server-side trusted adapters to the tested native worker.
import {createHash} from 'node:crypto';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODEL=/^[a-z0-9][a-z0-9-]{0,80}$/;
const KEY=/^[A-Za-z0-9._:-]{16,128}$/;
const DEC=/^(0|[1-9][0-9]{0,18})$/;
const ATOMS=/^(0|[1-9][0-9]{0,38})$/;
const MAX=9223372036854775807n;
const exact=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const qty=x=>typeof x==='string'&&DEC.test(x)&&BigInt(x)<=MAX;
const err=state=>({state});
function request(body){
 if(!exact(body,['modelId','requestKey','messages','maxOutput'])||!MODEL.test(body.modelId||'')||!KEY.test(body.requestKey||'')||!Number.isSafeInteger(body.maxOutput)||body.maxOutput<1||body.maxOutput>32768||!Array.isArray(body.messages)||body.messages.length<1||body.messages.length>40)return null;
 let size=0;for(const m of body.messages){if(!exact(m,['role','content'])||!['user','assistant'].includes(m.role)||typeof m.content!=='string'||!m.content.trim()||m.content.length>12000)return null;size+=m.content.length;if(size>60000)return null;}
 return {modelId:body.modelId,requestKey:body.requestKey,maxOutput:body.maxOutput,messages:body.messages.map(m=>({role:m.role,content:m.content}))};
}
function routeValid(x,q){
 return exact(x,['serviceId','modelId','route','accountTariffVerified','usageContractVerified','outputBoundVerified','inputUpper','outputUpper','contractVersion','enabled'])&&UUID.test(x.serviceId||'')&&x.modelId===q.modelId&&typeof x.route==='string'&&x.route.length<=120&&x.route.length>0&&x.enabled===true&&x.accountTariffVerified===true&&x.usageContractVerified===true&&x.outputBoundVerified===true&&qty(x.inputUpper)&&qty(x.outputUpper)&&BigInt(x.outputUpper)>=BigInt(q.maxOutput)&&typeof x.contractVersion==='string'&&x.contractVersion.length>0&&x.contractVersion.length<80;
}
function prepared(x){return exact(x,['requestId','dispatch','holdMinor'])&&UUID.test(x.requestId||'')&&typeof x.dispatch==='boolean'&&qty(x.holdMinor)&&BigInt(x.holdMinor)>0n;}
function evidenceValid(e,route,p){
 if(!exact(e,['requestId','externalReportId','route','contractVersion','usage','providerCostAtoms','finalEvidenceVerified'])||e.requestId!==p.requestId||e.route!==route.route||e.contractVersion!==route.contractVersion||e.finalEvidenceVerified!==true||typeof e.externalReportId!=='string'||!e.externalReportId.trim()||e.externalReportId.trim()!==e.externalReportId||e.externalReportId.length>255||typeof e.providerCostAtoms!=='string'||!ATOMS.test(e.providerCostAtoms))return false;
 const u=e.usage;if(!exact(u,['inputTokens','outputTokens','totalTokens','cachedInputTokens','reasoningOutputTokens'])||!Object.values(u).every(qty))return false;
 const i=BigInt(u.inputTokens),o=BigInt(u.outputTokens);return i+o===BigInt(u.totalTokens)&&BigInt(u.cachedInputTokens)<=i&&BigInt(u.reasoningOutputTokens)<=o&&i<=BigInt(route.inputUpper)&&o<=BigInt(route.outputUpper);
}
export function createTextBillingBoundary({enabled=false,authenticate,resolveTrustedRoute,prepareText,dispatchOnce,verifyFinalReceipt,finishText,markReview,stillCurrent}={}){
 // Caller body is never authority for owner, service, price, quantity, receipt or hold.
 return async function run(body,serverRequest){
  if(enabled!==true)return err('not_enabled');
  const q=request(body);if(!q)return err('invalid_request');
  let principal,route;
  try{principal=await authenticate(serverRequest);if(!exact(principal,['owner','sessionVerified','mfaSatisfied'])||!UUID.test(principal.owner||'')||principal.sessionVerified!==true||principal.mfaSatisfied!==true)return err('denied');
   route=await resolveTrustedRoute(principal,q);if(!routeValid(route,q))return err('contract_unverified');
   if(await stillCurrent(principal)!==true)return err('denied');
  }catch{return err('unavailable');}
  const digest=createHash('sha256').update(JSON.stringify([q.modelId,route.route,route.contractVersion,q.maxOutput,q.messages])).digest('hex');
  let p;
  try{p=await prepareText({owner:principal.owner,serviceId:route.serviceId,idempotencyKey:q.requestKey,digest,route:route.route,inputUpper:route.inputUpper,outputUpper:route.outputUpper});}
  catch{return err('reservation_denied_or_unknown');}
  if(!prepared(p))return err('reservation_denied_or_unknown');
  if(!p.dispatch)return {state:'already_claimed',requestId:p.requestId};
  const review=async reason=>{try{await markReview({owner:principal.owner,requestId:p.requestId,reason});}catch{}return {state:'review_required',requestId:p.requestId};};
  // Claim consumed; do not retry/cancel even if network, session or receipt becomes ambiguous.
  try{if(await stillCurrent(principal)!==true)return await review('session_changed_after_claim');}catch{return await review('session_check_unknown');}
  let provider;
  try{provider=await dispatchOnce({route:route.route,requestId:p.requestId,messages:q.messages,maxOutput:q.maxOutput});}catch{return await review('dispatch_outcome_unknown');}
  let evidence;
  try{evidence=await verifyFinalReceipt({requestId:p.requestId,route:route.route,contractVersion:route.contractVersion,provider});}catch{return await review('receipt_unverified');}
  if(!evidenceValid(evidence,route,p))return await review('receipt_binding_or_bound_mismatch');
  let proof;
  try{proof=await finishText(evidence);}catch{return await review('settlement_outcome_unknown');}
  if(!exact(proof,['status','chargedMinor'])||!['settled','identical_settlement'].includes(proof.status)||!qty(proof.chargedMinor)||BigInt(proof.chargedMinor)>BigInt(p.holdMinor))return await review('settlement_unconfirmed');
  try{if(await stillCurrent(principal)!==true)return {state:'settled_account_changed',requestId:p.requestId};}catch{return {state:'settled_account_changed',requestId:p.requestId};}
  return {state:proof.status,requestId:p.requestId,chargedMinor:proof.chargedMinor};
 };
}
