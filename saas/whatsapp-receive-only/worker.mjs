/* Runvara isolated WhatsApp receive-only bootstrap. No imports and no outbound transport. */
const HOST = 'runvara-whatsapp-test.ajay1980.workers.dev';
const PATH = '/whatsapp-test-webhook';
const ACCOUNT = '3045034352513901';
const PHONE = '1429344733602623';
const LIMIT = 16 * 1024;
const MAX_TRIAL_MS = 5 * 60 * 1000;
const enc = new TextEncoder();
const reply = (status, code) => new Response(code, {status,headers:{
  'Cache-Control':'no-store','Content-Type':'text/plain;charset=UTF-8','X-Content-Type-Options':'nosniff'
}});
const only = v => Array.isArray(v) && v.length === 1 ? v[0] : null;
const eq = (a,b) => {
  if (a.length !== b.length) return false;
  let x=0; for (let i=0;i<a.length;i++) x |= a[i]^b[i]; return x === 0;
};
const hex = buffer => Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2,'0')).join('');
const sha = value => crypto.subtle.digest('SHA-256',enc.encode(value));
const asHex = value => Uint8Array.from(value.match(/../g).map(x=>parseInt(x,16)));

async function bounded(req) {
  const size=req.headers.get('content-length');
  if (size!==null && (!/^\d{1,8}$/.test(size) || Number(size)>LIMIT)) throw Error('size');
  const reader=req.body?.getReader();
  if (!reader) throw Error('body');
  const bytes=new Uint8Array(LIMIT);
  let length=0, reads=0, timer;
  const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('deadline')),2500);});
  try {
    for (;;) {
      const {done,value}=await Promise.race([reader.read(),timeout]);
      if (done) break;
      if (!(value instanceof Uint8Array) || !value.length || ++reads>128 || length+value.length>LIMIT) throw Error('size');
      bytes.set(value,length); length+=value.length;
    }
    if (!length || (size!==null && Number(size)!==length)) throw Error('size');
    return bytes.subarray(0,length);
  } finally {
    clearTimeout(timer); reader.cancel().catch(()=>{});
  }
}

function trial(env, now) {
  if (env.RECEIVE_ONLY_ARMED !== 'true' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(env.TRIAL_ID || '') ||
    !/^[1-9]\d{7,14}$/.test(env.TRIAL_TESTER || '') ||
    !/^\d{13}$/.test(env.TRIAL_OPEN_MS || '') || !/^\d{13}$/.test(env.TRIAL_CLOSE_MS || '') ||
    !/^[A-Fa-f0-9]{32}$/.test(env.APP_SECRET || '') ||
    typeof env.WA_TEST_RECEIPTS?.prepare !== 'function') return null;
  const opens=Number(env.TRIAL_OPEN_MS), closes=Number(env.TRIAL_CLOSE_MS);
  return closes>opens && closes-opens<=MAX_TRIAL_MS && opens<=now && now<closes ?
    {id:env.TRIAL_ID,tester:env.TRIAL_TESTER,opens,closes,secret:env.APP_SECRET} : null;
}

export function createReceiver(now=Date.now) {
  return async function receive(req,env={}) {
    const url=new URL(req.url);
    if (url.protocol!=='https:' || url.host!==HOST || url.pathname!==PATH) return reply(404,'UNAVAILABLE');
    if (req.method==='GET') {
      const query=url.searchParams, token=query.get('hub.verify_token'), challenge=query.get('hub.challenge');
      const expected=env.WEBHOOK_VERIFY_TOKEN;
      if (!/^[A-Za-z0-9_.~-]{24,4096}$/.test(expected ?? '') ||
        query.size!==3 || query.getAll('hub.mode').length!==1 || query.getAll('hub.verify_token').length!==1 ||
        query.getAll('hub.challenge').length!==1 || query.get('hub.mode')!=='subscribe' ||
        !/^\d{1,20}$/.test(challenge || '') || !/^[A-Za-z0-9_.~-]{24,4096}$/.test(token ?? '') ||
        !eq(new Uint8Array(await sha(expected)),new Uint8Array(await sha(token)))) return reply(403,'FORBIDDEN');
      return reply(200,challenge);
    }
    if (req.method!=='POST') return reply(405,'METHOD_NOT_ALLOWED');
    if (url.search) return reply(404,'UNAVAILABLE');
    const settings=trial(env,now());
    // This bootstrap is always unable to send, regardless of its environment.
    if (!settings) return reply(503,'RECEIVER_NOT_ARMED');
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type') || '')) return reply(415,'MEDIA_TYPE');
    const signature=req.headers.get('x-hub-signature-256');
    if (!/^sha256=[a-f0-9]{64}$/.test(signature || '')) return reply(401,'SIGNATURE_REQUIRED');
    let body;
    try { body=await bounded(req); } catch { return reply(413,'BODY_REFUSED'); }
    const key=await crypto.subtle.importKey('raw',enc.encode(settings.secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
    if (!(await crypto.subtle.verify('HMAC',key,asHex(signature.slice(7)),body))) return reply(401,'SIGNATURE_INVALID');
    let event;
    try { event=metaStrictJson(body); } catch { return reply(400,'INVALID_EVENT'); }
    const entry=only(event?.entry), change=only(entry?.changes), value=change?.value, message=only(value?.messages);
    const received=now(), sent=Number(message?.timestamp)*1000;
    if (received<settings.opens || received>=settings.closes ||
      event?.object!=='whatsapp_business_account' || entry?.id!==ACCOUNT ||
      change?.field!=='messages' || value?.messaging_product!=='whatsapp' ||
      value?.metadata?.phone_number_id!==PHONE || message?.from!==settings.tester ||
      message?.type!=='text' || message?.text?.body!=='Runvara test' ||
      !/^wamid\.[A-Za-z0-9+/=_-]{1,200}$/.test(message?.id || '') ||
      typeof message?.timestamp!=='string' || !/^\d{10}$/.test(message.timestamp) ||
      sent<Math.floor(settings.opens/1000)*1000 || sent>received) return reply(200,'IGNORED');
    try {
      const digest=hex(await sha(JSON.stringify(['runvara-receive-only-v1',settings.id,message.id])));
      if (now()>=settings.closes) return reply(200,'IGNORED');
      // Atomic unique insert means concurrent retries cannot make a second receipt.
      const result=await env.WA_TEST_RECEIPTS.prepare(
        'INSERT INTO wa_test_receipts (trial_id, event_digest, received_ms) VALUES (?, ?, ?) ON CONFLICT(trial_id) DO NOTHING'
      ).bind(settings.id,digest,received).run();
      if (result?.success!==true || ![0,1].includes(result?.meta?.changes)) return reply(503,'RECEIPT_UNCONFIRMED');
      // An insert acknowledgement alone does not prove which event consumed
      // this trial. A missing or stale readback remains unconfirmed.
      const row=await env.WA_TEST_RECEIPTS.prepare(
        'SELECT trial_id, event_digest, received_ms FROM wa_test_receipts WHERE trial_id = ?'
      ).bind(settings.id).first();
      if (!row || row.trial_id!==settings.id || !/^[a-f0-9]{64}$/.test(row.event_digest || '') ||
        !Number.isSafeInteger(row.received_ms) || row.received_ms<settings.opens ||
        row.received_ms>=settings.closes || row.received_ms>now()) return reply(503,'RECEIPT_UNCONFIRMED');
      if (row.event_digest!==digest) return reply(
        result.meta.changes===0?200:503,
        result.meta.changes===0?'IGNORED_TRIAL_ALREADY_USED_NO_REPLY':'RECEIPT_UNCONFIRMED'
      );
      if (result.meta.changes===1 && row.received_ms!==received) return reply(503,'RECEIPT_UNCONFIRMED');
      return reply(200,result.meta.changes===1?'RECORDED_NO_REPLY':'ALREADY_RECORDED_NO_REPLY');
    } catch { return reply(503,'RECEIPT_UNCONFIRMED'); }
  };
}

export default {fetch:createReceiver()};

export function metaStrictJson(bytes) {
  const text = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
  let p = 0, tokens = 0;
  const bad = () => {throw Object.assign(new Error('META_DELIVERY_JSON_INVALID'), {code: 'META_DELIVERY_JSON_INVALID'});};
  const ws = () => {while (/[ \t\r\n]/.test(text[p] || 'x')) p++;};
  const string = () => {
    const match = /^"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/.exec(text.slice(p));
    if (!match) bad(); p += match[0].length; const value = JSON.parse(match[0]); if (!value.isWellFormed() || value.includes('\0')) bad(); return value;
  };
  const value = (depth = 0) => {
    if (depth > 24 || ++tokens > 50000) bad(); ws();
    if (text[p] === '"') {string(); return;}
    if (text[p] === '{') {p++; ws(); if (text[p] === '}') {p++; return;} const keys = new Set();
      for (;;) {ws(); const key = string(); if (keys.has(key)) bad(); keys.add(key); ws(); if (text[p++] !== ':') bad(); value(depth + 1); ws();
        const end = text[p++]; if (end === '}') return; if (end !== ',') bad();}}
    if (text[p] === '[') {p++; ws(); if (text[p] === ']') {p++; return;}
      for (;;) {value(depth + 1); ws(); const end = text[p++]; if (end === ']') return; if (end !== ',') bad();}}
    const match = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(p));
    if (!match) bad(); p += match[0].length;
  };
  value(); ws(); if (p !== text.length) bad(); return JSON.parse(text);
}
