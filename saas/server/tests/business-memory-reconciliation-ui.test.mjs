import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import ui from '../../dispatch-memory-ui.js';

const now=Date.UTC(2026,11,7,17);
const candidate={sourceId:'source-one',version:'source-version',subject:'payment-source-one',domain:'payment',collection:'collection-one',reason:'Payment receipt conflicts with retained evidence.',
  requirements:['Verify the original payment and matching refund receipt.','Bind the verified account and non-test order.'],sourceObservedAt:now-1000,expiresAt:now+60000,sourceRef:'synthetic-source-one',snapshotDigest:'digest-one',qualification:'synthetic_only',productionReady:false,proposalId:null};
const proposal={id:'proposal-one',version:'proposal-version',sourceId:candidate.sourceId,sourceVersion:candidate.version,subject:candidate.subject,domain:candidate.domain,status:'proposed',reason:candidate.reason,requirements:candidate.requirements,
  createdAt:now,reviewedAt:null,audit:{actorUserId:'owner-one'},canReview:true,qualification:'synthetic_only',productionReady:false};
function feed(){return {schema:'business-memory-display/v1',mode:'local_synthetic',coverage:'recorded_evidence_only',actions:[],completed:[],history:[],ownerControls:{schema:'business-memory-owner-controls/v1',rules:[]},
  marketing:{observedPaid:0,testOrdersExcluded:1,unknownAttribution:0,actionLinkedNotCausal:0},
  reconciliation:{schema:'business-memory-reconciliation/v1',candidates:[structuredClone(candidate)],items:[structuredClone(proposal)],candidateCount:1,itemCount:1,truncated:false}};}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function setup(t,{data=feed(),handlers={}}={}){
  const dom=new JSDOM('<main id="memory"></main>');t.after(()=>dom.window.close());
  const document=dom.window.document,target=document.getElementById('memory');
  const actions={isCurrent:()=>true,acknowledge:async()=>({changed:true}),correctRule:async()=>({changed:true}),proposeReconciliation:async()=>({changed:true}),reviewReconciliation:async()=>({changed:true}),...handlers};
  ui.renderMemory(target,data,document,actions);return {dom,document,target,data,actions};
}

test('reconciliation exposes evidence requirements and explicit unverified production limits',t=>{
  const {target}=setup(t);const section=target.querySelector('[data-memory-reconciliation]');
  assert.match(section.textContent,/Payment receipt conflicts/);assert.match(section.textContent,/matching refund receipt/);
  assert.match(section.textContent,/Live provider and account binding remain unverified/);
  assert.match(section.textContent,/never clears a source blocker, counts a sale, confirms posting or approves/);
  assert.match(section.textContent,/Source observed/);assert.match(section.textContent,/freshness limit/);
  assert.equal(section.style.overflowWrap,'anywhere');
});
test('prepare binds only the displayed source ID and exact evidence version',async t=>{
  const calls=[];const {target}=setup(t,{handlers:{proposeReconciliation:async payload=>{calls.push(payload);return {changed:true};}}});
  target.querySelector('[data-memory-prepare-reconciliation]').click();await settle();
  assert.deepEqual(calls,[{sourceId:candidate.sourceId,version:candidate.version}]);
  assert.match(target.querySelector('[role=status]').textContent,/source remains blocked/);
  assert.match(target.textContent,/0 verified paid orders/);assert.equal(target.querySelectorAll('input,select').length,0);
});
test('proposal review binds exact proposal version and grants no approval or completion',async t=>{
  const calls=[];const {target}=setup(t,{handlers:{reviewReconciliation:async payload=>{calls.push(payload);return {changed:true};}}});
  target.querySelector('[data-memory-review-reconciliation]').click();await settle();
  assert.deepEqual(calls,[{proposalId:proposal.id,version:proposal.version}]);
  assert.match(target.querySelector('[role=status]').textContent,/source remains blocked; no approval or completion was granted/);
  assert.doesNotMatch(target.textContent,/Completed on verified evidence/);
});
test('historical, reviewed, resolving, resolved and non-reviewable proposals never expose a review button',t=>{
  for(const patch of [{status:'superseded',canReview:true},{status:'reviewed',canReview:true,reviewedAt:now+1,reviewAudit:{actorUserId:'second-owner'}},
    {status:'resolving',canReview:true,resolutionRecordedAt:now+2,resolvedAt:null,resolutionAudit:{actorUserId:'resolution-owner'},
      resolutionQualification:'synthetic_protected_staging',resolutionReleaseCommit:'3'.repeat(40)},
    {status:'resolved',canReview:true,resolutionRecordedAt:now+2,resolvedAt:now+3,resolutionAudit:{actorUserId:'resolution-owner'},
      resolutionQualification:'synthetic_protected_staging',resolutionReleaseCommit:'3'.repeat(40)},{status:'proposed',canReview:false}]){
    const data=feed();Object.assign(data.reconciliation.items[0],patch);data.reconciliation.candidates[0].proposalId=proposal.id;
    const {target}=setup(t,{data});assert.equal(target.querySelector('[data-memory-review-reconciliation]'),null);assert.equal(target.querySelector('[data-memory-prepare-reconciliation]'),null);
    if(patch.status==='superseded')assert.match(target.textContent,/Historical proposal; source evidence changed/);
    if(patch.status==='reviewed'){assert.match(target.textContent,/Review recorded; evidence still required/);assert.match(target.textContent,/Recorded by second-owner/);}
    if(patch.status==='resolving')assert.match(target.textContent,/Resolution receipt recorded; matching source snapshot still required/);
    if(patch.status==='resolved')assert.match(target.textContent,/Synthetic reconciliation applied; live authority remains unverified/);
    if(['resolving','resolved'].includes(patch.status)){
      assert.match(target.textContent,/Recorded by resolution-owner/);assert.match(target.textContent,/Production binding remains unverified/);
      assert.match(target.textContent,/Protected-staging metadata qualified.*333333333333.*read-only evidence; not production authority/s);
    }
  }
});
test('reconciliation controls require the local owner gate and both explicit handlers',t=>{
  for(const options of [{data:{...feed(),mode:'production'}},{data:{...feed(),ownerControls:null}},{handlers:{reviewReconciliation:null}},{handlers:{proposeReconciliation:null}}]){
    const {target}=setup(t,options);assert.equal(target.querySelectorAll('[data-memory-prepare-reconciliation],[data-memory-review-reconciliation]').length,0);
  }
});
test('pending prepare disables all review controls and suppresses duplicate submissions',async t=>{
  let resolve,count=0;const pending=new Promise(r=>{resolve=r;});
  const {target}=setup(t,{handlers:{proposeReconciliation:async()=>{count++;return pending;},reviewReconciliation:async()=>{count++;return {changed:true};}}});
  const prepare=target.querySelector('[data-memory-prepare-reconciliation]'),review=target.querySelector('[data-memory-review-reconciliation]');
  prepare.click();prepare.click();review.click();assert.equal(count,1);assert.equal(prepare.disabled,true);assert.equal(review.disabled,true);
  resolve({changed:true});await settle();assert.equal(prepare.disabled,false);assert.equal(review.disabled,false);
});
test('stale context and detached proposal views cannot submit to a new workspace',async t=>{
  let current=false,count=0;const {target,document,data,actions}=setup(t,{handlers:{isCurrent:()=>current,reviewReconciliation:async()=>{count++;return {changed:true};}}});
  const old=target.querySelector('[data-memory-review-reconciliation]');old.click();assert.equal(count,0);
  current=true;ui.renderMemory(target,data,document,actions);old.click();await settle();assert.equal(count,0);
});
test('stale-source conflict and idempotent replay do not claim a successful new review',async t=>{
  const {target}=setup(t,{handlers:{proposeReconciliation:async()=>{throw Object.assign(new Error('stale'),{code:'MEMORY_RECONCILIATION_CONFLICT'});},reviewReconciliation:async()=>({changed:false})}});
  target.querySelector('[data-memory-prepare-reconciliation]').click();await settle();assert.match(target.querySelector('[role=status]').textContent,/source or proposal changed.*latest evidence/i);
  target.querySelector('[data-memory-review-reconciliation]').click();await settle();assert.match(target.querySelector('[role=status]').textContent,/No new record/);
});
test('source and review audit content stays inert text and displayed rows are bounded',t=>{
  const data=feed();data.reconciliation.candidates[0].reason='<img src=x onerror=alert(1)>';
  data.reconciliation.items[0].audit.actorUserId='<script>secret()</script>';
  data.reconciliation.candidates=Array.from({length:30},(_,i)=>({...data.reconciliation.candidates[0],sourceId:'source-'+i}));
  data.reconciliation.items=Array.from({length:30},(_,i)=>({...data.reconciliation.items[0],id:'proposal-'+i}));
  const {target}=setup(t,{data});assert.equal(target.querySelectorAll('img,script').length,0);
  assert.equal(target.querySelectorAll('[data-memory-reconciliation-target]').length,20);assert.equal(target.querySelectorAll('[data-memory-reconciliation-id]').length,20);
  assert.match(target.textContent,/bounded set of evidence reviews/);
});
test('review dossier shows bounded typed evidence summaries without exposing extra payload',t=>{
  const data=feed();const row={id:'evidence-one',kind:'payment',subject:'payment-under-review',status:'uncertain',summary:'Matching refund needs verification.',observedAt:now-1000,sourceRef:'payment-proof-one',
    raw:{customerEmail:'private@example.test'},customerName:'Private customer',secret:'do-not-render'};
  data.reconciliation.candidates[0].evidence=Array.from({length:24},(_,i)=>({...row,id:'evidence-'+i}));
  data.reconciliation.candidates[0].evidenceTruncated=true;
  data.reconciliation.items[0].evidence=[{...row,id:'historical-evidence',status:'current',summary:'Earlier payment capture awaiting reconciliation.'}];
  const {target}=setup(t,{data});const candidateCard=target.querySelector('[data-memory-reconciliation-target]'),proposalCard=target.querySelector('[data-memory-reconciliation-id]');
  assert.equal(candidateCard.querySelectorAll('[data-memory-reconciliation-evidence-id]').length,20);
  assert.match(candidateCard.textContent,/Matching refund needs verification/);assert.match(candidateCard.textContent,/payment-proof-one.*observed/);
  assert.match(candidateCard.textContent,/full evidence basis remains bound/);assert.match(proposalCard.textContent,/Earlier payment capture awaiting reconciliation/);
  assert.match(proposalCard.textContent,/payment · current/);assert.doesNotMatch(target.textContent,/private@example|Private customer|do-not-render/);
});
test('malformed evidence summaries fail closed and evidence text cannot create markup',t=>{
  const data=feed();data.reconciliation.items[0].evidence=[
    {id:'valid',kind:'handover',subject:'<img src=x onerror=alert(1)>',status:'uncertain',summary:'<script>claimDelivered()</script>',observedAt:now,sourceRef:'carrier-proof'},
    {id:'invalid-date',kind:'payment',subject:'bad',status:'current',summary:'should-not-render',observedAt:Infinity,sourceRef:'bad-proof'}
  ];
  const {target}=setup(t,{data});assert.equal(target.querySelectorAll('img,script').length,0);
  assert.equal(target.querySelectorAll('[data-memory-reconciliation-evidence-id]').length,1);assert.doesNotMatch(target.textContent,/should-not-render/);
  assert.match(target.textContent,/<script>claimDelivered\(\)<\/script>/);
});
