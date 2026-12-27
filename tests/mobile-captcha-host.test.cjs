const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('auth/mobile-captcha/challenge.js','utf8');
function run({path='/RAVDIC-Corporation/auth/mobile-captcha/',main=true,query='',bridge=true}={}){
 let rendered=0,options=null,messages=[];const status={textContent:''};
 const w={turnstile:{render:(slot,o)=>{rendered++;options=o}},ravdicCaptchaBridge:bridge?{postMessage:m=>messages.push(JSON.parse(m))}:null};
 w.top=main?w:{};w.self=w;
 vm.runInNewContext(source,{window:w,location:{origin:'https://d-ekimov.github.io',pathname:path,search:query,hash:''},document:{getElementById:()=>status}});
 return {w,rendered:()=>rendered,options:()=>options,messages};
}
const nonce='a'.repeat(64);
for(const fixture of [{path:'/else'},{main:false},{query:'?x=1'},{bridge:false}]){const s=run(fixture);s.w.ravdicStartChallenge(nonce);assert.equal(s.rendered(),0);}
const invalid=run();invalid.w.ravdicStartChallenge('not-a-nonce');assert.equal(invalid.rendered(),0);
const ok=run();ok.w.ravdicStartChallenge(nonce);ok.w.ravdicStartChallenge(nonce);assert.equal(ok.rendered(),1);
ok.options().callback('token with whitespace');assert.equal(ok.messages.length,0);
ok.options().callback('test-token');ok.options().callback('another-token');assert.deepEqual(ok.messages,[{challengeId:nonce,token:'test-token'}]);
console.log('Mobile CAPTCHA host contract: synthetic tests passed');
