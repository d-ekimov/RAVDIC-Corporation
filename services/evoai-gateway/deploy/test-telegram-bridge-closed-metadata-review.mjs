// Disposable local PostgreSQL only. No live credentials, provider calls, or bot events.
import pg from 'pg';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {rootCertificates} from 'node:tls';
import {mkdtemp,chmod,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createProtectedCredentialStore,bootstrapBotIdentities} from '../src/telegram-bot-bootstrap-candidate.mjs';
import {holdClosedMetadata} from './telegram-bridge-closed-metadata-review.mjs';
const db=new URL(process.env.DB_URL??'');if(db.protocol!=='postgresql:'||db.hostname!=='127.0.0.1'||db.port!=='54322')throw Error('LOCAL_ONLY');
const bots=['evo','vexa'],role=b=>'ravdic_evoai_telegram_'+b,login=b=>role(b)+'_login',ns='ravdic_evoai_telegram_private';
const conn=async(url=db)=>{const c=new pg.Client({connectionString:url.toString(),ssl:false});await c.connect();return c;};
const url=(b,p)=>{const u=new URL(db);u.username=login(b);u.password=p;return u.toString();};
const dir=await mkdtemp(join(tmpdir(),'evoai-tg-closed-metadata-'));await chmod(dir,0o700);
const store=createProtectedCredentialStore({destination:join(dir,'creds'),connectionUrl:url,proofKey:randomBytes(32).toString('base64'),ca:rootCertificates[0]});
let admin,lock,other,held;
try{
 await bootstrapBotIdentities({connectAdmin:()=>conn(),connectLogin:(b,p)=>conn(url(b,p)),store});
 admin=await conn();lock=await conn();other=await conn();
 await other.query("SET lock_timeout='200ms'");
 held=await holdClosedMetadata(lock);
 // Current closed state is locked throughout startup: even an external concurrent admin write
 // to the gate cannot change it until explicit metadata postflight and ROLLBACK.
 await assert.rejects(other.query("UPDATE "+ns+".control SET mode='pilot'"),e=>e.code==='55P03');
 await held.verifyAndRelease();held=null;
 await other.query("UPDATE "+ns+".control SET mode='pilot'");
 await assert.rejects(holdClosedMetadata(lock),/BRIDGE_CLOSED_METADATA_STOP/);
 await other.query("UPDATE "+ns+".control SET mode='disabled'");
 await other.query('GRANT '+role('vexa')+' TO '+login('evo')+' WITH ADMIN FALSE, INHERIT FALSE, SET TRUE');
 await assert.rejects(holdClosedMetadata(lock),/BRIDGE_CLOSED_METADATA_STOP/);
 await other.query('REVOKE '+role('vexa')+' FROM '+login('evo'));
 held=await holdClosedMetadata(lock);
 // Role metadata can change independently of table locks: postflight detects that drift.
 await other.query('GRANT '+role('vexa')+' TO '+login('evo')+' WITH ADMIN FALSE, INHERIT FALSE, SET TRUE');
 await assert.rejects(held.verifyAndRelease(),/BRIDGE_CLOSED_METADATA_STOP/);await held.abort();held=null;
 await other.query('REVOKE '+role('vexa')+' FROM '+login('evo'));
 held=await holdClosedMetadata(lock);await held.verifyAndRelease();held=null;
 assert.equal((await admin.query('SELECT mode FROM '+ns+'.control')).rows[0].mode,'disabled');
 for(const t of ['pilot_subjects','attempts','links','bot_receipts','begin_requests'])assert.equal((await admin.query('SELECT count(*)::int AS n FROM '+ns+'.'+t)).rows[0].n,0);
 console.log('ACTUAL_LOCAL_BRIDGE_CLOSED_METADATA_LOCK=PASS;GATE_DISABLED;CONCURRENT_GATE_WRITE_BLOCKED;ROLE_SCOPE_PRE_POST;ROLE_DRIFT_REJECTED;ROLLBACK;NO_USER_DATA');
}finally{
 if(held)await held.abort();for(const c of [lock,other])if(c)await c.end();
 if(admin){await admin.query("UPDATE "+ns+".control SET mode='disabled'");for(const b of bots){await admin.query('ALTER ROLE '+login(b)+' NOLOGIN');await admin.query('REVOKE '+role(b)+' FROM '+login(b));await admin.query('DROP ROLE '+login(b));}await admin.end();}
 if(store.published())store.remove();await rm(dir,{recursive:true,force:true});
}
