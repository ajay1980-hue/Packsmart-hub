import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {previewRetainedOrderMemory} from '../lib/business-memory.mjs';
import {buildOwnerReasoning} from '../lib/owner-reasoning.mjs';
import {memoryFixtures,retainedOrder} from './business-memory-fixtures.mjs';
import {dispatchFixture} from './improvement-evidence-fixtures.mjs';

const id='sample-reasoning',shopDomain='shop-review.myshopify.com';
const now=Date.now()-1000;
const iso=t=>new Date(t).toISOString();
function fixture() {
  const rows=['a','b','c'].map((letter,i)=>({externalId:letter.repeat(64),createdAt:iso(now-50000+i),
    updatedAt:iso(now-30000+i),cancelled:i===1,paid:true,test:false,fulfilled:i!==1,inTransit:i===2,
    transactionSignal:i===1?'cancelled_zero_no_transactions':'non_test_positive_capture'}));
  const orders=[retainedOrder(rows[0].externalId,{createdAt:rows[0].createdAt,updatedAt:rows[0].updatedAt})];
  return {workspace:{id},connections:[{provider:'shopify',status:'connected',metadata:{shopDomain}}],
    workRecords:[],orders,channelData:{},orderComparison:{schema:'order-comparison/v1',workspaceId:id,shopDomain,
      observedAt:now-500,retainedAt:now-1000,complete:true,orders:rows}};
}
function preview(state,workspace=id,env={NODE_ENV:'test'}) {
  const file=fileURLToPath(new URL('../scripts/preview-owner-reasoning.mjs',import.meta.url));
  return spawnSync(process.execPath,[file,workspace],{input:JSON.stringify(state),env,encoding:'utf8'});
}
test('isolated preview joins the same journal, existing routes and one draft without retaining account details',()=>{
  const raw=fixture();
  const before=structuredClone(raw);
  const result=preview(raw);
  assert.equal(result.status,0,result.stderr);
  assert.doesNotMatch(result.stdout,/shop-review|sample-reasoning|a{64}|b{64}|c{64}|sourceReadRef|customerEmail|orderComparison/);
  const report=JSON.parse(result.stdout);
  assert.equal(report.counts.capturedMissing,1);
  assert.equal(report.counts.zeroCancelledMissing,1);
  assert.equal(report.retainedObservations,1);
  assert.equal(report.replayAdded,0);
  assert.equal(report.summary.metrics.coverageFindings,1);
  assert.equal(report.summary.metrics.dispatchFindings,0);
  assert.equal(report.summary.metrics.completed,0);
  assert.equal(report.summary.metrics.approved,0);
  assert.equal(report.summary.metrics.openActions,1);
  assert.match(report.summary.checks[0].route,/Shopify/);
  assert.ok(report.summary.checks.some(x=>x.code==='transit'));
  assert.equal(report.summary.executionAllowed,false);
  assert.equal(report.summary.externalWrites,false);
  assert.match(report.draft,/Review Shopify order coverage/);
  assert.deepEqual(raw,before);
  const memory=previewRetainedOrderMemory(raw,id,now);
  assert.ok(memory.entries.every(r=>r.certainty==='uncertain'));
  assert.deepEqual(previewRetainedOrderMemory({...raw,businessMemory:memory},id,now+1),memory);
  assert.deepEqual(raw,before);
  assert.throws(()=>previewRetainedOrderMemory(raw,'another',now));
  for (const row of raw.orderComparison.orders.slice(1)) {
    raw.orders.push(retainedOrder(row.externalId,{createdAt:row.createdAt,updatedAt:row.updatedAt,
      cancelledAt:row.cancelled?row.updatedAt:null}));
  }
  const matched=JSON.parse(preview(raw).stdout);
  assert.equal(matched.draft,null);
  assert.equal(matched.summary.metrics.completed,0,'matched order IDs never manufacture handover');
});
test('reject stale, mismatched, malformed, overprivileged or incomplete inputs before releasing a draft',()=>{
  for (const fn of [
    x=>x.workspace.id='another',x=>x.orderComparison.retainedAt-=86400000,
    x=>x.orderComparison.complete=false,x=>x.orderComparison.orders[0].createdAt=iso(now-51000),
    x=>x.orderComparison.orders[1].test='false',x=>x.connections[0].metadata.tenantId='foreign',
    x=>x.workRecords.push({source:'dispatch'}),x=>x.improvementReviewAudit={},
  ]) {
    const state=fixture();fn(state);const result=preview(state);
    assert.notEqual(result.status,0);assert.equal(result.stdout,'');
  }
  for (const env of [{NODE_ENV:'production'},{NODE_ENV:'test',OPENAI_API_KEY:'example'},{NODE_ENV:'test',SUPABASE_URL:'example'}]) {
    assert.notEqual(preview(fixture(),id,env).status,0);
  }
});
test('mismatched handover and stale inventory stay blocked even alongside a separate improvement',()=>{
  const f=memoryFixtures(id,now);
  const state={...dispatchFixture(id),businessMemory:{schema:'runvara-business-memory/v1',
    entries:[f.promise,f.label,f.labelNew,f.oldScan,f.staleRule,f.stale,f.virtualRule,f.virtual]}};
  const view=buildOwnerReasoning(state,id,now);
  assert.equal(view.coverage,'partial');
  assert.equal(view.metrics.completed,0);
  assert.equal(view.checks.find(x=>x.code==='handover').priority,'blocked');
  assert.equal(view.checks.some(x=>x.code==='stock_review'),false);
  assert.equal(view.metrics.dispatchFindings,1);
  state.businessMemory.entries.push(f.scan,f.threshold,f.physical);
  const next=buildOwnerReasoning(state,id,now);
  assert.equal(next.metrics.completed,1);
  assert.ok(next.checks.some(x=>x.code==='stock_review'));
  state.businessMemory.entries.push(f.corrected);
  assert.ok(!buildOwnerReasoning(state,id,now).checks.some(x=>x.code==='stock_review'));
});
test('do not read cached approvals or return an all-clear on damaged or cross-tenant input',()=>{
  for (const mutate of [
    x=>x.workspace.tenant='another',x=>x.tenantId='another',
    x=>x.businessMemory={schema:'runvara-business-memory/v1',entries:[memoryFixtures('other',now).paid]},
    x=>x.improvementReviewAudit={schema:'runvara-improvement-review/v1',events:[{}]},
    x=>x.workRecords[0].history[0].at=iso(now+1),x=>x.workRecords[0].history[0].workspace_id='another'
  ]) {
    const s=dispatchFixture(id);mutate(s);
    const v=buildOwnerReasoning(s,id,now);
    assert.equal(v.coverage,'unavailable');
    assert.equal(v.metrics,null);assert.deepEqual(v.checks,[]);
  }
});
