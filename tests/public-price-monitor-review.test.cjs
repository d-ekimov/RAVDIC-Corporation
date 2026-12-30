const test=require("node:test"),assert=require("node:assert/strict"),path=require("node:path"),{execFileSync}=require("node:child_process");
const {comparePublicObservations}=require("../docs/billing-evidence/compare-genapi-public-catalog.cjs");
const fixture=require("../docs/billing-evidence/synthetic-public-text-probe-fixture.json");
const clone=()=>structuredClone(fixture),row=(a,slug)=>a.results.find(r=>r.requestedSlug===slug);
const field=(a,slug,name)=>row(a,slug).fields.find(f=>f.path==="[0].model."+name);
const find=(r,id)=>r.rows.find(x=>x.model===id);
test("exact 14 historical public field shape, manual GPT mini, no automatic price or notice",()=>{
 const r=comparePublicObservations(clone());
 assert.deepEqual(r.counts,{changed:0,unchanged:14,unknown:0,newly_observed:0,manual_exact_card:1});
 assert.equal(r.reviewRequired,false);assert.equal(r.reviewOnly,true);assert.equal(r.autoPriceWrite,false);assert.equal(r.autoNotification,false);
 assert.equal(find(r,"gpt-4-1-mini").state,"manual_exact_card");assert.equal(find(r,"gpt-4-1-mini").old,null);assert.equal(find(r,"gpt-4-1-mini").new,null);
 assert.equal(find(r,"gemini-2-5-flash-lite").state,"unchanged");
 for(const x of [r,...r.rows]){assert.equal(x.accountTariffVerified,false);assert.equal(x.publishable,false);assert.equal(x.runtimeEnabled,false);assert.equal(x.approvalRequired,true);}
});
test("same raw field only, exact decimal increase/decrease, stable route identity, conditional impact",()=>{
 const a=clone();field(a,"grok-4-6","cost_output_tokens").value=0.0016;field(a,"deepseek-v4-1-flash","cost_input_tokens").value=0.000035;
 const r=comparePublicObservations(a),g=find(r,"grok-4-6"),d=find(r,"deepseek-v4-1-flash");
 assert.equal(r.counts.changed,2);assert.equal(r.reviewRequired,true);assert.equal(g.routeKey,"grok-4-6.genapi-v1");assert.equal(g.providerRoute,"grok-4-6");assert.equal(g.cardVariant,"grok-4.6");
 assert.deepEqual(g.changes.map(x=>[x.direction,x.illustrativeDeltaMicroRubPer1000]),[["unchanged","0"],["increase","100000"]]);
 assert.deepEqual(d.changes.map(x=>[x.direction,x.illustrativeDeltaMicroRubPer1000]),[["decrease","-2500"],["unchanged","0"]]);
 assert.match(g.changes[1].unitProof,/recheck current exact card unit and account tier/);
});
test("missing, duplicate, variant mismatch, missing unit, extra fee, zero, string or overprecision never become price changes",()=>{
 const cases=[
  ["missing",a=>a.results=a.results.filter(r=>r.requestedSlug!=="grok-4-6")],
  ["duplicate",a=>{a.results=a.results.filter(r=>r.requestedSlug!=="gpt-4.1-mini");a.results.push(structuredClone(row(a,"grok-4-6")));}],
  ["slug mismatch",a=>field(a,"grok-4-6","slug").value="grok-4-7"],
  ["unit missing",a=>row(a,"grok-4-6").fields=row(a,"grok-4-6").fields.filter(f=>!f.path.includes("cost_output"))],
  ["alternate object",a=>row(a,"grok-4-6").fields.push({path:"[1].model.cost_input_tokens",value:0.0001})],
  ["new fee",a=>row(a,"grok-4-6").fields.push({path:"[0].model.cost_reasoning_tokens",value:0.01})],
  ["zero",a=>field(a,"grok-4-6","cost_input_tokens").value=0],
  ["string",a=>field(a,"grok-4-6","cost_input_tokens").value="0.0005"],
  ["precision",a=>field(a,"grok-4-6","cost_input_tokens").value=0.0000000001],
 ];
 for(const [name,mutate] of cases){const a=clone();mutate(a);const r=comparePublicObservations(a),x=find(r,"grok-4-6");assert.equal(x.state,"unknown",name);assert.equal(x.new,null,name);assert.deepEqual(x.changes,[],name);assert.equal(r.counts.changed,0,name);assert.equal(r.reviewRequired,true,name);}
});
test("later observation after unknown is not a delta; previous artifact permits recurring offline review",()=>{
 const old=clone();old.observedAt="2026-12-29T22:00:00Z";old.results=old.results.filter(x=>x.requestedSlug!=="grok-4-6");
 const a=clone(),r=comparePublicObservations(a,old),x=find(r,"grok-4-6");
 assert.equal(x.state,"newly_observed");assert.equal(x.old,null);assert.deepEqual(x.changes,[]);assert.equal(r.counts.changed,0);assert.equal(r.previousObservedAt,old.observedAt);
 const later=clone();later.observedAt="2026-12-30T00:01:00Z";field(later,"grok-4-6","cost_input_tokens").value=1e-8;
 const d=comparePublicObservations(later,a);assert.equal(find(d,"grok-4-6").changes[0].newPublicField,"0.00000001");assert.equal(find(d,"grok-4-6").changes[0].illustrativeDeltaMicroRubPer1000,"-499990");
});
test("reject wrong provider, parent/unknown slug, account data, stale or invalid time",()=>{
 const cases=[
  a=>a.source="https://example.test/docs",
  a=>a.endpoint="https://mcp.gen-api.ru/elsewhere",
  a=>a.verification="account_tariff",
  a=>row(a,"gpt-4.1-mini").requestedSlug="gpt-4-1",
  a=>row(a,"grok-4-6").verifiedAccountTariff=true,
  a=>a.observedAt="2026-02-31T00:00:00Z",
  a=>a.observedAt="2026-12-29T21:16:00Z",
 ];
 for(const m of cases){const a=clone();m(a);assert.throws(()=>comparePublicObservations(a));}
 assert.throws(()=>comparePublicObservations(clone(),clone()),/observation_not_newer/);
});
test("even exact requested GPT mini result is deliberately manual, no parent/card rate substitution",()=>{
 const a=clone(),r=row(a,"gpt-4.1-mini");delete r.error;r.fields=[{path:"[0].model.slug",value:"gpt-4.1-mini"},{path:"[0].model.cost_input_tokens",value:0.9},{path:"[0].model.cost_output_tokens",value:1.9}];
 const x=find(comparePublicObservations(a),"gpt-4-1-mini");assert.equal(x.state,"manual_exact_card");assert.equal(x.new,null);assert.deepEqual(x.changes,[]);
});
test("actual offline CLI artifact matches pure comparator, no network/administration publication",()=>{
 const dir=path.join(__dirname,"../docs/billing-evidence"),raw=execFileSync(process.execPath,[path.join(dir,"compare-genapi-public-catalog.cjs"),path.join(dir,"synthetic-public-text-probe-fixture.json")],{encoding:"utf8"});
 assert.deepEqual(JSON.parse(raw),comparePublicObservations(clone()));
});
