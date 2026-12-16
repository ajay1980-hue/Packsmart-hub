import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { trackingOwnerFixture, TRACKING_ORIGIN } from './parcel2go-tracking-owner-fixture.mjs';
import { createParcel2GoTrackingOwnerMount, assertParcel2GoTrackingPersistencePermit,
  assertGenericTrackingDecisionAllowed, PARCEL2GO_TRACKING_PATH } from '../lib/parcel2go-tracking-owner.mjs';
import { createSessionToken } from '../lib/security.mjs';
import { createWorkspaceLock } from '../lib/workspace-lock.mjs';
import { KEY, CLIENT, SECRET_VALUE, TOKEN } from './parcel2go-sandbox-fixture.mjs';

const source=c=>c.stored().channelData?.parcel2go?.tracking;
const read=c=>source(c)?.reads.find(row=>row.requestId===c.config.requestId);
const redacted=value=>{for(const secret of [KEY,CLIENT,SECRET_VALUE,TOKEN])assert.equal(JSON.stringify(value).includes(secret),false);};
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test('tracking construction defaults off without touching private config or storage',()=>{
  assert.equal(createParcel2GoTrackingOwnerMount(),null);
  assert.equal(createParcel2GoTrackingOwnerMount({env:{get RUNVARA_PARCEL2GO_TRACKING_CONFIG(){assert.fail('disabled private config read');}},
    store:{get(){assert.fail('storage read');}}}),null);
  assert.throws(()=>assertParcel2GoTrackingPersistencePermit({},'packsmart-solutions',{}));
  assert.throws(()=>assertGenericTrackingDecisionAllowed({type:'protected_parcel2go_tracking'}));
  assert.doesNotThrow(()=>assertGenericTrackingDecisionAllowed({type:'generic'}));
});

test('owner prepare and approval are narrow writes; execute reads once and retains qualified evidence',async t=>{
  const c=await trackingOwnerFixture(t),before=structuredClone(c.stored());
  const approved=await c.approve();assert.equal(c.network.length,0);assert.equal(c.writes().length,2);
  assert.equal(approved.status,'approved');assert.equal(approved.canExecute,true);
  const out=await c.send(c.execute(approved));assert.equal(out.status,200,JSON.stringify(out.body));
  assert.equal(out.body.status,'completed');assert.equal(c.writes().length,4);
  assert.deepEqual(c.network.map(call=>[call.options.method,new URL(call.url).pathname]),[
    ['POST','/auth/connect/token'],['GET','/api/tracking/123456789']]);
  assert.equal(read(c).status,'completed');assert.equal(read(c).transportAssurance,'authenticated_live_http');
  assert.equal(read(c).linkAssurance,'owner_reviewed');assert.equal(read(c).observation.interpretation.handoverSupported,true);
  assert.equal(source(c).bindings[0].status,'active');assert.equal(c.stored().approvals[0].executedExternally,false);
  for(const key of ['orders','connections','users','products','autopilot','agentOps','workRecords'])assert.deepEqual(c.stored()[key],before[key],key);
  for(const row of c.writes())assert.match(row.url,/saas_workspace_state/);
  redacted(out.body);redacted(source(c));redacted(c.stored().approvals);
  const count=c.network.length;assert.equal((await c.send()).status,200);assert.equal(c.network.length,count);
  assert.equal((await c.send(c.execute(approved),{mount:c.make()})).status,409);assert.equal(c.network.length,count);
});

for(const fault of ['owner','admin','tenant','nested-tenant','csrf','origin','bearer','duplicate-json','unknown-key','selector','parcel-count','missing-evidence','timezone','future','calendar','clock-overflow','unknown-offset','oversized-offset']){
  test(`preparation rejects ${fault} without provider access or writes`,async t=>{
    const c=await trackingOwnerFixture(t),initial=await c.send(),body=c.prepare(initial.body),headers={};
    if(fault==='owner')c.stored().users[0].active=false;
    if(fault==='admin')c.stored().users[0].role='admin';
    if(fault==='nested-tenant')c.stored().channelData={...(c.stored().channelData??{}),otherProvider:{nested:{tenantId:'foreign'}}};
    if(fault==='tenant')headers.cookie='__Host-packsmart_session='+createSessionToken({workspaceId:'other',userId:c.session.sub,role:'owner',csrf:c.session.csrf},KEY);
    if(fault==='csrf')headers['x-csrf-token']='wrong';if(fault==='origin')headers.origin='https://foreign.example.test';
    if(fault==='bearer'){headers.cookie='';headers.authorization='Bearer '+c.token;}
    if(fault==='unknown-key')body.declaration.accountId='different';if(fault==='selector')body.declaration.targetHash='0'.repeat(64);
    if(fault==='parcel-count')body.declaration.parcelCount=2;if(fault==='missing-evidence')body.declaration.evidenceRef='';
    if(fault==='timezone')body.declaration.bookedAt='2026-12-16T10:00:00';if(fault==='future')body.declaration.bookedAt='2027-01-01T10:00:00Z';
    if(fault==='calendar')body.declaration.bookedAt='2026-02-31T10:00:00Z';
    if(fault==='clock-overflow')body.declaration.bookedAt='2026-12-15T24:00:00Z';
    if(fault==='unknown-offset')body.declaration.bookedAt='2026-12-15T10:00:00-00:00';
    if(fault==='oversized-offset')body.declaration.bookedAt='2026-12-15T10:00:00+15:00';
    const input=fault==='duplicate-json'?JSON.stringify(body).replace('"action":','"action":"execute","action":'):body;
    const out=await c.send(input,{headers});assert.ok([403,409].includes(out.status));assert.equal(c.network.length,0);assert.equal(c.writes().length,0);redacted(out.body);
  });
}

for(const fault of ['quote-approval','changed-session','binding-change','credential-change','decision-hash','replay','expired','closed']){
  test(`execution refuses ${fault} before external work`,async t=>{
    const c=await trackingOwnerFixture(t),approved=await c.approve(),body=c.execute(approved),headers={};
    if(fault==='quote-approval')c.stored().approvals[0].type='protected_parcel2go_quote';
    if(fault==='changed-session')headers.cookie='__Host-packsmart_session='+createSessionToken({workspaceId:c.workspaceId,userId:c.session.sub,role:'owner',email:c.session.email,csrf:'different-session-csrf-value'},KEY);
    if(fault==='binding-change')source(c).bindings[0].parcelNumber='different';
    if(fault==='credential-change')c.stored().connections.find(row=>row.provider==='parcel2go-live').encryptedCredentials+='x';
    if(fault==='decision-hash')body.confirmation.operationHash='0'.repeat(64);
    if(fault==='replay')body.requestId=randomUUID();
    if(fault==='expired')c.f.advance(300000);if(fault==='closed')c.mount.close();
    const out=await c.send(body,{headers});assert.ok([403,404,409].includes(out.status));assert.equal(c.network.length,0);
  });
}

test('two independent controllers can claim an approved read only once',async t=>{
  const c=await trackingOwnerFixture(t),approved=await c.approve(),other=c.make();
  const result=await Promise.all([c.send(c.execute(approved)),c.send(c.execute(approved),{mount:other})]);
  assert.equal(result.filter(row=>row.status===200).length,1,JSON.stringify(result));assert.equal(c.network.length,2);
  assert.equal(source(c).reads.length,1);assert.equal(read(c).status,'completed');
});

for(const fault of ['reservation-ack','completion-ack','lost-tracking','auth-error','empty','owner-revoked-after-token','clock-budget']){
  test(`${fault} consumes the operation and never automatically retries`,async t=>{
    const c=await trackingOwnerFixture(t,(operation,c)=>{
      if(fault==='lost-tracking'&&operation==='tracking')return {reset:true};
      if(fault==='auth-error'&&operation==='token')return {status:401,body:{error:SECRET_VALUE}};
      if(fault==='empty'&&operation==='tracking')return {body:{Results:[],UsesStages:false,IsInError:false,Stage:null}};
      if(operation==='token'&&fault==='owner-revoked-after-token')c.stored().users[0].active=false;
      if(operation==='token'&&fault==='clock-budget')c.f.setMono(20000);
      return {};
    });
    const approved=await c.approve(),save=c.f.store.save.bind(c.f.store);let count=0;
    c.f.store.save=async(...args)=>{const out=await save(...args);count++;if(fault==='reservation-ack'&&count===1||fault==='completion-ack'&&count===2)throw Error('synthetic acknowledgement lost');return out;};
    const out=await c.send(c.execute(approved));redacted(out.body);
    if(['reservation-ack','owner-revoked-after-token','clock-budget'].includes(fault)){assert.equal(out.status,fault==='owner-revoked-after-token'?403:409);assert.equal(read(c).status,'reserved');}
    else {assert.equal(out.status,200,JSON.stringify(out.body));assert.equal(read(c).status,fault==='completion-ack'?'completed':'unavailable');}
    if(fault==='reservation-ack')assert.equal(c.network.length,0);
    if(fault==='empty'){assert.equal(read(c).reason,'empty_results');assert.equal(read(c).observation,null);assert.equal(read(c).transportAssurance,null);}
    const sent=c.network.length;assert.equal((await c.send(c.execute(approved),{mount:c.make()})).status,fault==='owner-revoked-after-token'?403:409);assert.equal(c.network.length,sent);
  });
}

test('stop permission is durable without changing a completed observation',async t=>{
  const c=await trackingOwnerFixture(t),approved=await c.approve();
  assert.equal((await c.send(c.execute(approved))).status,200);const retained=structuredClone(read(c));c.f.advance(1);
  const stop=await c.send(c.revoke(approved));assert.equal(stop.status,200,JSON.stringify(stop.body));assert.equal(stop.body.localStopped,true);assert.equal(stop.body.durableStopped,true);
  assert.deepEqual(read(c),retained);assert.ok(c.stored().approvals[0].revocation);assert.equal(c.stored().approvals[0].status,'approved');
  assert.equal(c.network.length,2);assert.equal((await c.send(c.execute(approved),{mount:c.make()})).status,409);
});

test('unrelated candidate mutations cannot consume a narrow tracking permit',async t=>{
  const c=await trackingOwnerFixture(t),initial=await c.send(),save=c.f.store.save.bind(c.f.store);let captured;
  c.f.store.save=async(id,state,options)=>{captured=options.parcel2goTrackingPermit;state.orders[0].externalId='tampered';return save(id,state,options);};
  const out=await c.send(c.prepare(initial.body));assert.equal(out.status,409);assert.equal(c.network.length,0);
  assert.equal(c.stored().orders[0].externalId,'1008');assert.throws(()=>assertParcel2GoTrackingPersistencePermit(captured,c.workspaceId,c.stored()));
});

test('activation is exact, expired activation is inert and construction snapshots flags',async t=>{
  const c=await trackingOwnerFixture(t);
  for(const mutate of [x=>x.scope='one_quote_only',x=>x.target.parcelCount=2,x=>x.target.orderLineId='../orders',x=>x.target.orderLineId='1000000000000000000',x=>x.requestId=x.credentialAdmissionRequestId,x=>x.extra=true]){
    const config=structuredClone(c.config);mutate(config);assert.throws(()=>c.make({env:{...c.env,RUNVARA_PARCEL2GO_TRACKING_CONFIG:JSON.stringify(config)}}));
  }
  const expired={...c.config,expiresAt:new Date(c.f.getTime()-1).toISOString()};
  assert.equal(c.make({env:{...c.env,RUNVARA_PARCEL2GO_TRACKING_CONFIG:JSON.stringify(expired)}}),null);
  c.env.RUNVARA_QUIET_PARCEL2GO_TRACKING='disabled/v1';assert.equal((await c.send()).status,200);
  assert.equal(c.network.length,0);
});

for(const retryAfter of ['0','172800','unavailable','999999999']){
  test(`Retry-After ${retryAfter} preserves the observed lower bound on a later explicit read`,async t=>{
    const c=await trackingOwnerFixture(t,operation=>operation==='tracking'?{status:429,headers:{'retry-after':retryAfter},body:{error:'synthetic-rate-limit'}}:{});
    const approved=await c.approve(),out=await c.send(c.execute(approved));
    assert.equal(out.status,200,JSON.stringify(out.body));assert.equal(read(c).status,'unavailable');
    if(retryAfter==='0'){assert.equal(read(c).retryAfter,null);assert.notEqual(read(c).reason,'PARCEL2GO_TRACKING_RETRY_AFTER_REVIEW_REQUIRED');}
    else if(retryAfter==='172800')assert.equal(read(c).retryAfter,new Date(c.f.getTime()+172800000).toISOString());
    else{assert.equal(read(c).retryAfter,null);assert.equal(read(c).reason,'PARCEL2GO_TRACKING_RETRY_AFTER_REVIEW_REQUIRED');}
    const config={...c.config,requestId:randomUUID()},mount=c.make({env:{...c.env,RUNVARA_PARCEL2GO_TRACKING_CONFIG:JSON.stringify(config)}});
    const status=await c.send(undefined,{mount});assert.equal(status.status,200);assert.equal(status.body.canPrepare,retryAfter==='0');
    if(retryAfter!=='0'){const attempt={...c.prepare(status.body),requestId:config.requestId};assert.equal((await c.send(attempt,{mount})).status,409);}
    assert.equal(c.network.length,2);assert.equal(source(c).reads.length,1);
  });
}

test('stop permission aborts a token response before waiting for the execution lock',async t=>{
  const tokenWaiting=deferred(),releaseToken=deferred();
  const c=await trackingOwnerFixture(t,async operation=>{if(operation==='token'){tokenWaiting.resolve();await releaseToken.promise;}return {};});
  c.mount=c.make({withWorkspaceLock:createWorkspaceLock()});const approved=await c.approve();
  const attempt=c.send(c.execute(approved));await tokenWaiting.promise;
  const stopped=await c.send(c.revoke(approved));assert.equal(stopped.status,200,JSON.stringify(stopped.body));
  assert.equal(stopped.body.localStopped,true);assert.equal(stopped.body.durableStopped,true);
  assert.equal((await attempt).status,409);assert.equal(read(c).status,'revoked');assert.equal(read(c).observation,null);
  assert.equal(c.network.length,1);assert.equal(c.network[0].destroyed,true);
  const writes=c.writes().length;releaseToken.resolve();await settle();assert.equal(c.network.length,1);assert.equal(c.writes().length,writes);
});

test('stop permission also aborts execution already queued behind another workspace operation',async t=>{
  const c=await trackingOwnerFixture(t),lock=createWorkspaceLock();c.mount=c.make({withWorkspaceLock:lock});
  const approved=await c.approve(),held=deferred(),release=deferred();
  const occupying=lock(c.workspaceId,async()=>{held.resolve();await release.promise;});await held.promise;
  const attempt=c.send(c.execute(approved));await settle();
  const stop=c.send(c.revoke(approved));await settle();
  assert.equal((await attempt).status,409);assert.equal(c.network.length,0);
  release.resolve();await occupying;const stopped=await stop;
  assert.equal(stopped.status,200,JSON.stringify(stopped.body));assert.equal(stopped.body.durableStopped,true);
  assert.equal(source(c).reads.length,0);assert.ok(c.stored().approvals[0].revocation);assert.equal(c.network.length,0);
});

test('body timeout returns promptly and cancels the unread stream',async t=>{
  const c=await trackingOwnerFixture(t),reading=deferred();let cancelled=false;
  t.mock.timers.enable({apis:['setTimeout']});
  const body=new ReadableStream({pull(){reading.resolve();},cancel(){cancelled=true;}},{highWaterMark:0});
  const pending=c.mount.handleRequest(new Request(TRACKING_ORIGIN+PARCEL2GO_TRACKING_PATH,{method:'POST',headers:c.headers,body,duplex:'half'}));
  await reading.promise;t.mock.timers.tick(2001);const out=await pending;
  assert.equal(out.status,409);assert.equal(cancelled,true);assert.equal(c.writes().length,0);assert.equal(c.network.length,0);
});

test('authentication read timeout returns promptly without continuing after late storage resolution',async t=>{
  const c=await trackingOwnerFixture(t),reading=deferred(),release=deferred(),get=c.f.store.get.bind(c.f.store);
  c.f.store.get=async(...args)=>{reading.resolve();await release.promise;return get(...args);};
  t.mock.timers.enable({apis:['setTimeout']});const pending=c.send();await reading.promise;t.mock.timers.tick(2001);
  assert.equal((await pending).status,409);release.resolve();await settle();assert.equal(c.writes().length,0);assert.equal(c.network.length,0);
});

test('a timed out queued prepare cannot write after the workspace lock opens',async t=>{
  const c=await trackingOwnerFixture(t),lock=createWorkspaceLock();c.mount=c.make({withWorkspaceLock:lock});
  const initial=await c.send(),held=deferred(),release=deferred();
  const occupying=lock(c.workspaceId,async()=>{held.resolve();await release.promise;});await held.promise;
  t.mock.timers.enable({apis:['setTimeout']});const pending=c.send(c.prepare(initial.body));await settle();t.mock.timers.tick(5001);
  assert.equal((await pending).status,409);release.resolve();await occupying;await settle();assert.equal(c.writes().length,0);assert.equal(c.network.length,0);
});

for(const phase of ['reservation','completion']){
  test(`${phase} save timeout stops publication even when the delayed save later resumes`,async t=>{
    const c=await trackingOwnerFixture(t),approved=await c.approve(),writing=deferred(),release=deferred(),save=c.f.store.save.bind(c.f.store);let count=0;
    c.f.store.save=async(...args)=>{count++;if(count===(phase==='reservation'?1:2)){writing.resolve();await release.promise;}return save(...args);};
    t.mock.timers.enable({apis:['setTimeout']});const pending=c.send(c.execute(approved));await writing.promise;t.mock.timers.tick(15001);
    assert.equal((await pending).status,409);const writes=c.writes().length;release.resolve();await settle();
    assert.equal(c.writes().length,writes);assert.equal(c.network.length,phase==='reservation'?0:2);
    if(phase==='completion')assert.equal(read(c).status,'reserved');else assert.equal(source(c).reads.length,0);
  });
}

test('revocation while a terminal save is pending prevents its later publication',async t=>{
  const c=await trackingOwnerFixture(t);c.mount=c.make({withWorkspaceLock:createWorkspaceLock()});const approved=await c.approve();
  const writing=deferred(),release=deferred(),save=c.f.store.save.bind(c.f.store);let count=0;
  c.f.store.save=async(...args)=>{if(++count===2){writing.resolve();await release.promise;}return save(...args);};
  const pending=c.send(c.execute(approved));await writing.promise;const stop=await c.send(c.revoke(approved));
  assert.equal(stop.status,200,JSON.stringify(stop.body));assert.equal((await pending).status,409);assert.equal(read(c).status,'revoked');
  const writes=c.writes().length;release.resolve();await settle();assert.equal(c.writes().length,writes);assert.equal(read(c).observation,null);
  assert.equal(c.network.length,2);
});
