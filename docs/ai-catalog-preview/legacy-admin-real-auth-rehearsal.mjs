// Genuine disposable Supabase Auth/MFA/PostgREST, no real accounts, external provider or payment.
import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {execFileSync} from "node:child_process";
const api=new URL(process.env.API_URL??""),db=new URL(process.env.DB_URL??"");
for(const u of [api,db])if(!["127.0.0.1","localhost"].includes(u.hostname))throw Error("LOCAL_FIXTURE_ONLY");
if(api.protocol!=="http:"||db.protocol!=="postgresql:"||api.port!=="54321"||db.port!=="54322")throw Error("LOCAL_FIXTURE_PORTS_ONLY");
const service=process.env.SERVICE_ROLE_KEY,anon=process.env.ANON_KEY;assert.ok(service&&anon);
const headers=(t=anon,k=anon)=>({apikey:k,authorization:"Bearer "+t,"content-type":"application/json"});
const sql=s=>execFileSync("psql",[db.toString(),"-v","ON_ERROR_STOP=1","-At","-c",s],{encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const claims=t=>JSON.parse(Buffer.from(t.split(".")[1],"base64url").toString("utf8"));
async function auth(path,token,body,method="POST"){const r=await fetch(api.origin+"/auth/v1"+path,{method,headers:headers(token,token===service?service:anon),...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,data:await r.json().catch(()=>({}))};}
async function account(label,role){
 const email="admin-fixture-"+label+"@example.test",password="Fixture-"+crypto.randomUUID();
 const created=await auth("/admin/users",service,{email,password,email_confirm:true});assert.ok([200,201].includes(created.status));const id=created.data.id;assert.ok(uuid.test(id));
 sql("INSERT INTO public.ravdic_user_roles VALUES('"+id+"','"+role+"')");
 return {id,email,password};
}
async function login(account){
 const r=await auth("/token?grant_type=password",anon,{email:account.email,password:account.password});assert.equal(r.status,200);assert.equal(r.data.user.id,account.id);return r.data.access_token;
}
function fromBase32(s){let value=0,bits=0;const out=[];for(const c of s.toUpperCase().replace(/=+$/,"")){const v="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c);if(v<0)throw Error("fixture secret");value=(value<<5)|v;bits+=5;if(bits>=8){bits-=8;out.push((value>>bits)&255);}}return Buffer.from(out);}
function totp(secret){const n=BigInt(Math.floor(Date.now()/30000)),msg=Buffer.alloc(8);msg.writeBigUInt64BE(n);const h=createHmac("sha1",fromBase32(secret)).update(msg).digest(),off=h[h.length-1]&15;return String((h.readUInt32BE(off)&0x7fffffff)%1000000).padStart(6,"0");}
async function enroll(token){const r=await auth("/factors",token,{factor_type:"totp",friendly_name:"Synthetic TOTP"});assert.ok([200,201].includes(r.status),'local TOTP enroll status '+r.status);assert.ok(uuid.test(r.data.id)&&typeof r.data.totp.secret==="string");return {id:r.data.id,secret:r.data.totp.secret};}
const usedCodes=new Map();
async function stepUp(token,factor){let code=totp(factor.secret);while(usedCodes.get(factor.id)===code){await new Promise(r=>setTimeout(r,1000));code=totp(factor.secret);}usedCodes.set(factor.id,code);const c=await auth("/factors/"+factor.id+"/challenge",token,{});assert.equal(c.status,200);const r=await auth("/factors/"+factor.id+"/verify",token,{challenge_id:c.data.id,code});assert.equal(r.status,200);assert.equal(claims(r.data.access_token).aal,"aal2");return r.data.access_token;}
async function rpc(name,token,args={}){const r=await fetch(api.origin+"/rest/v1/rpc/"+name,{method:"POST",headers:headers(token),body:JSON.stringify(args)});return {status:r.status,data:await r.json().catch(()=>({}))};}
const owner=await account("owner","owner"),viewer=await account("viewer","viewer"),admin=await account("admin","admin");
const o1=await login(owner),v1=await login(viewer),a1=await login(admin);
let loaded=false;for(let i=0;i<30;i++){const r=await rpc("ravdic_ai_catalog_admin_read",o1);if(r.status===403){loaded=true;break;}await new Promise(r=>setTimeout(r,500));}assert.equal(loaded,true);
const read=t=>rpc("ravdic_ai_catalog_admin_read",t);
const legacyRead=t=>rpc("ravdic_admin_user_overview",t,{p_days:1}),legacyWrite=t=>rpc("ravdic_assign_role",t,{p_user_id:viewer.id,p_role_key:"support"});
let legacyLoaded=false;for(let i=0;i<30;i++){const r=await legacyRead(o1);if(r.status===403){legacyLoaded=true;break;}await new Promise(r=>setTimeout(r,500));}assert.equal(legacyLoaded,true,"legacy AAL1 route denied");
assert.equal((await read(o1)).status,403,"owner AAL1 denied");
const of=await enroll(o1),vf=await enroll(v1),af=await enroll(a1),o2=await stepUp(o1,of),v2=await stepUp(v1,vf),a2=await stepUp(a1,af);
assert.equal((await read(o1)).status,403,"pre-MFA token denied");
assert.equal((await read(a2)).status,403,"generic admin no catalog permission");
assert.equal((await read(v2)).status,200,"viewer AAL2 read only");
assert.equal((await legacyRead(o2)).status,200,"legacy active owner read");assert.equal((await legacyWrite(o2)).status,200,"legacy active owner mutation fixture");assert.equal((await legacyRead(v2)).status,403,"legacy viewer denied");assert.equal((await legacyWrite(a2)).status,403,"legacy admin permission denied");
const prices=t=>rpc("ravdic_ai_price_proposals_read_v1",t,{p_limit:10}),media=t=>rpc("ravdic_ai_media_catalog_read_v1",t);
assert.equal((await prices(v2)).status,403,"viewer has no pricing permission");assert.equal((await prices(a2)).status,403);
assert.equal((await prices(o2)).data.reviewEnabled,false);assert.equal((await media(o2)).data.reviewEnabled,false);
const ledger=t=>rpc("ravdic_ai_admin_ledger_summary_v2",t,{p_from:new Date(Date.now()-86400000).toISOString(),p_until:new Date(Date.now()+86400000).toISOString()});
assert.equal((await ledger(v2)).status,403);assert.equal((await ledger(a2)).status,403);assert.equal((await ledger(o2)).data.reviewEnabled,false);
sql("UPDATE ravdic_ai_ledger_analytics_private.control SET review_enabled=true");
const report=await ledger(o2);assert.equal(report.status,200);assert.equal(report.data.verification,"ledger_only_provider_unverified");assert.equal(report.data.total.requests,"0");assert.equal(report.data.total.verifiedProviderCostAtoms,null);assert.equal(report.data.registeredAccounts,"3");assert.deepEqual(report.data.groups,[]);

sql("UPDATE ravdic_ai_price_proposal_private.control SET review_enabled=true; UPDATE ravdic_ai_media_catalog_private.control SET review_enabled=true;");
const pr=await prices(o2);assert.equal(pr.status,200);assert.equal(pr.data.canApprove,true);assert.equal(pr.data.publicationEnabled,false);assert.deepEqual(pr.data.rows,[]);
const md=await media(o2);assert.equal(md.status,200);assert.equal(md.data.rows.length,28);assert.equal(md.data.runtimeEnabled,false);
const mode=md.data.rows.find(x=>x.modeKey==="gemini-omni-flash-1-2.image.360p"),params={p_mode:mode.modeKey,p_revision:mode.revision,p_name:"Synthetic media name",p_order:mode.sortOrder,p_state:"disabled",p_mobile:false,p_web:false};
assert.equal((await rpc("ravdic_ai_media_catalog_update_v1",v2,params)).status,403);
assert.equal((await rpc("ravdic_ai_media_catalog_update_v1",o2,params)).status,200);
const noProof=await rpc("ravdic_ai_price_proofs_read_v1",o2,{p_product:"ai_studio",p_model:"gpt-4-1-mini"});assert.equal(noProof.data.state,"binding_required");
assert.notEqual((await rpc("ravdic_ai_price_propose_v1",o2,{p_proposal:crypto.randomUUID(),p_product:"ai_studio",p_model:"gpt-4-1-mini",p_revision:1,p_proof:crypto.randomUUID(),p_effective:new Date(Date.now()+3600000).toISOString(),p_override:null,p_reason:null})).status,200);

let r=await read(o2);assert.equal(r.status,200);assert.equal(r.data.models.length,15);assert.equal(r.data.runtimeEnabled,false);
const model=r.data.models.find(x=>x.id==="gpt-6-sol");
const update={p_product:"ai_studio",p_model:model.id,p_expected_revision:model.revision,p_route:model.routeKey,p_name:"Synthetic renamed",p_description_ru:"",p_description_en:"",p_order:model.sortOrder,p_state:"disabled",p_mobile:false,p_web:false};
assert.equal((await rpc("ravdic_ai_catalog_admin_update",v2,update)).status,403,"viewer write denied");
assert.equal((await rpc("ravdic_ai_catalog_admin_update",o2,update)).status,200,"current owner writes fixture metadata");
const stale=await rpc("ravdic_ai_catalog_admin_update",o2,update);assert.equal(stale.data.code,"40001","stale revision denied");assert.notEqual(stale.status,200);
const o3=await stepUp(await login(owner),of);assert.notEqual(claims(o2).session_id,claims(o3).session_id);
assert.equal((await read(o3)).status,200);
const logout=await auth("/logout?scope=others",o3,undefined);assert.ok([200,204].includes(logout.status));
assert.equal((await read(o2)).status,403,"old AAL2 revoked session denied");assert.equal((await prices(o2)).status,403);assert.equal((await media(o2)).status,403);assert.equal((await ledger(o2)).status,403);
assert.equal((await rpc("ravdic_ai_catalog_admin_update",o2,{...update,p_expected_revision:model.revision+1})).status,403);
assert.equal((await read(o3)).status,200,"new AAL2 session remains current");
assert.equal((await legacyRead(o2)).status,403,"legacy revoked AAL2 read denied");assert.equal((await legacyWrite(o2)).status,403,"legacy revoked AAL2 write denied");assert.equal((await legacyRead(o3)).status,200,"legacy replacement AAL2 session current");
sql("DELETE FROM public.ravdic_user_roles WHERE user_id='"+owner.id+"'");
assert.equal((await read(o3)).status,403,"role revoked immediately without JWT refresh");
assert.equal((await legacyRead(o3)).status,403,"legacy role revoked immediately");
sql("INSERT INTO public.ravdic_user_roles VALUES('"+owner.id+"','owner')");
assert.equal((await read(o3)).status,200);
sql("UPDATE auth.users SET banned_until=now()+interval '1 hour' WHERE id='"+owner.id+"'");
assert.equal((await read(o3)).status,403,"banned user denied");
assert.equal((await legacyRead(o3)).status,403,"legacy banned user denied");
assert.equal(sql("SELECT count(*) FROM public.ravdic_audit_log WHERE action_key='ai_catalog.model_update'"),"1");
assert.equal(sql("SELECT count(*) FROM public.ravdic_service_prices"),"0");
console.log("REAL_AI_ADMIN_LEDGER_INTEGRATED_PASS genuine AAL2, viewer/owner separation, revocation, CAS, 28 media modes, empty truthful ledger, no price writes");
console.log("REAL_LEGACY_ADMIN_SESSION_PASS genuine AAL2 and privileged legacy fixture revocation");
