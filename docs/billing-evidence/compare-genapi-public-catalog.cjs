// Offline, admin review evidence only. No network, RPC, accounts, prices or publication.
// Input is the anonymous GenAPI 198 probe's exact textual observation artifact.
"use strict";
const fs=require("node:fs");
const snapshot=require("../../admin/public-price-observations.js");
const SOURCE="https://gen-api.ru/docs/mcp",ENDPOINT="https://mcp.gen-api.ru/mcp",VERIFICATION="public_only_not_account_tariff";
const FIELDS=Object.freeze({slug:"[0].model.slug",input:"[0].model.cost_input_tokens",output:"[0].model.cost_output_tokens",generic:"[0].model.cost"});
const ALLOWED_FIELDS=new Set(Object.values(FIELDS));
const ROUTES=snapshot.text.map(r=>Object.freeze({routeKey:r.routeKey,model:r.model,providerRoute:r.providerRoute,catalogSlug:r.catalogSlug,cardVariant:r.cardVariant,cardSource:r.source,mcpIn:r.mcpIn,mcpOut:r.mcpOut}));
if(ROUTES.length!==15||new Set(ROUTES.map(r=>r.routeKey)).size!==15||ROUTES.filter(r=>r.mcpIn===null||r.mcpOut===null).map(r=>r.model).join()!=="gpt-4-1-mini")throw Error("baseline_catalog_drift");
const ROUTE_SLUGS=new Set(ROUTES.map(r=>r.providerRoute));
const tags=()=>({accountTariffVerified:false,publishable:false,runtimeEnabled:false,approvalRequired:true});
const isObj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const exactTime=x=>{
 if(typeof x!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(x))throw Error("observation_time");
 const n=Date.parse(x);if(!Number.isFinite(n))throw Error("observation_time");
 const iso=new Date(n).toISOString();if(iso!==x&&iso.replace(".000Z","Z")!==x)throw Error("observation_time");
 return n;
};
// Exact decimal representation after JSON number parsing; no float arithmetic or rounding.
// Exponent form is accepted only when its fully expanded decimal is within reviewed precision.
function numericDecimal(n){
 if(typeof n!=="number"||!Number.isFinite(n)||n<=0)throw Error("unconfirmed_rate");
 const raw=String(n),m=/^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(raw);
 if(!m)throw Error("unconfirmed_rate");
 const a=m[1],b=m[2]||"",exp=m[3]===undefined?0:Number(m[3]),point=a.length+exp,digits=a+b;
 if(!Number.isSafeInteger(exp)||Math.abs(exp)>12)throw Error("unconfirmed_rate");
 let out=point<=0?"0."+"0".repeat(-point)+digits:point>=digits.length?digits+"0".repeat(point-digits.length):digits.slice(0,point)+"."+digits.slice(point);
 if(!/^(0|[1-9][0-9]{0,8})(\.[0-9]{1,9})?$/.test(out))throw Error("unreviewed_precision");
 if(snapshot.mcpToPer1000Micro(out)<=0n)throw Error("unconfirmed_rate");
 return out;
}
const rowIdentity=r=>({routeKey:r.routeKey,model:r.model,requestedSlug:r.providerRoute,providerRoute:r.providerRoute,catalogSlug:r.catalogSlug,cardVariant:r.cardVariant,cardSource:r.cardSource});
function manual(r){return {...rowIdentity(r),state:"manual_exact_card",reason:"parent_mcp_price_not_exact_mini_variant",rawInput:null,rawOutput:null};}
function unknown(r,reason){return {...rowIdentity(r),state:"unknown",reason,rawInput:null,rawOutput:null};}
function known(r,rawInput,rawOutput){return {...rowIdentity(r),state:"observed",reason:null,rawInput,rawOutput};}
function baselineObservation(){
 exactTime(snapshot.observedAt);
 const rows=ROUTES.map(r=>{
  if(r.mcpIn===null||r.mcpOut===null)return manual(r);
  for(const [unit,raw] of [["input_token",r.mcpIn],["output_token",r.mcpOut]]){
   const evidence=snapshot.cardObservation(r.routeKey,unit);
   if(!evidence||evidence.rawMcp!==raw||evidence.mcpCorroborated!==true||evidence.accountTariffVerified!==false||snapshot.mcpToPer1000Micro(raw)<=0n)throw Error("baseline_evidence_drift");
  }
  return known(r,r.mcpIn,r.mcpOut);
 });
 return {observedAt:snapshot.observedAt,source:SOURCE,endpoint:ENDPOINT,verification:VERIFICATION,rows};
}
function normalizedProbe(raw){
 if(!isObj(raw)||raw.source!==SOURCE||raw.endpoint!==ENDPOINT||raw.verification!==VERIFICATION||!Array.isArray(raw.results)||raw.results.length>15)throw Error("wrong_observation_artifact");
 exactTime(raw.observedAt);
 const bySlug=new Map();
 for(const row of raw.results){
  if(!isObj(row)||!ROUTE_SLUGS.has(row.requestedSlug)||row.verifiedAccountTariff!==false)throw Error("wrong_observation_identity");
  const a=bySlug.get(row.requestedSlug)||[];a.push(row);bySlug.set(row.requestedSlug,a);
 }
 const rows=ROUTES.map(r=>{
  if(r.mcpIn===null||r.mcpOut===null)return manual(r);
  const hits=bySlug.get(r.providerRoute)||[];if(hits.length!==1)return unknown(r,hits.length===0?"missing_observation":"duplicate_observation");
  const row=hits[0];if(row.error!==undefined||!Array.isArray(row.fields)||row.fields.length<3||row.fields.length>4)return unknown(r,"unconfirmed_response");
  const values=new Map();
  for(const f of row.fields){
   if(!isObj(f)||!ALLOWED_FIELDS.has(f.path)||values.has(f.path))return unknown(r,"ambiguous_or_new_field");
   values.set(f.path,f.value);
  }
  if(values.get(FIELDS.slug)!==r.providerRoute||!values.has(FIELDS.input)||!values.has(FIELDS.output))return unknown(r,"slug_or_unit_unconfirmed");
  // Generic "cost" is never substituted for either token field; it conveys no unit evidence.
  try{return known(r,numericDecimal(values.get(FIELDS.input)),numericDecimal(values.get(FIELDS.output)));}
  catch{return unknown(r,"unreviewed_numeric_rate");}
 });
 return {observedAt:raw.observedAt,source:SOURCE,endpoint:ENDPOINT,verification:VERIFICATION,rows};
}
function impact(oldValue,newValue,field){
 const oldRate=snapshot.mcpToPer1000Micro(oldValue),newRate=snapshot.mcpToPer1000Micro(newValue),delta=newRate-oldRate;
 return {field,oldPublicField:oldValue,newPublicField:newValue,direction:delta===0n?"unchanged":delta>0n?"increase":"decrease",
  // CONDITIONAL illustration only, using previously corroborated public card conversion.
  illustrativeOldMicroRubPer1000:oldRate.toString(),illustrativeNewMicroRubPer1000:newRate.toString(),illustrativeDeltaMicroRubPer1000:delta.toString(),
  unitProof:"same_named_public_field_only; recheck current exact card unit and account tier"};
}
function comparePublicObservations(currentArtifact,previousArtifact=null){
 const before=previousArtifact===null?baselineObservation():normalizedProbe(previousArtifact),after=normalizedProbe(currentArtifact);
 if(exactTime(after.observedAt)<=exactTime(before.observedAt))throw Error("observation_not_newer");
 const rows=after.rows.map((n,i)=>{
  const o=before.rows[i],id=rowIdentity(ROUTES[i]),common={...id,previousObservedAt:before.observedAt,currentObservedAt:after.observedAt,...tags()};
  if(n.state==="manual_exact_card")return {...common,state:n.state,reason:n.reason,old:null,new:null,changes:[]};
  const old=o.state==="observed"?{rawInput:o.rawInput,rawOutput:o.rawOutput}:null,newValue=n.state==="observed"?{rawInput:n.rawInput,rawOutput:n.rawOutput}:null;
  if(!newValue||!old)return {...common,state:newValue?"newly_observed":"unknown",reason:newValue?"previous_observation_unconfirmed":n.reason,old,new:newValue,changes:[]};
  const changes=[impact(o.rawInput,n.rawInput,FIELDS.input),impact(o.rawOutput,n.rawOutput,FIELDS.output)];
  return {...common,state:changes.some(c=>c.direction!=="unchanged")?"changed":"unchanged",reason:null,old,new:newValue,changes};
 });
 const counts=Object.fromEntries(["changed","unchanged","unknown","newly_observed","manual_exact_card"].map(k=>[k,rows.filter(r=>r.state===k).length]));
 return {schemaVersion:1,source:SOURCE,verification:VERIFICATION,reviewOnly:true,...tags(),autoPriceWrite:false,autoNotification:false,
  previousObservedAt:before.observedAt,currentObservedAt:after.observedAt,counts,reviewRequired:counts.changed+counts.unknown+counts.newly_observed>0,
  impactBasis:"conditional illustration per 1000, same public MCP field only; latest exact public card unit/variant, account tariff, currency and receipts must be independently reviewed",
  rows};
}
function readLocal(path){
 const s=fs.statSync(path);if(!s.isFile()||s.size>1024*1024)throw Error("observation_file_bounds");
 return JSON.parse(fs.readFileSync(path,"utf8"));
}
if(require.main===module){
 try{const [current,previous,...rest]=process.argv.slice(2);if(!current||rest.length)throw Error("usage: current.json [previous.json]");
  process.stdout.write(JSON.stringify(comparePublicObservations(readLocal(current),previous===undefined?null:readLocal(previous)),null,2)+"\n");
 }catch(e){const safe=new Set(["usage: current.json [previous.json]","observation_file_bounds","wrong_observation_artifact","wrong_observation_identity","observation_time","observation_not_newer","baseline_catalog_drift","baseline_evidence_drift"]);process.stderr.write("PUBLIC_OBSERVATION_REVIEW_STOP "+(safe.has(e.message)?e.message:"invalid_observation")+"\n");process.exitCode=1;}
}
module.exports=Object.freeze({comparePublicObservations});
