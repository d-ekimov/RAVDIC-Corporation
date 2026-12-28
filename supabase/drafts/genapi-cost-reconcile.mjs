// Offline comparison only. Source attestations are trusted server inputs, never client flags.
// This does not verify a provider export signature or authorize billing/settlement.
const ID=/^[1-9][0-9]{0,39}$/;
const DEC=/^(0|[1-9][0-9]{0,18})(\.[0-9]{1,15})?$/;
const KEY=/^[A-Za-z0-9._:-]{1,160}$/;
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(i=>Object.hasOwn(x,i));
const quantity=s=>typeof s==='string'&&DEC.test(s);
const atom=s=>{const [a,b='']=s.split('.');return BigInt(a)*1000000000000000n+BigInt(b.padEnd(15,'0'));};
const reason=x=>({state:'review_required',reason:x,billingEligible:false});
export function reconcileGenApiCostEvidence({expected,projection,history}={}){
 if(!exact(expected,['externalId','route','accountRef'])||!ID.test(expected.externalId||'')||!KEY.test(expected.route||'')||!KEY.test(expected.accountRef||''))return reason('binding_required');
 if(!projection||!['cost_unit_unverified','cost_evidence_only'].includes(projection.state)||projection.requestId!==expected.externalId||projection.route!==expected.route||projection.billingEligible!==false||!quantity(projection.rawCost))return reason('receipt_unverified');
 if(!exact(history,['accountRef','sourceVerified','completeForRequest','rows'])||history.accountRef!==expected.accountRef||history.sourceVerified!==true||history.completeForRequest!==true||!Array.isArray(history.rows)||history.rows.length>1000)return reason('history_unverified');
 const seen=new Set(),matches=[];
 for(const r of history.rows){
  if(!exact(r,['eventId','requestId','route','currency','amount','kind','status'])||!KEY.test(r.eventId||'')||seen.has(r.eventId)||!ID.test(r.requestId||'')||!KEY.test(r.route||'')||typeof r.currency!=='string'||!quantity(r.amount)||!['charge','refund','adjustment'].includes(r.kind)||!['final','pending','reversed'].includes(r.status))return reason('history_unverified');
  seen.add(r.eventId);if(r.requestId===expected.externalId)matches.push(r);
 }
 // Any refund/adjustment, nonfinal or split/duplicate charge requires native review instead of guessing.
 if(matches.length!==1)return reason(matches.length?'ambiguous_history':'history_missing');
 const r=matches[0];if(r.route!==expected.route||r.currency!=='RUB'||r.kind!=='charge'||r.status!=='final')return reason('history_binding_mismatch');
 const receipt=atom(projection.rawCost),charged=atom(r.amount);
 if(projection.state==='cost_evidence_only'&&projection.costAtoms!==receipt.toString())return reason('projection_mismatch');
 if(receipt!==charged)return reason('exact_amount_mismatch');
 return {state:'cost_reconciled_evidence_only',requestId:expected.externalId,route:expected.route,eventId:r.eventId,currency:'RUB',costAtoms:charged.toString(),billingEligible:false};
}
