// Child process for restart qualification, loopback and synthetic file store only.
import {createPacksmartServer} from '../server.mjs';
const [file,secret]=process.argv.slice(2);
if(!process.send||!file||!secret)throw new Error('Fixture must be started by its test harness');
const server=createPacksmartServer({NODE_ENV:'test',SAAS_STATE_FILE:file,SESSION_SECRET:secret,CREDENTIALS_KEY:secret,SHOPIFY_PUBLIC_SYNC_ENABLED:'false'},
 {schedulerEnabled:false,agentOpsEnabled:false,businessMemoryRehearsal:true,
  fetchImpl:async()=>{process.send({providerCall:true});throw new Error('External calls disabled');}});
server.listen(0,'127.0.0.1',()=>process.send({port:server.address().port}));
process.on('message',m=>{if(m==='stop')server.close(()=>process.exit(0));});
