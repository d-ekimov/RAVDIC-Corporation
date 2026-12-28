// Actual local Storage API + GoTrue + REST mediated access. Synthetic pixels/users only.
import assert from 'node:assert/strict';
import {createHash,randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const auth='http://127.0.0.1:9999',rest='http://127.0.0.1:3000',storage='http://127.0.0.1:5000',bucket='fixture-gallery-private';
const service=process.env.FIXTURE_STORAGE_SERVICE,container=process.env.POSTGRES_CONTAINER;
assert.ok(service&&container,'isolated storage fixture configuration');
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function sql(s){return execFileSync('docker',['exec','-i',container,'psql','-X','-qAt','-U','postgres','-d','ravdic_real_auth_fixture','-v','ON_ERROR_STOP=1'],{input:s,encoding:'utf8'}).trim();}
assert.equal(sql("select current_database()||':'||(inet_server_addr() is null)::text"),'ravdic_real_auth_fixture:true');
async function req(base,path,{token,body,method='POST',contentType='application/json',headers={}}={}){
 const r=await fetch(base+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':contentType}),...headers},...(body===undefined?{}:{body:contentType==='application/json'?JSON.stringify(body):body}),redirect:'error',signal:AbortSignal.timeout(15000)});
 const bytes=new Uint8Array(await r.arrayBuffer());let data=null;try{data=JSON.parse(Buffer.from(bytes).toString('utf8'));}catch{}return {status:r.status,bytes,data,headers:r.headers};
}
const success=r=>r.status>=200&&r.status<300;
const pass=s=>console.log('PASS: '+s);
function claims(t){const p=JSON.parse(Buffer.from(t.split('.')[1],'base64url').toString());assert.ok(ID.test(p.sub));return p;}
const salt=randomBytes(8).toString('hex'),password='Fixture!'+randomBytes(16).toString('hex');
async function signup(name){const r=await req(auth,'/signup',{body:{email:name+'-'+salt+'@example.invalid',password}});assert.ok(success(r),'synthetic gallery signup '+r.status);return r.data;}
const a=await signup('gallery-a'),b=await signup('gallery-b'),a2=(await req(auth,'/token?grant_type=password',{body:{email:'gallery-a-'+salt+'@example.invalid',password}})).data;
const ca=claims(a.access_token),cb=claims(b.access_token);assert.equal(claims(a2.access_token).sub,ca.sub);
sql("insert into public.fixture_mobile_cloud(id,owner_id,payload) values('gallery','"+ca.sub+"','gallery-a'),('gallery','"+cb.sub+"','gallery-b');");
const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X8XcAAAAASUVORK5CYII=','base64');
const sha=createHash('sha256').update(bytes).digest('hex');
const keyA=ca.sub+'/gallery/0/'+sha+'.png',keyB=cb.sub+'/gallery/0/'+sha+'.png';
let r=await req(storage,'/bucket',{token:service,body:{id:bucket,name:bucket,public:false}});assert.ok(success(r),'private fixture bucket create '+r.status);
for(const key of [keyA,keyB]){r=await req(storage,'/object/'+bucket+'/'+key,{token:service,body:bytes,contentType:'image/png',headers:{'x-upsert':'false'}});assert.ok(success(r),'actual private Storage upload '+r.status);}
pass('actual local Storage private bucket and two bounded synthetic objects created');
r=await req(storage,'/object/'+bucket+'/'+keyA,{token:service,body:bytes,contentType:'image/png',headers:{'x-upsert':'false'}});assert.ok(!success(r),'duplicate create without upsert refused');pass('actual insert-only Storage prevents overwrite');
const direct=(token,key)=>req(storage,'/object/authenticated/'+bucket+'/'+key,{token,method:'GET'});
for(const token of [a.access_token,b.access_token])assert.ok(!success(await direct(token,keyA)),'direct authenticated storage read must be denied');
assert.ok(!success(await req(storage,'/object/public/'+bucket+'/'+keyA,{method:'GET'})),'public direct object denied');
r=await req(storage,'/object/'+bucket+'/'+ca.sub+'/unauthorized.png',{token:a.access_token,body:bytes,contentType:'image/png'});assert.ok(!success(r),'direct client upload refused');pass('direct owner, foreign and public storage access denied; no public capability');
async function gate(token,expected){return req(rest,'/rpc/fixture_read_current',{token,body:{p_expected:expected,p_id:'gallery'}});}
async function mediated(token,expected){
 const g=await gate(token,expected);
 if(g.status!==200||(g.data!=='gallery-a'&&g.data!=='gallery-b'))return {status:403};
 // Server-held mapping, no caller path parameter. Check actual guard again after fetch.
 const key=g.data==='gallery-a'?keyA:keyB;
 const object=await direct(service,key);if(!success(object))return {status:404};
 const after=await gate(token,expected);
 if(after.status!==200||after.data!==g.data)return {status:403};
 return {status:200,bytes:object.bytes,headers:{'Cache-Control':'private, no-store'}};
}
r=await mediated(a.access_token,ca.sub);assert.equal(r.status,200);assert.equal(createHash('sha256').update(r.bytes).digest('hex'),sha);assert.equal(r.headers['Cache-Control'],'private, no-store');
r=await mediated(b.access_token,ca.sub);assert.equal(r.status,403);
r=await mediated(b.access_token,cb.sub);assert.equal(r.status,200);pass('server-mediated real GET only after current owner REST check; exact bytes');
r=await req(auth,'/logout?scope=others',{token:a.access_token});assert.ok(success(r));r=await mediated(a2.access_token,ca.sub);assert.equal(r.status,403);assert.ok(!success(await direct(a2.access_token,keyA)));r=await mediated(a.access_token,ca.sub);assert.equal(r.status,200);r=await mediated(b.access_token,cb.sub);assert.equal(r.status,200);pass('genuine revoked session cannot use mediated or direct Storage; current and other account remain');
// A database metadata copy alone cannot recover object bytes: restore to a separate private bucket.
const restoreBucket='fixture-gallery-restore';
r=await req(storage,'/bucket',{token:service,body:{id:restoreBucket,name:restoreBucket,public:false}});assert.ok(success(r),'restore bucket create');
const restoreDirect=(token,k)=>req(storage,'/object/authenticated/'+restoreBucket+'/'+k,{token,method:'GET'});
assert.ok(!success(await restoreDirect(service,keyA)),'metadata alone is not a byte backup');
const backup=await direct(service,keyA);assert.ok(success(backup));const original=Buffer.from(backup.bytes);
const backupKey=randomBytes(32),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',backupKey,iv),encrypted=Buffer.concat([cipher.update(original),cipher.final()]),tag=cipher.getAuthTag();
const decipher=createDecipheriv('aes-256-gcm',backupKey,iv);decipher.setAuthTag(tag);const restored=Buffer.concat([decipher.update(encrypted),decipher.final()]);assert.equal(createHash('sha256').update(restored).digest('hex'),sha);
r=await req(storage,'/object/'+restoreBucket+'/'+keyA,{token:service,body:restored,contentType:'image/png',headers:{'x-upsert':'false'}});assert.ok(success(r),'restore synthetic object');r=await restoreDirect(service,keyA);assert.ok(success(r));assert.equal(createHash('sha256').update(r.bytes).digest('hex'),sha);assert.ok(!success(await restoreDirect(b.access_token,keyA)));assert.ok(!success(await req(storage,'/object/public/'+restoreBucket+'/'+keyA,{method:'GET'})));pass('encrypted in-memory byte backup restores exact private object to separate bucket, public/foreign reads denied');
r=await req(storage,'/object/'+restoreBucket,{token:service,method:'DELETE',body:{prefixes:[keyA]}});assert.ok(success(r));assert.ok(!success(await restoreDirect(service,keyA)));pass('restored synthetic copy removed and absence verified');
r=await req(rest,'/rpc/fixture_write_current',{token:a.access_token,body:{p_expected:ca.sub,p_id:'gallery',p_payload:'deleted'}});assert.equal(r.status,200);assert.equal(r.data,true);r=await mediated(a.access_token,ca.sub);assert.equal(r.status,403);assert.ok(success(await direct(service,keyA)));pass('metadata removal hides file before physical deletion');
r=await req(storage,'/object/'+bucket,{token:service,method:'DELETE',body:{prefixes:[keyA]}});assert.ok(success(r),'actual storage removal '+r.status);assert.ok(!success(await direct(service,keyA)),'deleted byte object inaccessible');assert.ok(success(await direct(service,keyB)),'other owner object remains');pass('actual private object deletion verified, unrelated user file preserved');
