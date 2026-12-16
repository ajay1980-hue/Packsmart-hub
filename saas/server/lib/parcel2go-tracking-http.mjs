// Finite, owner-composed transport only. Constructing it grants no permission.
// The mounted owner collector must durably reserve a request and supply fresh
// authority checks. No environment activation, retry, redirect or shared token.
import https from 'node:https';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { captureParcel2GoToken } from './parcel2go-quote-foundation.mjs';
import { metaStrictJson } from './meta-publication-bounded.mjs';

const LIVE = 'approved-live-tracking/v1';
const TEST = 'offline-wire-mock/v1';
const MAX_HEADERS = 8192;
const MAX_TOKEN = 16384;
const MAX_TRACKING = 262144;
const MAX_EXECUTION_MS = 15000;
const MAX_REQUEST_MS = 5000;
const MAX_RETRY_AFTER_MS = 365 * 86400000;
const productionCompletions = new WeakMap();
const testCompletions = new WeakMap();
const safeErrors = new WeakSet();
const optionKeys = ['mode', 'orderLineId', 'expiresAt', 'assertAuthorized', 'checkpoint', 'signal', 'now', 'monotonic'];

const failure = (code, extra = {}) => {
  const error = Object.assign(new Error('Parcel2Go tracking stopped; inspect the saved attempt before another read.'),
    { code: 'PARCEL2GO_TRACKING_' + code, status: 409, ...extra });
  safeErrors.add(error);
  return error;
};
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));

function dataObject(value, allowed, required = []) {
  if (!plain(value)) throw failure('INPUT_INVALID');
  const result = {};
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || !allowed.includes(key) || !descriptor?.enumerable
      || !Object.hasOwn(descriptor, 'value')) throw failure('INPUT_INVALID');
    result[key] = descriptor.value;
  }
  if (required.some(key => !Object.hasOwn(result, key))) throw failure('INPUT_INVALID');
  return result;
}

function canonicalTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) throw failure('CONFIG_INVALID');
  const at = Date.parse(value);
  if (!Number.isSafeInteger(at) || new Date(at).toISOString() !== value) throw failure('CONFIG_INVALID');
  return at;
}

function credentialsBody(value) {
  const credentials = dataObject(value, ['clientId', 'clientSecret'], ['clientId', 'clientSecret']);
  for (const secret of Object.values(credentials)) {
    if (typeof secret !== 'string' || !secret.isWellFormed() || !/^[^\x00-\x20\x7f]{8,4096}$/.test(secret)) throw failure('INPUT_INVALID');
  }
  const body = new URLSearchParams({
    grant_type: 'client_credentials', scope: 'public-api',
    client_id: credentials.clientId, client_secret: credentials.clientSecret
  }).toString();
  if (Buffer.byteLength(body) > 32768) throw failure('INPUT_INVALID');
  return { credentials, body };
}

function parseObject(bytes) {
  let parsed;
  try {
    parsed = metaStrictJson(bytes);
    if (!plain(parsed)) throw Error();
    // The shared parser checks JSON syntax, UTF-8, depth and duplicate keys.
    // JSON numbers such as 1e999 still need a finite-value check after parsing.
    const visit = value => {
      if (typeof value === 'number' && (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)) throw Error();
      if (value && typeof value === 'object') {
        for (const [key, child] of Object.entries(value)) {
          if (['__proto__', 'prototype', 'constructor'].includes(key)) throw Error();
          visit(child);
        }
      }
    };
    visit(parsed);
    return parsed;
  } catch { throw failure('RESPONSE_INVALID'); }
}

function freezeTree(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeTree(child);
    Object.freeze(value);
  }
  return value;
}

function assertNoCredentialEcho(payload, secrets) {
  const visit = value => {
    if (typeof value === 'string' && secrets.some(secret => value.includes(secret))) throw failure('RESPONSE_INVALID');
    if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) { visit(key); visit(child); }
    }
  };
  visit(payload);
}

function boundedHeaders(response) {
  const headers = response.headers;
  if (!plain(headers)) throw failure('RESPONSE_INVALID');
  let size = 0;
  for (const [name, value] of Object.entries(headers)) {
    if (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/.test(name)) throw failure('RESPONSE_INVALID');
    for (const part of Array.isArray(value) ? value : [value]) {
      if (typeof part !== 'string' || /[\r\n\0]/.test(part)) throw failure('RESPONSE_INVALID');
      size += Buffer.byteLength(name) + Buffer.byteLength(part) + 4;
      if (size > MAX_HEADERS) throw failure('RESPONSE_INVALID');
    }
  }
  if (response.rawHeaders !== undefined) {
    if (!Array.isArray(response.rawHeaders) || response.rawHeaders.length % 2) throw failure('RESPONSE_INVALID');
    size = 0;
    const securityHeaders = new Set();
    for (let index = 0; index < response.rawHeaders.length; index += 2) {
      const name = response.rawHeaders[index], value = response.rawHeaders[index + 1];
      if (typeof name !== 'string' || typeof value !== 'string' || /[\r\n\0]/.test(name + value)) throw failure('RESPONSE_INVALID');
      size += Buffer.byteLength(name) + Buffer.byteLength(value) + 4;
      if (size > MAX_HEADERS) throw failure('RESPONSE_INVALID');
      const lower = name.toLowerCase();
      if (['content-type', 'content-length', 'content-encoding', 'transfer-encoding', 'retry-after'].includes(lower)) {
        if (securityHeaders.has(lower)) throw failure('RESPONSE_INVALID');
        securityHeaders.add(lower);
      }
    }
  }
  return headers;
}

function retryAfter(headers, now) {
  const value = headers['retry-after'];
  if (value === undefined) return {};
  // A malformed or excessively distant cooldown is never shortened to a
  // convenient retry time. The owner collector must retain the review flag.
  if (typeof value !== 'string' || value.length > 128) return { retryAfterRequired: true };
  let milliseconds;
  if (/^\d{1,10}$/.test(value)) milliseconds = Number(value) * 1000;
  else if (/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)) {
    const date = Date.parse(value);
    if (Number.isSafeInteger(date)) milliseconds = Math.max(0, date - now);
  }
  if (!Number.isSafeInteger(milliseconds) || milliseconds < 0 || milliseconds > MAX_RETRY_AFTER_MS) return { retryAfterRequired: true };
  return { retryAfterRequired: true, retryAfterMs: milliseconds };
}

function providerError(status, headers, now) {
  const code = status === 401 || status === 403 ? 'PROVIDER_UNAUTHORIZED'
    : status === 404 ? 'PROVIDER_NOT_FOUND'
      : status === 429 ? 'PROVIDER_RATE_LIMITED'
        : Number.isInteger(status) && status >= 500 && status <= 599 ? 'PROVIDER_UNAVAILABLE'
          : 'PROVIDER_REJECTED';
  return failure(code, retryAfter(headers, now));
}

function createTransport(options, requestImpl, fixtureOnly) {
  const mode = Object.hasOwn(options, 'mode') ? options.mode : 'disabled/v1';
  if (mode === 'disabled/v1') return Object.freeze({ read: async () => { throw failure('DISABLED'); }, close: () => {} });
  if (mode !== (fixtureOnly ? TEST : LIVE) || typeof requestImpl !== 'function'
    || typeof options.assertAuthorized !== 'function' || typeof options.checkpoint !== 'function'
    || typeof options.orderLineId !== 'string' || !/^[1-9][0-9]{0,17}$/.test(options.orderLineId)) throw failure('CONFIG_INVALID');
  const now = options.now === undefined ? Date.now : options.now;
  const monotonic = options.monotonic === undefined ? (() => performance.now()) : options.monotonic;
  const signal = options.signal;
  if (typeof now !== 'function' || typeof monotonic !== 'function'
    || signal !== undefined && !(signal instanceof AbortSignal)) throw failure('CONFIG_INVALID');
  const expiry = canonicalTime(options.expiresAt);
  const createdAt = now(), createdMono = monotonic();
  if (!Number.isSafeInteger(createdAt) || createdAt < 0 || !Number.isFinite(createdMono) || createdMono < 0
    || expiry <= createdAt || expiry - createdAt > 300000) throw failure('CONFIG_INVALID');

  const completions = fixtureOnly ? testCompletions : productionCompletions;
  let lastWall = createdAt, lastMono = createdMono, attempted = false, closed = false, closedCode = 'REVOKED';
  let startedAt, startedMono, startedReal, tokenSentAt, tokenSentMono, tokenExpiresAt;
  let abortActive, cancelWork, executionTimer, completion;
  const cancelled = new Promise((_, reject) => { cancelWork = reject; });
  cancelled.catch(() => {});
  const shutdown = code => {
    if (closed) return;
    closed = true; closedCode = code;
    clearTimeout(executionTimer);
    signal?.removeEventListener('abort', abort);
    if (completion) { completions.delete(completion); completion = undefined; }
    abortActive?.(failure(code));
    cancelWork(failure(code));
  };
  const close = () => shutdown('REVOKED');
  const abort = () => close();

  const check = () => {
    if (closed || signal?.aborted) throw failure(closed ? closedCode : 'REVOKED');
    const wall = now(), mono = monotonic();
    if (!Number.isSafeInteger(wall) || !Number.isFinite(mono) || wall < lastWall || mono < lastMono
      || wall >= expiry || mono - createdMono >= expiry - createdAt
      || startedAt !== undefined && (wall - startedAt >= MAX_EXECUTION_MS || mono - startedMono >= MAX_EXECUTION_MS
        || performance.now() - startedReal >= MAX_EXECUTION_MS)) throw failure('DEADLINE');
    lastWall = wall; lastMono = mono;
    if (tokenExpiresAt !== undefined && (wall >= tokenExpiresAt || mono - tokenSentMono >= tokenExpiresAt - tokenSentAt)) throw failure('TOKEN_EXPIRED');
    let authorized;
    try { authorized = options.assertAuthorized(); } catch { throw failure('AUTHORITY_CHANGED'); }
    if (authorized !== true) {
      // Async permission is not a synchronous dispatch authorization.
      Promise.resolve(authorized).catch(() => {});
      throw failure('AUTHORITY_CHANGED');
    }
    return wall;
  };

  const remaining = () => {
    check();
    const budgets = [expiry - lastWall, expiry - createdAt - (lastMono - createdMono)];
    if (startedAt !== undefined) budgets.push(MAX_EXECUTION_MS - (lastWall - startedAt),
      MAX_EXECUTION_MS - (lastMono - startedMono), MAX_EXECUTION_MS - (performance.now() - startedReal));
    if (tokenExpiresAt !== undefined) budgets.push(tokenExpiresAt - lastWall,
      tokenExpiresAt - tokenSentAt - (lastMono - tokenSentMono));
    const result = Math.floor(Math.min(...budgets));
    if (result < 1) throw failure('DEADLINE');
    return result;
  };

  const checkpoint = async phase => {
    check();
    let accepted;
    try {
      accepted = await Promise.race([
        Promise.resolve().then(() => { check(); return options.checkpoint(phase); }), cancelled
      ]);
    } catch {
      check();
      throw failure('AUTHORITY_CHANGED');
    }
    check();
    if (accepted !== true) throw failure('AUTHORITY_CHANGED');
  };

  const request = (operation, { body, token } = {}) => {
    check();
    const isToken = operation === 'token';
    const limit = isToken ? MAX_TOKEN : MAX_TRACKING;
    const timeoutMs = Math.min(MAX_REQUEST_MS, remaining());
    const url = new URL(isToken ? 'https://www.parcel2go.com/auth/connect/token'
      : 'https://www.parcel2go.com/api/tracking/' + options.orderLineId);
    const requestOptions = {
      method: isToken ? 'POST' : 'GET', agent: false, rejectUnauthorized: true,
      minVersion: 'TLSv1.2', maxHeaderSize: MAX_HEADERS, insecureHTTPParser: false,
      headers: {
        Accept: 'application/json', 'Accept-Encoding': 'identity',
        ...(isToken ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) }
          : { Authorization: 'Bearer ' + token })
      }
    };
    return new Promise((resolve, reject) => {
      const end = performance.now() + timeoutMs;
      let req, res, timer, settled = false, size = 0, count = 0, expected = null, chunks = [];
      const wipe = () => { for (const chunk of chunks) chunk.fill(0); chunks = []; };
      const finish = (error, bytes) => {
        if (settled) { bytes?.fill(0); return; }
        if (!error) {
          try { check(); if (performance.now() >= end) throw failure('DEADLINE'); } catch (caught) { error = caught; }
        }
        settled = true; clearTimeout(timer); abortActive = undefined;
        wipe();
        if (error) {
          bytes?.fill(0);
          try { req?.destroy(); } catch {}
          try { res?.destroy(); } catch {}
          reject(error);
        } else resolve(bytes);
      };
      const active = () => {
        check();
        if (performance.now() >= end) throw failure('DEADLINE');
      };
      abortActive = error => finish(error);
      timer = setTimeout(() => finish(failure('DEADLINE')), timeoutMs);
      try {
        active();
        req = requestImpl(url, requestOptions, incoming => {
          res = incoming;
          if (settled) { try { res?.destroy(); } catch {} return; }
          try {
            if (typeof res?.on !== 'function' || typeof res.destroy !== 'function') throw failure('RESPONSE_INVALID');
            res.on('error', () => finish(failure('TRANSPORT_FAILED')));
            res.on('aborted', () => finish(failure('TRANSPORT_FAILED')));
            active();
            const headers = boundedHeaders(res);
            if (res.statusCode !== 200) throw providerError(res.statusCode, headers, lastWall);
            if (typeof headers['content-type'] !== 'string'
              || !/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?\s*$/i.test(headers['content-type'])
              || headers['content-encoding'] !== undefined && headers['content-encoding'] !== 'identity'
              || headers['transfer-encoding'] !== undefined && headers['transfer-encoding'] !== 'chunked') throw failure('RESPONSE_INVALID');
            const length = headers['content-length'];
            if (length !== undefined) {
              if (typeof length !== 'string' || !/^(0|[1-9][0-9]{0,7})$/.test(length)
                || Number(length) > limit || headers['transfer-encoding'] !== undefined) throw failure('RESPONSE_INVALID');
              expected = Number(length);
            }
            res.on('data', chunk => {
              if (settled) return;
              try {
                active();
                if (!(chunk instanceof Uint8Array) || !chunk.byteLength || ++count > limit || (size += chunk.byteLength) > limit) throw failure('RESPONSE_INVALID');
                chunks.push(Buffer.from(chunk));
              } catch (error) { finish(error); }
            });
            res.on('end', () => {
              if (settled) return;
              try {
                active();
                if (res.complete !== true || expected !== null && expected !== size) throw failure('RESPONSE_INVALID');
                if (Object.keys(res.trailers || {}).length || res.rawTrailers?.length) throw failure('RESPONSE_INVALID');
                finish(null, Buffer.concat(chunks, size));
              } catch (error) { finish(error); }
            });
            res.on('close', () => { if (!settled) finish(failure('TRANSPORT_FAILED')); });
          } catch (error) { finish(error); }
        });
        if (typeof req?.on !== 'function' || typeof req.end !== 'function' || typeof req.destroy !== 'function') throw failure('TRANSPORT_FAILED');
        req.on('error', () => finish(failure('TRANSPORT_FAILED')));
        if (settled) req.destroy();
        else { active(); if (isToken) req.end(body); else req.end(); }
      } catch (error) {
        // Native request exceptions can include credentials or provider text.
        finish(safeErrors.has(error) ? error : failure('TRANSPORT_FAILED'));
      }
    });
  };

  const read = async (args = {}) => {
    if (attempted) { close(); throw failure('ATTEMPT_SPENT'); }
    attempted = true;
    let credentials, body, tokenBytes, tokenPayload, token, responseBytes, payload;
    try {
      check();
      startedAt = lastWall; startedMono = lastMono; startedReal = performance.now();
      executionTimer = setTimeout(() => shutdown('DEADLINE'), remaining());
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) throw failure('REVOKED');
      const input = dataObject(args, ['credentials'], ['credentials']);
      ({ credentials, body } = credentialsBody(input.credentials));
      await checkpoint('before_token');
      tokenSentAt = check(); tokenSentMono = lastMono;
      tokenBytes = await request('token', { body });
      check();
      tokenPayload = parseObject(tokenBytes);
      try {
        token = captureParcel2GoToken(tokenPayload, {
          sentAt: new Date(tokenSentAt).toISOString(), receivedAt: new Date(check()).toISOString()
        });
      } catch (error) { throw failure(error?.code === 'PARCEL2GO_TOKEN_EXPIRED' ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID'); }
      if (!/^[-A-Za-z0-9._~+/]+=*$/.test(token.accessToken) || token.accessToken.length > 4096) throw failure('TOKEN_INVALID');
      tokenExpiresAt = Date.parse(token.expiresAt);
      tokenBytes.fill(0); tokenBytes = undefined; tokenPayload = undefined; body = undefined;
      check();
      await checkpoint('before_tracking');
      responseBytes = await request('tracking', { token: token.accessToken });
      const fetchedAt = check();
      payload = parseObject(responseBytes);
      if (!Array.isArray(payload.Results) || payload.Results.length > 100 || payload.Results.some(row => !plain(row))) throw failure('RESPONSE_INVALID');
      assertNoCredentialEcho(payload, [credentials.clientId, credentials.clientSecret, token.accessToken]);
      const rawResponseDigest = createHash('sha256').update(responseBytes).digest('hex');
      responseBytes.fill(0); responseBytes = undefined;
      await checkpoint('after_tracking');
      check();
      const value = freezeTree({ payload, rawResponseDigest, fetchedAt,
        transportAssurance: fixtureOnly ? 'offline_tracking_fixture' : 'authenticated_live_http' });
      completion = Object.freeze(Object.create(null));
      completions.set(completion, {
        take() { check(); clearTimeout(executionTimer); signal?.removeEventListener('abort', abort); completion = undefined; close(); return value; }
      });
      return completion;
    } catch (error) {
      close();
      if (safeErrors.has(error)) throw error;
      throw failure('TRANSPORT_FAILED');
    } finally {
      tokenBytes?.fill(0); responseBytes?.fill(0);
      credentials = undefined; body = undefined; tokenPayload = undefined; token = undefined; payload = undefined;
    }
  };
  return Object.freeze({ read, close });
}

// This factory has no request/URL/agent injection. Only the mounted, protected
// owner workflow may compose it after its acknowledged durable reservation.
export function createParcel2GoTrackingHttp(input = {}) {
  let options;
  try { options = dataObject(input, optionKeys); } catch { throw failure('CONFIG_INVALID'); }
  return createTransport(options, (url, options, callback) => https.request(url, options, callback), false);
}

// Explicit offline fixture constructor. Its completion authority is disjoint
// from real transport completions, including when all JSON/digests are copied.
export function createParcel2GoTrackingHttpForTest(input = {}) {
  let options;
  try { options = dataObject(input, [...optionKeys, 'mockRequest'], ['mode', 'mockRequest']); } catch { throw failure('CONFIG_INVALID'); }
  if (options.mode !== TEST || typeof options.mockRequest !== 'function') throw failure('CONFIG_INVALID');
  const { mockRequest, ...rest } = options;
  return createTransport(rest, mockRequest, true);
}

function consume(completions, handle) {
  const record = handle && typeof handle === 'object' ? completions.get(handle) : undefined;
  if (!record) throw failure('COMPLETION_INVALID');
  completions.delete(handle);
  try { return record.take(); } catch { throw failure('COMPLETION_INVALID'); }
}

export function consumeParcel2GoTrackingHttpCompletion(handle) { return consume(productionCompletions, handle); }
export function consumeParcel2GoTrackingHttpCompletionForTest(handle) { return consume(testCompletions, handle); }
