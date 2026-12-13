// Contract simulation only. No hosted database, credentials or network calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createStore,seedWorkspaceState} from '../lib/store.mjs';
import {createLocalBusinessMemory,projectBusinessMemory} from '../lib/business-memory.mjs';
import {memoryFixtures} from './business-memory-fixtures.mjs';
import {fakeSupabase} from './fake-supabase.mjs';

const now=Date.UTC(2026,11,7,14);
const env={NODE_ENV:'test',SUPABASE_URL:'https://test.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'synthetic-test-only'};
function setup(){
  const fake=fakeSupabase(),make=()=>createStore(env,{fetchImpl:fake.fetchImpl});
  const state=w=>{
    const s=seedWorkspaceState({}, {workspaceId:w,email:w+'@example.test'});
    s.businessMemory={schema:'runvara-business-memory/v1',entries:memoryFixtures(w,now).initial};return s;
  };
  return {fake,make,state};
}
test('existing Supabase serialization preserves the exact journal through a new store instance in two workspaces',async()=>{
  const {fake,make,state}=setup(),store=make(),originals=new Map();
  for(const w of ['memory-one','memory-two']){
    const s=state(w);originals.set(w,structuredClone(s.businessMemory));await store.save(w,s);
  }
  const restarted=make();
  for(const w of originals.keys()){
    const s=await restarted.get(w);assert.deepEqual(s.businessMemory,originals.get(w));
    const p=projectBusinessMemory(s,now);assert.equal(p.marketing.observedPaid,1);assert.equal(p.completed.length,0);
    s.settings.marginFloor=23;await restarted.save(w,s);
    assert.deepEqual(fake.states.get(w).businessMemory,originals.get(w),'normal save/compaction preserves memory');
  }
  assert.deepEqual(new Set(fake.states.keys()),new Set(originals.keys()));
  assert.ok([...fake.tables.keys()].every(name=>!name.includes('business_memory')),'no parallel memory table');
});
test('stale workspace writes cannot overwrite a newer correction journal',async()=>{
  const {fake,make,state}=setup(),store=make(),w='memory-one';await store.save(w,state(w));
  const old=await store.get(w),replica=make(),newer=await replica.get(w),f=memoryFixtures(w,now);
  newer.businessMemory.entries.push({...f.rule,id:'new-owner-rule',sourceRef:'new-rule-proof',supersedes:f.rule.id,
    observedAt:now-1,receivedAt:now-1,value:{...f.rule.value,owner:'New-owner'}});
  await replica.save(w,newer);old.settings.marginFloor=24;
  await assert.rejects(store.save(w,old),error=>error.code==='STATE_CONFLICT');
  assert.deepEqual(fake.states.get(w).businessMemory,newer.businessMemory);
  assert.equal(projectBusinessMemory(await replica.get(w),now).actions.find(a=>a.subject==='shipping-review').owner,'New-owner');
});
test('whole-workspace size rejection retains prior memory; local-only memory writer stays closed on Supabase',async t=>{
  const {fake,make,state}=setup(),store=make(),w='memory-one';await store.save(w,state(w));
  t.mock.method(console,'warn',()=>{});
  const s=await store.get(w),before=structuredClone(fake.states.get(w).businessMemory);
  s.syntheticUnrelatedCapacityFixture='x'.repeat(2*1024*1024);
  await assert.rejects(store.save(w,s),error=>error.code==='STATE_SIZE_LIMIT');
  assert.deepEqual(fake.states.get(w).businessMemory,before);
  const calls=fake.calls.length;
  assert.throws(()=>createLocalBusinessMemory({store,env,schedulerEnabled:false,agentOpsEnabled:false}),/MEMORY_LOCAL_ONLY/);
  assert.equal(fake.calls.length,calls);
});
