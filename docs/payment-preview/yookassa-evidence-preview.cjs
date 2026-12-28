// YooKassa verification contract, explicitly fixture-only. No HTTP credentials, live API or payment creation.
const {createHash}=require('node:crypto');
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HINTS=new Set(['payment.succeeded','payment.waiting_for_capture','payment.canceled','refund.succeeded']);
const result=state=>({state});
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
function minor(v){if(typeof v!=='string'||!/^(0|[1-9][0-9]{0,15})\.[0-9]{2}$/.test(v))throw Error('decimal');const n=BigInt(v.split('.').join(''));if(n<=0n||n>9223372036854775807n)throw Error('amount');return n.toString();}
function verifyPayment(p,b,merchant){
 if(!plain(p)||p.id!==b.externalId||!['pending','waiting_for_capture','succeeded','canceled'].includes(p.status)||p.test!==true||p.recipient?.account_id!==merchant||p.metadata?.ravdic_payment_id!==b.id||p.amount?.currency!=='RUB'||minor(p.amount?.value)!==b.amountMinor||typeof p.paid!=='boolean')throw Error('payment identity');
 return {provider:'fixture_yoo',paymentId:b.id,externalPaymentId:p.id,currency:'RUB',amountMinor:b.amountMinor,status:p.status,paid:p.paid,merchant,test:true};
}
function validBoundPayment(b,id,merchant){
 return plain(b)&&ID.test(b.id||'')&&b.provider==='fixture_yoo'&&b.externalId===id&&b.merchant===merchant&&b.test===true&&b.currency==='RUB'&&typeof b.amountMinor==='string'&&/^[1-9][0-9]{0,18}$/.test(b.amountMinor)&&BigInt(b.amountMinor)<=9223372036854775807n&&['processing','succeeded','partially_refunded','refunded','cancelled'].includes(b.status);
}
function event(p){const type='payment.'+p.status;return Object.freeze({...p,eventType:type,externalEventId:'fixture-yoo:'+p.externalPaymentId+':'+type,evidenceHash:hash(p)});}
function createPaymentEvidencePreview({enabled=false,merchant,reader,store}={}){
 const available=()=>enabled===true&&typeof merchant==='string'&&/^fixture-[a-z0-9-]{1,80}$/.test(merchant)&&reader&&store;
 async function handle(hint){
  if(!available())return result('not_enabled');
  if(!plain(hint)||hint.type!=='notification'||!HINTS.has(hint.event)||!plain(hint.object)||!ID.test(hint.object.id||''))return result('invalid_hint');
  try{
   if(hint.event.startsWith('payment.')){
    const payment=await store.boundPayment(hint.object.id);
    if(!validBoundPayment(payment,hint.object.id,merchant))return result('unknown_payment');
    // Reader must authenticated-GET the fixed known provider object from server configuration.
    // No request data, URL, customer metadata, callback amount or status can substitute.
    const evidence=verifyPayment(await reader.getPayment(payment.externalId),payment,merchant);
    if(hint.event!=='payment.'+evidence.status)return result('reconciliation_required');
    if(evidence.status==='waiting_for_capture')return result('verified_waiting_not_credited');
    if(evidence.status==='canceled'){
      if(evidence.paid!==false||!['processing','cancelled'].includes(payment.status))return result('reconciliation_required');
      return result('verified_cancelled_not_credited'); // native cancellation integration still deferred
    }
    if(evidence.status!=='succeeded'||evidence.paid!==true)return result('unverified_success');
    if(['partially_refunded','refunded'].includes(payment.status))return result('already_credited');
    if(!['processing','succeeded'].includes(payment.status))return result('reconciliation_required');
    const applied=await store.atomicConfirmPayment(event(evidence));
    return applied===true?result('verified_applied'):applied===false?result('verified_duplicate'):result('reconciliation_required');
   }
   const refund=await store.boundRefund(hint.object.id);
   if(!plain(refund)||!ID.test(refund.id||'')||!ID.test(refund.externalPaymentId||'')||refund.provider!=='fixture_yoo'||refund.externalId!==hint.object.id||refund.currency!=='RUB'||typeof refund.amountMinor!=='string'||!/^[1-9][0-9]{0,18}$/.test(refund.amountMinor)||!['processing','succeeded'].includes(refund.status))return result('unknown_refund');
   const payment=await store.boundPayment(refund.externalPaymentId);
   if(!validBoundPayment(payment,refund.externalPaymentId,merchant)||payment.id!==refund.paymentId||!['succeeded','partially_refunded','refunded'].includes(payment.status)||BigInt(refund.amountMinor)>BigInt(payment.amountMinor))return result('reconciliation_required');
   const parent=verifyPayment(await reader.getPayment(payment.externalId),payment,merchant);
   if(parent.status!=='succeeded'||parent.paid!==true)return result('reconciliation_required');
   const r=await reader.getRefund(refund.externalId);
   if(!plain(r)||r.id!==refund.externalId||r.payment_id!==payment.externalId||r.status!=='succeeded'||r.amount?.currency!=='RUB'||minor(r.amount?.value)!==refund.amountMinor)return result('reconciliation_required');
   const evidence={provider:'fixture_yoo',refundId:refund.id,paymentId:payment.id,externalRefundId:r.id,externalPaymentId:r.payment_id,currency:'RUB',amountMinor:refund.amountMinor,eventType:'refund.succeeded',merchant,test:true};
   const applied=await store.atomicConfirmRefund(Object.freeze({...evidence,externalEventId:'fixture-yoo:'+r.id+':refund.succeeded',evidenceHash:hash(evidence)}));
   return applied===true?result('verified_applied'):applied===false?result('verified_duplicate'):result('reconciliation_required');
  }catch{return result('reconciliation_required');}
 }
 return Object.freeze({handle});
}
module.exports=Object.freeze({createPaymentEvidencePreview,minor});
