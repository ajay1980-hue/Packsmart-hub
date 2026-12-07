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
import {issueSyntheticPaymentReceiptBatch} from '../lib/business-memory-payment-source.mjs';

async function setup(t,{enabled=true}={}){
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'memory-reconciliation-http-'));
 const secret=randomBytes(32).toString('hex');
 const env={NODE_ENV:'test',SAAS_STATE_FILE:path.join(directory,'state.json'),SESSION_SECRET:secret,CREDENTIALS_KEY:secret,SHOPIFY_PUBLIC_SYNC_ENABLED:'false'};
 const store=createStore(env),memory=createLocalBusinessMemory({store,env,schedulerEnabled:false,agentOpsEnabled:false});
 const sessions=[],tokens=[],at=Date.now()-10000;
 const snapshot=(workspaceId,observedAt)=>({schema:'business-memory-synthetic-payment-receipts/v1',workspaceId,
  source:{kind:'local_synthetic_payment_fixture',workspaceId,provider:'shopify',account:'sample-store',observedAt},
  receipts:[{id:'capture-one',workspaceId,provider:'shopify',account:'sample-store',orderId:'sample-order',transactionId:'sample-transaction',
   kind:'capture',status:'succeeded',test:false,amountPence:1000,currency:'GBP',occurredAt:at-1000}]});
 for(const workspaceId of ['sample-packsmart','sample-second']){
  const state=seedWorkspaceState({}, {workspaceId,email:workspaceId+'@example.test',passwordHash:'fixture-only'});await store.save(workspaceId,state);
  const session={workspaceId,userId:state.users[0].id,sessionVersion:1};sessions.push(session);
  tokens.push(createSessionToken({...session,email:state.users[0].email,role:'owner'},secret));
  const initial=snapshot(workspaceId,at);await memory.captureSyntheticSourceEvidence(session,{payment:issueSyntheticPaymentReceiptBatch(initial)},at);
  const conflict=snapshot(workspaceId,at+1);conflict.receipts.push({...conflict.receipts[0],amountPence:2000});
  await memory.captureSyntheticSourceEvidence(session,{payment:issueSyntheticPaymentReceiptBatch(conflict)},at+1);
 }
 let providerCalls=0;
 const server=createPacksmartServer(env,{store,schedulerEnabled:false,agentOpsEnabled:false,businessMemoryRehearsal:enabled,
  fetchImpl:async()=>{providerCalls++;throw Error('External call forbidden');}});
 server.listen(0,'127.0.0.1');await once(server,'listening');const base='http://127.0.0.1:'+server.address().port;
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));assert.equal(providerCalls,0);await fs.rm(directory,{recursive:true,force:true});});
 async function post(action,body,{index=0,headers={},method='POST',query='',raw,anonymous=false}={}){
  const token=tokens[index];
  return new Promise((resolve,reject)=>{
   const req=request(base+'/api/business-memory/'+action+query,{method,headers:{'content-type':'application/json',origin:base,
    ...(anonymous?{}:{cookie:'packsmart_session='+token,'x-csrf-token':verifySessionToken(token,secret).csrf}),...headers},timeout:5000},res=>{
    const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>{
     try{resolve({status:res.statusCode,body:JSON.parse(Buffer.concat(chunks).toString('utf8'))});}catch(error){reject(error);}
    });
   });req.on('error',reject);req.on('timeout',()=>req.destroy(Error('Local HTTP test timed out')));
   req.end(['GET','HEAD'].includes(method)?undefined:raw??JSON.stringify(body));
  });
 }
 const projection=()=>memory.read(sessions[0],Date.now());
 const proposal=async()=>{const candidate=(await projection()).reconciliation.candidates[0];return {sourceId:candidate.sourceId,version:candidate.version};};
 const review=async()=>{const item=(await projection()).reconciliation.items.find(item=>item.canReview);return {proposalId:item.id,version:item.version};};
 const journal=async()=>structuredClone((await store.get(sessions[0].workspaceId)).businessMemory);
 return {store,memory,sessions,post,projection,proposal,review,journal,base,snapshot,at};
}

test('local reconciliation proposal and review append actor audit without qualifying payment, posting or approvals',async t=>{
 const {post,projection,proposal,review,journal,sessions,store}=await setup(t);
 const before=await projection(),original=await journal(),stateBefore=await store.get(sessions[0].workspaceId);
 const proposed=await post('propose-reconciliation',await proposal());
 assert.equal(proposed.status,200);assert.equal(proposed.body.changed,true);assert.equal(proposed.body.externalWrites,false);
 assert.equal(proposed.body.businessMemory.reconciliation.items[0].status,'proposed');
 const reviewBody=await review(),reviewed=await post('review-reconciliation',reviewBody);
 assert.equal(reviewed.status,200);assert.equal(reviewed.body.changed,true);
 assert.equal(reviewed.body.businessMemory.reconciliation.items.find(item=>item.id===reviewBody.proposalId).status,'reviewed');
 const after=await projection(),saved=await journal(),stateAfter=await store.get(sessions[0].workspaceId);
 assert.deepEqual(saved.entries.slice(0,original.entries.length),original.entries);
 assert.equal(saved.entries.length,original.entries.length+2);
 for(const row of saved.entries.slice(original.entries.length)){assert.equal(row.audit.actorUserId,sessions[0].userId);assert.equal(row.audit.actorRole,'owner');}
 assert.deepEqual(after.marketing,before.marketing);assert.deepEqual(after.completed,before.completed);assert.equal(after.marketing.observedPaid,0);
 assert.deepEqual(stateAfter.approvals,stateBefore.approvals);assert.deepEqual(stateAfter.control,stateBefore.control);
 assert.ok(after.actions.some(action=>action.status==='blocked'));assert.ok(after.actions.every(action=>action.executionAllowed===false));
 assert.equal((await post('review-reconciliation',reviewBody)).body.changed,false);
});

test('concurrent proposal and review requests produce one audit record each',async t=>{
 const {post,proposal,review,journal}=await setup(t),before=await journal(),body=await proposal();
 let results=await Promise.all([post('propose-reconciliation',body),post('propose-reconciliation',body)]);
 assert.deepEqual(results.map(result=>result.status),[200,200]);assert.deepEqual(results.map(result=>result.body.changed).sort(),[false,true]);
 const reviewBody=await review();results=await Promise.all([post('review-reconciliation',reviewBody),post('review-reconciliation',reviewBody)]);
 assert.deepEqual(results.map(result=>result.status),[200,200]);assert.deepEqual(results.map(result=>result.body.changed).sort(),[false,true]);
 assert.equal((await journal()).entries.length,before.entries.length+2);
});

test('foreign workspace cannot reuse source or proposal versions despite identical source identifiers',async t=>{
 const {post,proposal,review,store}=await setup(t),body=await proposal();
 const before=JSON.stringify(await store.readAll());
 assert.equal((await post('propose-reconciliation',body,{index:1})).status,409);
 assert.equal(JSON.stringify(await store.readAll()),before);
 assert.equal((await post('propose-reconciliation',body)).status,200);
 const reviewBody=await review(),after=JSON.stringify(await store.readAll());
 assert.equal((await post('review-reconciliation',reviewBody,{index:1})).status,409);
 assert.equal(JSON.stringify(await store.readAll()),after);
});

test('changed source evidence invalidates both the earlier proposal form and review form',async t=>{
 const {post,proposal,review,memory,sessions,snapshot,at,projection}=await setup(t),body=await proposal();
 assert.equal((await post('propose-reconciliation',body)).status,200);const reviewBody=await review();
 await memory.captureSyntheticSourceEvidence(sessions[0],{payment:issueSyntheticPaymentReceiptBatch(snapshot(sessions[0].workspaceId,at+1000))},Date.now());
 assert.equal((await post('propose-reconciliation',body)).status,409);
 assert.equal((await post('review-reconciliation',reviewBody)).status,409);
 assert.equal((await projection()).marketing.observedPaid,0);
});

test('both reconciliation routes enforce CSRF, exact local origin, cookies and strict request fields',async t=>{
 const {post,proposal,review,journal}=await setup(t),proposalBody=await proposal();
 await post('propose-reconciliation',proposalBody);const reviewBody=await review(),before=await journal();
 for(const [action,body] of [['propose-reconciliation',proposalBody],['review-reconciliation',reviewBody]]){
  for(const headers of [{'x-csrf-token':''},{origin:'https://other.example'},{origin:''},{host:'other.example'},{'sec-fetch-site':'cross-site'}])
   assert.equal((await post(action,body,{headers})).status,403);
  assert.equal((await post(action,body,{anonymous:true})).status,401);
  assert.equal((await post(action,body,{headers:{authorization:'Bearer unrelated'}})).status,401);
  assert.equal((await post(action,body,{query:'?workspaceId=sample-second'})).status,400);
  for(const extra of [{workspaceId:'sample-second'},{actorUserId:'other-owner'},{approved:true},{execute:true},{receipt:{}},{certainty:'verified'}])
   assert.equal((await post(action,{...body,...extra})).status,400);
  assert.equal((await post(action,{...body,version:'not-a-digest'})).status,400);
 }
 assert.deepEqual(await journal(),before);
});

test('new reconciliation routes reject malformed and oversized JSON, unsupported content and methods',async t=>{
 const {post,proposal,journal}=await setup(t),body=await proposal(),before=await journal();
 for(const action of ['propose-reconciliation','review-reconciliation']){
  for(const raw of ['null','[]','42','"value"','{bad','{"__proto__":{}}'])assert.equal((await post(action,body,{raw})).status,400);
  assert.equal((await post(action,body,{raw:JSON.stringify({payload:'x'.repeat(5000)})})).status,413);
  assert.equal((await post(action,body,{headers:{'content-type':'text/plain'}})).status,415);
  assert.equal((await post(action,body,{method:'GET'})).status,404);
 }
 assert.equal((await post('execute-reconciliation',body)).status,404);
 assert.deepEqual(await journal(),before);
});

test('disabled reconciliation routes reject before workspace access',async t=>{
 const {store,post}=await setup(t,{enabled:false});store.get=async()=>{throw Error('Disabled reconciliation accessed storage');};
 for(const action of ['propose-reconciliation','review-reconciliation'])assert.equal((await post(action,{})).status,404);
});

test('both reconciliation operations recheck owner authority between authentication and journal save',async t=>{
 for(const action of ['propose-reconciliation','review-reconciliation']){
  const {post,proposal,review,store,sessions,journal}=await setup(t),proposalBody=await proposal();
  if(action==='review-reconciliation')await post('propose-reconciliation',proposalBody);
  const body=action==='propose-reconciliation'?proposalBody:await review(),before=await journal();
  const get=store.get.bind(store);let reads=0;
  store.get=async(...args)=>{const state=await get(...args);if(++reads===2){state.users[0].role='staff';await store.save(sessions[0].workspaceId,state);}return state;};
  assert.equal((await post(action,body)).status,403);store.get=get;
  assert.deepEqual(await journal(),before);
 }
});
