// Run from the separate, clean candidate checkout. This listener is loopback-only.
import assert from 'node:assert/strict';
import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import {once} from 'node:events';
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

export const release = '569f171ae62d919e3064fdb2180b8aceaab79a3b';
const candidateFile = name => pathToFileURL(path.resolve(name));
const digest = value => createHash('sha256').update(value).digest();
const apiPath = '/api/public/support';
const productionEndpoint = 'https://packsmart-ops.onrender.com' + apiPath;

export async function startStaging(password) {
  assert.match(password, /^[a-zA-Z0-9_-]{32,128}$/);
  const {cleanCandidateCommit} = await import(candidateFile('saas/server/scripts/business-memory-candidate-commit.mjs'));
  assert.equal(cleanCandidateCommit(), release);
  const {createPacksmartServer} = await import(candidateFile('saas/server/server.mjs'));
  const {supportOrderProjection, PUBLIC_SUPPORT_WORKSPACE} = await import(candidateFile('saas/server/lib/customer-support.mjs'));
  const read = name => readFile(candidateFile(name), 'utf8');
  const script = await read('shopify/assets/site.js');
  assert.equal(script.split(productionEndpoint).length, 2, 'Review the widget endpoint before serving this release');
  const snippet = await read('shopify/snippets/home-packsmart-assistant.liquid');
  const assets = new Map([
    ['/', ['text/html; charset=utf-8', '<!doctype html><meta charset="utf-8"><title>Runvara support staging</title><link rel="stylesheet" href="/styles.css"><h1>Runvara support staging</h1><p>Synthetic order #SYN-101 · buyer@example.test</p>' + snippet + '<script src="/site.js" defer></script>']],
    ['/styles.css', ['text/css', await read('shopify/assets/styles.css')]],
    ['/site.js', ['text/javascript', script.replace(productionEndpoint, apiPath)]]
  ]);
  const order = {provider:'shopify', name:'#SYN-101', customerEmailHash:digest('buyer@example.test').toString('hex'), fulfillmentStatus:'FULFILLED'};
  const app = createPacksmartServer({
    NODE_ENV:'test', RUNVARA_STARTUP_MODE:'quiet', RUNVARA_QUIET_PUBLIC_SUPPORT:'enabled/v1',
    SESSION_SECRET:randomBytes(32).toString('hex')
  }, {
    schedulerEnabled:false, agentOpsEnabled:false,
    fetchImpl:async () => { throw new Error('External providers are disabled in staging'); },
    store:{provider:'supabase', async getPublicSupportOrders(workspace) {
      assert.equal(workspace, PUBLIC_SUPPORT_WORKSPACE);
      return supportOrderProjection([order]);
    }}
  });
  const expected = digest('Basic ' + Buffer.from('staging:' + password).toString('base64'));
  // Invoke only the candidate's support handler. The inner application never opens a port.
  const edge = http.createServer((req,res) => {
    const host = '127.0.0.1:' + edge.address().port;
    const reject = status => {res.writeHead(status); res.end();};
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
    if (req.headers.host !== host) return reject(403);
    if (!timingSafeEqual(expected, digest(req.headers.authorization || ''))) {
      res.setHeader('WWW-Authenticate','Basic realm="Runvara synthetic staging"');
      return reject(401);
    }
    if (req.method === 'GET' && assets.has(req.url)) {
      const [type,body] = assets.get(req.url);
      res.writeHead(200, {'Content-Type':type});
      return res.end(body);
    }
    if (req.method !== 'POST' || req.url !== apiPath) return reject(404);
    if (req.headers.origin !== 'http://' + host) return reject(403);
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') return reject(415);
    // Model the storefront origin in-process, after validating the real browser origin.
    // Only framing headers needed to consume the body are retained.
    req.headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) =>
      ['content-type','content-length','transfer-encoding','host'].includes(name)));
    req.headers.origin = 'https://packsmartsolutions.com';
    app.emit('request', req, res);
  });
  edge.listen(0,'127.0.0.1');
  await once(edge, 'listening');
  let closing;
  const close = () => closing ??= (async () => {
    const closed = new Promise(resolve => edge.close(resolve));
    edge.closeAllConnections();
    await closed;
    await app.packsmart.drain();
  })();
  return {url:'http://127.0.0.1:' + edge.address().port,close};
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const {url,close} = await startStaging(process.env.RUNVARA_STAGING_PASSWORD || '');
  console.log('Private staging for ' + release + ' on ' + url);
  const timer = setTimeout(close, 30 * 60 * 1000);
  timer.unref();
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal, close);
}
