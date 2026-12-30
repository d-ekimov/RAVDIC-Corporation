// Gateway-only deterministic Telegram link issuance. Raw material never enters SQL or logs.
// Request digest key is stable across issue-key rotation. The proof key is separately shared
// with verified bot ingress; neither bot receives request digest or issuance key material.
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,version=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/,idem=/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/;
const sep=Buffer.from([0]),isKey=x=>Buffer.isBuffer(x)&&x.length===32,uuidBytes=x=>Buffer.from(x.replaceAll('-',''),'hex');
const hmac=(key,...parts)=>{const h=createHmac('sha256',key);for(const p of parts)h.update(p);return h.digest();};
export function telegramProofMac({proofKey,attempt,linkHash,code}){
 if(!isKey(proofKey)||typeof attempt!=='string'||!uuid.test(attempt)||!isKey(linkHash)||typeof code!=='string'||!/^\d{6}$/.test(code))throw Error('Invalid Telegram proof input');
 return hmac(proofKey,'ravdic-evoai-telegram-link-v2\0',uuidBytes(attempt),sep,linkHash,sep,Buffer.from(code,'ascii'));
}
export function createTelegramLinkIssueCodec({issueKeys,activeKeyVersion,requestDigestKey,proofKey,forbiddenKeys=[]}){
 if(!(issueKeys instanceof Map)||issueKeys.size<1||issueKeys.size>8||typeof activeKeyVersion!=='string'||!version.test(activeKeyVersion)||!issueKeys.has(activeKeyVersion)||!isKey(requestDigestKey)||!isKey(proofKey)||!Array.isArray(forbiddenKeys)||forbiddenKeys.some(k=>!isKey(k)))throw Error('Invalid Telegram issue settings');
 const keys=new Map();for(const [v,k] of issueKeys){if(typeof v!=='string'||!version.test(v)||!isKey(k))throw Error('Invalid Telegram issue key');keys.set(v,Buffer.from(k));}
 const requestKey=Buffer.from(requestDigestKey),proof=Buffer.from(proofKey),materials=[requestKey,proof,...keys.values()];
 for(let i=0;i<materials.length;i++){if(forbiddenKeys.some(k=>timingSafeEqual(k,materials[i])))throw Error('Telegram keys must be independent');for(let j=0;j<i;j++)if(timingSafeEqual(materials[i],materials[j]))throw Error('Telegram keys must be independent');}
 const requestDigest=idempotencyKey=>{if(typeof idempotencyKey!=='string'||!idem.test(idempotencyKey))throw Error('Invalid Telegram request identity');return hmac(requestKey,'ravdic-evoai-telegram-begin-request-v1\0',Buffer.from(idempotencyKey,'ascii'));};
 const derive=({attempt,sessionId,requestDigest,keyVersion})=>{
  if(typeof attempt!=='string'||!uuid.test(attempt)||typeof sessionId!=='string'||!uuid.test(sessionId)||!isKey(requestDigest)||typeof keyVersion!=='string'||!version.test(keyVersion)||!keys.has(keyVersion))throw Error('Unknown or invalid Telegram issue identity');
  const key=keys.get(keyVersion),seed=[uuidBytes(attempt),sep,uuidBytes(sessionId),sep,requestDigest];
  const link=hmac(key,'ravdic-evoai-telegram-link-issue-v1\0',...seed).toString('base64url'),linkHash=createHash('sha256').update(link,'ascii').digest();
  // Rejection sampling (not biased modulo): uniform six ASCII digits, deterministic retry.
  let number;
  for(let i=0;i<1024;i++){const c=Buffer.alloc(4);c.writeUInt32BE(i);const v=hmac(key,'ravdic-evoai-telegram-code-issue-v1\0',...seed,sep,c).readUInt32BE(0);if(v<4294000000){number=v%1000000;break;}}
  if(number===undefined)throw Error('Telegram code derivation unavailable');
  const code=String(number).padStart(6,'0'),codeMac=telegramProofMac({proofKey:proof,attempt,linkHash,code});
  return{link,code,linkHash,codeMac};
 };
 return Object.freeze({activeKeyVersion,requestDigest,derive});
}
