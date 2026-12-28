// Read-only receipt projection candidate. No live provider access unless a trusted server explicitly enables.
const HOST='https://api.gen-api.ru';
const ID=/^[1-9][0-9]{0,39}$/;
const DEC=/^(0|[1-9][0-9]{0,18})(\.[0-9]{1,15})?$/;
const err=reason=>({state:'review_required',reason});
function rootFields(raw){
 // Preserve the exact JSON number lexeme and reject duplicate root fields.
 if(typeof raw!=='string')throw Error('invalid');
 let i=0;const ws=()=>{while(i<raw.length&&/\s/.test(raw[i]))i++;};
 function quoted(){const begin=i;if(raw[i++]!=='"')throw Error('invalid');for(;i<raw.length;){const c=raw[i++];if(c==='\\'){if(i>=raw.length)throw Error('invalid');i++;}else if(c==='"')return raw.slice(begin,i);}throw Error('invalid');}
 function value(){ws();const start=i;if(raw[i]==='"'){quoted();return raw.slice(start,i);}
  if(raw[i]==='{'||raw[i]==='['){const stack=[];for(;i<raw.length;){const c=raw[i];if(c==='"'){quoted();continue;}i++;
   if(c==='{'||c==='[')stack.push(c);else if(c==='}'||c===']'){if(stack.pop()!==(c==='}'?'{':'['))throw Error('invalid');if(!stack.length)return raw.slice(start,i);}
  }throw Error('invalid');}
  while(i<raw.length&&!/[,}\s]/.test(raw[i]))i++;if(i===start)throw Error('invalid');return raw.slice(start,i);
 }
 ws();if(raw[i++]!=='{')throw Error('invalid');const fields=new Map();ws();if(raw[i]==='}'){i++;ws();if(i!==raw.length)throw Error('invalid');return fields;}
 for(;;){ws();const k=JSON.parse(quoted());if(fields.has(k))throw Error('duplicate');ws();if(raw[i++]!==':')throw Error('invalid');const v=value();fields.set(k,v);ws();const c=raw[i++];if(c==='}')break;if(c!==',')throw Error('invalid');}
 ws();if(i!==raw.length)throw Error('invalid');JSON.parse(raw);return fields;
}
function exactValue(fields,key){if(!fields.has(key))return null;const raw=fields.get(key);if(raw.startsWith('"'))return JSON.parse(raw);return raw;}
function stringField(fields,key){const raw=fields.get(key);return raw?.startsWith('"')?JSON.parse(raw):null;}
function atoms(s){const [a,b='']=s.split('.');return (BigInt(a)*1000000000000000n+BigInt(b.padEnd(15,'0'))).toString();}
async function readBounded(response,max=1048576){
 const encoding=(response.headers.get('content-encoding')||'identity').trim().toLowerCase();if(!['identity','gzip','br','deflate'].includes(encoding))throw Error('encoding');
 const header=response.headers.get('content-length'),wireMax=encoding==='identity'?max:max+65536;if(header!==null&&(!/^\d{1,10}$/.test(header)||Number(header)>wireMax))throw Error('size');
 if(!response.body)throw Error('empty');const reader=response.body.getReader(),chunks=[];let count=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;count+=value.length;if(count>max)throw Error('size');chunks.push(value);}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 if(header!==null&&encoding==='identity'&&count!==Number(header))throw Error('size');
 const bytes=new Uint8Array(count);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
}
export function createGenApiReceiptReader({enabled=false,serverToken,fetcher=fetch}={}){
 return async function read(expected,{verifiedCostUnit=null}={}){
  if(enabled!==true)return {state:'not_enabled'};
  if(!expected||typeof expected.externalId!=='string'||!ID.test(expected.externalId)||typeof expected.route!=='string'||!expected.route||expected.route.length>120||typeof serverToken!=='string'||!serverToken)return err('binding_required');
  try{
   // Fixed HTTPS GET only, no caller-supplied URL, no retries, no output body logging.
   const response=await fetcher(HOST+'/api/v1/request/get/'+expected.externalId,{method:'GET',headers:{Authorization:'Bearer '+serverToken,Accept:'application/json','Accept-Encoding':'identity'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)});
   if(response.status!==200){await response.body?.cancel().catch(()=>{});return err('receipt_unavailable');}
   if((response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()!=='application/json'){await response.body?.cancel().catch(()=>{});return err('receipt_unavailable');}
   const fields=rootFields(await readBounded(response)),id=exactValue(fields,'id'),requestId=exactValue(fields,'request_id');
   if(id!==expected.externalId&&requestId!==expected.externalId||id!==null&&requestId!==null&&id!==requestId)return err('receipt_id_mismatch');
   const status=stringField(fields,'status');if(['pending','processing','queued','waiting'].includes(status))return {state:'pending',requestId:expected.externalId};
   if(status!=='success')return err('receipt_not_final_success');
   const route=stringField(fields,'model');if(route!==expected.route)return err('route_unverified');
   const cost=exactValue(fields,'cost');if(typeof cost!=='string'||!DEC.test(cost))return err('exact_cost_unverified');
   // Public docs expose cost but not verified account unit or LLM usage semantics. Never treat this projection as settlement proof.
   if(verifiedCostUnit!=='RUB')return {state:'cost_unit_unverified',requestId:expected.externalId,route,rawCost:cost,billingEligible:false};
   return {state:'cost_evidence_only',requestId:expected.externalId,route,rawCost:cost,costAtoms:atoms(cost),billingEligible:false};
  }catch{return err('receipt_unverified');}
 };
}
