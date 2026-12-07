// Test-only IPC operates through the same existing writer and store instance as
// the running local server. It adds no HTTP route and cannot contact providers.
import {createPacksmartServer} from '../server.mjs';
import {createStore} from '../lib/store.mjs';
import {recordWork} from '../lib/events.mjs';
const [file,secret]=process.argv.slice(2);
if(!process.send||!file||!secret)throw Error('Local harness required');
const env={NODE_ENV:'test',SAAS_STATE_FILE:file,SESSION_SECRET:secret,CREDENTIALS_KEY:secret,SHOPIFY_PUBLIC_SYNC_ENABLED:'false'};
const store=createStore(env);
const server=createPacksmartServer(env,
  {store,schedulerEnabled:false,agentOpsEnabled:false,businessMemoryRehearsal:true,improvementLoopRehearsal:true,fetchImpl:async()=>{process.send({providerCall:true});throw Error('External request denied');}});
const tenants=new Set(['fixture-packsmart','fixture-second']);
async function fixtureWrite(message){
  if(!message||!['dispatch','replay-last-event'].includes(message.type)||!tenants.has(message.workspaceId)||
    typeof message.requestId!=='string'||!/^[a-z0-9-]{1,80}$/.test(message.requestId))throw Error('Invalid fixture command');
  const state=await store.get(message.workspaceId);
  if(state.workspace.id!==message.workspaceId)throw Error('Fixture scope mismatch');
  const prior=state.workRecords.find(record=>record.id==='same-dispatch-job'&&record.workspaceId===message.workspaceId);
  if(message.type==='dispatch'){
    if(!['COMPLETED','IN PROGRESS','FAILED'].includes(message.status))throw Error('Invalid fixture status');
    // Existing writer timestamps events. Ensure genuine sequential observations
    // are distinct even when the local machine executes them in one millisecond.
    const previousAt=Date.parse(prior?.history?.at(-1)?.at??'');
    if(Number.isFinite(previousAt)&&Date.now()<=previousAt)await new Promise(resolve=>setTimeout(resolve,previousAt-Date.now()+1));
    recordWork(state,{id:'same-dispatch-job',workspaceId:message.workspaceId,source:'dispatch',status:message.status,
      title:'private-customer@example.test',executedExternally:false,
      evidence:message.status==='COMPLETED'?[{type:'synthetic-dispatch-receipt',id:'fixture-proof'}]:[]});
  }else{
    if(!prior?.history?.length)throw Error('Missing fixture observation');
    // Exact retained-event replay models duplicate delivery, not a new status.
    prior.history.push(structuredClone(prior.history.at(-1)));
  }
  await store.save(message.workspaceId,state);
  const persisted=await store.get(message.workspaceId),envelope=persisted.improvementFindings;
  const history=persisted.workRecords.find(record=>record.id==='same-dispatch-job'&&record.workspaceId===message.workspaceId).history;
  return {type:'fixture-result',requestId:message.requestId,workspaceId:message.workspaceId,
    findingSchema:envelope?.schema,findingWorkspaceId:envelope?.workspaceId,findingCount:envelope?.items?.length,
    historyLength:history.length,revision:persisted._revision};
}
server.listen(0,'127.0.0.1',()=>process.send({port:server.address().port}));
let commands=Promise.resolve();
process.on('message',message=>{
  if(message==='stop'){commands.finally(()=>server.close(()=>process.exit(0)));return;}
  commands=commands.then(()=>fixtureWrite(message)).then(result=>process.send(result),()=>process.send({type:'fixture-result',requestId:message?.requestId,error:'Fixture write rejected'}));
});
