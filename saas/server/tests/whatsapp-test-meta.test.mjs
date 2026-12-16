import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import test from 'node:test';
import {checkWhatsAppTestAccess, createWhatsAppTestGateway} from '../lib/whatsapp-test-meta.mjs';

const now = Date.parse('2026-12-04T18:00:00Z');
const binding = {trialId:'12341234-1234-4234-8234-123412341234',accountId:'123456789',phoneNumberId:'987654321',
  tester:'447700900001',opensAt:now-1000,expiresAt:now+100000};
const graphVersion = 'v25.0';
const accessToken = 'test-only-graph-token-not-a-real-secret';
const verifyToken = 'test-only-webhook-verification-token';
const appSecret = 'test-only-webhook-app-secret';
const callback = 'https://test.example/whatsapp-test-webhook';

function fixture({live = false, missing = false} = {}) {
  const modes = [];
  const sent = [];
  const claimed = new Set();
  const options = {binding,graphVersion,accessToken,verifyToken,appSecret,now:() => now,
    claim:async key=>{if(claimed.has(key))return false;claimed.add(key);return true;},
    request:async (url,{method,headers,redirect,body})=>{
      assert.equal(url.origin,'https://graph.facebook.com');
      assert.equal(headers.Authorization,'Bearer ' + accessToken);
      assert.equal(redirect,'error');
      if (method==='GET') {
        assert.equal(url.pathname,'/v25.0/123456789/phone_numbers');
        const [filter] = JSON.parse(url.searchParams.get('filtering'));
        assert.equal(filter.field,'account_mode');
        assert.equal(filter.operator,'EQUAL');
        modes.push(filter.value);
        return Response.json({data:(filter.value==='LIVE'?live:!missing)?[{id:binding.phoneNumberId}]:[]});
      }
      assert.equal(method,'POST');
      assert.equal(url.pathname,'/v25.0/987654321/messages');
      sent.push(JSON.parse(body));
      return Response.json({messaging_product:'whatsapp',contacts:[{wa_id:binding.tester}],messages:[{id:'wamid.test-reply'}]});
    }
  };
  return {options,modes,sent};
}

test('Meta test access refuses a live number, an unknown number and a filter returning both modes',async()=>{
  for (const config of [{live:true,missing:true},{missing:true},{live:true}]) {
    const f=fixture(config);
    assert.deepEqual(await checkWhatsAppTestAccess(f.options),{status:'sandbox_number_unconfirmed'});
    await assert.rejects(createWhatsAppTestGateway(f.options),/sandbox verification failed/);
    assert.deepEqual(f.sent,[]);
  }
  const f=fixture();
  assert.deepEqual(await checkWhatsAppTestAccess(f.options),{status:'sandbox_number_verified'});
  assert.deepEqual(f.modes.sort(),['LIVE','SANDBOX']);
  assert.deepEqual(f.sent,[]);
});

test('isolated gateway verifies the callback and replies exactly once to the verified sandbox tester',async()=>{
  const f=fixture();
  const handle = await createWhatsAppTestGateway(f.options);
  const verification = token=>new Request(callback+'?'+new URLSearchParams({
    'hub.mode':'subscribe','hub.verify_token':token,'hub.challenge':'78561'
  }));
  assert.equal((await handle(verification('incorrect-verification-token-000'))).status,403);
  assert.equal(await (await handle(verification(verifyToken))).text(),'78561');

  const body = JSON.stringify({object:'whatsapp_business_account',entry:[{id:binding.accountId,changes:[{field:'messages',
    value:{messaging_product:'whatsapp',metadata:{phone_number_id:binding.phoneNumberId},messages:[{
      id:'wamid.test-message',from:binding.tester,timestamp:String(now/1000),type:'text',text:{body:'Runvara test'}
    }]}}]}]});
  const sign = value=>'sha256='+createHmac('sha256',appSecret).update(value).digest('hex');
  const incoming = (value,signature)=>new Request(callback,{method:'POST',headers:{'x-hub-signature-256':signature},body:value});
  assert.equal((await handle(incoming(body,'sha256='+'0'.repeat(64)))).status,401);
  assert.equal((await handle(incoming('x'.repeat(16385),sign(body)))).status,413);
  const outcomes = await Promise.all([handle(incoming(body,sign(body))),handle(incoming(body,sign(body)))]);
  assert.deepEqual((await Promise.all(outcomes.map(row=>row.json()))).map(row=>row.code).sort(),['ALREADY_CLAIMED','REPLIED']);
  assert.deepEqual(f.sent,[{messaging_product:'whatsapp',recipient_type:'individual',to:binding.tester,type:'text',
    text:{body:'Runvara WhatsApp test reply.',preview_url:false}}]);
});
