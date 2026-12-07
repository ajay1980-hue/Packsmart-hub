import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openDispatchMemory} from '../lib/dispatch-memory-rehearsal.mjs';
const hours=60*60*1000;
const w='sample-packsmart',j='replacement-1', now=Date.UTC(2026,11,7,12);
const promise={workspace:w,job:j,orderRef:'sample-order',owner:'sample-owner',promiseRef:'sample-promise',promisedAt:now-hours,dueAt:now+hours};
const booking={workspace:w,job:j,orderRef:promise.orderRef,booking:'sample-label',bookedAt:now,now};
const handover={...booking,source:'verified_carrier_tracking',stage:'drop_off_scanned',proofRef:'sample-scan',observedAt:now};
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'runvara-dispatch-')), filename=join(dir,'fixture.sqlite');
 const open=()=>openDispatchMemory({mode:'synthetic-dispatch/v1',filename});
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 return open;
}
test('keeps promises, responsibility and paid label open across a restart',t=>{
 const open=setup(t), a=open();
 assert.equal(a.remember(promise),true);
 assert.equal(a.remember({...promise,owner:'someone-else'}),false);
 assert.equal(a.recordBooking(booking),true);a.close();
 const b=open();const {items,coverage}=b.queue(w,now);
 assert.equal(coverage,'recorded_jobs');
 assert.deepEqual(items.map(x=>[x.owner,x.dueAt,x.promiseRef,x.status,x.promptDue]),
   [[promise.owner,promise.dueAt,promise.promiseRef,'label_ready_handover_unverified',true]]);
 assert.equal(b.queue('other-workspace',now).items.length,0);b.close();
});
test('ignores buying a label, unverified sources, wrong order, future and superseded scans',t=>{
 const a=setup(t)();a.remember(promise);a.recordBooking(booking);
 for(const bad of [{source:'email'},{stage:'label_created'},{orderRef:'another'},{observedAt:now+1},{observedAt:now-1}])
   assert.equal(a.recordHandover({...handover,...bad}),false);
 assert.equal(a.recordBooking({...booking,booking:'replacement-label',bookedAt:now+1,now:now+1}),true);
 assert.equal(a.recordHandover({...handover,observedAt:now+1,now:now+1}),false);
 assert.equal(a.recordHandover({...handover,booking:'replacement-label',observedAt:now+1,now:now+1}),true);
 assert.equal(a.get(w,j,now+1).proofRef,'sample-scan');assert.deepEqual(a.queue(w,now+1).items,[]);
 assert.equal(a.recordBooking({...booking,booking:'later-label',bookedAt:now+2,now:now+2}),false);a.close();
});
test('deduplicates due prompts across restarts and escalates once when overdue',t=>{
 const open=setup(t), a=open();a.remember(promise);a.recordBooking(booking);
 const n={workspace:w,job:j,owner:promise.owner,urgency:'due_soon',version:a.queue(w,now).items[0].promptVersion,now};
 assert.equal(a.acknowledgePrompt({...n,owner:'other'}),false);
 assert.equal(a.acknowledgePrompt(n),true);assert.equal(a.acknowledgePrompt(n),false);a.close();
 const b=open();assert.equal(b.queue(w,now).items[0].promptDue,false);
 const overdue={...n,now:promise.dueAt,urgency:'overdue'};
 assert.equal(b.queue(w,overdue.now).items[0].promptDue,true);
 assert.equal(b.acknowledgePrompt(overdue),true);
 assert.equal(b.queue(w,overdue.now).items[0].promptDue,false);
 assert.equal(b.recordHandover({...handover,now:overdue.now}),true);
 assert.equal(b.acknowledgePrompt(overdue),false);b.close();
});
test('routine lookahead is silent before the due window',t=>{
 const a=setup(t)();a.remember({...promise,dueAt:now+25*hours});
 assert.equal(a.queue(w,now).items[0].promptDue,false);
 assert.equal(a.queue(w,now+hours).items[0].promptDue,true);a.close();
});

test('Command Centre shows the recorded next action and clears it after a matching scan',async t=>{
 const {default:{render}}=await import('../../dispatch-memory-ui.js');
 class Node {
   constructor(){this.children=[];this.textContent='';}
   append(child){this.children.push(child);}
   replaceChildren(){this.children=[];}
 }
 const target=new Node(), doc={createElement:()=>new Node()};
 const a=setup(t)(); a.remember(promise); a.recordBooking(booking);
 render(target,undefined,doc);assert.equal(target.hidden,true);
 render(target,a.queue(w,now),doc);
 assert.equal(target.hidden,false);
 assert.match(JSON.stringify(target),/Hand the parcel to the carrier/);
 assert.match(JSON.stringify(target),/sample-owner/);
 a.recordHandover(handover);
 render(target,a.queue(w,now),doc);
 assert.doesNotMatch(JSON.stringify(target),/sample-order/);
 assert.match(JSON.stringify(target),/No open dispatch promises/);
 a.close();
});

test('a delayed acknowledgment for a replaced label cannot suppress the new prompt',t=>{
 const open=setup(t), a=open(), b=open();a.remember(promise);a.recordBooking(booking);
 const old=a.queue(w,now).items[0];
 assert.equal(b.recordBooking({...booking,booking:'replacement-label',bookedAt:now+1,now:now+1}),true);
 const params={workspace:w,job:j,owner:promise.owner,urgency:'due_soon',now:now+1};
 assert.equal(a.acknowledgePrompt({...params,version:old.promptVersion}),false);
 const fresh=b.queue(w,now+1).items[0];
 assert.equal(fresh.promptDue,true);
 assert.equal(b.acknowledgePrompt({...params,version:fresh.promptVersion}),true);
 assert.equal(a.queue(w,now+1).items[0].promptDue,false);a.close();b.close();
});
