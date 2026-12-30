import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {request as httpRequest} from 'node:http';
import {makeService} from './server.mjs';
import {createPgGatewayRuntime,createBrowserBearerVerifier} from './gateway-pg-runtime.mjs';
import {createWalletReadRuntime} from './wallet-read-runtime.mjs';



const api=new URL(process.env.API_URL??''),db=new URL(process.env.DB_URL??'');
if(api.protocol!=='http:'||!['127.0.0.1','localhost'].includes(api.hostname)||api.port!=='54321'||!['127.0.0.1','localhost'].includes(db.hostname)||db.port!=='54322')throw Error('LOCAL_ONLY');
const anon=process.env.ANON_KEY,service=process.env.SERVICE_ROLE_KEY;assert.ok(anon&&service);
const auth=api.origin+'/auth/v1',verify=createBrowserBearerVerifier({authBase:auth,publicKey:anon,localFixture:true});
const admin=new pg.Pool({connectionString:db.toString(),max:3});let gateway,server,disabledServer;
const gen=()=>randomBytes(32).toString('base64url'),authorityKey=randomUUID(),ns='ravdic_evoai_wallet_private';
async function post(path,body,key=anon){const r=await fetch(auth+path,{method:'POST',headers:{apikey:key,authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify(body),redirect:'error'});assert.ok(r.ok,'local Auth status='+r.status);return r.json();}
async function account(){const email='sync-'+randomUUID()+'@example.test',password='Fixture-'+gen(),u=await post('/admin/users',{email,password,email_confirm:true},service);await admin.query("INSERT INTO public.ravdic_user_products(user_id,product_key,allowed) VALUES($1,'evoai',true)",[u.id]);await admin.query("INSERT INTO ravdic_desktop_grant_private.pilot_subjects(subject_id,enabled,allowed_until) VALUES($1,true,statement_timestamp()+interval '1 day')",[u.id]);return {id:u.id,email,password};}
try{
 await admin.query("UPDATE ravdic_desktop_grant_private.control SET mode='pilot',authority_key=$1",[authorityKey]);
 const pwd=gen();await admin.query("CREATE ROLE gateway_wallet_read_login LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+pwd+"'; GRANT ravdic_evoai_gateway TO gateway_wallet_read_login");
 const url=new URL(db.toString());url.username='gateway_wallet_read_login';url.password=pwd;gateway=new pg.Pool({connectionString:url.toString(),max:5});
 const runtime=createPgGatewayRuntime({pool:gateway,authorityKey,activeKeyVersion:'local',keyring:new Map([['local',randomBytes(32)]]),accessTtlMs:600000,refreshTtlMs:86400000}),wallet=createWalletReadRuntime({pool:gateway,enabled:true});
 async function device(a,id){const login=await post('/token?grant_type=password',{email:a.email,password:a.password}),proof=await verify(login.access_token),v=gen(),uri='http://127.0.0.1:49157/callback',flow=await runtime.beginBrowser({redirectUri:uri,state:gen(),challenge:createHash('sha256').update(v).digest('base64url'),method:'site'});const consent=await runtime.finishBrowser({...flow,proof,approve:true});assert.ok(consent?.code);const ex=await runtime.backend.exchange({body:{clientId:'evoai-desktop',code:consent.code,verifier:v,redirectUri:uri},idempotencyKey:randomUUID()});assert.equal(ex.status,200);const bearer=ex.data.access;const reg=await runtime.backend.registerDevice({bearer,body:{deviceId:id,name:'Fixture',platform:'windows',version:'1'},idempotencyKey:randomUUID()});assert.equal(reg.status,200);return {userId:a.id,deviceId:id,bearer};}
 const a=await account(),b=await account(),d1=await device(a,'sync-a1'),d2=await device(a,'sync-a2'),d3=await device(b,'sync-b1');
 assert.equal((await wallet.getBalance(d1)).status,503);
 const origin='https://gateway.fixture.invalid',config={enabled:true,origin,loginPath:'/evoai/login',methods:['site'],proxyToken:gen(),rateKey:randomBytes(32),walletReadsEnabled:true,serveLoginAssets:false};
 server=makeService(config,{runtime,verifyBrowserBearer:verify,walletReadsRuntime:wallet});
 disabledServer=makeService({...config,walletReadsEnabled:false},{runtime,verifyBrowserBearer:verify});
 const listen=s=>new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',resolve);});await listen(server);await listen(disabledServer);
 let callNumber=0;
 function http(s,method,path,{bearer,body,idempotencyKey,version='1'}={}){
  return new Promise((resolve,reject)=>{const bytes=body===undefined?null:Buffer.from(JSON.stringify(body));const headers={host:new URL(origin).host,'x-ravdic-proxy-token':config.proxyToken,'x-ravdic-client-ip':'127.0.0.'+(2+(callNumber++%16)),'x-ravdic-version':version,...(bearer?{authorization:'Bearer '+bearer}:{}),...(idempotencyKey?{'idempotency-key':idempotencyKey}:{}),...(bytes?{'content-type':'application/json','content-length':bytes.length}:{})};
   const req=httpRequest({hostname:'127.0.0.1',port:s.address().port,path,method,headers},res=>{const parts=[];res.on('data',x=>parts.push(x));res.on('end',()=>{let value=null;try{value=JSON.parse(Buffer.concat(parts).toString());}catch{}if(res.statusCode===200){assert.equal(value?.version,1);resolve({status:200,data:value.data});}else resolve({status:res.statusCode});});});req.setTimeout(15000,()=>req.destroy(Error('fixture HTTP timeout')));req.on('error',reject);req.end(bytes??undefined);
  });
 }


 const get=(d,path)=>http(server,'GET',path,d);
 assert.equal((await http(disabledServer,'GET','/v1/balance',d1)).status,503);
 assert.equal((await get(d1,'/v1/balance')).status,503);
 await admin.query("UPDATE "+ns+".control SET mode='pilot'");
 assert.equal((await get(d1,'/v1/balance')).status,503);
 await admin.query("UPDATE public.ravdic_currencies SET is_enabled=true,spending_enabled=true WHERE currency_code='RUB'");
 assert.equal((await get(d1,'/v1/balance')).status,503,'missing wallet is not zero');
 await admin.query("INSERT INTO public.ravdic_wallets(user_id,currency_code,balance_minor,reserved_minor) VALUES($1,'RUB',9007199254740993,123),($2,'RUB',777,0)",[a.id,b.id]);
 await admin.query("INSERT INTO public.ravdic_wallet_fund_balances VALUES($1,'RUB','synthetic',9007199254740993,123),($2,'RUB','synthetic',777,0)",[a.id,b.id]);
 const balance=await get(d1,'/v1/balance'),second=await get(d2,'/v1/balance'),foreign=await get(d3,'/v1/balance');assert.equal(balance.status,200);assert.equal(balance.data.available,'9007199254740870');assert.equal(balance.data.reserved,'123');assert.deepEqual(second,balance);assert.equal(foreign.data.available,'777');
 const entry=randomUUID(),other=randomUUID(),bEntry=randomUUID(),svc=randomUUID(),svcOther=randomUUID(),req=randomUUID(),reqOther=randomUUID();
 await admin.query("INSERT INTO public.ravdic_wallet_ledger(entry_id,user_id,currency_code,operation_type,amount_minor,product_key) VALUES($1,$2,'RUB','charge',-99,'evoai'),($3,$2,'RUB','charge',-88,'ai-studio'),($4,$5,'RUB','charge',-777,'evoai')",[entry,a.id,other,bEntry,b.id]);
 await admin.query("INSERT INTO public.ravdic_billing_services(service_id,product_key,service_key) VALUES($1,'evoai','fixture-model'),($2,'ai-studio','other-model')",[svc,svcOther]);
 await admin.query("INSERT INTO public.ravdic_usage_requests VALUES($1,$2,$3,'RUB'),($4,$2,$5,'RUB')",[req,a.id,svc,reqOther,svcOther]);
 await admin.query("INSERT INTO public.ravdic_usage_settlements(request_id,user_id,currency_code,ledger_entry_id,amount_minor) VALUES($1,$2,'RUB',$3,99),($4,$2,'RUB',$5,88)",[req,a.id,entry,reqOther,other]);
 const ledger=await get(d1,'/v1/transactions'),foreignLedger=await get(d3,'/v1/transactions'),usage=await get(d1,'/v1/usage');
 assert.equal(ledger.status,200);assert.deepEqual(ledger.data.items.map(x=>x.amount).sort(),['-88','-99']);assert.deepEqual(foreignLedger.data.items.map(x=>x.amount),['-777']);
 assert.equal(usage.status,200);assert.equal(usage.data.items.length,1);assert.equal(usage.data.items[0].amount,'-99');assert.equal(usage.data.items[0].category,'fixture-model');assert.equal(Object.hasOwn(usage.data.items[0],'owner'),false);
 await admin.query("INSERT INTO public.fixture_wallet_restrictions VALUES($1,'RUB',true)",[a.id]);assert.equal((await get(d1,'/v1/balance')).status,503);assert.equal((await get(d1,'/v1/transactions')).status,200);
 await admin.query("UPDATE public.ravdic_currencies SET spending_enabled=false WHERE currency_code='RUB'");assert.equal((await get(d3,'/v1/balance')).status,503);
 const before=await admin.query("SELECT balance_minor::text,reserved_minor::text FROM public.ravdic_wallets WHERE user_id=$1",[a.id]);assert.deepEqual(before.rows,[{balance_minor:'9007199254740993',reserved_minor:'123'}]);
 const rights=await admin.query("SELECT has_table_privilege('ravdic_evoai_gateway','public.ravdic_wallets','UPDATE') AS change,has_table_privilege('ravdic_evoai_gateway','public.ravdic_wallet_ledger','SELECT') AS raw");assert.deepEqual(rights.rows,[{change:false,raw:false}]);
 console.log('ACTUAL_HTTP_SHARED_WALLET_READONLY=PASS;EXACT_BIGINT;OWNER_ISOLATION;PRODUCT_USAGE_FILTER;NO_FAKE_ZERO;READ_ONLY_DB');
}finally{for(const s of [server,disabledServer])if(s?.listening)await new Promise(resolve=>s.close(resolve));if(gateway)await gateway.end();await admin.end();}
