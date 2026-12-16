// Fabricated saved-source fixtures only. No tokens, sockets or production data.
import {randomUUID} from 'node:crypto';
import {parcel2GoCanonicalHash as hash} from '../lib/parcel2go-live-canonical.mjs';
import {normalizeParcel2GoTracking,trackingBindingVersion,LIVE_CARRIER_STATE_SCHEMA} from '../lib/business-memory-live-carrier-source.mjs';
import {RUNTIME_RENEWAL_CONNECTION, RUNTIME_RENEWAL_DOMAIN} from '../lib/shopify-renewal-runtime-permit.mjs';
import {retainedOrder} from './business-memory-fixtures.mjs';

export const CARRIER_NOW=Date.UTC(2026,11,16,12);
export const carrierIso=ms=>new Date(ms).toISOString();
export function providerTracking(binding,at,{stage='Collected',deliveryType='Collection',...extra}={}) {
  return {Stage:stage,UsesStages:true,IsInError:false,[stage]:carrierIso(at),Results:[{
    Timestamp:carrierIso(at),ParcelNumber:binding.parcelNumber,CourierId:1,StatusCode:'fixture-collected',
    StatusCodeType:'N',DeliveryType:deliveryType,Description:'ignored private recipient text',Details:'ignored proof URL'
  }],...extra};
}
export function rehashCarrierRead(read) {
  read.receiptDigest=hash(Object.fromEntries(Object.entries(read).filter(([key])=>key!=='receiptDigest')));
  return read;
}
export function appendCarrierRead(state,{binding=state.channelData.parcel2go.tracking.bindings.at(-1),
  fetchedAt=CARRIER_NOW-10000,status='completed',payload=providerTracking(binding,fetchedAt-3600000),reason,
  requestId=randomUUID()}={}) {
  const issuedAt=Math.max(Date.parse(binding.reviewedAt),fetchedAt-1000),ownerId=binding.reviewedBy,sessionVersion=2;
  const sessionFingerprint=hash(['fixture-session',ownerId,sessionVersion]);
  const operation={schema:'runvara-parcel2go-tracking-operation/v1',permission:'one_tracking_read_only',workspaceId:state.workspace.id,
    requestId,ownerId,sessionVersion,sessionFingerprint,issuedAt:carrierIso(issuedAt),bindingId:binding.id,bindingVersion:binding.version,
    connectionId:binding.connectionId,accountId:binding.accountId,environment:'live',credentialAdmissionRequestId:binding.credentialAdmissionRequestId,
    credentialReceiptHash:binding.credentialReceiptHash,credentialGeneration:binding.credentialGeneration,termsReference:'fixture-terms',
    reviewBasisRevision:randomUUID(),expiresAt:carrierIso(issuedAt+300000),maxTokenRequests:1,maxTrackingRequests:1,maxSpendMinor:0,
    maxAiRequests:0,bookingAllowed:false,labelsAllowed:false,messagesAllowed:false};
  const approvalPayload={operation,operationHash:hash(operation),binding:{...structuredClone(binding),status:'proposed'}};
  const at=carrierIso(issuedAt),a={id:'approval_'+randomUUID(),type:'protected_parcel2go_tracking',workspaceId:state.workspace.id,
    action:'Review one Parcel2Go tracking read',reason:'Exact owner review; no booking, messages or AI spending',financialImpact:0,
    expectedBenefit:'Review saved carrier evidence',risk:'One provider tracking read after separate confirmation',source:'parcel2go-tracking-review',
    payload:approvalPayload,evidence:[],agentId:ownerId,requestedBy:ownerId,revision:1,history:[{revision:1,status:'approved',actor:ownerId,at}],
    status:'approved',workStatus:'BLOCKED',createdAt:at,decidedAt:at,decidedBy:ownerId,executedExternally:false,executionStatus:'not_connected',
    revocation:null,decisionEvidence:{schema:'runvara-parcel2go-tracking-decision/v1',operationHash:approvalPayload.operationHash,
      sessionFingerprint,ownerId,workspaceId:state.workspace.id,revision:1,decision:'approved',at},
    requestIdentity:{schema:'runvara-approval-request/v1',requestId,workspaceId:state.workspace.id,actorId:ownerId,
      contentSha256:hash({type:'protected_parcel2go_tracking',payload:approvalPayload})}};
  let observation=status==='completed'?structuredClone(normalizeParcel2GoTracking(payload,{binding,fetchedAt})):null;
  if (observation?.interpretation.reason==='empty_results') {status='unavailable';reason='empty_results';observation=null;}
  const read={schema:'runvara-parcel2go-tracking-read/v1',id:'p2g_read_'+requestId,requestId,workspaceId:state.workspace.id,
    provider:'parcel2go',connectionId:binding.connectionId,accountId:binding.accountId,environment:'live',bindingId:binding.id,
    bindingVersion:binding.version,bindingGeneration:binding.generation,credentialAdmissionRequestId:binding.credentialAdmissionRequestId,
    credentialReceiptHash:binding.credentialReceiptHash,credentialGeneration:binding.credentialGeneration,approvalId:a.id,
    operationHash:approvalPayload.operationHash,predecessorRevision:randomUUID(),actorId:ownerId,sessionVersion,sessionFingerprint,
    reservedAt:carrierIso(issuedAt),finishedAt:status==='reserved'?null:carrierIso(fetchedAt+1),status,
    reason:reason??(status==='completed'?'received':status==='reserved'?'awaiting_result':'provider_unavailable'),retryAfter:null,
    source:status==='completed'?'parcel2go_authenticated_tracking/v1':null,
    transportAssurance:status==='completed'?'authenticated_live_http':null,linkAssurance:'owner_reviewed',
    rawResponseDigest:status==='completed'?hash(payload):null,observation};
  rehashCarrierRead(read);state.approvals.push(a);state.channelData.parcel2go.tracking.reads.push(read);
  return {read,approval:a,operation};
}
export function carrierSourceFixture(now=CARRIER_NOW,{withRead=true}={}) {
  const workspaceId='packsmart-solutions',owner={id:'fixture-owner',role:'owner',active:true,sessionVersion:2,passwordChangeRequired:false};
  const state={_revision:randomUUID(),workspace:{id:workspaceId},users:[owner],orders:[retainedOrder('fixture-order',{
    workspaceId,externalId:'fixture-external-order',shopDomain:RUNTIME_RENEWAL_DOMAIN})],workRecords:[],approvals:[],audit:[],
    connections:[{id:RUNTIME_RENEWAL_CONNECTION,provider:'shopify',status:'connected',metadata:{shopDomain:RUNTIME_RENEWAL_DOMAIN}}]};
  const connection={id:'fixture-p2g-live',provider:'parcel2go-live',metadata:{account:'fixture-p2g-account',environment:'live',admissionRequestId:randomUUID()},
    encryptedCredentials:'fixture-envelope-never-decrypted'};
  const trustedBinding={workspaceId,connectionId:connection.id,accountId:connection.metadata.account,environment:'live'},sessionFingerprint=hash('fixture-admission-session');
  const admission={requestId:connection.metadata.admissionRequestId,operation:'admit_credentials',connectionId:connection.id,
    accountId:connection.metadata.account,environment:'live',status:'completed',termsReference:'fixture-terms',
    expiresAt:carrierIso(now-60000),fingerprint:hash(['live-credential-admission/v1',trustedBinding,sessionFingerprint]),
    completedAt:carrierIso(now-120000),admissionSessionFingerprint:sessionFingerprint,connectionHash:hash(connection)};
  state.connections.push(connection);state.parcel2goLiveQuoteRuns=[admission];
  const binding={schema:'runvara-parcel2go-tracking-binding/v1',id:'p2g_binding_'+randomUUID(),workspaceId,
    order:{internalId:state.orders[0].id,provider:'shopify',account:RUNTIME_RENEWAL_DOMAIN,externalId:state.orders[0].externalId},
    ...trustedBinding,credentialAdmissionRequestId:admission.requestId,credentialReceiptHash:hash(admission),credentialGeneration:hash(connection),
    orderLineId:'123456789',parcelNumber:'FIXTURE-PARCEL',parcelCount:1,generation:randomUUID(),bookedAt:carrierIso(now-172800000),
    generationStartedAt:carrierIso(now-172800000),evidenceRef:'fixture-booking-reference',linkAssurance:'owner_reviewed',reviewedBy:owner.id,
    reviewedAt:carrierIso(now-30000),predecessorId:null,status:'active'};
  binding.version=trackingBindingVersion(binding);
  state.channelData={parcel2go:{tracking:{schema:LIVE_CARRIER_STATE_SCHEMA,workspaceId,bindings:[binding],reads:[]}}};
  const session={workspaceId,sub:owner.id,role:'owner',sessionVersion:2,iat:Math.floor((now-60000)/1000),exp:Math.floor(now/1000)+3600};
  const result={state,binding,owner,session,auth:{state,user:owner,session},now,connection,admission};
  if (withRead) Object.assign(result,appendCarrierRead(state,{binding,fetchedAt:now-10000}));
  return result;
}
