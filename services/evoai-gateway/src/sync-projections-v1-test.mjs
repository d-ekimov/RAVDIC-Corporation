import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {categories,validateChange,validateBatch,batchKey,eventDigest,decodeStored} from './sync-wire-v1.mjs';
import {fixture} from './sync-projection-fixtures.mjs';
const context={userId:randomUUID(),deviceId:'fixture-device'},epoch=randomUUID();
function record(category,patch={}){const r={version:1,product:'evoai',...context,eventId:randomUUID(),category,...fixture(category),baseRevision:0,deleted:false,consentEpoch:epoch,...patch};r.digest=eventDigest(r);return r;}
for(const c of categories){const r=record(c),stored=validateChange(r,context),decoded=decodeStored({...stored,userId:context.userId,revision:1});assert.equal(decoded.digest,createHash('sha256').update(JSON.stringify(['evoai',r.userId,c,r.owner,r.recordId,false,r.value]),'utf8').digest('hex'));assert.deepEqual(decoded.value,r.value);assert.deepEqual(Object.keys(decoded.value),Object.keys(r.value));assert.throws(()=>validateChange(record(c,{value:{...r.value,unknownField:'unreviewed'}}),context));const tomb=record(c,{deleted:true,value:null,baseRevision:1});assert.equal(decodeStored({...validateChange(tomb,context),userId:context.userId,revision:2}).value,null);}
const all=categories.map(c=>record(c));assert.equal(validateBatch(all,context,batchKey(all)).length,12);
function invalid(c,fn){const r=record(c);fn(r);r.digest=eventDigest(r);assert.throws(()=>validateChange(r,context),undefined,'expected invalid '+c);}
invalid('conversations',r=>r.value.messages[0].attachments=[]);
invalid('conversations',r=>r.value.messages[0].attachmentManifest.originalsAvailable=true);
invalid('conversations',r=>r.value.messages[0].attachmentManifest.items[0].parseStatus='image_ready');
invalid('conversations',r=>r.value.messages[0].content='password: fixture-not-real');
invalid('conversations',r=>r.value.messages[0].content='data:text/plain;base64,ZmFrZQ==');
invalid('history',r=>r.value.characterId='robot');
invalid('memory',r=>r.value.entityIds=Array(25).fill('fixture'));
invalid('memory',r=>r.value.content='recovery code: dummy');
invalid('knowledge',r=>r.value.userId='local-subject');
invalid('knowledge',r=>r.value.owner='waifu');
invalid('goals',r=>r.value.kind='reminder');
invalid('reminders',r=>r.value.kind='task');
invalid('experience',r=>r.value.workspace='private-folder');
invalid('room',r=>r.value.answers.reverse());
invalid('personality',r=>r.value.profile.values.kindness=101);
invalid('emotion',r=>r.value.name='unrecognized');
console.log('ALL_12_CANONICAL_PROJECTIONS=PASS;ORDERED_ROUNDTRIP;TOMBSTONES;SCOPE_AND_PRIVACY_NEGATIVE_CASES');
