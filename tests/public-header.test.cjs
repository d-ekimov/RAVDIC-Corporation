const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'..','ravdic-auth.js'),'utf8');
class Element {
  constructor(tag='x'){this.tagName=tag;this.children=[];this.dataset={};this.style={};this.attrs={};this.listeners={};this.hidden=false;this.textContent='';}
  append(x){x.parent=this;this.children.push(x)}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(x=>x!==this)}
  replaceChildren(){this.children=[]}
  setAttribute(k,v){this.attrs[k]=v}
  addEventListener(k,f){this.listeners[k]=f}
  contains(x){return this===x||this.children.some(c=>c.contains(x))}
  getBoundingClientRect(){return {right:300,bottom:40}}
  focus(){}
}
const flush=()=>new Promise(r=>setImmediate(r));
function fixture({user=null,profile=null,permissions=[],staffConsoleEnabled=false}={}){
  const button=new Element('button'), body=new Element('body'), head=new Element('head');
  let session=user, p=profile, keys=permissions, onChange, navigated=''; const windowEvents={};
  const location={href:'https://d-ekimov.github.io/RAVDIC-Corporation/apps/',assign:u=>{navigated=u}};
  const api={config:{url:'https://mznkyfqxeroohoauxshe.supabase.co',staffConsoleEnabled},init:async()=>{},
    getVerifiedUser:async()=>session,getProfile:async()=>p,getPermissions:async()=>keys,
    safeReturnUrl:(u)=>u, captureSessionBinding:async()=>({owner:session?.id}), assertSessionBinding:async(b)=>b.owner===session?.id?session:null, onAuthStateChange:async cb=>{onChange=cb}, signOut:async(b)=>{if(b?.owner!==session?.id)throw Error('stale');session=null;onChange?.('SIGNED_OUT') }};
  const document={currentScript:{src:'https://d-ekimov.github.io/RAVDIC-Corporation/ravdic-auth.js'},documentElement:{lang:'en'},body,head,readyState:'complete',
    getElementById:id=>id==='login'?button:null,createElement:t=>new Element(t),addEventListener(){}};
  const win={RAVDICCloud:api,location,innerWidth:350,innerHeight:650,addEventListener:(name,fn)=>{windowEvents[name]=fn}};
  vm.runInNewContext(source,{URL,document,window:win,localStorage:{setItem(){}},MutationObserver:class{observe(){}},Set});
  return {button,body,get menu(){return body.children[0]},get nav(){return navigated},hide:()=>windowEvents.pagehide(),show:()=>windowEvents.pageshow({persisted:true}),change:(u,profile2,perms)=>{session=u;p=profile2;keys=perms;onChange?.('SIGNED_IN')}};
}
test('signed out login preserves allowed return route',async()=>{const f=fixture();await flush();f.button.onclick();const u=new URL(f.nav);assert.equal(u.pathname,'/RAVDIC-Corporation/auth/login/');assert.equal(u.searchParams.get('return'),'https://d-ekimov.github.io/RAVDIC-Corporation/apps/');assert.equal(f.menu.hidden,true)});
test('signed in renders own avatar and permission-gated admin link',async()=>{const f=fixture({user:{id:'u1'},profile:{user_id:'u1',avatar_url:'https://mznkyfqxeroohoauxshe.supabase.co/storage/v1/object/public/avatars/u1/a.png'},permissions:[{permission_key:'users.read'}]});await flush();assert.equal(f.button.children[0].tagName,'img');f.button.onclick();assert.equal(f.menu.hidden,false);assert.ok(f.menu.children.some(e=>e.href?.endsWith('/admin/')));assert.ok(f.menu.children.some(e=>e.href?.endsWith('/account/wallet/')))});
test('other user profile and untrusted avatar do not render',async()=>{const f=fixture({user:{id:'u1'},profile:{user_id:'u2',avatar_url:'https://example.test/a.png'},permissions:[{permission_key:'profile.manage_own'}]});await flush();assert.ok(!f.button.children.some(c=>c.tagName==='img'));assert.ok(!f.menu.children.some(e=>e.href?.endsWith('/admin/')));f.change({id:'u3'},{user_id:'u3',avatar_url:'https://example.test/u3.png'},[]);await flush();assert.ok(!f.button.children.some(c=>c.tagName==='img'))});
test('session replacement drops admin rights and logout closes menu',async()=>{const f=fixture({user:{id:'u1'},permissions:[{permission_key:'audit.read'}]});await flush();assert.ok(f.menu.children.some(e=>e.href?.endsWith('/admin/')));f.change({id:'u2'},null,[]);await flush();assert.ok(!f.menu.children.some(e=>e.href?.endsWith('/admin/')));f.button.onclick();const out=f.menu.children.find(e=>e.textContent==='Sign out');await out.listeners.click();await flush();assert.equal(f.button.title,'Sign in');assert.equal(f.menu.hidden,true)});
test('pagehide clears old menu before BFCache and re-verifies on resume',async()=>{const f=fixture({user:{id:'u1'},permissions:[{permission_key:'audit.read'}]});await flush();assert.ok(f.menu.children.some(e=>e.href?.endsWith('/admin/')));f.button.onclick();f.hide();assert.equal(f.button.title,'Sign in');assert.equal(f.menu.hidden,true);assert.equal(f.menu.children.length,0);f.change({id:'u2'},null,[]);await flush();assert.equal(f.button.title,'Sign in');f.show();await flush();assert.equal(f.button.title,'My account');assert.ok(!f.menu.children.some(e=>e.href?.endsWith('/admin/')))});
test('support-only public menu goes to dedicated staff console, full admin stays separate',async()=>{const f=fixture({user:{id:'u1'},staffConsoleEnabled:true,permissions:[{permission_key:'support.manage'},{permission_key:'support.create'}]});await flush();assert.ok(f.menu.children.some(e=>e.href?.endsWith('/support-staff/')));assert.ok(!f.menu.children.some(e=>e.href?.endsWith('/admin/')));f.change({id:'u1'},null,[{permission_key:'support.manage'},{permission_key:'roles.manage'}]);await flush();assert.ok(f.menu.children.some(e=>e.href?.endsWith('/admin/')));assert.ok(!f.menu.children.some(e=>e.href?.endsWith('/support-staff/')));});
