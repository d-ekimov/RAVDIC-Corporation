import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {eventDigest,eventWire,batchKey,validateBatch,decodeStored,normalizeCategories,createCursorCodec} from './sync-wire-v1.mjs';
const userId=randomUUID(),deviceId='fixture-device',consentEpoch=randomUUID(),context={userId,deviceId};
const input={version:1,product:'evoai',userId,eventId:randomUUID(),owner:'robot',category:'emotion',recordId:'main',deleted:false,value:{name:'interest',level:0.5,at:1700000000000},deviceId,baseRevision:0,consentEpoch};
const clientHash=r=>createHash('sha256').update(JSON.stringify([r.product,r.userId,r.category,r.owner,r.recordId,r.deleted,r.value]),'utf8').digest('hex');
input.digest=clientHash(input);assert.equal(input.digest,eventDigest(input));
const batch=validateBatch([input],context,batchKey([input]));assert.equal(batch[0].wire,eventWire(input));
let restored=decodeStored({...batch[0],userId,revision:1});assert.equal(clientHash(restored),input.digest);assert.deepEqual(Object.keys(restored.value),['name','level','at']);
const reordered={...input,value:{at:input.value.at,level:input.value.level,name:input.value.name}};assert.notEqual(eventDigest(reordered),input.digest);assert.throws(()=>validateBatch([reordered],context,batchKey([reordered])),/INTEGRITY/);
reordered.digest=clientHash(reordered);restored=decodeStored({...validateBatch([reordered],context,batchKey([reordered]))[0],userId,revision:2});assert.deepEqual(Object.keys(restored.value),['at','level','name']);assert.equal(clientHash(restored),reordered.digest);
const tomb={...input,eventId:randomUUID(),baseRevision:2,deleted:true,value:null};tomb.digest=clientHash(tomb);assert.equal(decodeStored({...validateBatch([tomb],context,batchKey([tomb]))[0],userId,revision:3}).value,null);
for(const patch of [{userId:randomUUID()},{deviceId:'other'},{owner:'shared'},{recordId:'wrong'},{consentEpoch:null},{value:{...input.value,token:'secret'}},{value:{...input.value,name:'unknown'}},{category:'memory'}]){const r={...input,...patch};r.digest=clientHash(r);assert.throws(()=>validateBatch([r],context,batchKey([r])));}
assert.throws(()=>validateBatch([input,input],context,batchKey([input])));assert.throws(()=>validateBatch([input],context,'0'.repeat(64)));
assert.deepEqual(normalizeCategories(['room','emotion']),['emotion','room']);assert.throws(()=>normalizeCategories(['emotion','emotion']));
const unicode={...input,eventId:randomUUID(),category:'profile',owner:'shared',value:{version:1,revision:1,values:{displayName:'Тест 🌌',currency:'EUR'}}};unicode.digest=clientHash(unicode);assert.equal(decodeStored({...validateBatch([unicode],context,batchKey([unicode]))[0],userId,revision:1}).digest,unicode.digest);
const codec=createCursorCodec(randomBytes(32)),scope='a'.repeat(64),cursor=codec.encode(123,scope);assert.deepEqual(codec.decode(cursor),{position:123,scope});assert.equal(codec.decode(null),null);assert.throws(()=>codec.decode(cursor.replace('123','124')));assert.throws(()=>createCursorCodec(randomBytes(32)).decode(cursor));
console.log('SYNC_V1_EXACT_JSON_STRINGIFY_UTF8_DIGEST=PASS;ORDERED_ROUNDTRIP;TOMBSTONE;EPOCH_REQUIRED;UNREVIEWED_CATEGORY_DENIED;SIGNED_CURSOR');
