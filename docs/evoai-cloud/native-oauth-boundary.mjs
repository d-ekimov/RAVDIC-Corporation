// Real disposable Supabase Auth OAuth-server boundary rehearsal; never use production.
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const api=new URL(process.env.API_URL??''),db=new URL(process.env.DB_URL??'');
if(!['127.0.0.1','localhost'].includes(api.hostname)||!['127.0.0.1','localhost'].includes(db.hostname)||api.protocol!=='http:'||db.protocol!=='postgresql:'||api.port!=='54321'||db.port!=='54322')throw Error('LOCAL_FIXTURE_ONLY');
const anon=process.env.ANON_KEY,service=process.env.SERVICE_ROLE_KEY;assert.ok(anon&&service);
const aidRe=/^[A-Za-z0-9_-]{16,512}$/;
const uidRe=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const gen=()=>randomBytes(32).toString('base64url');
const s256=v=>createHash('sha256').update(v).digest('base64url');
const claims=t=>JSON.parse(Buffer.from(t.split('.')[1],'base64url').toString('utf8'));
function sql(s){return execFileSync('psql',[db.toString(),'-v','ON_ERROR_STOP=1','-At','-c',s],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();}
async function request(path,{method='GET',token=anon,body,form=false,auth=true,origin}={}){const base=auth?'/auth/v1':'/rest/v1';const r=await fetch(api.origin+base+path,{method,headers:{apikey:token===service?service:anon,authorization:'Bearer '+token,'content-type':form?'application/x-www-form-urlencoded':'application/json',...(origin?{origin,referer:origin+'/oauth/consent'}:{})},redirect:'manual',...(body===undefined?{}:{body:form?new URLSearchParams(body):JSON.stringify(body)})});return{status:r.status,location:r.headers.get('location'),body:await r.json().catch(()=>({}))};}
function status(x,want,label){assert.ok(want.includes(x.status),label+' status='+x.status);}
const email='native-oauth-fixture@example.test',password='Fixture-'+gen();
const created=await request('/admin/users',{method:'POST',token:service,body:{email,password,email_confirm:true}});status(created,[200,201],'create synthetic user');const user=created.body.id;assert.ok(uidRe.test(user));
const logged=await request('/token?grant_type=password',{method:'POST',body:{email,password}});status(logged,[200],'ordinary login');const ordinary=logged.body.access_token;assert.equal(claims(ordinary).sub,user);
const callback='http://127.0.0.1:49152/callback',different='http://127.0.0.1:49153/callback';
const registration=await request('/admin/oauth/clients',{method:'POST',token:service,body:{client_name:'Synthetic native client',redirect_uris:[callback],client_type:'public',token_endpoint_auth_method:'none'}});
status(registration,[200,201],'native registration');const client=registration.body.client_id??registration.body.id;assert.ok(uidRe.test(client));
const verifier=gen(),state=gen();
function params(redirect=callback,challenge=s256(verifier),s=state){return new URLSearchParams({client_id:client,redirect_uri:redirect,response_type:'code',scope:'profile email',state:s,code_challenge:challenge,code_challenge_method:'S256'});}
const alien=await request('/oauth/authorize?'+params('https://not-approved.invalid/callback'));
assert.ok(!alien.location?.startsWith('https://not-approved.invalid/'),'external redirect accepted');
const dynamic=await request('/oauth/authorize?'+params(different,s256(gen()),gen()));
const location=dynamic.location?new URL(dynamic.location):null;
const dynamicAccepted=!!(location?.searchParams.get('authorization_id'));
console.log('NATIVE_DIFFERENT_PORT_AUTHORIZATION='+String(dynamicAccepted));
const start=await request('/oauth/authorize?'+params());status(start,[302,303],'authorization start');
const consent=new URL(start.location),authorizationId=consent.searchParams.get('authorization_id');if(!authorizationId)console.log('AUTH_START_DIAGNOSTIC',JSON.stringify({path:consent.pathname,params:[...consent.searchParams.keys()],error:consent.searchParams.get('error'),description:consent.searchParams.get('error_description')}));assert.ok(authorizationId&&aidRe.test(authorizationId),'authorization request id');assert.ok(['127.0.0.1','localhost'].includes(consent.hostname));const siteOrigin=consent.origin;
const details=await request('/oauth/authorizations/'+authorizationId,{token:ordinary,origin:siteOrigin});status(details,[200],'authenticated consent details');
assert.equal(details.body.client.id,client);assert.equal(details.body.user.id,user);
const accepted=await request('/oauth/authorizations/'+authorizationId+'/consent',{method:'POST',token:ordinary,origin:siteOrigin,body:{action:'approve'}});status(accepted,[200],'consent');
const back=new URL(accepted.body.redirect_url);assert.equal(back.origin+back.pathname,callback);assert.equal(back.searchParams.get('state'),state);assert.equal(back.searchParams.has('access_token'),false);assert.equal(back.searchParams.has('refresh_token'),false);const code=back.searchParams.get('code');assert.ok(code);
function exchange(code,verifier,redirect=callback){return request('/oauth/token',{method:'POST',form:true,body:{client_id:client,grant_type:'authorization_code',code,code_verifier:verifier,redirect_uri:redirect}});}
const invalid=await exchange(code,gen());assert.ok(invalid.status>=400,'wrong PKCE verifier accepted');
// If the server invalidates the code on a wrong verifier, re-authorize to prove valid flow separately.
let traded=await exchange(code,verifier);let replayCode=code;
if(traded.status!==200){const v2=gen(),s2=gen();const retry=await request('/oauth/authorize?'+params(callback,s256(v2),s2));status(retry,[302,303],'second authorization');const aid=new URL(retry.location).searchParams.get('authorization_id');assert.ok(aid&&aidRe.test(aid));const d=await request('/oauth/authorizations/'+aid,{token:ordinary,origin:siteOrigin});status(d,[200],'second consent details');let target=d.body.redirect_url;if(!target){const c=await request('/oauth/authorizations/'+aid+'/consent',{method:'POST',token:ordinary,origin:siteOrigin,body:{action:'approve'}});status(c,[200],'second consent');target=c.body.redirect_url;}const u=new URL(target);assert.equal(u.origin+u.pathname,callback);assert.equal(u.searchParams.get('state'),s2);replayCode=u.searchParams.get('code');assert.ok(replayCode);traded=await exchange(replayCode,v2);status(traded,[200],'valid code');const replay=await exchange(replayCode,v2);assert.ok(replay.status>=400,'used code accepted');}
else {const replay=await exchange(replayCode,verifier);assert.ok(replay.status>=400,'used code accepted');}
const access=traded.body.access_token,refresh=traded.body.refresh_token;assert.ok(access&&refresh);const c=claims(access);assert.equal(c.sub,user);assert.equal(c.client_id,client);assert.equal(c.role,'authenticated');assert.ok(uidRe.test(c.session_id));
sql("CREATE TABLE public.native_oauth_fixture (user_id uuid NOT NULL, marker text NOT NULL); ALTER TABLE public.native_oauth_fixture ENABLE ROW LEVEL SECURITY; GRANT SELECT ON public.native_oauth_fixture TO authenticated; CREATE POLICY native_owner ON public.native_oauth_fixture FOR SELECT TO authenticated USING(user_id=auth.uid()); INSERT INTO public.native_oauth_fixture VALUES('"+user+"','owner'),('11111111-1111-4111-8111-111111111111','foreign'); NOTIFY pgrst,'reload schema';");
let visible=false;
for(let i=0;i<30;i++){const r=await request('/native_oauth_fixture?select=marker',{auth:false,token:access});if(r.status===200){assert.deepEqual(r.body,[{marker:'owner'}]);visible=true;break;}await new Promise(r=>setTimeout(r,500));}
assert.equal(visible,true,'OAuth bearer did not obey ordinary owner RLS');
sql("CREATE POLICY native_no_oauth ON public.native_oauth_fixture AS RESTRICTIVE FOR SELECT TO authenticated USING((auth.jwt()->>'client_id') IS NULL);");
const denied=await request('/native_oauth_fixture?select=marker',{auth:false,token:access});status(denied,[200],'restricted OAuth');assert.deepEqual(denied.body,[]);
const own=await request('/native_oauth_fixture?select=marker',{auth:false,token:ordinary});status(own,[200],'ordinary after restriction');assert.deepEqual(own.body,[{marker:'owner'}]);
const next=await request('/oauth/token',{method:'POST',form:true,body:{client_id:client,grant_type:'refresh_token',refresh_token:refresh}});status(next,[200],'OAuth refresh');assert.equal(claims(next.body.access_token).sub,user);assert.equal(claims(next.body.access_token).client_id,client);
console.log('NATIVE_OAUTH_REAL_PKCE_REPLAY_RLS_BOUNDARY_PASS');
