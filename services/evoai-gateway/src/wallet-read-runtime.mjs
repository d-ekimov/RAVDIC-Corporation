// Read-only RAVDIC wallet DTO gateway. No wallet mutation, price, top-up or provider execution.
const ns='ravdic_evoai_wallet_private';
const q=Object.freeze({balance:'SELECT '+ns+'.read_balance($1::text) AS value',transactions:'SELECT '+ns+'.read_transactions($1::text) AS value',usage:'SELECT '+ns+'.read_usage($1::text) AS value'});
export function createWalletReadRuntime({pool,enabled=false}){
 if(!pool||typeof pool.connect!=='function')throw Error('Explicit wallet read pool required');
 async function query(op,bearer){if(!enabled)return{status:503};const db=await pool.connect();let destroy=false;try{await db.query('BEGIN READ ONLY');await db.query('SET LOCAL ROLE ravdic_evoai_gateway');await db.query("SET LOCAL statement_timeout='5s'");await db.query("SET LOCAL lock_timeout='2s'");const r=await db.query({text:q[op],values:[bearer]});await db.query('COMMIT');return r.rows[0]?.value??{status:503};}catch{try{await db.query('ROLLBACK');}catch{destroy=true;}return{status:503};}finally{db.release(destroy);}}
 return Object.freeze({getBalance:({bearer})=>query('balance',bearer),getTransactions:({bearer})=>query('transactions',bearer),getUsage:({bearer})=>query('usage',bearer)});
}
