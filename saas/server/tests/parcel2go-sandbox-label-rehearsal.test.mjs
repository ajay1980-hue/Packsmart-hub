import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  prepareSandboxLabelRehearsal, runSandboxLabelRehearsal, sandboxLabelApprovalKey
} from '../lib/parcel2go-sandbox-label-rehearsal.mjs';

const at=Date.parse('2026-12-01T18:00:00Z');
const itemId='33333333-3333-4333-8333-333333333333';
const totals={TotalPrice:3.60,TotalPriceExVat:3,TotalVat:0.60};
const orderHash='syntheticOrderHash1234=';
const lineHash='syntheticLineHash1234=';
const quoteBytes=Buffer.from(JSON.stringify({Quotes:[{Service:{Slug:'fixture-service'},CurrencyCode:'GBP',...totals}]}));
const prepare=(orderId='synthetic-order-1',requestId=itemId)=>prepareSandboxLabelRehearsal({
  requestId,orderId,serviceCode:'fixture-service',quoteBytes,now:at
});
const approve=plan=>({status:'approved',operation:'sandbox-label-rehearsal',planKey:sandboxLabelApprovalKey(plan)});

async function fixture(t, { alter, lostTrackingSave = false, lostOrderSave = false } = {}) {
  const path=await mkdtemp(join(tmpdir(),'p2g-sandbox-label-'));
  t.after(()=>rm(path,{recursive:true,force:true}));
  const calls=[], trackingWrites=[], orderWrites=[];
  const claim=async key=>{
    try{const fd=await open(join(path,key),'wx');await fd.close();return true;}
    catch(error){if(error.code==='EEXIST')return false;throw error;}
  };
  const request=async ({method,url,body})=>{
    const dest=new URL(url);
    assert.equal(dest.origin,'https://sandbox.parcel2go.com');
    const route=method+' '+dest.pathname;
    calls.push(route);
    let row;
    if (route==='POST /api/orders') {
      const [item]=body.Items;
      assert.equal(item.Reference,'synthetic-order-1');
      assert.equal(item.Service,'fixture-service');
      assert.equal(body.CustomerDetails.Email,'parcel-test@example.test');
      assert.equal(item.Parcels[0].Weight,0.25);
      row={OrderId:'111',Hash:orderHash,OrderlineIdMap:[{ItemId:item.Id,OrderLineId:'222',Hash:lineHash}],...totals,
        Links:{PayWithPrePay:'https://live.invalid/pay'}};
    } else if (route==='POST /api/orders/111/paywithprepay') {
      assert.equal(dest.searchParams.get('hash'),orderHash);
      row={Links:[]};
    } else if (route==='GET /api/orders') {
      assert.equal(dest.searchParams.get('orderId'),'111');
      assert.equal(dest.searchParams.get('hash'),orderHash);
      row={OrderId:111,Items:[{Id:222,Reference:'synthetic-order-1',Service:'fixture-service'}],
        PaidDate:new Date(at).toISOString(),...totals};
    } else if (route==='GET /api/labels/222') {
      assert.equal(dest.searchParams.get('hash'),lineHash);
      assert.equal(dest.searchParams.get('labelFormat'),'PDF');
      assert.equal(dest.searchParams.get('referenceType'),'OrderLineId');
      row={SuccessfulLabels:1,FailedLabels:0,Base64EncodedLabels:[Buffer.from('%PDF-1.4\n%%EOF').toString('base64')]};
    } else if (route==='GET /api/tracking/222') {
      assert.equal(dest.searchParams.get('postcode'),'M1 1AE');
      row={IsInError:false,Results:[{ParcelNumber:'SYNTHETIC-TRACKING-222'}]};
    } else assert.fail('Unexpected route '+route);
    return Buffer.from(JSON.stringify(alter?.(route,row) ?? row));
  };
  const recordTracking=async receipt=>{
    trackingWrites.push(receipt);
    if(lostTrackingSave)throw new Error('Simulated lost acknowledgement after save');
    return true;
  };
  const run=(plan=prepare(),approval=approve(plan))=>runSandboxLabelRehearsal({
    plan,approval,claim,request,recordTracking,now:()=>at,
    recordOrder:async receipt=>{
      orderWrites.push(receipt);
      if(lostOrderSave)throw new Error('Simulated lost acknowledgement after order save');
      return true;
    }
  });
  return {run,calls,trackingWrites,orderWrites};
}

test('one quote, exact approval, one sandbox-shaped payment, label and tracking for the same order',async t=>{
  const f=await fixture(t);
  const plan=prepare();
  assert.equal(plan.amount,'3.60');
  const results=await Promise.all([f.run(),f.run(),f.run()]);
  assert.deepEqual(results.map(x=>x.status).sort(),['already_claimed','already_claimed','completed']);
  assert.deepEqual(f.calls,['POST /api/orders','POST /api/orders/111/paywithprepay','GET /api/orders','GET /api/labels/222','GET /api/tracking/222']);
  assert.deepEqual(f.trackingWrites,[{orderId:'synthetic-order-1',providerOrderId:'111',providerOrderLineId:'222',trackingNumber:'SYNTHETIC-TRACKING-222'}]);
  assert.deepEqual(results.find(r=>r.status==='completed').receipt,f.trackingWrites[0]);
  const regenerated=prepare(plan.orderId,randomUUID());
  assert.equal((await f.run(regenerated)).status,'already_claimed');
  assert.equal(f.calls.length,5);
  assert.equal(f.trackingWrites.length,1);
});

test('wrong approval and amended quote amount cause no booking or payment',async t=>{
  const f=await fixture(t), plan=prepare(), approval=approve(plan);
  assert.equal((await f.run({...plan,amount:'4.20'},approval)).status,'refused');
  assert.equal((await f.run(plan,{...approval,status:'pending'})).status,'refused');
  assert.deepEqual(f.calls,[]);
});

for (const [name,route,stage,alter] of [
  ['amount changed','POST /api/orders','create_order',row=>({...row,TotalPrice:3.70})],
  ['wrong item ID','POST /api/orders','create_order',row=>({...row,OrderlineIdMap:[{...row.OrderlineIdMap[0],ItemId:randomUUID()}]})],
  ['lost payment response','POST /api/orders/111/paywithprepay','pay',()=>{throw new Error('Simulated lost payment response');}],
  ['payment missing','GET /api/orders','verify_payment',row=>({...row,PaidDate:null})],
  ['wrong saved order','GET /api/orders','verify_payment',row=>({...row,Items:[{...row.Items[0],Reference:'synthetic-other-order'}]})],
  ['label unavailable','GET /api/labels/222','label',row=>({...row,SuccessfulLabels:0})],
  ['tracking unavailable','GET /api/tracking/222','tracking',row=>({...row,Results:[]})]
]) test(stage+' stops on '+name+' without a replay',async t=>{
  const f=await fixture(t,{alter:(r,row)=>r===route?alter(row):row});
  assert.deepEqual(await f.run(),{status:'unconfirmed',stage});
  const calls=f.calls.slice();
  assert.equal(calls.at(-1),route);
  assert.equal((await f.run()).status,'already_claimed');
  assert.deepEqual(f.calls,calls);
  assert.deepEqual(f.trackingWrites,[]);
});

test('a lost tracking-save acknowledgement cannot buy or update fulfilment twice',async t=>{
  const f=await fixture(t,{lostTrackingSave:true});
  assert.deepEqual(await f.run(),{status:'unconfirmed',stage:'record_tracking'});
  assert.equal((await f.run()).status,'already_claimed');
  assert.equal(f.calls.filter(call=>call.includes('paywithprepay')).length,1);
  assert.equal(f.trackingWrites.length,1);
});

test('a lost order receipt acknowledgement prevents payment and keeps the claim',async t=>{
  const f=await fixture(t,{lostOrderSave:true});
  assert.deepEqual(await f.run(),{status:'unconfirmed',stage:'record_order'});
  assert.equal((await f.run()).status,'already_claimed');
  assert.deepEqual(f.calls,['POST /api/orders']);
  assert.equal(f.orderWrites[0].orderHash,orderHash);
});
