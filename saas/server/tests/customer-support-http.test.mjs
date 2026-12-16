import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { once } from 'node:events';
import { createPacksmartServer } from '../server.mjs';
import { supportOrderProjection } from '../lib/customer-support.mjs';

const origin = 'https://packsmartsolutions.com';
const emailHash = value => crypto.createHash('sha256').update(value).digest('hex');

async function fixture(t, mode='normal', options={}) {
  const reads=[];
  t.mock.method(console,'error',()=>{});
  const states={
    'packsmart-solutions':{orders:[
      {provider:'shopify',name:'#1001',financialStatus:'PAID',fulfillmentStatus:'UNFULFILLED',customerEmailHash:emailHash('packsmart-buyer@example.test')},
      {provider:'shopify',name:'#1002',financialStatus:'PAID',fulfillmentStatus:'FULFILLED',customerEmailHash:emailHash('packsmart-buyer@example.test'),
        labelPurchased:true,trackingNumber:'SYN-LABEL-2',statusPageUrl:origin+'/orders/SYN-1002'},
      {provider:'shopify',name:'#SYN-RESHIP',fulfillmentStatus:'DELIVERED',customerEmailHash:emailHash('packsmart-buyer@example.test'),
        statusPageUrl:origin+'/orders/SYN-ORIGINAL'}
    ]},
    'other-tenant':{orders:[{provider:'shopify',name:'#9999',financialStatus:'PAID',fulfillmentStatus:'FULFILLED',customerEmailHash:emailHash('other-buyer@example.test'),statusPageUrl:'https://other.example.test/private-tracking'}]}
  };
  const before=structuredClone(states);
  const store={provider:options.enabled?'supabase':'file',ping:async()=>true,
    get:async()=>assert.fail('Support must not hydrate a workspace'),
    getPublicSupportOrders:async id=>{reads.push(id);if(options.readError)throw new Error('private-read-error-sentinel');return supportOrderProjection(states[id]?.orders||[]);},
    save:async()=>assert.fail('Support must not save'),integrityCheck:async()=>assert.fail('Quiet support must not repair'),
    listWorkspaceIds:async()=>assert.fail('Quiet support must not schedule'),claimAgentJobs:async()=>assert.fail('Quiet support must not claim')};
  const server=createPacksmartServer({NODE_ENV:'test',RUNVARA_STARTUP_MODE:mode,SESSION_SECRET:'synthetic-support-secret-over-thirty-two-characters',
    ...(options.enabled?{RUNVARA_QUIET_PUBLIC_SUPPORT:'enabled/v1'}:{})},
    {store,schedulerEnabled:mode==='quiet',agentOpsEnabled:mode==='quiet',fetchImpl:async()=>assert.fail('Support must not call providers')});
  t.after(async()=>{await server.packsmart.drain();await new Promise(resolve=>server.close(resolve));assert.deepEqual(states,before);});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const request=(body, {method='POST',requestOrigin=origin,path='/api/public/support',raw,contentType='application/json',forwardedFor}={})=>new Promise((resolve,reject)=>{
    const data=raw??JSON.stringify(body);
    const req=http.request({hostname:'127.0.0.1',port:server.address().port,path,method,headers:{Origin:requestOrigin,'Content-Type':contentType,'Content-Length':Buffer.byteLength(data),...(forwardedFor?{'X-Forwarded-For':forwardedFor}:{})}},res=>{
      const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('error',reject);
      res.on('end',()=>{const text=Buffer.concat(chunks).toString();resolve({status:res.statusCode,headers:res.headers,body:text?JSON.parse(text):null});});
    });req.on('error',reject);req.end(data);
  });
  return {request,reads,server};
}

test('public support ignores client tenant selection and reads only the fixed storefront workspace',async t=>{
  const f=await fixture(t);
  const response=await f.request({message:'Where is my order?',orderNumber:'#9999',email:'other-buyer@example.test',workspaceId:'other-tenant',tenantId:'other-tenant'},
    {path:'/api/public/support?workspaceId=other-tenant&tenantId=other-tenant'});
  assert.equal(response.status,200);
  assert.equal(response.body.needsHuman,true);
  assert.notEqual(response.body.matchedOrder,true);
  assert.doesNotMatch(JSON.stringify(response.body),/private-tracking|dispatched|9999/);
  assert.deepEqual(f.reads,['packsmart-solutions']);
});

test('public support returns corrected saved status without writes or provider calls',async t=>{
  const f=await fixture(t);
  const response=await f.request({message:'Where is my order?',orderNumber:'#1001',email:'packsmart-buyer@example.test'});
  assert.equal(response.status,200);
  assert.equal(response.headers['access-control-allow-origin'],origin);
  assert.equal(response.body.matchedOrder,true);
  assert.match(response.body.reply,/\*\*marked unfulfilled in Shopify\*\*/);
  assert.match(response.body.reply,/Carrier collection is unconfirmed in this record\./);
  assert.deepEqual(f.reads,['packsmart-solutions']);
});

test('replacement tracking never inherits the delivered original or caller-supplied proof of posting',async t=>{
  const f=await fixture(t,'quiet',{enabled:true});
  const details={orderNumber:'#SYN-RESHIP',email:'packsmart-buyer@example.test'};
  for(const body of [
    {message:'Has my replacement shipped?'},
    {message:'Has my replacement shipped?',...details,proofOfPosting:'SYN-ROYAL-MAIL'},
    {message:'Tracking for the re-shipment please',...details},
    {message:'When will my second parcel arrive?',...details},
    {message:'Has my parcel been resent?',...details},
    {message:'Was my parcel sent again?',...details}
  ]){
    const response=await f.request(body);
    assert.equal(response.status,200);
    assert.equal(response.body.needsHuman,true,body.message);
    assert.equal(response.body.needsOrderDetails,false);
    assert.match(response.body.reply,/contact Packsmart/i);
    assert.doesNotMatch(response.body.reply,/posted|delivered|dispatched|SYN-|https?:/i);
  }
  assert.deepEqual(f.reads,[]);
  const original=await f.request({message:'Where is my order?',...details});
  assert.match(original.body.reply,/\*\*delivered\*\*/);
  assert.deepEqual(f.reads,['packsmart-solutions']);
});

test('follow-up parcel questions cannot reuse the original order even with matching details',async t=>{
  const f=await fixture(t,'quiet',{enabled:true});
  const details={orderNumber:'#SYN-RESHIP',email:'packsmart-buyer@example.test'};
  const ask=async message=>(await f.request({message,...details})).body;
  assert.match((await ask('Where is my order?')).reply,/\*\*delivered\*\*/);
  for(const [message,intent] of [
    ['I got the original. Has the other parcel shipped?','replacement_status'],
    ['Has my second one shipped?','replacement_status'],
    ['What about my replacement?','replacement_status'],
    ['Has it shipped?','clarify_parcel'],
    ['Where is it?','clarify_parcel']
  ]){
    const body=await ask(message);
    assert.equal(body.intent,intent,message);
    assert.equal(body.needsOrderDetails,false);
    assert.equal(body.needsHuman,true);
    assert.doesNotMatch(body.reply,/SYN-|\*\*delivered\*\*|https?:/i);
  }
  assert.deepEqual(f.reads,['packsmart-solutions']);
  assert.match((await ask('Has my original order shipped?')).reply,/\*\*delivered\*\*/);
  assert.equal(f.reads.length,2);
});

test('a partial-order question cannot disclose the original status or link',async t=>{
  const f=await fixture(t,'quiet',{enabled:true});
  const details={orderNumber:'#SYN-RESHIP',email:'packsmart-buyer@example.test'};
  for(const message of [
    'Where’s the rest of my order?',
    'Where are the remaining rolls from my order?',
    'I received half my order. Has the rest shipped?',
    'Can I track the second part of my order?',
    'My original arrived. Has the resend shipped?',
    'Where is my order? I mean the rolls you promised afterwards.'
  ]){
    const {body,status}=await f.request({message,...details});
    assert.equal(status,200);
    assert.equal(body.needsHuman,true,message);
    assert.equal(body.needsOrderDetails,false,message);
    assert.doesNotMatch(body.reply,/SYN-|\*\*delivered\*\*|https?:/i);
  }
  assert.deepEqual(f.reads,[]);
  const original=await f.request({message:'Please track my original order.',...details});
  assert.match(original.body.reply,/\*\*delivered\*\*/);
  assert.deepEqual(f.reads,['packsmart-solutions']);
});

test('a paid and fulfilled Shopify order with a label leaves carrier collection unconfirmed',async t=>{
  const f=await fixture(t);
  const response=await f.request({message:'Has my order shipped?',orderNumber:'#1002',email:'packsmart-buyer@example.test',workspaceId:'other-tenant'});
  assert.equal(response.status,200);
  assert.equal(response.body.matchedOrder,true);
  assert.equal(response.body.source,'saved_order');
  assert.match(response.body.reply,/\*\*marked fulfilled in Shopify\*\*/);
  assert.match(response.body.reply,/Carrier collection is unconfirmed in this record\./);
  assert.ok(response.body.reply.includes(origin+'/orders/SYN-1002'));
  assert.doesNotMatch(response.body.reply,/dispatched|on its way|SYN-LABEL-2|private-tracking/i);
  assert.deepEqual(f.reads,['packsmart-solutions']);
});

test('public support rejects an unrelated origin before reading the workspace',async t=>{
  const f=await fixture(t);
  const response=await f.request({message:'Where is my order?'},{requestOrigin:'https://other.example.test'});
  assert.equal(response.status,403);
  assert.equal(response.body.code,'ORIGIN_DENIED');
  assert.deepEqual(f.reads,[]);
});

test('quiet startup still blocks support POST and preflight before workspace access',async t=>{
  const f=await fixture(t,'quiet');
  for(const method of ['POST','OPTIONS']){
    const response=await f.request({message:'Where is my order?'},{method});
    assert.equal(response.status,503);
    assert.equal(response.body.code,'STARTUP_QUIET_MODE');
  }
  assert.deepEqual(f.reads,[]);
});

test('enabled quiet support admits only the endpoint and keeps workers and other business routes closed',async t=>{
  const f=await fixture(t,'quiet',{enabled:true});
  const preflight=await f.request({}, {method:'OPTIONS'});
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers['access-control-allow-origin'],origin);
  assert.equal(preflight.headers['access-control-allow-methods'],'POST, OPTIONS');
  assert.equal(preflight.headers['access-control-allow-credentials'],undefined);
  assert.deepEqual(f.reads,[]);
  const result=await f.request({message:'Where is my order?',orderNumber:'#1001',email:'packsmart-buyer@example.test',workspaceId:'other-tenant'});
  assert.equal(result.status,200);assert.equal(result.body.source,'saved_order');
  assert.match(result.body.reply,/Carrier collection is unconfirmed in this record\./);
  assert.equal(result.headers['cache-control'],'no-store');assert.equal(result.headers['set-cookie'],undefined);
  for(const path of ['/api/bootstrap','/api/auth/login','/api/maintenance/commerce','/api/actions','/api/integrations/shopify/sync','/api/marketing/providers/runway/test','/api/webhooks/stripe','/api/public/support/']){
    assert.equal((await f.request({}, {path})).status,503,path);
  }
  for(const method of ['GET','PUT','DELETE','PATCH'])assert.equal((await f.request({}, {method})).status,503,method);
  const health=await f.request({}, {path:'/api/health',method:'GET'});
  assert.equal(health.body.quietPublicSupport,true);
  assert.equal(health.body.startupMode,'quiet');assert.equal(health.body.quietOwnerLogin,false);
  assert.equal(health.body.quietCommercePreview,false);assert.equal(health.body.quietApprovalPilot.open,false);assert.equal(health.body.quietCreativePilot.open,false);
  assert.equal(health.body.agentOps.running,false);assert.equal(f.server.packsmart.scheduler.status.lastTickAt,null);
  assert.deepEqual(f.reads,['packsmart-solutions']);
});

test('quiet generic and incomplete order questions do not read saved data or promise escalation',async t=>{
  const f=await fixture(t,'quiet',{enabled:true});
  for(const message of ['Hi','Delivery options','How do I return?','Stock available?','VAT invoice','Pack size','Please change my delivery address','Where is my order?']){
    const response=await f.request({message});assert.equal(response.status,200);
    assert.doesNotMatch(response.body.reply,/I.ll pass|will be passed|will pick it up|I can check it securely/);
  }
  assert.deepEqual(f.reads,[]);
});

test('quiet support protects the fixed tenant and returns no foreign order or raw email',async t=>{
  const f=await fixture(t,'quiet',{enabled:true});
  const response=await f.request({message:'Track order',orderNumber:'#9999',email:'other-buyer@example.test',tenantId:'other-tenant'},
    {path:'/api/public/support?workspaceId=other-tenant'});
  assert.equal(response.status,200);assert.equal(response.body.needsHuman,true);
  assert.doesNotMatch(JSON.stringify(response.body),/other-buyer|private-tracking|9999|dispatched/);
  assert.deepEqual(f.reads,['packsmart-solutions']);
});

test('quiet support input and origin failures occur before data access',async t=>{
  const f=await fixture(t,'quiet',{enabled:true});
  for(const [body,options,status] of [
    [{message:123},{},400],[{message:'x'.repeat(1201)},{},400],[{email:{}},{},400],
    [{orderNumber:'x'.repeat(81)},{},400],[{}, {raw:'{"email":"private-sentinel",'},400],
    [{},{raw:'[]'},400],[{},{raw:'x'.repeat(8193)},413],[{}, {contentType:'text/plain'},415],
    [{message:'Track order'},{requestOrigin:'https://attacker.example.test'},403]
  ]){
    const response=await f.request(body,options);assert.equal(response.status,status);
    assert.doesNotMatch(JSON.stringify(response.body),/private-sentinel/);
    if(status!==403)assert.equal(response.headers['access-control-allow-origin'],origin);
  }
  assert.deepEqual(f.reads,[]);
});

test('quiet support has bounded IP requests and exposes no store failure details or retries',async t=>{
  const f=await fixture(t,'quiet',{enabled:true,readError:true});
  const response=await f.request({message:'Track order',orderNumber:'#1001',email:'packsmart-buyer@example.test'});
  assert.equal(response.status,503);assert.equal(response.body.code,'SUPPORT_UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(response.body),/private-read-error|packsmart-buyer/);
  assert.equal(response.headers['access-control-allow-origin'],origin);assert.equal(f.reads.length,1);
  for(let i=0;i<19;i++)assert.equal((await f.request({message:'Hi'})).status,200);
  const limited=await f.request({message:'Track order',orderNumber:'#1001',email:'packsmart-buyer@example.test'});
  assert.equal(limited.status,429);assert.equal(limited.body.code,'SUPPORT_RATE_LIMITED');assert.equal(f.reads.length,1);
});

test('new disabled process closes support after an enabled process',async t=>{
  const open=await fixture(t,'quiet',{enabled:true});
  assert.equal((await open.request({message:'Hi'})).status,200);
  await open.server.packsmart.drain();
  assert.equal((await open.request({message:'Hi'})).status,503);
  const closed=await fixture(t,'quiet');
  assert.equal((await closed.request({message:'Hi'})).status,503);assert.deepEqual(closed.reads,[]);
});

test('forwarded IP changes cannot evade the conservative instance support cap',async t=>{
  const f=await fixture(t,'quiet',{enabled:true});
  for(let i=0;i<20;i++)assert.equal((await f.request({message:'Hi'},{forwardedFor:`192.0.2.${i+1}`})).status,200);
  const limited=await f.request({message:'Track order',orderNumber:'#1001',email:'packsmart-buyer@example.test'},{forwardedFor:'192.0.2.99'});
  assert.equal(limited.status,429);assert.deepEqual(f.reads,[]);
});
