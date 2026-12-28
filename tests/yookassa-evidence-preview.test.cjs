const test=require('node:test'),assert=require('node:assert/strict');
const {createPaymentEvidencePreview,minor}=require('../docs/payment-preview/yookassa-evidence-preview.cjs');
const payId='10000000-0000-4000-8000-000000000001',external='20000000-0000-4000-8000-000000000001',refundId='30000000-0000-4000-8000-000000000001',externalRefund='40000000-0000-4000-8000-000000000001',merchant='fixture-merchant';
const bound=()=>({id:payId,provider:'fixture_yoo',externalId:external,merchant,test:true,currency:'RUB',amountMinor:'1000',status:'processing'});
const payment=()=>({id:external,status:'succeeded',paid:true,test:true,recipient:{account_id:merchant},metadata:{ravdic_payment_id:payId},amount:{currency:'RUB',value:'10.00'},payment_method:{private:'never copy'}});
const notice=(event='payment.succeeded',id=external)=>({type:'notification',event,object:{id,status:'succeeded',amount:{value:'999999.00',currency:'USD'},userId:'forged'}});
function fixture(){const f={merchant,bound:bound(),payment:payment(),refund:{id:refundId,externalPaymentId:external,externalId:externalRefund,provider:'fixture_yoo',currency:'RUB',amountMinor:'300',paymentId:payId,status:'processing'},providerRefund:{id:externalRefund,payment_id:external,status:'succeeded',amount:{value:'3.00',currency:'RUB'}},calls:[],seen:new Set()};
 f.reader={getPayment:async id=>{f.calls.push(['GET payment',id]);return f.payment;},getRefund:async id=>{f.calls.push(['GET refund',id]);return f.providerRefund;}};
 f.store={boundPayment:async id=>id===external?f.bound:null,boundRefund:async id=>id===externalRefund?f.refund:null,
 atomicConfirmPayment:async e=>{f.calls.push(['confirm payment',e]);if(f.seen.has(e.externalEventId))return false;f.seen.add(e.externalEventId);return true;},
 atomicConfirmRefund:async e=>{f.calls.push(['confirm refund',e]);if(f.seen.has(e.externalEventId))return false;f.seen.add(e.externalEventId);return true;}};
 return f;}
const create=f=>createPaymentEvidencePreview({...f,enabled:true});
test('disabled by default, no webhook trust or unknown lookup fetches',async()=>{
 const f=fixture();assert.equal((await createPaymentEvidencePreview(f).handle(notice())).state,'not_enabled');assert.equal(f.calls.length,0);
 assert.equal((await create(f).handle(notice('payment.succeeded','https://evil.example'))).state,'invalid_hint');assert.equal((await create(f).handle(notice('refund.failed',externalRefund))).state,'invalid_hint');
 f.bound=null;assert.equal((await create(f).handle(notice())).state,'unknown_payment');assert.equal(f.calls.length,0);
});
test('exact decimal parsing without floats',()=>{assert.equal(minor('0.01'),'1');assert.equal(minor('10.00'),'1000');for(const v of [1.1,'1.2','1.234','1e1','-1.00','0.00','00.01'])assert.throws(()=>minor(v));});
test('authenticated GET canonical payment rather than forged callback fields; repeated delivery same event',async()=>{
 const f=fixture(),c=create(f);assert.equal((await c.handle(notice())).state,'verified_applied');assert.equal((await c.handle({...notice(),object:{id:external,paid:false,amount:{currency:'RUB',value:'0.01'}}})).state,'verified_duplicate');
 const events=f.calls.filter(x=>x[0]==='confirm payment').map(x=>x[1]);assert.equal(events[0].amountMinor,'1000');assert.equal(events[0].currency,'RUB');assert.equal(events[0].paymentId,payId);assert.equal(events[0].externalEventId,events[1].externalEventId);assert.equal(events[0].evidenceHash,events[1].evidenceHash);assert.ok(!JSON.stringify(events).includes('private'));assert.ok(!JSON.stringify(events).includes('forged'));
});
test('mismatched identity, currency, amount, metadata, merchant, test flag or paid status never credits',async()=>{
 const changes=[p=>p.id=refundId,p=>p.amount.value='9.99',p=>p.amount.currency='USD',p=>p.metadata.ravdic_payment_id=refundId,p=>p.recipient.account_id='fixture-other',p=>p.test=false,p=>p.paid=false,p=>p.status='pending'];
 for(const mut of changes){const f=fixture();mut(f.payment);assert.notEqual((await create(f).handle(notice())).state,'verified_applied');assert.equal(f.calls.some(x=>x[0]==='confirm payment'),false);}
});
test('waiting for capture, canceled and late mismatched notification do not create credits',async()=>{
 const f=fixture(),c=create(f);f.payment.status='waiting_for_capture';assert.equal((await c.handle(notice('payment.waiting_for_capture'))).state,'verified_waiting_not_credited');
 f.payment.status='canceled';f.payment.paid=false;assert.equal((await c.handle(notice('payment.canceled'))).state,'verified_cancelled_not_credited');
 f.payment=payment();assert.equal((await c.handle(notice('payment.canceled'))).state,'reconciliation_required');assert.equal(f.calls.some(x=>x[0]==='confirm payment'),false);
});
test('refund requires original verified payment, linked external refund, exact amount and terminal success; duplicate safe',async()=>{
 const f=fixture();f.bound.status='succeeded';const c=create(f);
 assert.equal((await c.handle(notice('refund.succeeded',externalRefund))).state,'verified_applied');assert.equal((await c.handle(notice('refund.succeeded',externalRefund))).state,'verified_duplicate');
 const events=f.calls.filter(x=>x[0]==='confirm refund').map(x=>x[1]);assert.equal(events[0].amountMinor,'300');assert.equal(events[0].externalPaymentId,external);assert.equal(events[0].refundId,refundId);assert.equal(events[0].evidenceHash,events[1].evidenceHash);
 for(const change of [f=>f.providerRefund.payment_id=externalRefund,f=>f.providerRefund.amount.value='3.01',f=>f.providerRefund.status='pending',f=>f.payment.test=false,f=>f.refund.paymentId=refundId]){
  const x=fixture();x.bound.status='succeeded';change(x);assert.notEqual((await create(x).handle(notice('refund.succeeded',externalRefund))).state,'verified_applied');assert.equal(x.calls.some(y=>y[0]==='confirm refund'),false);}
});
test('unknown provider read or native settlement does not invent success',async()=>{
 const f=fixture();f.reader.getPayment=async()=>{throw Error('timeout');};assert.equal((await create(f).handle(notice())).state,'reconciliation_required');assert.equal(f.calls.length,0);
 const x=fixture();x.store.atomicConfirmPayment=async()=>null;assert.equal((await create(x).handle(notice())).state,'reconciliation_required');
});
