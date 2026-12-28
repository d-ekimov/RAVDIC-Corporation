// Integration of the existing canonical provider evidence adapter and the native SQL bridge.
// All strings, IDs, amounts and responses are synthetic, database local disposable; no network.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {createPaymentEvidencePreview}=require('../../docs/payment-preview/yookassa-evidence-preview.cjs');
const container=process.env.POSTGRES_CONTAINER;
if(!container||!(/^[a-f0-9]+$/i.test(container)))throw Error('disposable fixture container required');
function run(sql,vars={}){
 const args=['exec','-i',container,'psql','-X','-qAt','-U','postgres','-d','ravdic_full_finance_fixture','-v','ON_ERROR_STOP=1'];
 for(const [k,v] of Object.entries(vars))args.push('-v',k+'='+String(v));
 return execFileSync('docker',args,{input:sql,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim();
}
const one=(sql,vars)=>run(sql,vars).split('\n').at(-1);
function check(ok,label){assert.ok(ok,label);console.log('PASS: '+label);}
const user='10000000-0000-4000-8000-000000000005',merchant='fixture-merchant';
const ext='a1111111-1111-4111-8111-111111111111',refundExt='a2222222-2222-4222-8222-222222222222';
const q=one("select current_database()||':'||(inet_server_addr() is null)::text;");assert.equal(q,'ravdic_full_finance_fixture:true');
const walletBefore=BigInt(one("select balance_minor from public.ravdic_wallets where user_id=:'usr'::uuid and currency_code='RUB';",{usr:user}));
const pid=one(`
BEGIN;
UPDATE public.ravdic_payment_providers SET is_enabled=true WHERE provider_key='fixture_yoo';
UPDATE public.ravdic_currencies SET deposits_enabled=true WHERE currency_code='RUB';
SELECT public.ravdic_create_payment(:'usr'::uuid,'fixture_yoo','RUB',1000,'fixture-bridge-pay') AS pid \\gset
SELECT public.ravdic_bind_payment(:'pid'::uuid,:'ext');
INSERT INTO ravdic_payment_bridge_fixture.bound_payments VALUES(:'pid'::uuid,'fixture-merchant');
UPDATE public.ravdic_currencies SET deposits_enabled=false WHERE currency_code='RUB';
UPDATE public.ravdic_payment_providers SET is_enabled=false WHERE provider_key='fixture_yoo';
COMMIT;
SELECT :'pid';
`,{usr:user,ext});
assert.match(pid,/^[a-f0-9-]{36}$/);
let lastEvidence=null;
function atomic(e){
 lastEvidence=e;
 const out=one("select case when x is null then 'review' when x then 'applied' else 'duplicate' end from (select ravdic_payment_bridge_fixture.apply_verified(:'body'::jsonb) as x) s;",{body:JSON.stringify(e)});
 return out==='applied'?true:out==='duplicate'?false:null;
}
const store={
 async boundPayment(id){const raw=one(`select jsonb_build_object('id',p.payment_id,'provider',p.provider_key,'externalId',p.external_payment_id,'merchant',b.merchant,'test',true,'currency',p.currency_code,'amountMinor',p.amount_minor::text,'status',p.status) from public.ravdic_payments p join ravdic_payment_bridge_fixture.bound_payments b using(payment_id) where p.external_payment_id=:'id';`,{id});return raw?JSON.parse(raw):null;},
 async boundRefund(id){const raw=one(`select jsonb_build_object('id',r.refund_id,'paymentId',r.payment_id,'externalPaymentId',p.external_payment_id,'provider',r.provider_key,'externalId',r.external_refund_id,'currency',r.currency_code,'amountMinor',r.amount_minor::text,'status',r.status) from public.ravdic_payment_refunds r join public.ravdic_payments p using(payment_id) join ravdic_payment_bridge_fixture.bound_payments b using(payment_id) where r.external_refund_id=:'id';`,{id});return raw?JSON.parse(raw):null;},
 async atomicConfirmPayment(e){return atomic(e);},async atomicConfirmRefund(e){return atomic(e);}
};
let canonical={id:ext,status:'succeeded',paid:true,test:true,recipient:{account_id:merchant},metadata:{ravdic_payment_id:pid},amount:{value:'10.00',currency:'RUB'}},refund;
let providerReads=0;
const reader={async getPayment(id){assert.equal(id,ext);providerReads++;return canonical;},async getRefund(id){assert.equal(id,refundExt);providerReads++;return refund;}};
const worker=createPaymentEvidencePreview({enabled:true,merchant,reader,store});
const hint=(type,id)=>({type:'notification',event:type,object:{id,amount:{value:'999999.99',currency:'USD'},paid:false}});
const bal=()=>BigInt(one("select balance_minor from public.ravdic_wallets where user_id=:'usr'::uuid and currency_code='RUB';",{usr:user}));
const events=()=>one("select count(*) from ravdic_payment_bridge_fixture.evidence;");
(async()=>{
 const off=createPaymentEvidencePreview({enabled:false,merchant,reader,store});
 check((await off.handle(hint('payment.succeeded',ext))).state==='not_enabled'&&providerReads===0,'disabled worker invokes no canonical reader');
 check((await worker.handle(hint('payment.succeeded',ext))).state==='reconciliation_required'&&bal()===walletBefore&&events()==='0','server gate disabled prevents credit despite canonical fixture evidence');
 run("update ravdic_payment_bridge_fixture.control set enabled=true where singleton;");
 canonical={...canonical,recipient:{account_id:'fixture-wrong'}};
 check((await worker.handle(hint('payment.succeeded',ext))).state==='reconciliation_required'&&bal()===walletBefore,'wrong merchant does not reach ledger');
 canonical={...canonical,recipient:{account_id:merchant},status:'waiting_for_capture',paid:false};
 check((await worker.handle(hint('payment.waiting_for_capture',ext))).state==='verified_waiting_not_credited'&&bal()===walletBefore,'canonical waiting state never credits');
 canonical={...canonical,status:'succeeded',paid:true};
 check((await worker.handle(hint('payment.succeeded',ext))).state==='reconciliation_required'&&bal()===walletBefore&&events()==='0'&&one("select count(*) from public.ravdic_payment_events where payment_id=:'pid'::uuid;",{pid})==='0','native disabled deposits roll back verified event and credit together');
 // Actual native credit enforces the currency deposit flag. Enable only disposable scratch
 // for the positive test, then disable again. Never loosen production financial policy.
 run("update public.ravdic_currencies set deposits_enabled=true where currency_code='RUB';");
 check((await worker.handle(hint('payment.succeeded',ext))).state==='verified_applied'&&bal()===walletBefore+1000n,'canonical GET exact match atomically credits native cash and stores evidence');
 const first=lastEvidence;
 check((await worker.handle(hint('payment.succeeded',ext))).state==='verified_duplicate'&&bal()===walletBefore+1000n&&events()==='1','same webhook canonical replay has one native credit and one evidence record');
 assert.throws(()=>atomic({...first,evidenceHash:'9'.repeat(64)}));
 check(bal()===walletBefore+1000n&&events()==='1','changed evidence hash cannot overwrite prior evidence');
 const rid=one(`
 BEGIN;
 SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
 SELECT public.ravdic_request_payment_refund(:'pid'::uuid,300,'fixture-bridge-refund','Synthetic bridge refund') AS rid \\gset
 SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000006',false);
 SELECT public.ravdic_approve_payment_refund(:'rid'::uuid);
 SELECT public.ravdic_start_payment_refund(:'rid'::uuid);
 SELECT public.ravdic_bind_payment_refund(:'rid'::uuid,:'ext');
 COMMIT; SELECT :'rid';
 `,{pid,ext:refundExt});
 assert.match(rid,/^[a-f0-9-]{36}$/);
 refund={id:refundExt,payment_id:'a3333333-3333-4333-8333-333333333333',status:'succeeded',amount:{value:'3.00',currency:'RUB'}};
 check((await worker.handle(hint('refund.succeeded',refundExt))).state==='reconciliation_required'&&bal()===walletBefore+1000n,'wrong canonical parent refund does not debit native funds');
 refund={...refund,payment_id:ext};
 check((await worker.handle(hint('refund.succeeded',refundExt))).state==='verified_applied'&&bal()===walletBefore+700n,'exact canonical refund atomically debits approved native refund');
 check((await worker.handle(hint('refund.succeeded',refundExt))).state==='verified_duplicate'&&bal()===walletBefore+700n&&events()==='2','refund replay does not debit twice');
 check((await worker.handle(hint('payment.succeeded',ext))).state==='already_credited'&&bal()===walletBefore+700n,'late payment success after refund cannot restore balance');
 check(one("select (select bool_and(balance_correct and reserve_correct) from public.ravdic_reconcile_wallets()) and (select bool_and(balance_correct and reserve_correct) from public.ravdic_reconcile_wallet_funds()) and (select bool_and(credit_correct and refund_correct and refund_limit_correct) from public.ravdic_reconcile_payments());")==='t','actual native balances, funds and payment/refund reconcile');
 check(one("select not has_function_privilege('service_role','ravdic_payment_bridge_fixture.apply_verified(jsonb)','EXECUTE') and not has_function_privilege('authenticated','ravdic_payment_bridge_fixture.apply_verified(jsonb)','EXECUTE') and not has_table_privilege('anon','ravdic_payment_bridge_fixture.evidence','SELECT');")==='t','generic service and client role cannot apply evidence or read bridge records');
 run("update ravdic_payment_bridge_fixture.control set enabled=false where singleton; update public.ravdic_currencies set deposits_enabled=false where currency_code='RUB';");
 check(one("select (select not enabled from ravdic_payment_bridge_fixture.control where singleton) and (select not deposits_enabled from public.ravdic_currencies where currency_code='RUB') and (select not is_enabled from public.ravdic_payment_providers where provider_key='fixture_yoo');")==='t','scratch bridge disabled again; no provider or currency enabled');
})().catch(e=>{console.error(e.message);process.exitCode=1;});
