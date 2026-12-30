// Read only explicitly approved, protected systemd credential files. No environment raw keys.
// CREDENTIALS_DIRECTORY must be the exact private directory supplied by the service manager;
// file basenames are fixed, symlinks/non-regular/inaccessible/shared files fail closed.
import {constants,openSync,fstatSync,readFileSync,closeSync,lstatSync,realpathSync} from 'node:fs';
import {isAbsolute,join,normalize} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createTelegramLinkIssueCodec} from './telegram-link-issue-codec.mjs';
function ownerOk(stat){const uid=typeof process.geteuid==='function'?process.geteuid():null;return uid!==null&&(stat.uid===0||stat.uid===uid);}
// systemd >=254 may expose a private root-owned ACL to the service UID. Stat group
// bits are the ACL mask, not the owning group's effective rights. Accept ONLY that
// exact ACL on a canonical system service read-only credential mount, never UNIX
// group permissions. Inspect the already-open inode via child fd 3, not its contents.
function protectedSystemdMount(dir){
 if(!/^\/run\/credentials\/[A-Za-z0-9_.@:-]+\.service$/.test(dir))return false;
 try{
  const rows=readFileSync('/proc/self/mountinfo','utf8').trim().split('\n').map(l=>l.split(' ')).filter(a=>a[4]===dir);
  if(rows.length!==1)return false;const a=rows[0],sep=a.indexOf('-'),opts=new Set(a[5].split(','));
  return sep>=6&&['tmpfs','ramfs'].includes(a[sep+1])&&['ro','nosuid','nodev','noexec'].every(x=>opts.has(x))&&!opts.has('rw');
 }catch{return false;}
}
function exactSystemdAcl(fd,stat,dir,isDir){
 const uid=process.geteuid?.(),mode=stat.mode&0o7777,perm=isDir?'r-x':'r--';
 if(!Number.isInteger(uid)||uid<=0||stat.uid!==0||stat.gid!==0||mode!==(isDir?0o550:0o440)||!protectedSystemdMount(dir))return false;
 try{
  const result=spawnSync('/usr/bin/getfacl',['-c','-n','-p','--','/proc/self/fd/3'],{
   stdio:['ignore','pipe','ignore',fd],encoding:'utf8',timeout:2000,maxBuffer:8192,env:{LANG:'C',LC_ALL:'C'}
  });
  const expected=['user::'+perm,'user:'+uid+':'+perm,'group::---','mask::'+perm,'other::---'].join('\n');
  return result.status===0&&!result.error&&typeof result.stdout==='string'&&result.stdout.trimEnd()===expected;
 }catch{return false;}
}
function protectedMode(fd,stat,dir,isDir){
 return ownerOk(stat)&&((stat.mode&0o077)===0||exactSystemdAcl(fd,stat,dir,isDir));
}
function credentialDirectory(value){
 if(typeof value!=='string'||!isAbsolute(value)||normalize(value)!==value||realpathSync(value)!==value)throw Error('Protected Telegram credential directory required');
 const d=lstatSync(value);let fd;try{
  if(!d.isDirectory()||d.isSymbolicLink())throw Error('Protected Telegram credential directory required');
  fd=openSync(value,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);const s=fstatSync(fd);
  if(!s.isDirectory()||s.dev!==d.dev||s.ino!==d.ino||!protectedMode(fd,s,value,true))throw Error('Protected Telegram credential directory required');return value;
 }finally{if(fd!==undefined)closeSync(fd);}
}
function readCredential(dir,path,name){
 if(typeof path!=='string'||path!==join(dir,name)||realpathSync(path)!==path)throw Error('Fixed Telegram credential path required');
 let fd;
 try{fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);const s=fstatSync(fd);
  if(!s.isFile()||!protectedMode(fd,s,dir,false)||s.size<1||s.size>65536)throw Error('Protected Telegram credential file required');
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
