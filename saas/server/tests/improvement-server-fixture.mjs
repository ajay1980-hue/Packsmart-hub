import {createPacksmartServer} from '../server.mjs';
const [file,secret]=process.argv.slice(2);
if(!process.send||!file||!secret)throw Error('Local harness required');
const server=createPacksmartServer({NODE_ENV:'test',SAAS_STATE_FILE:file,SESSION_SECRET:secret,CREDENTIALS_KEY:secret,SHOPIFY_PUBLIC_SYNC_ENABLED:'false'},
  {schedulerEnabled:false,agentOpsEnabled:false,businessMemoryRehearsal:true,improvementLoopRehearsal:true,fetchImpl:async()=>{process.send({providerCall:true});throw Error('External request denied');}});
server.listen(0,'127.0.0.1',()=>process.send({port:server.address().port}));
process.on('message',message=>{if(message==='stop')server.close(()=>process.exit(0));});
