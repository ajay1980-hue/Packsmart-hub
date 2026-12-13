import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import ui from '../../improvement-queue-ui.js';

const wait=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(t) {
  const dom=new JSDOM('<main></main>'); t.after(()=>dom.window.close());
  const target=dom.window.document.querySelector('main'),decisions=[],copies=[];
  const item={id:'case',version:'v1',status:'open',brief:'Sample <img src=x> brief',
    evidence:{schema:'dispatch-reopen-evidence/v1',workspaceId:'local-a',findingId:'case',count:2,records:[{closedRef:'closed',reopenedRef:'reopened',reopenedAt:100}]}};
  const queue={workspaceId:'local-a',items:[item]};
  let owner=true;
  const context={workspaceId:'local-a',currentOwner:()=>owner,load:async()=>queue,
    decide:async(action,input)=>{decisions.push([action,input]);item.status={review:'reviewed',approve:'approved',dismiss:'dismissed'}[action];},
    copy:async text=>copies.push(text)};
  ui.mount(target,context);
  const find=key=>target.querySelector('[data-improvement-action="'+key+'"]');
  async function click(key){assert.ok(find(key));find(key).click();await wait();}
  return {target,find,click,queue,item,decisions,copies,context,revoke:()=>owner=false};
}
test('owner reviews, approves and manually copies the exact brief',async t=>{
  const f=fixture(t);await f.click('open');assert.equal(f.find('approve'),null);assert.equal(f.find('copy'),null);
  assert.equal(f.target.querySelector('img'),null);assert.match(f.target.textContent,/closed.*reopened/);
  await f.click('review');await f.click('approve');assert.equal(f.copies.length,0);
  await f.click('copy');assert.deepEqual(f.copies,[f.item.brief]);
  assert.deepEqual(f.decisions,[['review',{id:'case',version:'v1'}],['approve',{id:'case',version:'v1'}]]);
  await f.click('dismiss');assert.equal(f.find('copy'),null);assert.equal(f.find('approve'),null);
});
test('refresh rejects stale approval and detached card clicks',async t=>{
  const f=fixture(t);f.item.status='approved';await f.click('open');const old=f.find('copy');
  f.queue.items=[{...f.item,version:'v2',status:'open'}];await f.click('copy');
  assert.equal(f.copies.length,0);assert.equal(f.find('copy'),null);old.click();await wait();assert.equal(f.copies.length,0);
});
test('signed out and foreign workspace queue responses clear private content',async t=>{
  const f=fixture(t);f.queue.workspaceId='other';await f.click('open');assert.equal(f.find('review'),null);
  assert.doesNotMatch(f.target.textContent,/Sample/);f.revoke();ui.mount(f.target,f.context);assert.ok(f.target.hidden);
  assert.equal(f.target.textContent,'');
});

const coverage = () => ({
  schema:'shopify-coverage-evidence/v1',workspaceId:'local-a',findingId:'case',basisDigest:'reviewed-basis',
  observedAt:Date.UTC(2026,11,7,13),retainedAt:Date.UTC(2026,11,7,12),
  seen:9,retained:7,missing:2,cancelledMissing:1,transitMissing:1,testMissing:1,
  impact:'Compare the recorded sample. <img src=x>'
});
test('Shopify coverage uses the reported total, discloses overlap and keeps approval separate', async t=>{
  const f=fixture(t);
  f.item.evidence=coverage();
  await f.click('open');
  assert.match(f.target.textContent,/Shopify order coverage.*2 of 9.*7 records.*1 cancelled.*1 in transit.*1 test.*overlap/i);
  assert.doesNotMatch(f.target.textContent,/reopening|reviewed-basis/);
  assert.equal(f.target.querySelector('img'),null);
  assert.equal(f.find('approve'),null);
  await f.click('review');
  assert.ok(f.find('approve'));
  assert.deepEqual(f.copies,[]);
});
test('a foreign, mismatched or incomplete Shopify sample cannot be approved or copied', async t=>{
  const f=fixture(t);
  f.item.status='approved';
  for (const patch of [{schema:'unknown'},{workspaceId:'foreign'},{findingId:'other'},{missing:10},{observedAt:null},{testMissing:3}]) {
    f.item.evidence={...coverage(),...patch};
    await f.click('open');
    assert.equal(f.find('copy'),null);
    assert.doesNotMatch(f.target.textContent,/Compare the recorded sample/);
  }
  assert.deepEqual(f.copies,[]);
});
