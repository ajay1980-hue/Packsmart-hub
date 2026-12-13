import test from 'node:test';
import assert from 'node:assert/strict';
import {planStockFromSources} from '../lib/business-memory-stock-sources.mjs';
const workspaceId='sample-packsmart', sku='GM-EXAMPLE', locationId='warehouse-one';
const now=Date.UTC(2026,11,7,12), hour=3_600_000;
const base={workspaceId,sku,locationId,receivedAt:now,observedAt:now-1};
const rule={...base,recordId:'rule',sourceRef:'owner-rule',sourceKind:'confirmed_owner_rule',authorRole:'owner',unit:'each',quantity:100};
const count={...base,recordId:'count',sourceRef:'physical-count',sourceKind:'verified_count',
  inventoryBasis:'physical_available',coverage:'exact_item_and_location',unit:'each',quantity:80};
const plan=(...sourceRows)=>planStockFromSources({workspaceId,sku,locationId,now,sourceRows});
const codes=r=>r.suggestions.map(s=>s.code);
test('tiny virtual storefront allocation does not state physical capacity or trigger reorder',()=>{
 const allocation={...count,quantity:3,unit:'pack',inventoryBasis:'storefront_allocation'};
 const r=plan(rule,allocation);
 assert.deepEqual(codes(r),['check_available_stock']);
 assert.equal(r.evidenceState.available_stock,'missing');
 assert.doesNotMatch(JSON.stringify(r),/physical-count/);
});
test('a genuinely low fresh base-unit count gives one review prompt for the correct location',()=>{
 const r=plan(rule,count,{...count,locationId:'elsewhere',quantity:0},{...count,sku:'OTHER',quantity:0});
 assert.deepEqual(codes(r),['review_reorder']);
 assert.deepEqual(r.suggestions[0].evidence,['owner-rule','physical-count']);
 assert.equal(r.externalWrites,false);
});
test('pack units, fuzzy coverage, reserved stock and foreign claims cannot be silently converted',()=>{
 for(const patch of [{unit:'pack'},{coverage:'partial'},{inventoryBasis:'physical_total'},{tenantId:'other'},{sku:'OTHER'}])
   assert.deepEqual(codes(plan(rule,{...count,...patch})),['check_available_stock']);
 assert.deepEqual(codes(plan({...rule,unit:'pack'},count)),['check_reorder_threshold']);
});
test('fresh import time does not revive a stale physical observation',()=>{
 const r=plan(rule,{...count,observedAt:now-25*hour});
 assert.equal(r.evidenceState.available_stock,'stale');
 assert.deepEqual(codes(r),['check_available_stock']);
});
test('supplier offer and owner hold don’t create a due task; later exact owner commitment does',()=>{
 const offer={...base,recordId:'offer',sourceRef:'supplier-offer',sourceKind:'external_supplier_offer'};
 const hold={...base,recordId:'hold',sourceRef:'owner-hold',sourceKind:'confirmed_owner_supplier_decision',
   authorRole:'owner',status:'hold',assignee:'buyer',dueAt:now};
 assert.deepEqual(codes(plan(rule,{...count,quantity:200},offer,hold)),[]);
 const commitment={...hold,recordId:'later',sourceRef:'owner-commitment',observedAt:now,
   supersedes:hold.recordId,status:'open'};
 assert.deepEqual(codes(plan(rule,{...count,quantity:200},offer,hold,commitment)),['review_supplier_follow_up']);
});

test('malformed authoritative replacement does not revive an older physical count',()=>{
 const bad={...count,recordId:'bad',sourceRef:'bad-update',observedAt:now,supersedes:count.recordId,unit:'pack'};
 const r=plan(rule,count,bad);
 assert.deepEqual(codes(r),['check_available_stock']);
 assert.equal(r.evidenceState.available_stock,'review');
});
