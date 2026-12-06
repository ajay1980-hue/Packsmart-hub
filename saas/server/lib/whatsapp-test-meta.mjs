import {createHash, timingSafeEqual} from 'node:crypto';
import {metaBoundedBytes, metaStrictJson} from './meta-publication-bounded.mjs';
import {createWhatsAppTestReceiver} from './whatsapp-test-rehearsal.mjs';

const graph = 'https://graph.facebook.com';
const path = '/whatsapp-test-webhook';
const bodyLimit = 16 * 1024;
const digits = value => typeof value === 'string' && /^[1-9][0-9]{5,19}$/.test(value);
const allowedToken = value => typeof value === 'string' && /^[A-Za-z0-9_.~-]{24,4096}$/.test(value);
const refuse = () => new Error('Meta WhatsApp sandbox verification failed.');
const hash = value => createHash('sha256').update(value).digest();
const response = (value,status,type='application/json') => new Response(value,{
  status,headers:{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}
});

async function verifySandboxSender({binding,graphVersion,accessToken,request}) {
  if (!digits(binding?.accountId) || !digits(binding?.phoneNumberId) || !digits(binding?.tester)
    || typeof graphVersion!=='string' || !/^v[1-9][0-9]\.0$/.test(graphVersion) || !allowedToken(accessToken)) throw refuse();
  const exchange = async (endpoint,method,body) => {
    const bytes = await metaBoundedBytes(signal => request(endpoint,{
      method,signal,redirect:'error',
      headers:{Authorization:'Bearer ' + accessToken,Accept:'application/json',...(body && {'Content-Type':'application/json'})},
      ...(body && {body:JSON.stringify(body)})
    }),{maxBytes:32768,mediaType:'application/json'});
    return metaStrictJson(bytes);
  };
  const phoneIds = async mode => {
    const url = new URL('/' + graphVersion + '/' + binding.accountId + '/phone_numbers',graph);
    url.search = new URLSearchParams({
      fields:'id',limit:'50',filtering:JSON.stringify([{field:'account_mode',operator:'EQUAL',value:mode}])
    }).toString();
    const {data,paging} = await exchange(url,'GET');
    if (!Array.isArray(data) || data.length>50 || paging?.next || data.some(row=>!digits(row?.id))) throw refuse();
    const ids = new Set(data.map(row => row.id));
    if (ids.size!==data.length) throw refuse();
    return ids;
  };

  // Positive sandbox membership plus a negative live check also detects
  // a Graph version or endpoint that silently ignores the filter.
  const [sandbox,live] = await Promise.all([phoneIds('SANDBOX'),phoneIds('LIVE')]);
  if (!sandbox.has(binding.phoneNumberId) || live.has(binding.phoneNumberId)) throw refuse();

  const destination = new URL('/' + graphVersion + '/' + binding.phoneNumberId + '/messages',graph);
  return async ({phoneNumberId,to,text}) => {
    if (phoneNumberId!==binding.phoneNumberId || to!==binding.tester || text!=='Runvara WhatsApp test reply.') throw refuse();
    const result = await exchange(destination,'POST',{messaging_product:'whatsapp',recipient_type:'individual',to,
      type:'text',text:{body:text,preview_url:false}});
    if (result?.messaging_product!=='whatsapp' || result.contacts?.length!==1 || result.contacts[0]?.wa_id!==to
      || result.messages?.length!==1 || !/^wamid\.[A-Za-z0-9+/=_-]{1,200}$/.test(result.messages[0]?.id ?? '')) throw refuse();
  };
}

export async function checkWhatsAppTestAccess({binding,graphVersion,accessToken,request=fetch}) {
  try {
    await verifySandboxSender({binding:{...binding},graphVersion,accessToken,request});
    return {status:'sandbox_number_verified'};
  } catch {
    return {status:'sandbox_number_unconfirmed'};
  }
}

async function boundedBody(request) {
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks = [];
  let total = 0;
  let timer;
  const deadline = new Promise((_,reject) => {timer=setTimeout(()=>reject(refuse()),3000);});
  try {
    for (;;) {
      const {done,value} = await Promise.race([reader.read(),deadline]);
      if (done) return Buffer.concat(chunks,total);
      if (!(value instanceof Uint8Array) || !value.byteLength || (total+=value.byteLength)>bodyLimit) throw refuse();
      chunks.push(Buffer.from(value));
    }
  } finally {
    clearTimeout(timer);
    reader.cancel().catch(()=>{});
  }
}

// Intended for an isolated test host. There is no production mount.
export async function createWhatsAppTestGateway({binding,graphVersion,accessToken,verifyToken,appSecret,claim,request=fetch,now=Date.now}) {
  if (!allowedToken(verifyToken)) throw refuse();
  const fixed = Object.freeze({...binding});
  const send = await verifySandboxSender({binding:fixed,graphVersion,accessToken,request});
  const receive = createWhatsAppTestReceiver({binding:fixed,appSecret,claim,send,now});
  const expected = hash(verifyToken);
  return async incoming => {
    const url = new URL(incoming.url);
    if (url.pathname!==path || now()<fixed.opensAt || now()>=fixed.expiresAt) return response('Unavailable',404,'text/plain');
    if (incoming.method==='GET') {
      const query = url.searchParams;
      const challenge = query.get('hub.challenge'), token = query.get('hub.verify_token');
      if (query.size!==3 || query.get('hub.mode')!=='subscribe' || !/^\d{1,20}$/.test(challenge ?? '')
        || !allowedToken(token) || !timingSafeEqual(expected,hash(token))) return response('Forbidden',403,'text/plain');
      return response(challenge,200,'text/plain');
    }
    if (incoming.method!=='POST' || url.search) return response('Unavailable',404,'text/plain');
    let body;
    try {body=await boundedBody(incoming);}
    catch {return response('{"code":"INVALID_BODY"}',413);}
    const {status,code} = await receive({body,signature:incoming.headers.get('x-hub-signature-256')});
    return response(JSON.stringify({code}),status);
  };
}
