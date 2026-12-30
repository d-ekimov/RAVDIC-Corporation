// Read only explicitly approved, protected systemd credential files. No environment raw keys.
// CREDENTIALS_DIRECTORY must be the exact private directory supplied by the service manager;
// file basenames are fixed, symlinks/non-regular/inaccessible/shared files fail closed.
import {constants,openSync,fstatSync,readFileSync,closeSync,lstatSync,realpathSync} from 'node:fs';
import {isAbsolute,join,normalize} from 'node:path';
import {createTelegramLinkIssueCodec} from './telegram-link-issue-codec.mjs';
function ownerOk(stat){const uid=typeof process.geteuid==='function'?process.geteuid():null;return uid!==null&&(stat.uid===0||stat.uid===uid);}
function credentialDirectory(value){
 if(typeof value!=='string'||!isAbsolute(value)||normalize(value)!==value||realpathSync(value)!==value)throw Error('Protected Telegram credential directory required');
 const d=lstatSync(value);if(!d.isDirectory()||d.isSymbolicLink()||!ownerOk(d)||(d.mode&0o077)!==0)throw Error('Protected Telegram credential directory required');return value;
}
function readCredential(dir,path,name){
 if(typeof path!=='string'||path!==join(dir,name)||realpathSync(path)!==path)throw Error('Fixed Telegram credential path required');
 let fd;
 try{fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);const s=fstatSync(fd);
  if(!s.isFile()||!ownerOk(s)||(s.mode&0o077)!==0||s.size<1||s.size>65536)throw Error('Protected Telegram credential file required');
  const raw=readFileSync(fd,'utf8').trim();if(!raw||raw.length>65536)throw Error('Invalid Telegram credential');return raw;
 }finally{if(fd!==undefined)closeSync(fd);}
}
function parseKey(raw){
 if(typeof raw!=='string'||! /^[A-Za-z0-9+/]{43}=$/.test(raw))throw Error('Invalid Telegram key encoding');
 const b=Buffer.from(raw,'base64');if(b.length!==32||b.toString('base64')!==raw)throw Error('Invalid Telegram key');return b;
}
export function loadTelegramIssueCodec(env,forbiddenKeys=[]){
 if(env.EVOAI_TELEGRAM_ENABLED!=='true'||env.EVOAI_TELEGRAM_APPROVED!=='true')throw Error('Explicit Telegram pilot approval required');
 const dir=credentialDirectory(env.CREDENTIALS_DIRECTORY);
 const ringRaw=readCredential(dir,env.EVOAI_TELEGRAM_ISSUE_KEYRING_FILE,'telegram-issue-keyring.json');let ring;try{ring=JSON.parse(ringRaw);}catch{throw Error('Invalid Telegram issue keyring');}
 // Canonical compact JSON eliminates duplicate/ambiguous version entries.
 if(!ring||Object.getPrototypeOf(ring)!==Object.prototype||JSON.stringify(ring)!==ringRaw)throw Error('Invalid Telegram issue keyring');
 const issueKeys=new Map(Object.entries(ring).map(([v,k])=>[v,parseKey(k)]));
 const requestDigestKey=parseKey(readCredential(dir,env.EVOAI_TELEGRAM_REQUEST_DIGEST_KEY_FILE,'telegram-request-digest-key'));
 const proofKey=parseKey(readCredential(dir,env.EVOAI_TELEGRAM_PROOF_KEY_FILE,'telegram-proof-key'));
 return createTelegramLinkIssueCodec({issueKeys,activeKeyVersion:env.EVOAI_TELEGRAM_ACTIVE_ISSUE_KEY_VERSION,requestDigestKey,proofKey,forbiddenKeys});
}
