import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createReceiver} from './worker.mjs';

const base='https://runvara-whatsapp-test.ajay1980.workers.dev/whatsapp-test-webhook';
const opens=1796634000000, close=opens+200000, when=opens+2000;
const secret='aa110011aa222233aa444455aa666677', verify='offline-fixture-verify-token-123456';
const exactTester='15550001111';
function fixture({
  object='whatsapp_business_account', account='3045034352513901', phone='1429344733602623', text='Runvara test',
  from=exactTester, sent=String(when/1000), count=1, id='wamid.casefixture-53'
}={}) {
  const message={id,type:'text',from,timestamp:sent,text:{body:text}};
  return JSON.stringify({object,entry:[{id:account,changes:[{field:'messages',value:{
    messaging_product:'whatsapp',metadata:{phone_number_id:phone},messages:Array(count).fill(message)
  }}]}]});
}
function setup(path=':memory:'){
  const db=new DatabaseSync(path);
  db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
  let calls=0;
  const binding={
    prepare(sql){ calls++; return {bind: (...params)=>({run: async ()=>{
      const result = db.prepare(sql).run(...params);
      return {success:true,meta:{changes:Number(result.changes)}};
    },first:async()=>db.prepare(sql).get(...params)??null})}; }
  };
  return {
    get calls(){return calls;}, rows:()=>db.prepare('SELECT * FROM wa_test_receipts').all(), close:()=>db.close(),
    env:{WEBHOOK_VERIFY_TOKEN:verify,APP_SECRET:secret,TRIAL_TESTER:exactTester,
      RECEIVE_ONLY_ARMED:'true',TRIAL_ID:'bfc2d770-7295-4d84-af35-239693872bd2',
      TRIAL_OPEN_MS:String(opens),TRIAL_CLOSE_MS:String(close),WA_TEST_RECEIPTS:binding}
  };
}
function get(token=verify, path=base, extra=''){
  return new Request(path+'?hub.mode=subscribe&hub.challenge=951&hub.verify_token='+token+extra);
}
function post({body=fixture(), key=secret, url=base, headers={}, method='POST'}={}){
  const signed=createHmac('sha256',key).update(body).digest('hex');
  return new Request(url,{method,headers:{
    'content-type':'application/json','x-hub-signature-256':'sha256='+signed,...headers
  },body});
}
const run=(req,s=setup(),time=when)=>createReceiver(()=>time)(req,s.env);
const result=async response=>[response.status,await response.text()];
globalThis.fetch=async ()=>{throw new Error('the test must never contact any transport');};

test('legacy challenge with valid token, no receipt side effect', async ()=>{
  const s=setup(); assert.deepEqual(await result(await run(get(),s)),[200,'951']); assert.equal(s.calls,0);
});
test('wrong token or duplicate fields refused', async ()=>{
  assert.equal((await run(get('wrong'))).status,403);
  assert.equal((await run(get(verify,base,'&hub.mode=subscribe'))).status,403);
});
test('wrong domain, scheme and path cannot accept GET or POST', async ()=>{
  for(const url of [base.replace('https:','http:'),base.replace('ajay1980','wrong'),base.replace('/whatsapp-test-webhook','/')]){
    assert.equal((await run(get(verify,url))).status,404);
    assert.equal((await run(post({url}))).status,404);
  }
});
test('no D1 binding, secret, arm, test recipient, or sane window never accepts POST', async ()=>{
  for(const partial of [{WA_TEST_RECEIPTS:undefined},{APP_SECRET:undefined},{RECEIVE_ONLY_ARMED:'false'},
    {TRIAL_TESTER:undefined},{TRIAL_CLOSE_MS:String(opens+301000)},{TRIAL_ID:'same-every-time'}]){
    const s=setup(); Object.assign(s.env,partial); assert.equal((await run(post(),s)).status,503); assert.equal(s.calls,0);
  }
});
test('invalid or missing signature is refused before writes', async ()=>{
  const s=setup();
  assert.deepEqual(await result(await run(post({key:'not-the-right-fixture'}),s)),[401,'SIGNATURE_INVALID']);
  assert.deepEqual(await result(await run(post({headers:{'x-hub-signature-256':''}}),s)),[401,'SIGNATURE_REQUIRED']);
  assert.equal(s.calls,0);
});
test('smuggled query, non-JSON, and oversized chunked body refused', async ()=>{
  const s=setup();
  assert.equal((await run(post({url:base+'?anything=1'}),s)).status,404);
  assert.equal((await run(post({headers:{'content-type':'text/plain'}}),s)).status,415);
  assert.equal((await run(post({body:'a'.repeat(17*1024)}),s)).status,413);
  assert.equal(s.calls,0);
});
test('duplicate JSON keys rejected even when authentically signed', async ()=>{
  const s=setup(); const body=fixture().replace('"object":','"object":"other","object":');
  assert.deepEqual(await result(await run(post({body}),s)),[400,'INVALID_EVENT']); assert.equal(s.calls,0);
});
test('valid signature never overrides exact account, number, tester, text, clock and single-event checks', async ()=>{
  const s=setup();
  for(const bad of [{account:'1952978678749514'},{phone:'1429344733602639'},{from:'15550001112'},
    {text:'Hello'},{count:2},{sent:String(when/1000+1)},{sent:String(opens/1000-1)}]){
    assert.deepEqual(await result(await run(post({body:fixture(bad)}),s)),[200,'IGNORED']);
  }
  assert.equal((await run(post(),s,close)).status,503);
  assert.equal((await run(post(),s,opens-1)).status,503);
  assert.equal(s.calls,0);
});
test('3 matching concurrent events store exactly one SQLite row and send nothing',async ()=>{
  const s=setup();
  const got=await Promise.all(Array.from({length:3},async()=>result(await run(post(),s))));
  assert.equal(got.filter(x=>x[1]==='RECORDED_NO_REPLY').length,1);
  assert.equal(got.filter(x=>x[1]==='ALREADY_RECORDED_NO_REPLY').length,2);
  const [row]=s.rows(); assert.equal(s.rows().length,1); assert.equal(row.received_ms,when);
  assert.match(row.event_digest,/^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(row).includes(exactTester),false);
  assert.equal(JSON.stringify(row).includes('wamid.'),false);
});
test('uncertain or failing database receipt never claims success',async ()=>{
  for(const outcome of [ {success:true,meta:{changes:2}}, {success:false}, null ]){
    const s=setup(); s.env.WA_TEST_RECEIPTS={prepare:()=>({bind:()=>({run:async()=>outcome})})};
    assert.deepEqual(await result(await run(post(),s)),[503,'RECEIPT_UNCONFIRMED']);
  }
});

test('a different signed event cannot be mistaken for a retry of the recorded event',async ()=>{
  const s=setup();
  assert.deepEqual(await result(await run(post(),s)),[200,'RECORDED_NO_REPLY']);
  const before=s.rows();
  assert.deepEqual(await result(await run(post({body:fixture({id:'wamid.different-event'})}),s)),
    [200,'IGNORED_TRIAL_ALREADY_USED_NO_REPLY']);
  assert.deepEqual(s.rows(),before);
  assert.deepEqual(await result(await run(post(),s)),[200,'ALREADY_RECORDED_NO_REPLY']);
});

test('concurrent distinct events yield one receipt and accurately identify the unused event',async ()=>{
  const s=setup(), ids=['wamid.first-event','wamid.second-event'];
  const results=await Promise.all(ids.map(id=>run(post({body:fixture({id})}),s).then(result)));
  assert.equal(results.filter(r=>r[1]==='RECORDED_NO_REPLY').length,1);
  assert.equal(results.filter(r=>r[1]==='IGNORED_TRIAL_ALREADY_USED_NO_REPLY').length,1);
  assert.equal(s.rows().length,1);
  for(let index=0;index<ids.length;index++){
    const response=await result(await run(post({body:fixture({id:ids[index]})}),s));
    assert.deepEqual(response,[200,results[index][1]==='RECORDED_NO_REPLY'
      ?'ALREADY_RECORDED_NO_REPLY':'IGNORED_TRIAL_ALREADY_USED_NO_REPLY']);
  }
});

test('write followed by missing readback is unconfirmed; retry reconciles the exact stored event',async ()=>{
  const s=setup(), real=s.env.WA_TEST_RECEIPTS;
  s.env.WA_TEST_RECEIPTS={prepare(sql){
    if(sql.startsWith('SELECT'))return {bind:()=>({first:async()=>null})};
    return real.prepare(sql);
  }};
  assert.deepEqual(await result(await run(post(),s)),[503,'RECEIPT_UNCONFIRMED']);
  assert.equal(s.rows().length,1);
  s.env.WA_TEST_RECEIPTS=real;
  assert.deepEqual(await result(await run(post(),s)),[200,'ALREADY_RECORDED_NO_REPLY']);
  assert.equal(s.rows().length,1);
});

test('readback failures and malformed stored evidence never assert a receipt',async ()=>{
  for(const change of [null,{trial_id:'another-trial'},{event_digest:'invalid'},
    {received_ms:opens-1},{received_ms:close},{received_ms:when+1},{received_ms:String(when)}]){
    const s=setup(); await run(post(),s);
    const [row]=s.rows(), real=s.env.WA_TEST_RECEIPTS;
    s.env.WA_TEST_RECEIPTS={prepare(sql){
      if(sql.startsWith('SELECT'))return {bind:()=>({first:async()=>change===null?null:{...row,...change}})};
      return real.prepare(sql);
    }};
    assert.deepEqual(await result(await run(post(),s)),[503,'RECEIPT_UNCONFIRMED']);
  }
  const s=setup(), real=s.env.WA_TEST_RECEIPTS;
  s.env.WA_TEST_RECEIPTS={prepare(sql){
    if(sql.startsWith('SELECT'))return {bind:()=>({first:async()=>{throw Error('database unavailable');}})};
    return real.prepare(sql);
  }};
  assert.deepEqual(await result(await run(post(),s)),[503,'RECEIPT_UNCONFIRMED']);
});

test('claimed fresh writes require exact event and receipt timestamp readback',async ()=>{
  for(const mutate of [row=>({...row,event_digest:'0'.repeat(64)}),row=>({...row,received_ms:when-1})]){
    const s=setup(), real=s.env.WA_TEST_RECEIPTS;
    s.env.WA_TEST_RECEIPTS={prepare(sql){
      if(sql.startsWith('SELECT'))return {bind:(...params)=>({first:async()=>mutate(await real.prepare(sql).bind(...params).first())})};
      return real.prepare(sql);
    }};
    assert.deepEqual(await result(await run(post(),s)),[503,'RECEIPT_UNCONFIRMED']);
  }
});

test('receipt and replay identity survive closing and reopening the local database',async ()=>{
  const dir=mkdtempSync(join(tmpdir(),'runvara-whatsapp-')), path=join(dir,'receipts.sqlite');
  let s;
  try{
    s=setup(path); assert.deepEqual(await result(await run(post(),s)),[200,'RECORDED_NO_REPLY']);
    const rows=s.rows(); s.close(); s=setup(path);
    assert.deepEqual(await result(await run(post(),s)),[200,'ALREADY_RECORDED_NO_REPLY']);
    assert.deepEqual(await result(await run(post({body:fixture({id:'wamid.new-after-reopen'})}),s)),
      [200,'IGNORED_TRIAL_ALREADY_USED_NO_REPLY']);
    assert.deepEqual(s.rows(),rows);
  }finally{s?.close();rmSync(dir,{recursive:true,force:true});}
});

test('distinct armed trial identities have independent receipts without retaining customer data',async ()=>{
  const s=setup(); await run(post(),s);
  s.env.TRIAL_ID='bfc2d770-7295-4d84-af35-239693872bd3';
  assert.deepEqual(await result(await run(post(),s)),[200,'RECORDED_NO_REPLY']);
  assert.equal(s.rows().length,2);
  assert.notEqual(s.rows()[0].event_digest,s.rows()[1].event_digest);
  for(const row of s.rows())assert.deepEqual(Object.keys(row).sort(),['event_digest','received_ms','trial_id']);
});
