// Local NDJSON transport fixture. Production socket path, directory owner/mode,
// process UID and exact scoped credentials are a separate deployment gate.
// One request per connection. Never log any request or exception content.
import net from 'node:net';
const MAX=2048;
export function createBotIngressSocketServer({runtime,enabled=false,timeoutMs=5000}){
 if(!runtime||typeof runtime.handle!=='function'||typeof enabled!=='boolean'||!Number.isInteger(timeoutMs)||timeoutMs<100||timeoutMs>10000)throw Error('BOT_SOCKET_CONFIG');
 return net.createServer({allowHalfOpen:true},socket=>{
  let chunks=[],size=0,ended=false,failed=false;
  socket.on('error',()=>{failed=true;socket.destroy();});
  const reply=out=>{if(ended)return;ended=true;const data=Buffer.from(JSON.stringify(out)+'\n');socket.end(data);};
  socket.setTimeout(timeoutMs,()=>{failed=true;reply({status:'unavailable'});});
  socket.on('data',chunk=>{
   if(ended||failed)return;
   size+=chunk.length;
   if(size>MAX){failed=true;reply({status:'invalid'});return;}
   chunks.push(chunk);
  });
  socket.on('end',async()=>{
   if(ended||failed)return;
   if(!enabled){reply({status:'unavailable'});return;}
   let req;
   try{const raw=Buffer.concat(chunks).toString('utf8');chunks=[];if(!raw.endsWith('\n')||raw.slice(0,-1).includes('\n'))throw Error('framing');req=JSON.parse(raw);}
   catch{reply({status:'invalid'});return;}
   try{
    const result=await runtime.handle(req);
    if(!result||!['ok','accepted','rejected','unavailable','invalid'].includes(result.status))throw Error('invalid_runtime_response');
    if(result.status==='ok'){if(typeof result.pending!=='boolean')throw Error('invalid_runtime_response');reply({status:'ok',pending:result.pending});}
    else reply({status:result.status});
   }catch{reply({status:'unavailable'});}
  });
 });
}
