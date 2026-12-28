import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
const auth='http://127.0.0.1:9999',rest='http://127.0.0.1:3000',container=process.env.POSTGRES_CONTAINER;
const id=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
assert.ok(container);
const sql=s=>execFileSync('docker',['exec','-i',container,'psql','-X','-qAt','-U','postgres','-d','ravdic_real_auth_fixture','-v','ON_ERROR_STOP=1'],{input:s,encoding:'utf8'}).trim();
assert.equal(sql("select current_database()||':'||(inet_server_addr() is null)::text"),'ravdic_real_auth_fixture:true');
async function req(base,path,token,body){const r=await fetch(base+path,{method:'POST',headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:'error',signal:AbortSignal.timeout(15000)});let data=null;try{data=await r.json();}catch{}return {status:r.status,data};}
function owner(t){const p=JSON.parse(Buffer.from(t.split('.')[1],'base64url').toString());assert.ok(id.test(p.sub));return p.sub;}
const pass=x=>console.log('PASS: '+x),suffix=randomBytes(6).toString('hex'),pwd='Fixture!'+randomBytes(16).toString('hex'),ea='pilot-a-'+suffix+'@example.invalid',eb='pilot-b-'+suffix+'@example.invalid';
const a=await req(auth,'/signup',null,{email:ea,password:pwd}),a2=await req(auth,'/token?grant_type=password',null,{email:ea,password:pwd}),b=await req(auth,'/signup',null,{email:eb,password:pwd});
assert.ok([200,201].includes(a.status)&&a2.status===200&&[200,201].includes(b.status),'local synthetic signup/login');const ua=owner(a.data.access_token),ub=owner(b.data.access_token);
sql("insert into public.fixture_mobile_cloud(id,owner_id,payload) values('pilot','"+ua+"','pilot-a'),('pilot','"+ub+"','pilot-b');");
assert.equal(sql("select mode||':'||(select count(*) from ravdic_mobile_session_gate_private.pilot_accounts) from ravdic_mobile_session_gate_private.control"),'disabled:0');pass('draft installs disabled and no pilot subjects in scratch');
const read=(token,expected)=>req(rest,'/rpc/fixture_pilot_mobile_read',token,{p_expected:expected,p_id:'pilot'});
let r=await read(a.data.access_token,ua);assert.equal(r.status,200);assert.equal(r.data,'pilot-a');r=await read(b.data.access_token,ub);assert.equal(r.status,200);assert.equal(r.data,'pilot-b');pass('disabled gate preserves exact current helper behavior for existing valid subjects');
r=await req(auth,'/logout?scope=others',a.data.access_token);assert.ok([200,204].includes(r.status));r=await read(a2.data.access_token,ua);assert.equal(r.status,200);pass('disabled gate preserves baseline behavior, not falsely marketed as security enabled');
sql("update ravdic_mobile_session_gate_private.control set mode='pilot'; insert into ravdic_mobile_session_gate_private.pilot_accounts values('"+ua+"');");
r=await read(a2.data.access_token,ua);assert.equal(r.status,403);r=await read(a.data.access_token,ua);assert.equal(r.status,200);r=await read(b.data.access_token,ub);assert.equal(r.status,200);pass('pilot selectively rejects revoked session while both current accounts work');
r=await req(auth,'/logout?scope=local',b.data.access_token);assert.ok([200,204].includes(r.status));r=await read(b.data.access_token,ub);assert.equal(r.status,200);pass('nonpilot legacy behavior unchanged before rollout expansion');
sql("update ravdic_mobile_session_gate_private.control set mode='registered';");
r=await read(b.data.access_token,ub);assert.equal(r.status,403);r=await read(a.data.access_token,ua);assert.equal(r.status,200);pass('registered mode enforces current session while valid account retains access');
sql("update ravdic_mobile_session_gate_private.control set mode='disabled';delete from ravdic_mobile_session_gate_private.pilot_accounts;");
r=await read(a2.data.access_token,ua);assert.equal(r.status,200);pass('scratch rollback gate restores baseline without changing records');
assert.equal(sql("select not has_table_privilege('authenticated','ravdic_mobile_session_gate_private.control','select,insert,update,delete') and not has_table_privilege('service_role','ravdic_mobile_session_gate_private.control','select,insert,update,delete') and not has_function_privilege('authenticated','public.ai_mobile_chat_cloud_authorized_v1(uuid)','execute')"),'t');
pass('existing helper ACL and private rollout-control permissions preserved');
