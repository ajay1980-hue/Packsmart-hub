import assert from 'node:assert/strict';
import {createDecipheriv, randomBytes} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import test from 'node:test';
import {
  checkParcel2GoSandboxPayment, checkParcel2GoSandboxPaymentAccess, runParcel2GoSandboxLabel
} from '../lib/parcel2go-sandbox-label-runner.mjs';
import {sandboxLabelApprovalKey} from '../lib/parcel2go-sandbox-label-rehearsal.mjs';

const orderHash = 'syntheticOrderHash1234=';
const lineHash = 'syntheticLineHash1234=';
const now = Date.parse('2026-12-03T16:00:00Z');
const amount = {TotalPrice:3.60,TotalPriceExVat:3,TotalVat:0.60};

async function fixture(t,{balance = 5, lostPayment = false, redirect = false, badScope = false} = {}) {
  const stateDirectory = await mkdtemp(join(tmpdir(),'p2g-native-sandbox-'));
  t.after(() => rm(stateDirectory,{recursive:true,force:true}));
  const calls = [];
  const requestImpl = (url,options,receive) => {
    assert.equal(url.origin,'https://sandbox.parcel2go.com');
    assert.equal(options.agent,false);
    assert.equal(options.rejectUnauthorized,true);
    const request = new EventEmitter();
    request.end = body => {
      const route = options.method + ' ' + url.pathname;
      calls.push(route);
      let result;
      if (route === 'POST /auth/connect/token') {
        const form = new URLSearchParams(body);
        assert.equal(form.get('client_id'),'sandbox-fixture-id');
        assert.equal(form.get('client_secret'),'sandbox-fixture-secret');
        const scope = form.get('scope');
        const access_token = scope === 'public-api' ? 'sandbox.quote.token' : 'sandbox.payment.token';
        result = {scope:badScope ? 'unsafe' : scope,token_type:'Bearer',access_token};
      } else if (route === 'POST /api/quotes') {
        assert.equal(options.headers.Authorization,'Bearer sandbox.quote.token');
        assert.equal(JSON.parse(body).DeliveryAddress.Postcode,'M1 1AE');
        result = {Quotes:[{Service:{Slug:'fixture-drop-off'},CurrencyCode:'GBP',...amount}]};
      } else {
        if (route !== 'GET /api/orders') assert.equal(options.headers.Authorization,'Bearer sandbox.payment.token');
        switch (route) {
          case 'GET /api/me/prepay/balance': result = {Balance:balance}; break;
          case 'POST /api/orders': {
            const [item] = JSON.parse(body).Items;
            result = {OrderId:'111',Hash:orderHash,OrderlineIdMap:[{ItemId:item.Id,OrderLineId:'222',Hash:lineHash}],...amount};
            break;
          }
          case 'POST /api/orders/111/paywithprepay':
            assert.equal(url.searchParams.get('hash'),orderHash);
            if (lostPayment) {queueMicrotask(() => request.emit('error',new Error('lost acknowledgement'))); return;}
            result = {Links:[]}; break;
          case 'GET /api/orders':
            result = {OrderId:111,Items:[{Id:222,Reference:'synthetic-runvara-packsmart-label-1',Service:'fixture-drop-off'}],
              PaidDate:new Date(now).toISOString(),...amount}; break;
          case 'GET /api/labels/222':
            result = {SuccessfulLabels:1,FailedLabels:0,Base64EncodedLabels:[Buffer.from('%PDF-1.4\n%%EOF').toString('base64')]}; break;
          case 'GET /api/tracking/222':
            result = {IsInError:false,Results:[{ParcelNumber:'SYNTHETIC-TRACKING-222'}]}; break;
          default: assert.fail('Unexpected route ' + route);
        }
      }
      const bytes = Buffer.from(JSON.stringify(result));
      const response = Readable.from([bytes],{objectMode:false});
      response.statusCode = redirect ? 302 : 200;
      response.headers = {'content-type':'application/json','content-length':String(bytes.length),location:'https://live.invalid'};
      queueMicrotask(() => receive(response));
    };
    return request;
  };
  const stateKey = randomBytes(32);
  const options = {
    credentials:{clientId:'sandbox-fixture-id',clientSecret:'sandbox-fixture-secret'},
    stateDirectory,stateKey,now:() => now,requestImpl
  };
  const run = overrides => runParcel2GoSandboxLabel({
    ...options,serviceCode:'fixture-drop-off',ceiling:'4.00',
    authorize:plan => ({status:'approved',operation:'sandbox-label-rehearsal',planKey:sandboxLabelApprovalKey(plan)}),
    ...overrides
  });
  async function readReceipt(suffix) {
    const name = 'synthetic-runvara-packsmart-label-1.' + suffix;
    const bytes = await readFile(join(stateDirectory,name));
    assert.equal(bytes.includes(Buffer.from(orderHash)),false);
    const decipher = createDecipheriv('aes-256-gcm',stateKey,bytes.subarray(0,12));
    decipher.setAAD(Buffer.from(name));
    decipher.setAuthTag(bytes.subarray(12,28));
    return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]));
  }
  return {
    run,calls,readReceipt,stateDirectory,
    check:() => checkParcel2GoSandboxPayment(options),
    checkAccess:overrides => checkParcel2GoSandboxPaymentAccess({...options,...overrides})
  };
}

test('payment access preflight uses only the token and balance endpoints',async t => {
  const f = await fixture(t);
  assert.deepEqual(await f.checkAccess(),{status:'payment_access_verified',hasPrePayCredit:true});
  assert.deepEqual(f.calls,['POST /auth/connect/token','GET /api/me/prepay/balance']);
  assert.deepEqual(await readdir(f.stateDirectory),[]);
});

test('payment access preflight stops when the provider scope is not verified',async t => {
  const f = await fixture(t,{badScope:true});
  assert.deepEqual(await f.checkAccess(),{status:'unconfirmed',stage:'payment_access'});
  assert.deepEqual(f.calls,['POST /auth/connect/token']);
});

test('access preflight accepts clipboard whitespace around the ID and leaves the secret exact',async t => {
  const f = await fixture(t);
  const clientId = ' sandbox-fixture-id\n';
  assert.deepEqual(await f.checkAccess({credentials:{clientId,clientSecret:'sandbox-fixture-secret'}}),
    {status:'payment_access_verified',hasPrePayCredit:true});
  const calls = [...f.calls];
  assert.deepEqual(await f.checkAccess({credentials:{clientId,clientSecret:'sandbox-fixture-secret '}}),
    {status:'unconfirmed',stage:'credential_configuration'});
  assert.deepEqual(await f.checkAccess({credentials:{clientId}}),{status:'unconfirmed',stage:'credential_configuration'});
  assert.deepEqual(f.calls,calls);
});

test('native boundary runs a synthetic sandbox lifecycle and persists exactly one encrypted booking and tracking receipt',async t => {
  const f = await fixture(t);
  const results = await Promise.all([f.run(), f.run()]);
  assert.deepEqual(results.map(row => row.status).sort(),['already_claimed','completed']);
  assert.equal(f.calls.filter(call => call === 'POST /api/orders').length,1);
  assert.equal(f.calls.filter(call => call.endsWith('/paywithprepay')).length,1);
  assert.equal(f.calls.filter(call => call === 'GET /api/tracking/222').length,1);
  assert.equal((await f.readReceipt('order')).orderHash,orderHash);
  assert.deepEqual(await f.readReceipt('tracking'),results.find(row => row.status === 'completed').receipt);
});

test('lost payment response keeps the booking and allows read-only reconciliation without payment replay',async t => {
  const f = await fixture(t,{lostPayment:true});
  assert.deepEqual(await f.run(),{status:'unconfirmed',stage:'pay'});
  assert.equal((await f.readReceipt('order')).providerOrderId,'111');
  assert.deepEqual(await f.run(),{status:'already_claimed'});
  assert.equal(f.calls.filter(call => call.endsWith('/paywithprepay')).length,1);
  assert.equal((await readdir(f.stateDirectory)).length,2);
  const before = f.calls.length;
  assert.deepEqual(await f.check(),{status:'payment_verified',providerOrderId:'111',amount:'3.60',currency:'GBP'});
  assert.deepEqual(f.calls.slice(before),['POST /auth/connect/token','GET /api/orders']);
});

for (const [name,fixtureOptions,runOptions,expected] of [
  ['rejects redirects',{redirect:true},{},{status:'unconfirmed',stage:'quote_access'}],
  ['rejects unexpected scopes',{badScope:true},{},{status:'unconfirmed',stage:'quote_access'}],
  ['denies an unapproved quote',{},{authorize:() => null},{status:'refused',stage:'approval'}],
  ['enforces the quote ceiling',{},{ceiling:'3.59'},{status:'refused',stage:'ceiling',amount:'3.60'}],
  ['checks the sandbox balance',{balance:3.59},{},{status:'refused',stage:'sandbox_balance'}]
]) test(name + ' before booking',async t => {
  const f = await fixture(t,fixtureOptions);
  assert.deepEqual(await f.run(runOptions),expected);
  assert.equal(f.calls.includes('POST /api/orders'),false);
  assert.deepEqual(await readdir(f.stateDirectory),[]);
  if (['approval','ceiling'].includes(expected.stage))
    assert.equal(f.calls.filter(call => call === 'POST /auth/connect/token').length,1);
});
