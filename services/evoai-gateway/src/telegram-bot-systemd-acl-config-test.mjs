// Production configuration path only, using isolated CI-created OS users and fictional files.
// This test does not launch a gateway, create sockets, or connect to a DB.
import assert from 'node:assert/strict';
import {loadBotServiceConfig} from './telegram-bot-service-config.mjs';
const [bot,expect]=process.argv.slice(2);
if(!['evo','vexa'].includes(bot)||!['pass','reject'].includes(expect))throw Error('LOCAL_FIXTURE_ONLY');
const get=()=>loadBotServiceConfig(process.env,bot);
if(expect==='reject'){assert.throws(get,/BOT_SERVICE_CONFIG_REJECTED/);console.log('BOT_ACL_FIXTURE_REJECTED');}
else{
 const c=get();assert.equal(c.enabled,true);assert.equal(c.bot,bot);assert.equal(c.pool.user,'ravdic_evoai_telegram_'+bot+'_login');assert.equal(c.pool.ssl.rejectUnauthorized,true);assert.equal(c.socketPath,'/run/evoai-telegram-bridge-'+bot+'/ingress.sock');assert.equal(c.proofKey.length,32);
 console.log('BOT_ACL_FIXTURE_ACCEPTED');
}
