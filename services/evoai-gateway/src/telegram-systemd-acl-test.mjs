// Real root-owned fake ACL fixture. No live credential files are read.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {loadTelegramIssueCodec} from './telegram-credential-config.mjs';
const [dir,expect]=process.argv.slice(2);
if(!['pass','reject'].includes(expect)||!dir?.startsWith('/run/credentials/evoai-acl-fixture'))throw Error('LOCAL_ACL_FIXTURE_ONLY');
const env={EVOAI_TELEGRAM_ENABLED:'true',EVOAI_TELEGRAM_APPROVED:'true',EVOAI_TELEGRAM_ACTIVE_ISSUE_KEY_VERSION:'v1',
 CREDENTIALS_DIRECTORY:dir,EVOAI_TELEGRAM_ISSUE_KEYRING_FILE:join(dir,'telegram-issue-keyring.json'),EVOAI_TELEGRAM_REQUEST_DIGEST_KEY_FILE:join(dir,'telegram-request-digest-key'),EVOAI_TELEGRAM_PROOF_KEY_FILE:join(dir,'telegram-proof-key')};
const call=()=>loadTelegramIssueCodec(env);
if(expect==='reject'){assert.throws(call);console.log('ACL_FIXTURE_REJECTED');}
else {const c=call(),d=c.requestDigest('fixture-acl-identity');assert.equal(d.length,32);console.log('ACL_FIXTURE_ACCEPTED');}
