const test=require('node:test'), assert=require('node:assert/strict');
const {controller}=require('../admin/access.js');
function fake({user='A',aal='aal2',keys=['users.read'],data=[{display_name:'<img onerror=alert(1)>',email:'synthetic@example.test',details:'hidden'}]}={}){
 let calls=[]; let currentUser=user;
 return {calls,setUser:u=>currentUser=u,getVerifiedUser:async()=>currentUser?{id:currentUser}:null,getAssuranceLevel:async()=>({currentLevel:aal}),getPermissions:async()=>keys.map(permission_key=>({permission_key})),getClient:async()=>({rpc:async(...a)=>{calls.push(a);return{data,error:null}}})};
}
test('signed out, AAL1, ordinary permission fail closed',async()=>{
 for(const [args,state] of [[{user:null},'signed-out'],[{aal:'aal1'},'mfa'],[{keys:['products.use','profile.manage_own']},'forbidden']]){
  const m=fake(args), c=controller(m,{verifiedBackend:true});assert.equal((await c.check()).state,state);assert.notEqual((await c.read('users',0,'A')).state,'ok');assert.equal(m.calls.length,0);
 }
});
test('unverified backend never calls admin RPC',async()=>{const m=fake(),c=controller(m);assert.equal((await c.check()).state,'authorized');assert.equal((await c.read('users',0,'A')).state,'unavailable');assert.equal(m.calls.length,0)});
test('permission specific, bounded and exact reads; no unexpected sensitive details',async()=>{const m=fake(),c=controller(m,{verifiedBackend:true});assert.equal((await c.read('audit',0,'A')).state,'forbidden');assert.equal((await c.read('users',200,'A')).state,'unavailable');const r=await c.read('users',1,'A');assert.equal(r.state,'ok');assert.equal(r.rows[0].details,undefined);assert.deepEqual(m.calls,[['ravdic_get_users',{p_limit:50,p_offset:50}]]);});
test('stale result after signout or account changes is discarded',async()=>{const m=fake();m.getClient=async()=>({rpc:async()=>{m.setUser('B');return {data:[{email:'old@example.test'}]}}}); const c=controller(m,{verifiedBackend:true});assert.equal((await c.read('users',0,'A')).state,'stale')});
test('malformed response and unknown RPC fail closed',async()=>{const m=fake({data:{email:'bad'}}),c=controller(m,{verifiedBackend:true});assert.equal((await c.read('users',0,'A')).state,'unavailable');assert.equal((await c.read('constructor',0,'A')).state,'unavailable')});
test('session change while permission query pending invalidates access',async()=>{const m=fake();m.getPermissions=async()=>{m.setUser('B');return [{permission_key:'users.read'}]};assert.notEqual((await controller(m).check()).state,'authorized')});
test('published entry wires shared access before app and live gate false',()=>{const fs=require('node:fs'),path=require('node:path'),base=path.join(__dirname,'..','admin');const html=fs.readFileSync(path.join(base,'index.html'),'utf8'),js=fs.readFileSync(path.join(base,'app.js'),'utf8');assert.ok(html.indexOf('ravdic-cloud.js')<html.indexOf('app.js'));assert.ok(html.indexOf('access.js')<html.indexOf('app.js'));assert.match(js,/VERIFIED_BACKEND=false/);assert.match(js,/td\.textContent/);});

test('real administration entry with synthetic session never invokes live admin reads',async()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),base=path.join(__dirname,'..','admin');
 const m=fake(),dom=new Map(),event={};
 const elem=id=>{if(!dom.has(id))dom.set(id,{innerHTML:'',setAttribute(){},querySelector(){return null}});return dom.get(id)};
 const ctx={URL,Set,Object,Array,Promise,Error,location:new URL('https://stage.test/RAVDIC-Corporation/admin/'),localStorage:{getItem(){return 'en'},setItem(){}},document:{documentElement:{},currentScript:{src:'https://stage.test/RAVDIC-Corporation/admin/app.js'},body:{classList:{remove(){},toggle(){return false}}},getElementById:elem,querySelectorAll(){return[]},addEventListener(){}},setTimeout,window:{RAVDICCloud:{...m,init:async()=>{},onAuthStateChange:async cb=>{event.auth=cb}},RAVDICAdmin:{controller},addEventListener(){},scrollTo(){}}};
 vm.createContext(ctx);
 for(const file of ['translations.js','pages.js','charts.js','app.js'])vm.runInContext(fs.readFileSync(path.join(base,file),'utf8'),ctx,{filename:file});
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(elem('view').innerHTML,/Access verified/);assert.equal(m.calls.length,0);
 m.setUser(null);event.auth('SIGNED_OUT');assert.match(elem('view').innerHTML,/Checking session/);
 await new Promise(resolve=>setTimeout(resolve,10));
 assert.match(elem('view').innerHTML,/Sign in to your RAVDIC account/);assert.equal(m.calls.length,0);
});
