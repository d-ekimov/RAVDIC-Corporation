import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const db=new URL(process.env.DB_URL??'');if(!['127.0.0.1','localhost'].includes(db.hostname)||db.protocol!=='postgresql:'||db.port!=='54322')throw Error('LOCAL_FIXTURE_ONLY');
const run=(url,s)=>execFileSync('psql',[url,'-v','ON_ERROR_STOP=1','-At','-c',s],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const root=db.toString(),pwd=randomBytes(24).toString('base64url'),local=new URL(root);
run(root,"CREATE ROLE gateway_fixture_login LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+pwd+"'; GRANT ravdic_evoai_gateway TO gateway_fixture_login");
local.username='gateway_fixture_login';local.password=pwd;
const prefix='SET ROLE ravdic_evoai_gateway; ';
assert.match(run(local.toString(),prefix+"SELECT ravdic_desktop_grant_private.gateway_health('11111111-1111-4111-8111-111111111111')"),/f$/);
const denied=[
 'SELECT * FROM auth.users LIMIT 1','SELECT * FROM auth.sessions LIMIT 1','SELECT * FROM public.ravdic_user_products LIMIT 1',
 'SELECT * FROM public.ravdic_profiles LIMIT 1','SELECT * FROM storage.objects LIMIT 1',
 'SELECT * FROM ravdic_desktop_grant_private.app_sessions LIMIT 1','SELECT * FROM ravdic_desktop_grant_private.credential_receipts LIMIT 1',
 "SELECT public.ravdic_user_has_product_access('11111111-1111-4111-8111-111111111111','evoai')",
 "SELECT ravdic_desktop_grant_private.profile_projection('11111111-1111-4111-8111-111111111111')",
 "SELECT ravdic_desktop_grant_private.consume_grant('invalid','invalid','http://127.0.0.1:49152/callback','11111111-1111-4111-8111-111111111111')",
 "SET ROLE service_role","SET ROLE authenticated"
];
for(const q of denied){let failed=false;try{run(local.toString(),prefix+q);}catch(e){failed=true;assert.match(String(e.stderr??''),/permission denied|must be member/i,q);}assert.equal(failed,true,q);}
assert.match(run(local.toString(),prefix+"SELECT ravdic_desktop_grant_private.execute_action('invalid','logout','key','{}'::jsonb)"),/"status": 400/);
console.log('PRIVATE_GATEWAY_ROLE_NO_DIRECT_DATA_OR_ADMIN_ACCESS_PASS');
