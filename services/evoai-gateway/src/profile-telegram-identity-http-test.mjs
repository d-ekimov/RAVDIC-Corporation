// Wire-only mock: no real service, no link authority. Proposed same string format
// is independently exercised by actual PostgreSQL/gateway HTTP integration.
import assert from 'node:assert/strict';
import {createAccountBoundary} from './account-http-boundary.mjs';
const a='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',b='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',ta='A'.repeat(43),tb='B'.repeat(43);
let linked=false,invalid=false,calls=0;
const backend={getProfile:async({bearer})=>{
 calls++;const id=bearer===ta?a:bearer===tb?b:null;if(!id)return {status:401};
 const value={userId:id,displayName:'Fixture',registeredAt:1,status:'active',verified:true,plan:'free',methods:['email'],settings:{},revision:1};
 if(linked&&id===a)value.telegram='Telegram ID 000777';
 if(invalid)value.link_hash='forbidden';
 return {status:200,data:value};
}};
const app=createAccountBoundary({enabled:true,backend});
const call=(bearer,path='/v1/profile')=>app(new Request('https://fixture.invalid'+path,{method:'GET',headers:{'x-ravdic-version':'1',...(bearer?{authorization:'Bearer '+bearer}:{})}}));
const own=async(bearer,id,expected)=>{const r=await call(bearer);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');const v=(await r.json()).data;assert.equal(v.userId,id);if(expected===undefined)assert.equal(Object.hasOwn(v,'telegram'),false);else assert.equal(v.telegram,expected);};
assert.equal((await call(null)).status,401);assert.equal(calls,0);
await own(ta,a);await own(tb,b);
linked=true;await own(ta,a,'Telegram ID 000777');await own(tb,b);
assert.equal((await call(tb,'/v1/profile?userId='+a)).status,404);
linked=false;await own(ta,a);
invalid=true;assert.equal((await call(ta)).status,503);
console.log('PROPOSED_PROFILE_TELEGRAM_WIRE_MOCK=PASS;OPTIONAL_STRING;OMIT;NO_STORE;STRICT_RESPONSE_FIELDS;NO_CALLER_SUBJECT');
