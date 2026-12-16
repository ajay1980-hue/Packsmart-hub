import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildSupportReply, classifySupportIntent } from '../lib/customer-support.mjs';

const email = 'buyer@example.test';
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const order = { provider:'shopify', name:'#1001', customerEmailHash:hash(email), financialStatus:'PAID' };
const input = { message:'Where is my order?', orderNumber:'#1001', email };

for (const [value, expected] of [
  ['UNFULFILLED','marked unfulfilled in Shopify'], ['unfulfilled','marked unfulfilled in Shopify'],
  ['UNSHIPPED','not yet dispatched'],
  ['PARTIAL','marked partially fulfilled in Shopify'], ['PARTIALLY_FULFILLED','marked partially fulfilled in Shopify'],
  ['partially fulfilled','marked partially fulfilled in Shopify'], ['partially-fulfilled','marked partially fulfilled in Shopify'],
  ['PARTIALLY_SHIPPED','partially dispatched'], ['PARTIALLY_DISPATCHED','partially dispatched'],
  ['FULFILLED','marked fulfilled in Shopify'], [' fulfilled ','marked fulfilled in Shopify'], ['SHIPPED','dispatched'],
  ['IN_TRANSIT','dispatched'], ['in transit','dispatched'], ['DELIVERED','delivered'],
  ['CANCELLED','cancelled'], ['CANCELED','cancelled'],
  ['UNKNOWN','not yet confirmed'], ['NOT_DELIVERED','not yet confirmed'],
  ['UNRECOGNIZED_FULFILLED_STATUS','not yet confirmed'], ['AWAITING_SHIPPED','not yet confirmed'],
  ['<unknown>','not yet confirmed']
]) test(`customer support maps exact fulfillment status ${JSON.stringify(value)}`, () => {
  const state = { orders:[{ ...order, fulfillmentStatus:value }] };
  const before = structuredClone(state);
  const response = buildSupportReply(state,input);
  assert.equal(response.matchedOrder,true);
  assert.ok(response.reply.includes(`**${expected}**`),response.reply);
  if (expected.endsWith('in Shopify')) {
    assert.match(response.reply,/Carrier collection is unconfirmed in this record\./);
    assert.doesNotMatch(response.reply,/dispatched|on its way/i);
  }
  assert.deepEqual(state,before);
});

test('customer support retains alternate saved status fields and safe missing-status fallback', () => {
  for (const field of ['fulfilmentStatus','displayFulfillmentStatus']) {
    assert.match(buildSupportReply({orders:[{...order,[field]:'PARTIALLY_FULFILLED'}]},input).reply,/\*\*marked partially fulfilled in Shopify\*\*/);
  }
  assert.match(buildSupportReply({orders:[order]},input).reply,/\*\*not yet confirmed\*\*/);
  assert.match(buildSupportReply({orders:[{...order,financialStatus:'UNPAID'}]},input).reply,/\*\*not yet confirmed\*\*/);
});

test('customer support requires both order reference and matching email on a Shopify order', () => {
  const state = { orders:[{...order,fulfillmentStatus:'FULFILLED'}] };
  for (const changed of [{email:'other@example.test'},{orderNumber:'#1002'},{email:''},{orderNumber:''}]) {
    assert.notEqual(buildSupportReply(state,{...input,...changed}).matchedOrder,true);
  }
  assert.notEqual(buildSupportReply({orders:[{...order,provider:'ebay'}]},input).matchedOrder,true);
  assert.equal(buildSupportReply(state,{...input,email:' BUYER@EXAMPLE.TEST '}).matchedOrder,true);
});

test('customer support routes common requests safely',()=>{
  assert.equal(classifySupportIntent('Where is my order?'),'order_status');
  for(const message of ['Hello, where’s my order?', 'Track order', 'Can you track my original order please?', 'When will our order arrive?', 'What is the status of my order?']){
    assert.equal(classifySupportIntent(message),'order_status',message);
  }
  assert.equal(classifySupportIntent('When will replacement rolls be back in stock?'),'stock');
  assert.equal(classifySupportIntent('Where is my refund for the replacement?'),'returns');
  assert.equal(classifySupportIntent('My replacement was damaged in delivery'),'escalate');
  assert.equal(classifySupportIntent('Can I get a VAT invoice?'),'business');
  assert.equal(classifySupportIntent('Please change my delivery address'),'escalate');
});
