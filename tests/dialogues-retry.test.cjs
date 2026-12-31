'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),d=require('../shared/ravdic-dialogues.js');
class E {
 constructor(tag,doc){this.tagName=tag;this.ownerDocument=doc;this.children=[];this.attributes={};this.style={};this.value='';this.textContent='';this.isConnected=true;}
 append(...nodes){this.children.push(...nodes)}
 replaceChildren(...nodes){this.children=nodes}
 setAttribute(k,v){this.attributes[k]=v}
 querySelectorAll(tag){return this.children.flatMap(x=>[...(x.tagName===tag?[x]:[]),...x.querySelectorAll(tag)])}
}
const doc={createElement(tag){return new E(tag,this)}},tick=()=>new Promise(resolve=>setImmediate(resolve)),id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),at='2026-12-27T04:30:00Z';
const threadId=id(1),recipient=id(2),author=id(3),messageId=id(4),body='synthetic apology';
const row={thread_id:threadId,initiator_kind:'owner',created_at:at,last_at:at,last_seq:'1',last_kind:'owner',recipient_id:recipient,recipient_email:'fixture@example.invalid',recipient_name:'Fixture',initiator_id:author};
const message={message_id:messageId,seq:'1',author_kind:'owner',body,created_at:at,author_id:author,author_name:'Fixture owner'};
const ev={preventDefault(){}};
function find(host,tag,fn=()=>true){const e=host.querySelectorAll(tag).find(fn);assert.ok(e,tag+' not found');return e;}
function mount(call,target=null){const host=doc.createElement('main');d.mount(host,{mode:'admin',call,isCurrent:()=>true,t:(_ru,en)=>en,initialTarget:target});return host;}
test('lost committed send, retry in same mounted view keeps request and one message/notice; reopen checks exact history',async()=>{
 const calls=[],writes=new Map(),notices=new Set();let fail=true;
 async function call(name,p){calls.push([name,{...p}]);if(name==='ravdic_dialogue_list')return writes.size?[row]:[];if(name==='ravdic_dialogue_history'){assert.equal(p.p_thread,threadId);return writes.size?[message]:[]}
 assert.equal(name,'ravdic_dialogue_send');assert.equal(p.p_target,recipient);assert.equal(p.p_body,body);
 const existing=writes.get(p.p_request);if(existing){assert.deepEqual(p,existing);return {thread_id:threadId,message_id:messageId,already_sent:true}}
 writes.set(p.p_request,{...p});notices.add(messageId);if(fail){fail=false;throw Error('synthetic receipt lost after commit')}return {thread_id:threadId,message_id:messageId,already_sent:false};
 }
 const first=mount(call,{user_id:recipient,display_name:'Fixture',email:'fixture@example.invalid'});await tick();
 const input=find(first,'textarea'),form=find(first,'form');input.value=body;input.oninput();await form.onsubmit(ev);
 const status=find(first,'p',e=>e.attributes.role==='status'),send=find(first,'button',e=>e.type==='submit');
 assert.match(status.textContent,/While this page is open/);assert.match(status.textContent,/closed or refreshed.*exact conversation/);assert.equal(send.textContent,'Retry sending');assert.equal(input.disabled,true);
 const initial=calls.filter(x=>x[0]==='ravdic_dialogue_send');assert.equal(initial.length,1);assert.equal(writes.size,1);assert.equal(notices.size,1);
 await form.onsubmit(ev);await tick();
 const sends=calls.filter(x=>x[0]==='ravdic_dialogue_send');assert.equal(sends.length,2);assert.deepEqual(sends[0],sends[1]);assert.equal(writes.size,1);assert.equal(notices.size,1);
 assert.equal(input.value,'');assert.equal(send.textContent,'Send');assert.ok(first.querySelectorAll('p').some(e=>e.textContent===body));
 first.isConnected=false;const reopened=mount(call);await tick();assert.equal(calls.filter(x=>x[0]==='ravdic_dialogue_send').length,2);
 const thread=find(reopened,'button',e=>e.className==='dialogue-thread');thread.onclick();await tick();
 assert.ok(reopened.querySelectorAll('p').some(e=>e.textContent===body));assert.equal(calls.filter(x=>x[0]==='ravdic_dialogue_send').length,2);assert.equal(find(reopened,'textarea').value,'');
 console.log('DIALOGUE_MOUNTED_LOST_RECEIPT_RETRY_SAME_UUID_NO_AUTOSEND_REOPEN_HISTORY_PASS');
});

test('closing an unconfirmed view does not persist the draft or resend on reopening',async()=>{
 let sends=0;let committed=false;const log=[];
 async function call(name,p){log.push([name,{...p}]);if(name==='ravdic_dialogue_list')return committed?[row]:[];if(name==='ravdic_dialogue_history'){assert.equal(p.p_thread,threadId);return committed?[message]:[];}
 assert.equal(name,'ravdic_dialogue_send');sends++;committed=true;throw Error('synthetic receipt lost after commit');}
 const first=mount(call,{user_id:recipient,display_name:'Fixture',email:'fixture@example.invalid'});await tick();
 const input=find(first,'textarea');input.value=body;input.oninput();await find(first,'form').onsubmit(ev);
 assert.equal(sends,1);assert.equal(find(first,'button',e=>e.type==='submit').textContent,'Retry sending');assert.equal(input.disabled,true);
 first.isConnected=false;
 const reopened=mount(call);await tick();
 assert.equal(sends,1);assert.equal(find(reopened,'textarea').value,'');assert.equal(find(reopened,'button',e=>e.type==='submit').textContent,'Send');assert.equal(find(reopened,'button',e=>e.type==='submit').disabled,true);
 find(reopened,'button',e=>e.className==='dialogue-thread').onclick();await tick();
 assert.equal(sends,1);assert.ok(reopened.querySelectorAll('p').some(e=>e.textContent===body));assert.equal(find(reopened,'textarea').value,'');assert.equal(find(reopened,'button',e=>e.type==='submit').disabled,true);
 assert.equal(log.at(-1)[0],'ravdic_dialogue_history');assert.equal(log.at(-1)[1].p_thread,threadId);
 console.log('DIALOGUE_REOPEN_AFTER_UNCONFIRMED_COMMIT_HISTORY_NO_DRAFT_OR_RESEND_PASS');
});
