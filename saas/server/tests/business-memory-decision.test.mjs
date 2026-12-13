import assert from 'node:assert/strict';
import test from 'node:test';
import {planStockFromMemory} from '../lib/business-memory-decision.mjs';
const workspaceId='sample-workspace',sku='TEST-SKU', now=Date.UTC(2026,11,7,12);
const row=(id,kind,type,value,extra={})=>({id,workspaceId,subject:sku,kind,
  source:{workspaceId,type,ref:'ref-'+id},recordedAt:now-3000,expiresAt:null,supersedes:null,value,...extra});
const rule=row('rule','reorder_threshold','verified_owner_decision',{units:40});
const stock=row('stock','available_stock','verified_inventory_read',{units:30});
const follow=row('supplier','supplier_follow_up','verified_owner_commitment',{owner:'buyer',dueAt:now,state:'open'});
const run=(...records)=>planStockFromMemory({workspaceId,sku,now,records});
const codes=result=>result.suggestions.map(s=>s.code);
const correction=(id,units,extra={})=>row(id,'reorder_threshold','verified_owner_decision',{units},
  {recordedAt:now-1000,supersedes:rule.id,...extra});
test('low stock produces one evidence-linked recommendation, not a purchase',()=>{
 const r=run(rule,stock);
 assert.deepEqual(codes(r),['review_reorder']);
 assert.deepEqual(r.suggestions[0].evidence,['ref-rule','ref-stock']);
 assert.equal(r.suggestions[0].execution,'review_only');assert.equal(r.externalWrites,false);
});
test('explicit correction replaces the threshold; history does not compete',()=>{
 assert.deepEqual(codes(run(rule,stock,correction('new',20))),[]);
 assert.deepEqual(run(correction('new',40),stock,rule),run(rule,stock,correction('new',40)));
 assert.notEqual(run(rule,stock).suggestions[0].suggestionId,run(rule,stock,correction('new',40)).suggestions[0].suggestionId);
});
test('competing corrections or duplicate IDs hold off instead of picking a winner',()=>{
 assert.deepEqual(codes(run(rule,stock,correction('left',25),correction('right',45))),['check_reorder_threshold']);
 assert.deepEqual(codes(run(rule,{...rule},stock)),['check_reorder_threshold']);
});
test('stale counts and expired replacement rules do not trigger orders or revive prior rules',()=>{
 const oldStock={...stock,recordedAt:now-25*60*60*1000};
 assert.deepEqual(codes(run(rule,oldStock)),['check_available_stock']);
 assert.equal(run(rule,oldStock).evidenceState.available_stock,'stale');
 assert.equal(run(rule,stock,correction('expired',20,{expiresAt:now})).evidenceState.reorder_threshold,'stale');
});
test('a missing or impossible revision chain does not silently promote a claim',()=>{
 assert.deepEqual(codes(run(stock,correction('new',40))),['check_reorder_threshold']);
 assert.deepEqual(codes(run(rule,stock,correction('new',40,{recordedAt:rule.recordedAt}))),['check_reorder_threshold']);
});
test('false or cross-workspace stock and owner claims never influence recommendations',()=>{
 const other={...stock,workspaceId:'other',source:{...stock.source,workspaceId:'other'}};
 assert.deepEqual(codes(run(rule,other)),['check_available_stock']);
 const mismatch={...stock,source:{...stock.source,workspaceId:'other'}};
 assert.deepEqual(codes(run(rule,mismatch)),['check_available_stock']);
 const guess={...rule,source:{...rule.source,type:'email_claim'}};
 assert.deepEqual(codes(run(guess,stock)),['check_reorder_threshold']);
 assert.deepEqual(codes(run(rule,{...stock,value:{units:1,tenantId:'other'}})),['check_available_stock']);
});
test('supplier due and completed are distinct; no contact capability',()=>{
 assert.deepEqual(codes(run(rule,stock,follow)),['review_reorder','review_supplier_follow_up']);
 const done={...follow,id:'done',supersedes:follow.id,recordedAt:now,
  value:{...follow.value,state:'done'}};
 assert.deepEqual(codes(run(rule,stock,follow,done)),['review_reorder']);
});
test('future evidence or incomplete inputs fail closed',()=>{
 assert.deepEqual(codes(run(rule,{...stock,recordedAt:now+1})),['check_available_stock']);
 assert.equal(planStockFromMemory({workspaceId,sku,now,records:Array(501)}),null);
 assert.equal(planStockFromMemory({workspaceId,sku,now:'yesterday',records:[]}),null);
});
