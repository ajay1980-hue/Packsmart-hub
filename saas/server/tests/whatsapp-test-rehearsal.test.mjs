import { createServer } from 'node:http';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdir, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createWhatsAppTestReceiver } from '../lib/whatsapp-test-rehearsal.mjs';

const appSecret = 'synthetic-app-secret-for-rehearsal-only';
const bodyFor = (binding, at, change = () => {}) => {
  const event = {object:'whatsapp_business_account', entry:[{id:binding.accountId, changes:[{
    field:'messages', value:{messaging_product:'whatsapp', metadata:{phone_number_id:binding.phoneNumberId},
      messages:[{id:'wamid.SYNTHETIC', from:binding.tester, timestamp:String(Math.floor(at / 1000)),
        type:'text', text:{body:'Runvara test'}}]}
  }]}]};
  change(event, event.entry[0].changes[0].value);
  return Buffer.from(JSON.stringify(event));
};
const sign = body => 'sha256=' + createHmac('sha256', appSecret).update(body).digest('hex');

async function fixture(t) {
  const path = join(tmpdir(), 'runvara-whatsapp-' + randomUUID());
  await mkdir(path);
  t.after(() => rm(path, {recursive:true, force:true}));
  const at = Date.parse('2026-12-01T17:00:10Z');
  const binding = {trialId:randomUUID(), accountId:'111111111', phoneNumberId:'222222222', tester:'447700900001',
    opensAt:at - 10000, expiresAt:at + 90000};
  const claim = async key => {
    try {
      const file = await open(join(path,key),'wx');
      await file.close();
      return true;
    } catch (error) {
      if (error.code === 'EEXIST') return false;
      throw error;
    }
  };
  const replies = [];
  const setup = overrides => createWhatsAppTestReceiver({binding, appSecret, claim, now:() => at,
    send:async reply => { replies.push(reply); }, ...overrides});
  return {binding,at,replies,setup,body:bodyFor(binding,at)};
}

test('loopback HTTP delivers one test reply under concurrent delivery and receiver recreation', async t => {
  const f = await fixture(t);
  let receive = f.setup();
  const server = createServer(async (req,res) => {
    const body = Buffer.concat(await Array.fromAsync(req));
    const {status,code} = await receive({body,signature:req.headers['x-hub-signature-256']});
    res.writeHead(status, {'Content-Type':'application/json'}).end(JSON.stringify({code}));
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const post = async body => {
    const res = await fetch('http://127.0.0.1:' + server.address().port, {method:'POST',
      headers:{'X-Hub-Signature-256':sign(body)},body});
    assert.equal(res.status,200);
    return (await res.json()).code;
  };
  const codes = await Promise.all([post(f.body),post(f.body),post(f.body)]);
  assert.equal(codes.filter(code => code === 'REPLIED').length,1);
  assert.equal(codes.filter(code => code === 'ALREADY_CLAIMED').length,2);
  receive = f.setup();
  const second = bodyFor(f.binding,f.at,(_,value) => { value.messages[0].id = 'wamid.ANOTHER'; });
  assert.equal(await post(second),'ALREADY_CLAIMED');
  assert.deepEqual(f.replies,[{phoneNumberId:f.binding.phoneNumberId,to:f.binding.tester,text:'Runvara WhatsApp test reply.'}]);
});

test('unsigned, tampered, malformed and out-of-scope events cannot spend the trial', async t => {
  const f = await fixture(t);
  const receiver = f.setup();
  assert.equal((await receiver({body:f.body})).status,401);
  assert.equal((await receiver({body:Buffer.from('{}'),signature:sign(f.body)})).status,401);
  assert.equal((await receiver({body:Buffer.alloc(16385),signature:sign(f.body)})).status,413);
  const duplicate = Buffer.from('{"object":"a","object":"b"}');
  assert.equal((await receiver({body:duplicate,signature:sign(duplicate)})).status,400);
  for (const body of [
    bodyFor(f.binding,f.at,event => { event.entry[0].id = '333333333'; }),
    bodyFor(f.binding,f.at,(_,value) => { value.metadata.phone_number_id = '333333333'; }),
    bodyFor(f.binding,f.at,(_,value) => { value.messages[0].from = '447700900002'; }),
    bodyFor(f.binding,f.at,(_,value) => { value.messages[0].text.body = 'A customer message'; }),
    bodyFor(f.binding,f.at,(_,value) => { delete value.messages; value.statuses = [{status:'delivered'}]; }),
    bodyFor(f.binding,f.at-60000),
  ]) assert.equal((await receiver({body,signature:sign(body)})).code,'IGNORED');
  assert.equal((await f.setup({now:() => f.binding.expiresAt})({body:f.body,signature:sign(f.body)})).code,'IGNORED');
  assert.equal((await receiver({body:f.body,signature:sign(f.body)})).code,'REPLIED');
  assert.equal(f.replies.length,1);
});

test('uncertain send consumes the claim and cannot send again', async t => {
  const f = await fixture(t);
  let sends = 0;
  const receive = f.setup({send:async () => { sends++; throw new Error('Synthetic lost response'); }});
  assert.equal((await receive({body:f.body,signature:sign(f.body)})).code,'REPLY_UNCONFIRMED');
  assert.equal((await receive({body:f.body,signature:sign(f.body)})).code,'ALREADY_CLAIMED');
  assert.equal(sends,1);
});

test('claim failure and expiry during claim both keep the reply unsent', async t => {
  const f = await fixture(t);
  const unreadable = f.setup({claim:async () => { throw new Error('Synthetic lost claim response'); }});
  assert.equal((await unreadable({body:f.body,signature:sign(f.body)})).code,'CLAIM_UNCONFIRMED');
  let time = f.at;
  const expiring = f.setup({now:() => time,claim:async () => { time=f.binding.expiresAt; return true; }});
  assert.equal((await expiring({body:f.body,signature:sign(f.body)})).code,'WINDOW_CLOSED');
  assert.deepEqual(f.replies,[]);
});
