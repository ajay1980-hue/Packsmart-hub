import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {request} from 'node:http';
import {randomBytes} from 'node:crypto';
import {createPacksmartServer} from '../server.mjs';
import {createStore,seedWorkspaceState} from '../lib/store.mjs';
import {createSessionToken,verifySessionToken} from '../lib/security.mjs';
import {createLocalBusinessMemory} from '../lib/business-memory.mjs';
import {memoryFixtures} from './business-memory-fixtures.mjs';

async function setup(t,{enabled=true}={}){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'memory-owner-http-'));
 const secret=randomBytes(32).toString('hex');
 const env={NODE_ENV:'test',SAAS_STATE_FILE:path.join(dir,'state.json'),SESSION_SECRET:secret,CREDENTIALS_KEY:secret,SHOPIFY_PUBLIC_SYNC_ENABLED:'false'};
 const store=createStore(env),memory=createLocalBusinessMemory({store,env,schedulerEnabled:false,agentOpsEnabled:false});
 const sessions=[],tokens=[],now=Date.now();
 for(const workspaceId of ['sample-packsmart','sample-second']){
  const state=seedWorkspaceState({}, {workspaceId,email:workspaceId+'@example.test',passwordHash:'fixture-only'});
  await store.save(workspaceId,state);
  const session={workspaceId,userId:state.users[0].id,sessionVersion:1};sessions.push(session);
  tokens.push(createSessionToken({...session,email:state.users[0].email,role:'owner'},secret));
  const f=memoryFixtures(workspaceId,now);await memory.append(session,f.rule,now);await memory.append(session,f.promise,now);
 }
 let providerCalls=0;
 const server=createPacksmartServer(env,{store,schedulerEnabled:false,agentOpsEnabled:false,businessMemoryRehearsal:enabled,
  fetchImpl:async()=>{providerCalls++;throw Error('External call forbidden');}});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));assert.equal(providerCalls,0);await fs.rm(dir,{recursive:true,force:true});});
 async function post(action,body,{index=0,headers={},method='POST',query='',raw,anonymous=false}={}){
  const token=tokens[index];
  return new Promise((resolve,reject)=>{
   const req=request(base+'/api/business-memory/'+action+query,{method,headers:{'content-type':'application/json',origin:base,
   ...(anonymous?{}:{cookie:'packsmart_session='+token,'x-csrf-token':verifySessionToken(token,secret).csrf}),...headers},
   timeout:5000},res=>{const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>{
    try{resolve({status:res.statusCode,body:JSON.parse(Buffer.concat(chunks).toString('utf8'))});}catch(error){reject(error);}
   });});
   req.on('error',reject);req.on('timeout',()=>req.destroy(Error('Local HTTP test timed out')));
   req.end(['GET','HEAD'].includes(method)?undefined:raw??JSON.stringify(body));
  });
 }
 const projection=()=>memory.read(sessions[0],Date.now());
 const correction=async()=>{const rule=(await projection()).ownerControls.rules[0];return {ruleId:rule.id,version:rule.version,value:{...rule.value,owner:'Corrected-owner'}};};
 const acknowledgement=async()=>{const action=(await projection()).actions.find(a=>a.subject==='shipping-review');return {actionId:action.actionId,version:action.version,urgency:action.urgency};};
 return {store,memory,sessions,post,projection,correction,acknowledgement,base,tokens,secret};
}

test('local owner correction appends history, audits actor and keeps work proposed',async t=>{
 const {store,sessions,post,projection,correction}=await setup(t);
 const original=structuredClone((await store.get(sessions[0].workspaceId)).businessMemory.entries);
 const body=await correction(),result=await post('correct-rule',body);
 assert.equal(result.status,200);assert.equal(result.body.changed,true);assert.equal(result.body.externalWrites,false);
 const after=await projection();
 assert.equal(after.actions.find(a=>a.subject==='shipping-review').owner,'Corrected-owner');
 assert.ok(after.actions.every(a=>a.executionAllowed===false));assert.equal(after.completed.length,0);
 const journal=(await store.get(sessions[0].workspaceId)).businessMemory.entries;
 assert.deepEqual(journal.slice(0,original.length),original);assert.equal(journal.length,original.length+1);
 assert.equal(journal.at(-1).supersedes,body.ruleId);assert.equal(journal.at(-1).audit.actorUserId,sessions[0].userId);
 assert.equal(journal.at(-1).audit.actorRole,'owner');
 assert.equal((await post('correct-rule',body)).status,409,'stale browser cannot replace newer correction');
});

test('duplicate reviews are quiet, changed evidence cannot be acknowledged by an old browser',async t=>{
 const {post,projection,acknowledgement,correction}=await setup(t);
 const body=await acknowledgement();
 const results=await Promise.all([post('acknowledge',body),post('acknowledge',body)]);
 assert.deepEqual(results.map(r=>r.status),[200,200]);assert.deepEqual(results.map(r=>r.body.changed).sort(),[false,true]);
 assert.equal((await projection()).actions.find(a=>a.subject==='shipping-review').promptDue,false);
 assert.equal((await post('correct-rule',await correction())).status,200);
 const stale=await post('acknowledge',body);assert.equal(stale.status,200);assert.equal(stale.body.changed,false);
 const action=(await projection()).actions.find(a=>a.subject==='shipping-review');assert.equal(action.promptDue,true);assert.equal(action.executionAllowed,false);
});

test('concurrent corrections are exact-version bound and foreign tenant cannot use the first owner review',async t=>{
 const {post,correction,memory,sessions}=await setup(t);
 const body=await correction();
 const foreign=await post('correct-rule',body,{index:1});assert.equal(foreign.status,409);
 const results=await Promise.all([post('correct-rule',body),post('correct-rule',{...body,value:{...body.value,owner:'Competing-owner'}})]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
 assert.equal((await memory.read(sessions[1],Date.now())).actions.find(a=>a.subject==='shipping-review').owner,'Operations-owner');
});

test('owner controls reject missing CSRF, foreign/missing origin, bearer and workspace/body overrides without writes',async t=>{
 const {post,store,sessions,correction,base}=await setup(t),body=await correction();
 const before=structuredClone((await store.get(sessions[0].workspaceId)).businessMemory);
 for(const options of [{headers:{'x-csrf-token':''}},{headers:{origin:'https://foreign.example'}},{headers:{origin:''}},
  {headers:{host:'foreign.example'}},{headers:{'sec-fetch-site':'cross-site'}}]){
  assert.equal((await post('correct-rule',body,options)).status,403);
 }
 assert.equal((await post('correct-rule',body,{headers:{authorization:'Bearer ignored'}})).status,401);
 assert.equal((await post('correct-rule',body,{anonymous:true})).status,401);
 assert.equal((await post('correct-rule',body,{query:'?workspaceId=sample-second'})).status,400);
 assert.equal((await post('correct-rule',{...body,workspaceId:'sample-second'})).status,400);
 assert.equal((await post('correct-rule',{...body,actorUserId:'fake-owner'})).status,400);
 assert.equal((await post('correct-rule',body,{headers:{origin:base},raw:'{"__proto__":{},"ruleId":"shipping-rule"}'})).status,400);
 assert.deepEqual((await store.get(sessions[0].workspaceId)).businessMemory,before);
});

test('malformed bounded input and wrong methods cannot mutate memory',async t=>{
 const {post,correction,store,sessions}=await setup(t),body=await correction();
 const before=structuredClone((await store.get(sessions[0].workspaceId)).businessMemory);
 for(const raw of ['null','[]','{bad',JSON.stringify({...body,value:{...body.value,approved:true}})]){
  assert.equal((await post('correct-rule',body,{raw})).status,400);
 }
 assert.equal((await post('correct-rule',body,{raw:JSON.stringify({payload:'x'.repeat(5000)})})).status,413);
 assert.equal((await post('correct-rule',body,{headers:{'content-type':'text/plain'}})).status,415);
 assert.equal((await post('correct-rule',body,{method:'GET'})).status,404);
 assert.equal((await post('execute',body)).status,404);
 assert.deepEqual((await store.get(sessions[0].workspaceId)).businessMemory,before);
});

test('disabled fixture mode denies memory routes before accessing workspace storage',async t=>{
 const {post,store}=await setup(t,{enabled:false});
 store.get=async()=>{throw Error('Disabled route accessed storage');};
 const result=await post('correct-rule',{});assert.equal(result.status,404);
});

test('revoked role and session, password change and authority loss between authentication and save deny writes',async t=>{
 const {post,store,sessions,correction}=await setup(t),body=await correction(),w=sessions[0].workspaceId;
 const original=await store.get(w),journal=structuredClone(original.businessMemory);
 for(const patch of [{role:'admin'},{role:'staff'},{active:false},{passwordChangeRequired:true},{sessionVersion:2}]){
  const state=await store.get(w);state.users[0]={...original.users[0],...patch};await store.save(w,state);
  assert.ok([401,403].includes((await post('correct-rule',body)).status));
 }
 const restored=await store.get(w);restored.users[0]=original.users[0];await store.save(w,restored);
 const get=store.get.bind(store);let reads=0;
 store.get=async(...args)=>{const state=await get(...args);if(++reads===2){state.users[0].role='staff';await store.save(w,state);}return state;};
 assert.equal((await post('correct-rule',body)).status,403);
 store.get=get;assert.deepEqual((await store.get(w)).businessMemory,journal);
});
