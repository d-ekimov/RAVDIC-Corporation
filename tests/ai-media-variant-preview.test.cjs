const test=require('node:test'),assert=require('node:assert/strict');
const {catalog,reviewEstimate}=require('../docs/ai-catalog-preview/media-variant-preview.cjs');
function estimate(routeKey,params){const r=catalog.find(x=>x.routeKey===routeKey);assert.ok(r);return reviewEstimate({routeKey,model:r.model,provider:r.provider,variant:r.variant,params});}
test('every variant has stable unique key and never enables dispatch or prices',()=>{
 assert.equal(new Set(catalog.map(x=>x.routeKey)).size,catalog.length);
 assert.ok(catalog.length>=24);assert.ok(catalog.every(r=>r.runtimeEnabled===false&&r.priceVerified===false&&Object.isFrozen(r)));
 assert.throws(()=>reviewEstimate({routeKey:'recraft-v4-1.flash',model:'recraft-v4-1',provider:'genapi',variant:'image_pro',params:{count:1,width:1024,height:1024}}),/exact route/);
});
test('Recraft same provider slug Flash and Pro rate differ 30 times, exact review identity changes',()=>{
 const p={count:1,width:1024,height:1024},a=estimate('recraft-v4-1.flash',p),b=estimate('recraft-v4-1.image_pro',p);
 assert.equal(a.nominal.costAtoms,'1750000000000000');assert.equal(a.nominal.markupAtoms,'87500000000000');assert.equal(a.nominal.saleAtoms,'1837500000000000');assert.equal(BigInt(b.nominal.costAtoms)/BigInt(a.nominal.costAtoms),30n);assert.notEqual(a.reviewFingerprint,b.reviewFingerprint);
 assert.notEqual(a.reviewFingerprint,estimate('recraft-v4-1.flash',{...p,count:2}).reviewFingerprint);assert.throws(()=>estimate('recraft-v4-1.flash',{...p,width:2048}));assert.throws(()=>estimate('recraft-v4-1.flash',{...p,model:'image_pro'}));
 assert.equal(a.actualAccountCost,null);assert.equal(a.guaranteedUpperBound,false);assert.equal(a.dispatchAllowed,false);
});
test('Gemini text and image modes distinct; resolution/duration bound to review',()=>{
 const a=estimate('gemini-omni-flash-1-2.text.360p',{durationSeconds:3,resolution:'360p'}),b=estimate('gemini-omni-flash-1-2.image.360p',{durationSeconds:3,resolution:'360p'});
 assert.equal(a.nominal.costAtoms,'21000000000000000');assert.equal(a.nominal.saleAtoms,'22050000000000000');assert.notEqual(a.reviewFingerprint,b.reviewFingerprint);
 const c=estimate('gemini-omni-flash-1-2.text.720p',{durationSeconds:3,resolution:'720p'});assert.equal(c.nominal.costAtoms,'60000000000000000');assert.notEqual(c.reviewFingerprint,a.reviewFingerprint);
 assert.throws(()=>estimate('gemini-omni-flash-1-2.text.360p',{durationSeconds:3,resolution:'4k'}));assert.throws(()=>estimate('gemini-omni-flash-1-2.text.360p',{durationSeconds:16,resolution:'360p'}));
 assert.notEqual(a.reviewFingerprint,estimate('gemini-omni-flash-1-2.text.360p',{durationSeconds:4,resolution:'360p'}).reviewFingerprint);
 for(const mode of ['reference','edit','extend','upscale'])assert.equal(estimate('gemini-omni-flash-1-2.'+mode,{}).nominal,null);
});
test('Runway unavailable is not substituted and arithmetic explicitly hypothetical',()=>{
 const r=estimate('runway-gen-4-aleph.edit',{illustrativeSeconds:5,ratio:'1280:720'});assert.equal(r.status,'provider_public_unavailable');assert.equal(r.estimateBasis,'provider_unavailable_hypothetical_only');assert.equal(r.nominal.costAtoms,'187500000000000000');assert.equal(r.priceVerified,false);assert.equal(r.dispatchAllowed,false);
 assert.throws(()=>reviewEstimate({routeKey:'runway-gen-4-aleph.edit',model:'gemini-omni-flash-1-2',provider:'genapi',variant:'gen4_aleph',params:{illustrativeSeconds:5,ratio:'1280:720'}}));
});
test('TTS turbo, standard and alternate GenAPI TTS distinct; unknown granularity explicit',()=>{
 const a=estimate('eleven-v4.turbo',{characters:22}),b=estimate('eleven-v4.standard',{characters:22}),c=estimate('gen-tts.tts',{characters:22});
 assert.equal(a.nominal.costAtoms,'220000000000000');assert.equal(b.nominal.costAtoms,'440000000000000');assert.equal(c.nominal.costAtoms,'19800000000000');assert.equal(a.wholeBlockExample.costAtoms,'10000000000000000');assert.equal(c.wholeBlockExample.costAtoms,'900000000000000');assert.notEqual(a.reviewFingerprint,b.reviewFingerprint);assert.notEqual(a.reviewFingerprint,c.reviewFingerprint);assert.equal(a.guaranteedUpperBound,false);assert.equal(a.status,'voice_and_account_rate_unverified');assert.equal(c.status,'existing_alternate_engine_tested');
 assert.throws(()=>estimate('eleven-v4.turbo',{characters:22,voiceId:'unverified'}));
});
test('Tavily credits never converted to money or considered free because a batch is small',()=>{
 assert.equal(estimate('tavily.search.basic',{requests:5}).creditCap,'5');assert.equal(estimate('tavily.search.advanced',{requests:5}).creditCap,'10');
 const small=estimate('tavily.extract.basic',{maxUrls:1});assert.equal(small.creditCap,'1');assert.equal(small.nominal,null);assert.equal(small.actualAccountCost,null);assert.equal(small.guaranteedUpperBound,false);
 assert.equal(estimate('tavily.extract.advanced',{maxUrls:20}).creditCap,'8');assert.throws(()=>estimate('tavily.extract.advanced',{maxUrls:21}));
 assert.equal(estimate('ravdic.deep-research.composite',{}).nominal,null);
});
test('review hash normalized, unknown options and wrong route rejected, result has no dispatch ticket',()=>{
 const a=estimate('recraft-v4-1.flash',{count:1,width:1024,height:1024}),b=estimate('recraft-v4-1.flash',{height:1024,width:1024,count:1});assert.equal(a.reviewFingerprint,b.reviewFingerprint);assert.ok(Object.isFrozen(a.identity.params));assert.ok(!Object.hasOwn(a,'quoteTicket'));assert.throws(()=>estimate('recraft-v4-1.flash',{count:1,width:1024,height:1024,translate_input:true}));assert.throws(()=>reviewEstimate({routeKey:'tavily.search.basic',model:'search',provider:'genapi',variant:'basic',params:{requests:1}}));
});
