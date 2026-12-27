const test=require('node:test'),assert=require('node:assert/strict');
const news=require('../shared/ravdic-cms-public.js')({});
const now=Date.parse('2026-12-26T20:00:00Z');
const row=(overrides={})=>({article_id:'fixture',revision:1,title_ru:'Тест',title_en:'Test',body_ru:'<script>not executable</script>',body_en:'Plain text',sites:['corporation'],media_key:null,publish_at:'2026-12-26T19:00:00Z',...overrides});
function client(data,log){const chain={select(v){log.push(['select',v]);return this},contains(...a){log.push(['contains',...a]);return this},lte(...a){log.push(['lte',...a]);return this},order(...a){log.push(['order',...a]);return this},limit(v){log.push(['limit',v]);return Promise.resolve({data})}};return{from(v){log.push(['from',v]);return chain}}}
test('reads exact published-only table and selected site; rejects future, other site and media',async()=>{const log=[];const rows=await news.loadPublished(client([row(),row({sites:['games']}),row({publish_at:'2027-01-01T00:00:00Z'}),row({media_key:'unreviewed'})],log),'corporation',now);assert.equal(rows.length,1);assert.deepEqual(log[0],['from','ravdic_cms_publications']);assert.deepEqual(log.find(x=>x[0]==='contains'),['contains','sites',['corporation']]);assert.equal(log.at(-1)[1],20)});
test('never renders HTML as code and switches language',()=>{class E{constructor(){this.children=[];this.style={}}append(...els){this.children.push(...els)}replaceChildren(){this.children=[]}set innerHTML(x){throw Error('unsafe HTML')}}const host=new E(),doc={createElement:()=>new E()};news.renderPublished(host,[row()],'ru',doc);assert.equal(host.children[0].children[2].textContent,'<script>not executable</script>');news.renderPublished(host,[row()],'en',doc);assert.equal(host.children[0].children[0].textContent,'Test')});
test('exact site scope and disabled gate no data access',async()=>{assert.equal(news.scope('https://example.test/RAVDIC-Corporation/',{href:'https://example.test/RAVDIC-Corporation/apps/#news'}),'apps');assert.equal(news.scope('https://example.test/RAVDIC-Corporation/',{href:'https://evil.test/RAVDIC-Corporation/apps/#news'}),null);await news.mountPublicNews({config:{liveEnabled:false},getClient(){throw Error('network')}} ,'https://example.test/RAVDIC-Corporation/')});

test('public CMS gate ignores mutable page flags and hides only the marked obsolete placeholder',async()=>{
 const make=require('../shared/ravdic-cms-public.js');let reads=0;
 const closed=make({RAVDIC_CMS_PUBLIC_CONFIG:{reviewed:true}});
 await closed.mountPublicNews({config:{liveEnabled:true,cmsEnabled:false},getClient(){reads++;throw Error('must not fetch')}},'https://example.test/RAVDIC-Corporation/');
 assert.equal(reads,0);
 class E{constructor(){this.children=[];this.style={};this.dataset={};this.hidden=false;this.isConnected=true;}append(...els){this.children.push(...els)}replaceChildren(){this.children=[]}setAttribute(){}}
 const placeholder=new E(),host=new E(),target=new E();target.querySelectorAll=sel=>sel==='[data-ravdic-cms-placeholder]'?[placeholder]:[];target.querySelector=()=>host;
 const doc={documentElement:{lang:'ru'},getElementById:()=>target,createElement:()=>new E()};
 const open=make({RAVDIC_CMS_PUBLIC_CONFIG:{reviewed:false},document:doc,location:{href:'https://example.test/RAVDIC-Corporation/'},addEventListener(){},MutationObserver:class{observe(){}}});
 await open.mountPublicNews({config:{liveEnabled:true,cmsEnabled:true},getClient(){reads++;return client([row()],[])}},'https://example.test/RAVDIC-Corporation/');
 assert.equal(reads,1);assert.equal(placeholder.hidden,true);assert.equal(host.children.length,1);
});

test('published CMS media accepts only the managed object key and verified raster bytes',async()=>{const key='11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.png',rows=await news.loadPublished(client([row({media_key:key}),row({media_key:'https://evil.invalid/x.png'}),row({media_key:key,publish_at:'2099-01-01T00:00:00Z'})],[]),'corporation',now);assert.equal(rows.length,1);const image=new Blob([Uint8Array.from([137,80,78,71,13,10,26,10,0,0,0,0])],{type:'image/png'});assert.equal(await news.safeImage(image,key),true);assert.equal(await news.safeImage(new Blob(['<svg>malicious</svg>'],{type:'image/png'}),key),false);assert.equal(await news.safeImage(image,'javascript:alert(1)'),false)});
