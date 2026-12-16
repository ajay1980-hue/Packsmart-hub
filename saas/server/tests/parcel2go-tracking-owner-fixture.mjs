// Isolated owner workflow fixture. The real production transport is intercepted
// at node:https; every unmocked socket and global fetch is forbidden.
import assert from 'node:assert/strict';
import https from 'node:https';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { fixture as liveFixture } from './parcel2go-live-integrated-fixture.mjs';
import { KEY, TOKEN } from './parcel2go-sandbox-fixture.mjs';
import { createSessionToken, verifySessionToken } from '../lib/security.mjs';
import { createParcel2GoTrackingOwnerMount, PARCEL2GO_TRACKING_PATH } from '../lib/parcel2go-tracking-owner.mjs';

export const TRACKING_ORIGIN = 'https://synthetic-tracking.example.test';
export const TRACKING_PARCEL = 'synthetic-tracking-parcel';
export const TRACKING_ORDER_LINE = '123456789';
export function trackingResponse(now) {
  const timestamp=new Date(now-3600000).toISOString();
  return {UsesStages:true,IsInError:false,Stage:'Collected',Collected:timestamp,
    Results:[{ParcelNumber:TRACKING_PARCEL,CourierId:'1',Timestamp:timestamp,StatusCode:'collected',StatusCodeType:'N',DeliveryType:'Collection'}]};
}

export async function trackingOwnerFixture(t, responseFor=()=>({})) {
  t.mock.method(Date,'now',()=>Date.parse('2026-12-16T12:00:00.000Z'));
  let context;
  const network=[];
  t.mock.method(net.Socket.prototype,'connect',()=>assert.fail('Socket creation forbidden'));
  t.mock.method(globalThis,'fetch',()=>assert.fail('Uninjected fetch forbidden'));
  t.mock.method(https,'request',(url,options,callback)=>{
    const call={url:String(url),options,body:null,destroyed:false};network.push(call);
    const request=new EventEmitter();request.destroy=()=>{call.destroyed=true;};
    request.end=body=>{call.body=body;queueMicrotask(async()=>{
      try{
        const operation=url.pathname.endsWith('/token')?'token':'tracking',spec=await responseFor(operation,context)??{};
        if(call.destroyed)return;
        if(spec.reset){request.emit('error',Error('Synthetic response lost'));return;}
        const data=spec.body??(operation==='token'?{access_token:TOKEN,token_type:'Bearer',scope:'public-api',expires_in:3600}:trackingResponse(context.f.getTime()));
        const bytes=Buffer.from(typeof data==='string'?data:JSON.stringify(data)),response=new PassThrough();
        response.statusCode=spec.status??200;response.headers={'content-type':'application/json','content-length':String(bytes.length),...spec.headers};response.complete=true;
        callback(response);if(!response.destroyed)response.end(bytes);
      }catch{if(!call.destroyed)request.emit('error',Error('Synthetic response unavailable'));}
    });};return request;
  });
  const f=await liveFixture(),workspaceId=f.config.trustedBinding.workspaceId;
  const stored=()=>f.fake.states.get(workspaceId);
  stored().orders=[{id:'tracking-order',provider:'shopify',externalId:'1008',shopDomain:'fixture.myshopify.com',workspaceId}];
  stored().connections.push({id:'shopify-fixture',provider:'shopify',status:'connected',metadata:{shopDomain:'fixture.myshopify.com'}});
  const user=stored().users[0],token=createSessionToken({workspaceId,userId:user.id,email:user.email,role:'owner',csrf:f.session.csrf},KEY);
  const session=verifySessionToken(token,KEY,f.getTime()/1000);
  const config={schema:'runvara-parcel2go-tracking-activation/v1',requestId:f.config.requestId,trustedBinding:f.config.trustedBinding,
    expectedClientId:f.config.expectedClientId,credentialAdmissionRequestId:f.config.credentialAdmissionRequestId,
    expectedCredentialReceiptHash:f.config.expectedCredentialReceiptHash,termsReference:f.config.termsReference,
    target:{internalOrderId:'tracking-order',orderLineId:TRACKING_ORDER_LINE,expectedParcelNumber:TRACKING_PARCEL,parcelCount:1},
    expiresAt:f.config.expiresAt,scope:'one_tracking_read_only'};
  const env={RUNVARA_STARTUP_MODE:'quiet',RUNVARA_QUIET_OWNER_WORKSPACE:'enabled/v1',RUNVARA_QUIET_PARCEL2GO_TRACKING:'enabled/v1',
    RUNVARA_PARCEL2GO_TRACKING_CONFIG:JSON.stringify(config),APP_PUBLIC_URL:TRACKING_ORIGIN,SESSION_SECRET:KEY,CREDENTIALS_KEY:KEY};
  context={f,network,workspaceId,config,env,session,token,stored};
  context.options={env,store:f.store,withWorkspaceLock:async(id,run)=>{assert.equal(id,workspaceId);return run();},now:f.getTime,monotonic:f.config.monotonic};
  context.make=(extra={})=>{const mount=createParcel2GoTrackingOwnerMount({...context.options,...extra});t.after(()=>mount?.close());return mount;};
  context.mount=context.make();
  context.headers={cookie:`__Host-packsmart_session=${token}`,origin:TRACKING_ORIGIN,'x-csrf-token':session.csrf,'content-type':'application/json'};
  context.send=async(body,{mount=context.mount,headers={},signal,path=PARCEL2GO_TRACKING_PATH}={})=>{
    const response=await mount.handleRequest(new Request(TRACKING_ORIGIN+path,{method:body===undefined?'GET':'POST',headers:{...context.headers,...headers},signal,
      ...(body===undefined?{}:{body:typeof body==='string'?body:JSON.stringify(body)})}));
    return {status:response.status,body:await response.json(),headers:response.headers};
  };
  context.prepare=dto=>({action:'prepare',requestId:config.requestId,declaration:{targetHash:dto.target.targetHash,parcelCount:1,
    bookedAt:new Date(f.getTime()-7200000).toISOString(),generationStartedAt:new Date(f.getTime()-7200000).toISOString(),
    evidenceRef:'synthetic-booking-confirmation',acknowledgedOwnerReviewed:true,reuseBindingId:null,reuseBindingVersion:null}});
  context.approval=dto=>({action:'approve',requestId:config.requestId,approvalId:dto.approvalId,confirmation:{revision:1,operationHash:dto.operationHash,confirmed:true}});
  context.execute=dto=>({action:'execute',requestId:config.requestId,approvalId:dto.approvalId,confirmation:{operationHash:dto.operationHash,confirmed:true}});
  context.revoke=dto=>({...context.execute(dto),action:'revoke'});
  context.approve=async()=>{
    const initial=await context.send();assert.equal(initial.status,200,JSON.stringify(initial.body));
    const prepared=await context.send(context.prepare(initial.body));assert.equal(prepared.status,200,JSON.stringify(prepared.body));
    const approved=await context.send(context.approval(prepared.body));assert.equal(approved.status,200,JSON.stringify(approved.body));
    return approved.body;
  };
  context.writes=()=>f.calls.filter(call=>call.settings.method==='PATCH');
  f.calls.length=0;
  return context;
}
