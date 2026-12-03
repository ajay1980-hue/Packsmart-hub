import { createHash } from 'node:crypto';
import { metaStrictJson } from './meta-publication-bounded.mjs';
import { parcel2GoQuoteResponse } from './parcel2go-quote-schema.mjs';

const SANDBOX = 'https://sandbox.parcel2go.com';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const ORDER_ID = /^[1-9][0-9]{0,14}$/;
const REFERENCE_HASH = /^[A-Za-z0-9+/=]{16,256}$/;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const only = array => Array.isArray(array) && array.length === 1 ? array[0] : null;
const fail = () => { throw new Error('Sandbox label rehearsal evidence is invalid.'); };

export function prepareSandboxLabelRehearsal({requestId, orderId, serviceCode, quoteBytes, now}) {
  if (typeof requestId !== 'string' || !UUID.test(requestId) || typeof orderId !== 'string'
    || !/^synthetic-[a-z0-9-]{1,50}$/.test(orderId) || !Number.isSafeInteger(now)) fail();
  const quote = parcel2GoQuoteResponse(quoteBytes,{observedAt:new Date(now).toISOString(),requestId});
  const selected = quote.quotes.find(row => row.serviceCode === serviceCode);
  if (!selected || selected.totalDecimal === '0.00') fail();
  return Object.freeze({requestId, orderId, serviceCode, amount:selected.totalDecimal, currency:'GBP', preparedAt:now, expiresAt:now+300000,
    mode:'synthetic-sandbox-label/v1'});
}

function parseResponse(bytes, limit = 262144) {
  if (!Buffer.isBuffer(bytes) || bytes.length > limit) fail();
  metaStrictJson(bytes);
  return JSON.parse(bytes.toString('utf8'), (key, value, context) => {
    if (['TotalPrice','TotalVat','TotalPriceExVat'].includes(key)
      && (typeof value !== 'number' || !/^(0|[1-9]\d{0,5})(\.\d{1,2})?$/.test(context?.source ?? ''))) fail();
    return value;
  });
}

function totalsMatch(row, amount) {
  return Number.isFinite(row.TotalPrice) && Number.isFinite(row.TotalPriceExVat) && Number.isFinite(row.TotalVat)
    && row.TotalPrice.toFixed(2) === amount
    && Math.round(row.TotalPriceExVat*100) + Math.round(row.TotalVat*100) === Math.round(row.TotalPrice*100);
}

export function sandboxLabelPaymentVerified(bytes, receipt, started, now) {
  const readback = parseResponse(bytes);
  const paidLine = only(readback?.Items);
  const paidTime = Date.parse(readback?.PaidDate);
  return String(readback?.OrderId) === receipt.providerOrderId && String(paidLine?.Id) === receipt.providerOrderLineId
    && paidLine?.Reference === receipt.orderId && paidLine?.Service === receipt.serviceCode
    && Number.isFinite(paidTime) && paidTime >= Math.floor(started/1000)*1000 && paidTime <= now
    && totalsMatch(readback,receipt.amount) && (readback.AdditionalCharges ?? 0) === 0;
}

function address(contact, postcode) {
  return {ContactName:contact,Email:'parcel-test@example.test',Phone:'07700900001',Property:'1',
    Street:'Synthetic Test Street',Town:'Synthetic Town',Postcode:postcode,CountryIsoCode:'GBR'};
}

function syntheticOrder(order, time) {
  return {Items:[{Id:order.requestId,Reference:order.orderId,Service:order.serviceCode,OriginCountry:'GBR',
    CollectionDate:new Date(time+86400000).toISOString(),VatStatus:'NotRegistered',RecipientVatStatus:'NotRegistered',
    CollectionAddress:address('Test Sender','SW1A 1AA'),Parcels:[{Id:order.requestId,Weight:0.25,Length:20,Width:10,Height:5,
      EstimatedValue:12.30,DeliveryAddress:address('Test Receiver','M1 1AE'),ContentsSummary:'Synthetic packaging sample'}]}],
    CustomerDetails:{Email:'parcel-test@example.test',Forename:'Test',Surname:'Sender'}};
}

export function sandboxLabelApprovalKey(plan) {return digest(plan);}

export function sandboxLabelQuote(serviceCode) {
  return {
    Service:serviceCode,
    CollectionAddress:{Country:'GBR',Postcode:'SW1A 1AA',VatStatus:'NotRegistered'},
    DeliveryAddress:{Country:'GBR',Postcode:'M1 1AE',VatStatus:'NotRegistered'},
    Parcels:[{Weight:0.25,Length:20,Width:10,Height:5,Value:12.30}]
  };
}

// Unmounted rehearsal. The runner supplies request and storage adapters.
// Provider response links, label data and payment hashes never reach the result.
export async function runSandboxLabelRehearsal({plan, approval, claim, request, recordOrder, recordTracking, now = Date.now}) {
  const started = now();
  if (plan?.mode !== 'synthetic-sandbox-label/v1' || typeof plan.requestId !== 'string' || !UUID.test(plan.requestId)
    || typeof plan.orderId !== 'string' || !/^synthetic-[a-z0-9-]{1,50}$/.test(plan.orderId) || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(plan.serviceCode)
    || typeof plan.amount !== 'string' || !/^\d{1,6}\.\d{2}$/.test(plan.amount) || plan.amount === '0.00' || plan.currency !== 'GBP'
    || !Number.isSafeInteger(started) || !Number.isSafeInteger(plan.preparedAt) || started < plan.preparedAt
    || plan.expiresAt !== plan.preparedAt + 300000 || plan.expiresAt <= started
    || approval?.status !== 'approved' || approval.operation !== 'sandbox-label-rehearsal'
    || approval.planKey !== sandboxLabelApprovalKey(plan)) return {status:'refused'};

  let admitted;
  try { admitted = await claim(digest(['parcel2go-sandbox-label/v1', plan.orderId])); }
  catch {return {status:'unconfirmed',stage:'claim'};}
  if (admitted !== true) return {status:'already_claimed'};

  let stage = 'create_order';
  const check = () => {
    const time = now();
    if (!Number.isSafeInteger(time) || time < started || time >= plan.expiresAt) fail();
  };
  const call = async (method, path, {query, body, limit, raw = false} = {}) => {
    check();
    const url = new URL('/api' + path,SANDBOX);
    url.search = new URLSearchParams(query ?? {}).toString();
    const bytes = await request({method,url:url.href,body});
    check();
    return raw ? bytes : parseResponse(bytes,limit);
  };

  try {
    const order = await call('POST','/orders',{body:syntheticOrder(plan,plan.preparedAt)});
    const line = only(order?.OrderlineIdMap);
    if (typeof order?.OrderId !== 'string' || !ORDER_ID.test(order.OrderId)
      || typeof order.Hash !== 'string' || !REFERENCE_HASH.test(order.Hash)
      || line?.ItemId !== plan.requestId || typeof line.OrderLineId !== 'string' || !ORDER_ID.test(line.OrderLineId)
      || typeof line.Hash !== 'string' || !REFERENCE_HASH.test(line.Hash)
      || !totalsMatch(order,plan.amount)) fail();

    stage = 'record_order';
    const receipt = Object.freeze({
      orderId:plan.orderId, providerOrderId:order.OrderId, providerOrderLineId:line.OrderLineId,
      orderHash:order.Hash, lineHash:line.Hash, amount:plan.amount, serviceCode:plan.serviceCode,
      started, approvalKey:approval.planKey
    });
    if (await recordOrder(receipt) !== true) fail();

    stage = 'pay';
    const paid = await call('POST','/orders/'+order.OrderId+'/paywithprepay',{query:{hash:order.Hash}});
    if (!Array.isArray(paid?.Links)) fail();

    stage = 'verify_payment';
    const readback = await call('GET','/orders',{query:{orderId:order.OrderId,hash:order.Hash},raw:true});
    if (!sandboxLabelPaymentVerified(readback,receipt,started,now())) fail();

    stage = 'label';
    const label = await call('GET','/labels/'+line.OrderLineId,{limit:1048576,query:{
      referenceType:'OrderLineId',detailLevel:'Labels',labelMedia:'A4',labelFormat:'PDF',hash:line.Hash}});
    const pdf = only(label?.Base64EncodedLabels);
    if (label?.SuccessfulLabels !== 1 || label?.FailedLabels !== 0 || typeof pdf !== 'string') fail();
    const labelBytes = Buffer.from(pdf,'base64');
    if (labelBytes.toString('base64') !== pdf || !labelBytes.subarray(0,5).equals(Buffer.from('%PDF-'))) fail();

    stage = 'tracking';
    const tracking = await call('GET','/tracking/'+line.OrderLineId,{query:{postcode:'M1 1AE'}});
    if (tracking?.IsInError !== false || !Array.isArray(tracking.Results) || tracking.Results.length > 50) fail();
    const numbers = new Set(tracking.Results.map(event => event?.ParcelNumber));
    if (numbers.size !== 1) fail();
    const [trackingNumber] = numbers;
    if (typeof trackingNumber !== 'string' || !/^[A-Za-z0-9-]{4,80}$/.test(trackingNumber)) fail();

    stage = 'record_tracking';
    check();
    const trackingReceipt = Object.freeze({orderId:plan.orderId,providerOrderId:order.OrderId,providerOrderLineId:line.OrderLineId,trackingNumber});
    if (await recordTracking(trackingReceipt) !== true) fail();
    return {status:'completed',receipt:trackingReceipt};
  } catch {
    // A transmitted write may have succeeded. Retain the claim and reconcile.
    return {status:'unconfirmed',stage};
  }
}
