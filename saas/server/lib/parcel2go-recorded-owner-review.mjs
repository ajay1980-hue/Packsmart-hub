// Unmounted, default-disabled owner review. Recorded claims remain review-only.
// The explicit owner-input candidate reuses exact durable native quote admission;
// it adds no route mount, environment activation or independently verified facts.
import {createCredentialOwnerAuth} from './parcel2go-credential-owner-auth.mjs';
import {deriveRecordedQuoteApproval,deriveOwnerEnteredQuoteApproval} from './parcel2go-exact-input-producer.mjs';
import {createParcel2GoExactQuoteCandidate} from './parcel2go-live-admission.mjs';
import {assertParcel2GoSynchronousCurrent as current} from './parcel2go-live-sync-guard.mjs';
import {createExactQuoteApproval,readExactQuoteApproval,decideExactQuoteApproval,issueParcel2GoQuoteReviewPersistencePermit} from './parcel2go-exact-approval.mjs';
import {parcel2GoCanonicalHash as hash,parcel2GoCanonicalJson as json} from './parcel2go-live-canonical.mjs';
import {metaStrictJson} from './meta-publication-bounded.mjs';
import {addAudit} from './events.mjs';
import {projectParcel2GoQuoteReceipt} from './parcel2go-quote-receipt.mjs';
import {isDeepStrictEqual as same} from 'node:util';
import {createParcel2GoAuthoritativeEvidenceReader,PARCEL2GO_EVIDENCE_SOURCE_REQUIRED,PARCEL2GO_EVIDENCE_DEPENDENCIES} from './parcel2go-authoritative-evidence-reader.mjs';

export const PARCEL2GO_RECORDED_REVIEW_PATH='/api/owner/parcel2go-quote-review';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const exact=(x,keys)=>x&&!Array.isArray(x)&&Object.keys(x).sort().join('|')===keys.split(' ').sort().join('|');
const refuse=()=>{throw Error('Recorded quote review unavailable; reconcile without retry');};
const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"}});

export function createParcel2GoRecordedOwnerReview(options={}){
 if((options.mode??'disabled/v1')==='disabled/v1')return Object.freeze({handle:async()=>reply(404,{error:'Unavailable'}),close(){}});
 const {store,sessionSecret,origin,withWorkspaceLock,readEvidence:suppliedReader,expectedEvidenceHash,requestId,expiresAt,now=Date.now,monotonic=()=>performance.now()}=options;
 const ownerInput=options.mode==='unmounted-owner-input-quote/v1';
 if(!ownerInput&&options.mode!=='unmounted-recorded-review/v1'||typeof origin!=='string'||new URL(origin).origin!==origin||!origin.startsWith('https://')||typeof withWorkspaceLock!=='function'||suppliedReader!==undefined&&typeof suppliedReader!=='function'||!ownerInput&&!digest(expectedEvidenceHash)||!uuid(requestId))refuse();
 const admission=ownerInput?{...options.admission,trustedBinding:structuredClone(options.admission?.trustedBinding)}:null;
 if(ownerInput&&(suppliedReader!==undefined||expectedEvidenceHash!==undefined||admission.store!==store||admission.mode!=='disabled/v1'||admission.mockRequest!==undefined||typeof admission.assertCurrent!=='function'||admission.trustedBinding?.workspaceId!=='packsmart-solutions'))refuse();
 const start=now(),mono=monotonic(),expiry=Date.parse(expiresAt);
 if(!Number.isSafeInteger(start)||!Number.isFinite(mono)||!Number.isFinite(expiry)||new Date(expiry).toISOString()!==expiresAt||expiry<=start||expiry-start>300000)refuse();
 const authenticate=createCredentialOwnerAuth({enabled:true,store,sessionSecret,now});
 // Default source checks only existing primary storage and refuses unavailable
 // authoritative facts. Explicit readers remain host-only recorded-claim inputs.
 const source=!ownerInput&&suppliedReader===undefined?createParcel2GoAuthoritativeEvidenceReader({mode:'unmounted-source-reader/v1',store,requestId,expiresAt,now,monotonic}):null;
 const readEvidence=suppliedReader??source?.readEvidence;
 const lifetime=new AbortController(),attempts=new Set();let closed=false,last=start,lastMono=mono;
 const close=()=>{closed=true;lifetime.abort();source?.close();};
 const clock=()=>{const t=now(),m=monotonic();if(closed||!Number.isSafeInteger(t)||!Number.isFinite(m)||t<last||m<lastMono||t>=expiry||m-mono>=expiry-start){close();refuse();}last=t;lastMono=m;return m;};
 const derive=(auth,packet)=>deriveRecordedQuoteApproval({mode:'unmounted-recorded-input/v1',auth,packet,expectedEvidenceHash,requestId,now:now()});
 const ownerDerive=(auth,declaration,issuedAt)=>deriveOwnerEnteredQuoteApproval({mode:'unmounted-owner-input/v1',auth,declaration,requestId,
  trustedBinding:admission.trustedBinding,termsReference:admission.termsReference,expectedCredentialReceiptHash:admission.expectedCredentialReceiptHash,issuedAt,expiresAt,now:now()});
 const savedRow=auth=>{
  const rows=auth.state.approvals.filter(a=>a.requestIdentity?.requestId===requestId);
  if(rows.length>1)refuse();return rows.length?readExactQuoteApproval({state:auth.state,auth,approvalId:rows[0].id,now:now()}):null;
 };
 const find=(auth,prepared)=>{
  const rows=auth.state.approvals.filter(a=>a.requestIdentity?.requestId===requestId);
  if(rows.length>1)refuse();if(!rows.length)return null;
  const row=readExactQuoteApproval({state:auth.state,auth,approvalId:rows[0].id,now:now()});
  if(row.payload.operationHash!==prepared.intent.approval.payload.operationHash)refuse();return row;
 };
 const view=(auth,prepared,row)=>{
  if(!prepared)return {schema:'runvara-owner-input-quote-review/v1',requestId,status:'input_required',expiresAt,
   remainingMs:Math.max(0,Math.floor(Math.min(expiry-now(),expiry-start-(monotonic()-mono),auth.session.exp*1000-now()))),
   evidenceNotice:'Enter the complete packed parcel, including all outer packaging. Measurements, estimates, VAT status and GBP currency are owner declarations; comparison only.',
   sourceVerified:false,accountEntitlementVerified:false,providerCallsAllowed:false,liveReady:false};
  const op=prepared.intent.approval.payload.operation;
  const executionReceipt=ownerInput?projectParcel2GoQuoteReceipt({state:auth.state,approval:row,requestId,
   trustedBinding:admission.trustedBinding,now:now(),attempted:attempts.has('execute')}):null;
  const attempted=ownerInput&&executionReceipt.status!=='not_recorded';
  return {schema:ownerInput?'runvara-owner-input-quote-review/v1':'runvara-recorded-quote-review/v1',requestId,...(!ownerInput?{evidenceHash:expectedEvidenceHash}:{}),
   status:row?.status??'not_prepared',approvalId:row?.id??null,revision:row?.revision??1,operationHash:prepared.intent.approval.payload.operationHash,
   accountAlias:op.accountId,reviewSummary:op.reviewSummary,packing:prepared.packing,termsReference:op.termsReference,accountEvidenceReference:op.accountEvidenceReference,
   expiresAt:op.expiresAt,remainingMs:Math.max(0,Math.floor(Math.min(Date.parse(op.expiresAt)-now(),expiry-start-(monotonic()-mono)))),
   evidenceNotice:ownerInput?'Owner-entered values only; not independently verified. Comparison only, not a booking or guaranteed dispatch price.':'Recorded claims only; source and API eligibility are not independently verified.',
   sourceVerified:false,accountEntitlementVerified:false,providerCallsAllowed:false,operationalExecution:false,liveReady:false,
   durableDecision:row?.status==='approved'||row?.status==='rejected',permission:op.permission,executionStatus:ownerInput?(attempted?'reconcile_no_replay':'not_started'):'not_connected',
   ...(ownerInput?{inputSource:'owner_entered',separateExecutionConfirmationRequired:true,canExecute:row?.status==='approved'&&!attempted,executionReceipt}:{}),
   maxTokenRequests:1,maxQuoteRequests:1,maxSpendMinor:0,currency:'GBP',bookingAllowed:false,labelsAllowed:false,collectionsAllowed:false};
 };
 async function handle(req){
  let reader,timer;const controller=new AbortController();let reject;
  const cancelled=new Promise((_,r)=>{reject=r;});
  const stop=()=>{controller.abort();reject(Error('Review request closed'));};
  req.signal.addEventListener('abort',stop,{once:true});lifetime.signal.addEventListener('abort',stop,{once:true});
  const began=monotonic();let budget=2000;
  const check=()=>{if(controller.signal.aborted||req.signal.aborted||clock()-began>=budget)refuse();};
  const request={headers:Object.fromEntries(req.headers),signal:controller.signal};
  const auth=async()=>{check();const a=await authenticate(request);check();return {...a,user:a.state.users.find(u=>u.id===a.session.sub)};};
  const context=async(a,declaration)=>{
   if(ownerInput){
    check();const row=savedRow(a),input=row?.payload.quoteInput;
    if(row&&(!input||input.account.evidenceSource!=='owner_declaration'||row.payload.operation.accountEvidenceReference!=='owner-declaration'))refuse();
    if(!row&&declaration===undefined)return {prepared:null};
    const p=input?.parcel,r=input?.route,x=input?.account;
    const d=declaration!==undefined?declaration:{currency:x.currency,collectionVatStatus:x.collectionVatStatus,deliveryVatStatus:x.deliveryVatStatus,
     collectionPostcode:r.collectionPostcode,deliveryPostcode:r.deliveryPostcode,acknowledgedUnverified:true,
     parcel:{basis:p.provenance==='owner_authorised_estimate'?'estimate':'measured',scope:'whole_package',includesOuter:true,
      weightGrams:p.weightGrams,lengthMm:p.lengthMm,widthMm:p.widthMm,heightMm:p.heightMm,declaredValueDecimal:p.declaredValueDecimal}};
    const issuedAt=row?.payload.operation.issuedAt??new Date(now()).toISOString(),prepared=ownerDerive(a,d,issuedAt);
    if(row&&hash(row.payload)!==hash(prepared.intent.approval.payload))refuse();check();return {prepared,declaration:d,issuedAt};
   }
   check();const raw=await readEvidence({workspaceId:a.session.workspaceId,requestId,signal:controller.signal});check();
   const fresh=await auth();if(hash(fresh.session)!==hash(a.session)||!same(fresh.state,a.state))refuse();
   const packet=JSON.parse(json(raw));if(packet.expiresAt!==expiresAt)refuse();
   const prepared=derive(a,packet);check();return {packet,prepared};
  };
  const parse=async()=>{
   reader=req.body?.getReader();if(!reader)refuse();const chunks=[];let bytes=0,count=0;
   for(;;){check();const {value,done}=await reader.read();check();if(done)break;
    if(!(value instanceof Uint8Array)||!value.byteLength||++count>64||(bytes+=value.byteLength)>2048)refuse();chunks.push(value);}
   return metaStrictJson(Buffer.concat(chunks));
  };
  const job=async()=>{
   const u=new URL(req.url);
   if(closed||u.origin!==origin||u.pathname!==PARCEL2GO_RECORDED_REVIEW_PATH||u.searchParams.size!==1||u.searchParams.get('requestId')!==requestId)return reply(404,{error:'Unavailable'});
   if(!['GET','POST'].includes(req.method))return reply(405,{error:'Method refused'});
   if(request.headers['sec-fetch-site']&&!['same-origin','none'].includes(request.headers['sec-fetch-site']))return reply(403,{error:'Origin refused'});
   const initial=await auth();
   if(req.method==='GET'){const {prepared}=await context(initial),row=prepared?find(initial,prepared):null;check();return reply(200,view(initial,prepared,row));}
   if(request.headers.origin!==origin||request.headers['x-csrf-token']!==initial.session.csrf||initial.session.csrf.length<16||!/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers['content-type']??''))return reply(403,{error:'Request refused'});
   const body=await parse();check();
   if(!body||body.requestId!==requestId)refuse();
   if(ownerInput){
    if(!(body.action==='prepare'&&exact(body,'action requestId declaration')||['decide','execute'].includes(body.action)&&exact(body,'action requestId approvalId confirmation')))refuse();
    // Authentication and bounded body reading retain 2s. Valid owner-input
    // review writes get 4s, execution retains 12s, all from original request start.
    budget=body.action==='execute'?12000:4000;clearTimeout(timer);timer=setTimeout(stop,Math.max(0,budget-(monotonic()-began)));
   }else if(body.evidenceHash!==expectedEvidenceHash||!(body.action==='prepare'&&exact(body,'action requestId evidenceHash')||body.action==='decide'&&exact(body,'action requestId evidenceHash approvalId confirmation')))refuse();
   return withWorkspaceLock(initial.session.workspaceId,async()=>{
    const a=await auth();if(hash(a.session)!==hash(initial.session))refuse();
    const ctx=await context(a,body.declaration),{packet,prepared}=ctx;if(!prepared)refuse();const row=find(a,prepared);
    const evidenceGuard=state=>{check();const auth={...a,state,user:state.users.find(u=>u.id===a.session.sub)},out=ownerInput?ownerDerive(auth,ctx.declaration,ctx.issuedAt):derive(auth,packet);if(hash(out.intent.approval.payload)!==hash(prepared.intent.approval.payload))refuse();check();};
    if(body.action==='execute'){
     if(!row||body.approvalId!==row.id||row.status!=='approved'||attempts.has('execute'))refuse();
     // Retain uncertainty even if the reservation acknowledgement is lost before
     // a row can be observed. A host restart is not permission to repeat it.
     attempts.add('execute');
     const op=row.payload.operation;
     const runner=createParcel2GoExactQuoteCandidate({mode:'unmounted-exact-https-candidate/v1',origin,sessionSecret,
      // The controller already owns this workspace lock. Native admission still
      // performs fresh primary reads and its own durable CAS reservation.
      withWorkspaceLock:async(id,run)=>{if(id!==a.session.workspaceId)refuse();check();return run();},
      admission:{...admission,requestId,expectedRevision:a.state._revision,expectedSessionFingerprint:hash(a.session),inputFingerprint:op.inputFingerprint,
       expiresAt:op.expiresAt,now,monotonic,assertCurrent:()=>{check();current(admission.assertCurrent);}},
      exactApproval:{approvalId:row.id,operationHash:row.payload.operationHash,accountEvidenceReference:op.accountEvidenceReference}});
     try{const result=await runner.run({...request,input:row.payload.quoteInput,confirmation:body.confirmation});check();
      return reply(200,{...result,inputSource:'owner_entered',sourceVerified:false,accountEntitlementVerified:false,
       evidenceNotice:'Provider comparison using owner-entered values; no independent measurement verification, booking or guaranteed dispatch price.'});
     }finally{runner.close();}
    }
    let targetHash,confirmedAuth;
    if(body.action==='prepare'){
     if(row)targetHash=hash(row);
     else{
      if(attempts.has('prepare'))refuse();attempts.add('prepare');
      const result=await createExactQuoteApproval({mode:'local-contract/v1',store,auth:a,intent:prepared.intent,now,assertCurrent:check,assertEvidenceCurrent:evidenceGuard,primaryOnly:ownerInput,
       ...(ownerInput?{refreshAuth:auth,onConfirmed:latest=>{confirmedAuth=latest;}}:{})});
      check();targetHash=hash(result.approval);
     }
    }else{
     if(!row||body.approvalId!==row.id)refuse();
     const next=decideExactQuoteApproval({mode:'local-contract/v1',state:a.state,auth:a,approvalId:row.id,confirmation:body.confirmation,now:now()});
     targetHash=hash(next.approvals.find(x=>x.id===row.id));
     addAudit(next,{type:'parcel2go_exact_decided',actor:a.session.sub,detail:{requestId,approvalId:row.id,...(ownerInput?{inputSource:'owner_entered'}:{evidenceHash:expectedEvidenceHash}),operationHash:row.payload.operationHash,decision:body.confirmation.decision}});
     const guard=state=>{evidenceGuard(state);const saved=readExactQuoteApproval({state,auth:a,approvalId:row.id,now:now()});if(hash(saved)!==targetHash)refuse();};
     // A single CAS attempt. Read back an exact lost acknowledgement; never retry.
     if(attempts.has('decide'))refuse();attempts.add('decide');
     const permit=ownerInput?issueParcel2GoQuoteReviewPersistencePermit({before:a.state,after:next,auth:a,approvalId:row.id,now:now()}):undefined;
     try{check();await store.save(a.session.workspaceId,next,{ownedSnapshot:true,beforeEffects:guard,beforeCommit:guard,...(ownerInput?{parcel2goReviewPermit:permit}:{})});}catch{/* Reconcile below. */}
    }
    // Preparation's authenticated readback is already fresh. Reuse it only in
    // this request for the same evidence/row checks; decisions still read here.
    check();const latest=confirmedAuth??await auth(),fresh=await context(latest),saved=find(latest,fresh.prepared);check();
    if(hash(latest.session)!==hash(a.session)||!saved||hash(saved)!==targetHash)refuse();
    return reply(200,{...view(latest,fresh.prepared,saved),durableDecision:saved.status!=='pending'});
   });
  };
  try{timer=setTimeout(stop,2000);return await Promise.race([job(),cancelled]);}
  catch(error){return error?.code===PARCEL2GO_EVIDENCE_SOURCE_REQUIRED
   ?reply(409,{error:'Authoritative shipping evidence is not available',code:PARCEL2GO_EVIDENCE_SOURCE_REQUIRED,blockers:PARCEL2GO_EVIDENCE_DEPENDENCIES,packet:null,sourceVerified:false,accountEntitlementVerified:false,quoteReady:false,providerCallsAllowed:false,liveReady:false})
   :reply(409,{error:'Review outcome unconfirmed; reconcile without retry'});}
  finally{clearTimeout(timer);controller.abort();req.signal.removeEventListener('abort',stop);lifetime.signal.removeEventListener('abort',stop);reader?.cancel().catch(()=>{});}
 }
 return Object.freeze({handle,close});
}
