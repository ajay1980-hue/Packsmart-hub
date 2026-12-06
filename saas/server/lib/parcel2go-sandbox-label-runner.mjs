import {createCipheriv, createDecipheriv, randomBytes, randomUUID} from 'node:crypto';
import {lstat, open, readFile} from 'node:fs/promises';
import {request as httpsRequest} from 'node:https';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {metaBoundedBytes, metaStrictJson} from './meta-publication-bounded.mjs';
import {
  prepareSandboxLabelRehearsal, runSandboxLabelRehearsal, sandboxLabelApprovalKey, sandboxLabelPaymentVerified, sandboxLabelQuote
} from './parcel2go-sandbox-label-rehearsal.mjs';

const origin = 'https://sandbox.parcel2go.com';
const orderId = 'synthetic-runvara-packsmart-label-1';
const orderFilename = orderId + '.order';
const failure = () => new Error('Parcel2Go sandbox exchange could not be verified.');
const money = /^(?:0|[1-9]\d{0,5})\.\d{2}$/;
const routes = [
  ['POST', /^\/api\/orders$/],
  ['POST', /^\/api\/orders\/[1-9][0-9]{0,14}\/paywithprepay$/],
  ['GET', /^\/api\/orders$/],
  ['GET', /^\/api\/labels\/[1-9][0-9]{0,14}$/],
  ['GET', /^\/api\/tracking\/[1-9][0-9]{0,14}$/]
];

async function createState(directory, key) {
  const info = await lstat(directory);
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0
    || !Buffer.isBuffer(key) || key.length !== 32) throw failure();
  const save = async (name, value) => {
    let file;
    try {file = await open(join(directory, name), 'wx', 0o600);}
    catch (error) {if (error.code === 'EEXIST') return false; throw error;}
    try {
      if (value) {
        const nonce = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', key, nonce);
        cipher.setAAD(Buffer.from(name));
        const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
        await file.writeFile(Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]));
      }
      await file.sync();
    } finally {await file.close();}
    const parent = await open(directory, 'r');
    try {await parent.sync();} finally {await parent.close();}
    return true;
  };
  return {
    claim:key => save(key + '.claim'),
    recordOrder:receipt => save(orderFilename, receipt),
    recordTracking:receipt => save(orderId + '.tracking', receipt),
    async readOrder() {
      const bytes = await readFile(join(directory,orderFilename));
      const decipher = createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
      decipher.setAAD(Buffer.from(orderFilename));
      decipher.setAuthTag(bytes.subarray(12,28));
      return metaStrictJson(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]));
    }
  };
}

function sandboxTransport(requestImpl) {
  return async (method, url, {body, limit = 262144, token, form = false} = {}) => {
    if (url.origin !== origin || url.username || url.password || url.hash) throw failure();
    const payload = form ? body.toString() : body === undefined ? undefined : JSON.stringify(body);
    return metaBoundedBytes(signal => new Promise((resolve, reject) => {
      const request = requestImpl(url, {
        method, signal, agent:false, rejectUnauthorized:true, maxHeaderSize:8192,
        headers:{
          Accept:'application/json', 'Accept-Encoding':'identity',
          ...(token && {Authorization:'Bearer ' + token}),
          ...(payload !== undefined && {
            'Content-Type':form ? 'application/x-www-form-urlencoded' : 'application/json',
            'Content-Length':Buffer.byteLength(payload)
          })
        }
      }, response => {
        const headers = new Headers(response.headers);
        if (headers.get('content-encoding') === 'identity') headers.delete('content-encoding');
        resolve({status:response.statusCode,headers,body:Readable.toWeb(response)});
      });
      request.once('error', reject);
      request.end(payload);
    }),{maxBytes:limit,mediaType:'application/json'});
  };
}

function credentialsForSandbox(credentials) {
  const clientId = typeof credentials?.clientId === 'string' ? credentials.clientId.trim() : null;
  const clientSecret = credentials?.clientSecret;
  const valid = value => typeof value === 'string' && /^[^\x00-\x20\x7f]{8,4096}$/.test(value);
  if (!valid(clientId) || !valid(clientSecret)) throw failure();
  return {clientId,clientSecret};
}

async function sandboxToken(send, {clientId, clientSecret}, scope) {
  const body = new URLSearchParams({
    grant_type:'client_credentials',client_id:clientId,client_secret:clientSecret,scope
  });
  const response = metaStrictJson(await send('POST',new URL('/auth/connect/token',origin),{body,form:true,limit:16384}));
  const granted = typeof response?.scope === 'string' ? response.scope.split(' ').sort().join(' ') : '';
  if (String(response?.token_type).toLowerCase() !== 'bearer' || granted !== scope.split(' ').sort().join(' ')
    || typeof response.access_token !== 'string' || response.access_token.length < 8
    || response.access_token.length > 4096 || !/^[-A-Za-z0-9._~+/]+=*$/.test(response.access_token)) throw failure();
  return response.access_token;
}

async function sandboxBalance(send, token) {
  const response = metaStrictJson(await send('GET',new URL('/api/me/prepay/balance',origin),{token,limit:16384}));
  if (typeof response?.Balance !== 'number' || !Number.isFinite(response.Balance)) throw failure();
  return response.Balance;
}

// Preflight never calls a booking or payment endpoint.
export async function checkParcel2GoSandboxPaymentAccess({credentials,requestImpl = httpsRequest}) {
  let stage = 'credential_configuration';
  try {
    const configuredCredentials = credentialsForSandbox(credentials);
    const send = sandboxTransport(requestImpl);
    stage = 'payment_access';
    const token = await sandboxToken(send,configuredCredentials,'public-api payment');
    stage = 'sandbox_balance';
    return {status:'payment_access_verified',hasPrePayCredit:await sandboxBalance(send,token) > 0};
  } catch {
    return {status:'unconfirmed',stage};
  }
}

// Isolated runner. The caller supplies sandbox credentials and an exact approval
// after viewing the real sandbox quote. No application or Shopify mount.
export async function runParcel2GoSandboxLabel({
  credentials, stateDirectory, stateKey, serviceCode, ceiling, authorize, requestImpl = httpsRequest, now = Date.now
}) {
  let stage = 'preflight';
  try {
    if (typeof serviceCode !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(serviceCode)
      || typeof ceiling !== 'string' || !money.test(ceiling) || Number(ceiling) <= 0
      || typeof authorize !== 'function') throw failure();
    stage = 'credential_configuration';
    const configuredCredentials = credentialsForSandbox(credentials);
    stage = 'preflight';
    const state = await createState(stateDirectory, stateKey);
    const send = sandboxTransport(requestImpl);
    stage = 'quote_access';
    const quoteToken = await sandboxToken(send,configuredCredentials,'public-api');
    stage = 'quote';
    const quoteBytes = await send('POST',new URL('/api/quotes',origin),{body:sandboxLabelQuote(serviceCode),token:quoteToken});
    const plan = prepareSandboxLabelRehearsal({requestId:randomUUID(),orderId,serviceCode,quoteBytes,now:now()});
    if (Number(plan.amount) > Number(ceiling)) return {status:'refused',stage:'ceiling',amount:plan.amount};
    stage = 'approval';
    const approval = await authorize(plan);
    if (approval?.status !== 'approved' || approval.operation !== 'sandbox-label-rehearsal'
      || approval.planKey !== sandboxLabelApprovalKey(plan) || now() >= plan.expiresAt) return {status:'refused',stage};
    stage = 'payment_access';
    const token = await sandboxToken(send,configuredCredentials,'public-api payment');
    stage = 'sandbox_balance';
    if (await sandboxBalance(send,token) < Number(plan.amount)) return {status:'refused',stage};

    let phase = 0;
    const request = async ({method,url,body}) => {
      const endpoint = new URL(url);
      const route = routes[phase++];
      if (!route || method !== route[0] || !route[1].test(endpoint.pathname)) throw failure();
      return send(method,endpoint,{body,token,limit:phase === 4 ? 1048576 : 262144});
    };
    return await runSandboxLabelRehearsal({plan,approval,request,now,...state});
  } catch {
    return {status:'unconfirmed',stage};
  }
}

export async function checkParcel2GoSandboxPayment({credentials,stateDirectory,stateKey,requestImpl = httpsRequest,now = Date.now}) {
  let stage = 'credential_configuration';
  try {
    const configuredCredentials = credentialsForSandbox(credentials);
    stage = 'read_order_receipt';
    const state = await createState(stateDirectory,stateKey);
    const order = await state.readOrder();
    if (order.orderId !== orderId) throw failure();
    stage = 'read_payment';
    const send = sandboxTransport(requestImpl);
    const token = await sandboxToken(send,configuredCredentials,'public-api');
    const url = new URL('/api/orders',origin);
    url.search = new URLSearchParams({orderId:order.providerOrderId,hash:order.orderHash}).toString();
    const bytes = await send('GET',url,{token});
    if (!sandboxLabelPaymentVerified(bytes,order,order.started,now())) return {status:'unconfirmed',stage};
    return {status:'payment_verified',providerOrderId:order.providerOrderId,amount:order.amount,currency:'GBP'};
  } catch {
    return {status:'unconfirmed',stage};
  }
}
