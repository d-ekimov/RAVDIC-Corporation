// Disabled, provider-free metadata/estimate rehearsal for complex TЗ 7.6–7.10.
// Public arithmetic is NOT account pricing, a quote ticket, or permission to call a provider.
const {createHash}=require('node:crypto');
const MICROS=1000000n, ATOMS_PER_MICRO=1000000000n;
const stamp='2026-12-28';
const entries=[];
function row(routeKey,model,category,variant,unit,rateMicros,denominator,source,status,rule,provider='genapi'){
 entries.push(Object.freeze({routeKey,model,provider,category,variant,unit,rateMicros:rateMicros===null?null:String(rateMicros),denominator,source,status,rule,observedDate:stamp,runtimeEnabled:false,priceVerified:false}));
}
const recraftSource='https://gen-api.ru/model/recraft-v4-1';
for(const [variant,rate] of Object.entries({flash:1750000,utility:8750000,utility_pro:52500000,image:8750000,image_pro:52500000,vector:20000000,vector_pro:75000000})){
 row('recraft-v4-1.'+variant,'recraft-v4-1','image',variant,'image',rate,1,recraftSource,variant==='flash'?'existing_runtime_1024_one_image_tested':'public_variant_unverified','image_arithmetic');
}
const geminiSource='https://gen-api.ru/model/gemini-omni-flash-1-2';
for(const [res,rate] of Object.entries({'360p':7000000,'720p':20000000,'1080p':31000000,'4k':61000000})){
 for(const mode of ['text','image'])row('gemini-omni-flash-1-2.'+mode+'.'+res,'gemini-omni-flash-1-2','video',mode+':'+res,'video_second',rate,1,geminiSource,res==='360p'?'existing_runtime_3sec_tested':'public_variant_unverified','video_arithmetic');
}
for(const mode of ['reference','edit','extend','upscale'])row('gemini-omni-flash-1-2.'+mode,'gemini-omni-flash-1-2','video',mode,'video_second',null,1,geminiSource,'mode_cost_unverified','no_estimate');
row('runway-gen-4-aleph.edit','runway-gen-4-aleph','video','gen4_aleph','video_second',37500000,1,'https://gen-api.ru/model/runway-gen-4-aleph','provider_public_unavailable','unavailable_video_arithmetic');
for(const [variant,rate] of Object.entries({turbo:10000000,standard:20000000}))row('eleven-v4.'+variant,'eleven-v4','audio',variant,'character',rate,1000,'https://gen-api.ru/model/eleven-v4','voice_and_account_rate_unverified','character_arithmetic');
row('gen-tts.tts','gen-tts','audio','tts','character',900000,1000,'https://gen-api.ru/model/gen-tts','existing_alternate_engine_tested','character_arithmetic');
const tavilySource='https://docs.tavily.com/documentation/api-credits';
for(const depth of ['basic','advanced']){
 row('tavily.search.'+depth,'search','search',depth,'credit',null,1,tavilySource,'account_rate_unverified','search_credits','tavily');
 row('tavily.extract.'+depth,'extract','search',depth,'credit',null,1,tavilySource,'account_rate_and_accumulator_unverified','extract_credits','tavily');
}
row('ravdic.deep-research.composite','deep-research','research','composite','composite',null,1,'https://docs.tavily.com/documentation/api-credits','combined_component_cost_unverified','no_estimate','ravdic');
const catalog=Object.freeze(entries);
const map=new Map(catalog.map(r=>[r.routeKey,r]));
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&(Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null);
const exact=(x,fields)=>plain(x)&&Object.keys(x).length===fields.length&&fields.every(k=>Object.hasOwn(x,k));
const int=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
function check(p,fields){if(!exact(p,fields))throw new Error('unexpected or missing parameter');}
const calculate=(rate,quantity,denominator)=>{
 const numerator=BigInt(rate)*BigInt(quantity)*ATOMS_PER_MICRO;
 const divisor=BigInt(denominator);
 if(numerator%divisor!==0n)throw new Error('inexact atom quantity');
 const cost=numerator/divisor;
 if(cost%20n!==0n)throw new Error('inexact markup atom quantity');
 const markup=cost/20n;
 return {costAtoms:String(cost),markupAtoms:String(markup),saleAtoms:String(cost+markup),atomsPerRub:String(MICROS*ATOMS_PER_MICRO)};
};
function reviewEstimate(input){
 check(input,['routeKey','model','provider','variant','params']);
 const r=map.get(input.routeKey);if(!r||r.model!==input.model||r.provider!==input.provider||r.variant!==input.variant)throw new Error('exact route and variant required');
 const p=input.params;
 let nominal=null,roundedExample=null,creditCap=null,estimateBasis='unverified';
 // Canonical parameter normalization is for review identity only; no executable request is emitted.
 let normalized;
 switch(r.rule){
 case 'image_arithmetic':
  check(p,['count','width','height']);
  if(!int(p.count,1,4)||p.width!==1024||p.height!==1024)throw new Error('image geometry/count only bounded illustrative scenario');
  normalized={count:p.count,width:p.width,height:p.height};
  nominal=calculate(r.rateMicros,p.count,1);
  estimateBasis='public_per_image_arithmetic_unverified';
  break;
 case 'video_arithmetic':
  check(p,['durationSeconds','resolution']);
  if(!int(p.durationSeconds,3,15)||p.resolution!==r.variant.split(':')[1])throw new Error('video duration/resolution mismatch');
  normalized={durationSeconds:p.durationSeconds,resolution:p.resolution};
  nominal=calculate(r.rateMicros,p.durationSeconds,1);
  estimateBasis='public_output_seconds_unverified';
  break;
 case 'unavailable_video_arithmetic':
  check(p,['illustrativeSeconds','ratio']);
  if(!int(p.illustrativeSeconds,1,60)||p.ratio!=='1280:720')throw new Error('illustrative duration/ratio only');
  normalized={illustrativeSeconds:p.illustrativeSeconds,ratio:p.ratio};
  nominal=calculate(r.rateMicros,p.illustrativeSeconds,1);
  estimateBasis='provider_unavailable_hypothetical_only';
  break;
 case 'character_arithmetic':
  check(p,['characters']);
  if(!int(p.characters,1,r.model==='gen-tts'?1500:3000))throw new Error('character scenario outside bounded preview');
  normalized={characters:p.characters};
  nominal=calculate(r.rateMicros,p.characters,1000);
  // Neither pro-rata nor whole-block rounding is asserted as actual provider billing.
  roundedExample=calculate(r.rateMicros,((BigInt(p.characters)+999n)/1000n)*1000n,1000);
  estimateBasis='public_per_1000_characters_granularity_unverified';
  break;
 case 'search_credits':
  check(p,['requests']);
  if(!int(p.requests,1,100))throw new Error('search requests outside preview bound');
  normalized={requests:p.requests};
  creditCap=String(BigInt(p.requests)*(r.variant==='advanced'?2n:1n));
  estimateBasis='documented_credit_count_not_currency';
  break;
 case 'extract_credits':
  check(p,['maxUrls']);
  if(!int(p.maxUrls,1,20))throw new Error('extract URLs outside documented single-batch bound');
  normalized={maxUrls:p.maxUrls};
  creditCap=String(((BigInt(p.maxUrls)+4n)/5n)*(r.variant==='advanced'?2n:1n));
  estimateBasis='conservative_credit_blocks_accumulation_requires_reconciliation';
  break;
 default:
  check(p,[]);normalized={};estimateBasis='missing_cost_components';
 }
 const identity={version:1,routeKey:r.routeKey,model:r.model,provider:r.provider,variant:r.variant,unit:r.unit,rateMicros:r.rateMicros,denominator:r.denominator,observedDate:r.observedDate,params:normalized};
 return Object.freeze({identity:Object.freeze({...identity,params:Object.freeze(normalized)}),reviewFingerprint:createHash('sha256').update(JSON.stringify(identity)).digest('hex'),status:r.status,estimateBasis,nominal:nominal?Object.freeze(nominal):null,wholeBlockExample:roundedExample?Object.freeze(roundedExample):null,creditCap,actualAccountCost:null,dispatchAllowed:false,priceVerified:false,guaranteedUpperBound:false});
}
module.exports=Object.freeze({catalog,reviewEstimate});
