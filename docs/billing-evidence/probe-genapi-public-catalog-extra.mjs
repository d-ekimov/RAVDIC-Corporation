// Read-only public GenAPI MCP catalog probe, official documented anonymous endpoint.
 // NEVER accepts an API key, invokes account, status, or generation tools, or reports public
 // prices as the account's verified tariff. https://gen-api.ru/docs/mcp
import {writeFile} from "node:fs/promises";
const TARGET="https://mcp.gen-api.ru/mcp",allowed=new Set(["list_models","search_models","get_model_details","get_model_parameters","get_model_examples","compare_models"]);
const models=["gpt-4-1-mini","gpt-4-1","gpt-4-1-nano","recraft-v4-1","gemini-omni-flash","runway-gen-4-aleph","eleven-v4","tts"];
let seq=0,session=null,protocol="2025-03-26";
async function request(method,params,id=++seq){
 const body={jsonrpc:"2.0",method,...(id===null?{}:{id}),...(params===null?{}:{params})};
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),18000);
 try{
  const response=await fetch(TARGET,{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json, text/event-stream",...(session?{"Mcp-Session-Id":session}:{}),...(method==="initialize"?{}:{"MCP-Protocol-Version":protocol})},body:JSON.stringify(body),redirect:"error",cache:"no-store",signal:ctrl.signal});
  if(!response.ok)throw Error("HTTP "+response.status+" at "+method);
  if(response.headers.get("mcp-session-id"))session=response.headers.get("mcp-session-id");if(id===null)return null;
  let parsed=null;
  if((response.headers.get("content-type")||"").includes("text/event-stream")){
   const reader=response.body.getReader(),decoder=new TextDecoder();let buf="",n=0;
   try{while(true){const {value,done}=await reader.read();if(done)break;n+=value.length;if(n>4000000)throw Error("response too large");buf+=decoder.decode(value,{stream:true});let i;while((i=buf.indexOf("\n\n"))>=0){const event=buf.slice(0,i).replace(/\r/g,"");buf=buf.slice(i+2);const data=event.split("\n").filter(l=>l.startsWith("data:")).map(l=>l.slice(5).trim()).join("\n");if(!data)continue;const x=JSON.parse(data);if(x.id===id){parsed=x;break;}}if(parsed)break;}}finally{await reader.cancel().catch(()=>{});}
  }else{const raw=await response.text();if(raw.length>4000000)throw Error("response too large");parsed=JSON.parse(raw);}
  if(!parsed||parsed.id!==id||parsed.error||!Object.hasOwn(parsed,"result"))throw Error("MCP reply unconfirmed "+method);return parsed.result;
 }finally{clearTimeout(timer);ctrl.abort();}
}
async function call(name,args){if(!allowed.has(name))throw Error("not a read-only catalog tool");return request("tools/call",{name,arguments:args});}
function unpack(r){if(r?.isError===true)throw Error("catalog tool error");if(r?.structuredContent!==undefined)return r.structuredContent;const items=[];for(const c of r?.content??[])if(c?.type==="text"&&typeof c.text==="string"){try{items.push(JSON.parse(c.text));}catch{items.push({text:c.text.slice(0,1600)});}}return items;}
function safePricing(x,path="",out=[]){
 if(out.length>=80)return out;
 if(Array.isArray(x)){for(let i=0;i<Math.min(x.length,40);i++)safePricing(x[i],path+"["+i+"]",out);}
 else if(x&&typeof x==="object"){for(const [k,v] of Object.entries(x)){if(/^(description|example(s)?|prompt|image|audio|video|url|markdown)$/i.test(k))continue;safePricing(v,path?path+"."+k:k,out);}}
 else if(typeof x==="number"&&Number.isFinite(x)||typeof x==="string"&&x.length<=180){
  if(/price|pricing|cost|tariff|currency|token|context|limit|slug|model_id|modelId|billing|unit|rate|цена|стоимост|руб|токен/i.test(path)&&!/(description|example|prompt)/i.test(path))out.push({path,value:x});
 }return out;
}
const init=await request("initialize",{protocolVersion:protocol,capabilities:{},clientInfo:{name:"ravdic-public-catalog-readonly",version:"1"}});if(typeof init.protocolVersion!=="string")throw Error("MCP handshake unconfirmed");protocol=init.protocolVersion;await request("notifications/initialized",null,null);
const listed=await request("tools/list",{}),tools=listed.tools;if(!Array.isArray(tools))throw Error("catalog tools unavailable");const detail=tools.find(t=>t.name==="get_model_details");if(!detail)throw Error("public details unavailable");
const schema=detail.inputSchema,props=schema?.properties??{},key=["slug","model_slug","modelId","model_id","id"].find(k=>props[k]?.type==="string");
console.log("READ_ONLY_PUBLIC_CATALOG_SCHEMA",JSON.stringify({name:detail.name,required:schema?.required,properties:Object.keys(props)}));
if(!key||(schema.required??[]).some(k=>k!==key))throw Error("detail arguments need review; no guessing");
const search=tools.find(t=>t.name==="search_models");if(search?.inputSchema){const sp=search.inputSchema.properties??{},sk=["query","q","search"].find(k=>sp[k]?.type==="string");console.log("READ_ONLY_SEARCH_SCHEMA",JSON.stringify({name:search.name,required:search.inputSchema.required,properties:Object.keys(sp)}));if(sk&&!(search.inputSchema.required??[]).some(k=>k!==sk)){try{const data=unpack(await call("search_models",{[sk]:"GPT-4.1"}));const slugs=[];function scan(x){if(Array.isArray(x))x.slice(0,30).forEach(scan);else if(x&&typeof x==="object"){if(typeof x.slug==="string"&&x.slug.length<=120)slugs.push({slug:x.slug,name:typeof x.name==="string"?x.name.slice(0,100):null});Object.values(x).forEach(scan);}}scan(data);console.log("PUBLIC_EXACT_SLUG_CANDIDATES",JSON.stringify(slugs.slice(0,30)));}catch(e){console.log("PUBLIC_SEARCH_UNAVAILABLE",String(e.message));}}}
const results=[];for(const slug of models){try{const x=unpack(await call("get_model_details",{[key]:slug}));const fields=safePricing(x);results.push({requestedSlug:slug,fields,verifiedAccountTariff:false});console.log("PUBLIC_CATALOG",JSON.stringify({requestedSlug:slug,fields:fields.slice(0,30)}));}catch(e){results.push({requestedSlug:slug,error:String(e.message),verifiedAccountTariff:false});console.log("PUBLIC_CATALOG_UNAVAILABLE",slug,String(e.message));}}
await writeFile("provider-public-catalog-extra.json",JSON.stringify({source:"https://gen-api.ru/docs/mcp",endpoint:TARGET,verification:"public_only_not_account_tariff",observedAt:new Date().toISOString(),results},null,2)+"\n");
if(!results.some(x=>x.fields?.length))throw Error("No public price metadata confirmed");
