import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
const db=new URL(process.env.DB_URL??'');if(db.protocol!=='postgresql:'||!['127.0.0.1','localhost'].includes(db.hostname)||db.port!=='54322')throw Error('LOCAL_FIXTURE_ONLY');
const dir='docs/ai-catalog-preview/';const psql=(...args)=>execFileSync('psql',[db.toString(),'-v','ON_ERROR_STOP=1',...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']});
const whole=readFileSync(dir+'legacy-admin-session-synthetic-fixture.sql','utf8'),marker='CREATE TABLE public.legacy_fixture_manifest';
if(whole.split(marker).length!==2)throw Error('fixture anchor');let fixture=whole.slice(whole.indexOf(marker));
fixture=fixture.replaceAll("BEGIN RETURN 'ok'; END","BEGIN IF NOT public.ravdic_has_permission('users.read') THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF; RETURN 'ok'; END");
writeFileSync(dir+'legacy-admin-real-only-fixture.sql',fixture);
psql('-f',dir+'legacy-admin-real-only-fixture.sql');
const rows=psql('-At','-F','|','-c','SELECT expected_md5,md5(pg_get_functiondef(to_regprocedure(qualified_name))) FROM public.legacy_fixture_manifest ORDER BY expected_md5').trim().split('\n').map(l=>l.split('|'));if(rows.length!==20)throw Error('fixture count');
let sql=readFileSync(dir+'legacy-admin-session-draft.sql','utf8');
for(const [a,b] of rows){if(!/^[a-f0-9]{32}$/.test(a)||!/^[a-f0-9]{32}$/.test(b)||sql.split(a).length!==2)throw Error('fixture hash');sql=sql.replace(a,b);}
if(!sql.endsWith('ROLLBACK;\n')||sql.match(/ROLLBACK;/g).length!==1)throw Error('rollback guard');
writeFileSync(dir+'legacy-admin-real-install-fixture.sql',sql.replace(/ROLLBACK;\n$/,'COMMIT;\n'));
psql('-f',dir+'legacy-admin-real-install-fixture.sql');psql('-c',"NOTIFY pgrst,'reload schema'");
