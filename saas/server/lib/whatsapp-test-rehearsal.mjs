import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { metaStrictJson } from './meta-publication-bounded.mjs';

const MAX_BODY_BYTES = 16 * 1024;
const MAX_WINDOW_MS = 5 * 60 * 1000;
const ONE = value => Array.isArray(value) && value.length === 1 ? value[0] : null;
const digits = value => typeof value === 'string' && /^[1-9][0-9]{5,19}$/.test(value);
const outcome = (status, code) => ({status, code});

// The caller must prove the account is Meta's test account and supply an atomic,
// durable claim before using a provider transport. This rehearsal has no mount.
export function createWhatsAppTestReceiver({binding, appSecret, claim, send, now = Date.now}) {
  const {trialId, accountId, phoneNumberId, tester, opensAt, expiresAt} = binding ?? {};
  if (typeof trialId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(trialId)
    || !digits(accountId) || !digits(phoneNumberId) || !digits(tester)
    || !Number.isSafeInteger(opensAt) || !Number.isSafeInteger(expiresAt)
    || expiresAt <= opensAt || expiresAt - opensAt > MAX_WINDOW_MS
    || typeof appSecret !== 'string' || Buffer.byteLength(appSecret) < 16
    || typeof claim !== 'function' || typeof send !== 'function' || typeof now !== 'function') {
    throw new TypeError('WhatsApp test binding is invalid.');
  }

  const claimKey = createHash('sha256').update(JSON.stringify(['runvara-whatsapp-test/v1', trialId, accountId, phoneNumberId, tester])).digest('hex');
  const active = time => Number.isSafeInteger(time) && opensAt <= time && time < expiresAt;
  return async function receive({body, signature}) {
    if (!Buffer.isBuffer(body) || body.length > MAX_BODY_BYTES) return outcome(413, 'BODY_LIMIT');
    if (typeof signature !== 'string' || !/^sha256=[a-f0-9]{64}$/.test(signature)) return outcome(401, 'SIGNATURE_REQUIRED');
    const expected = createHmac('sha256', appSecret).update(body).digest();
    if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'))) return outcome(401, 'SIGNATURE_INVALID');
    const receivedAt = now();
    if (!active(receivedAt)) return outcome(200, 'IGNORED');

    let payload;
    try { payload = metaStrictJson(body); }
    catch { return outcome(400, 'INVALID_EVENT'); }
    const entry = ONE(payload?.entry), change = ONE(entry?.changes), value = change?.value, message = ONE(value?.messages);
    if (payload?.object !== 'whatsapp_business_account' || entry?.id !== accountId
      || change?.field !== 'messages' || value?.messaging_product !== 'whatsapp'
      || value?.metadata?.phone_number_id !== phoneNumberId || message?.from !== tester
      || typeof message.id !== 'string' || !/^wamid\.[A-Za-z0-9+/=_-]{1,200}$/.test(message.id)
      || message.type !== 'text' || message.text?.body !== 'Runvara test'
      || typeof message.timestamp !== 'string' || !/^\d{10}$/.test(message.timestamp)) return outcome(200, 'IGNORED');

    const sentAt = Number(message.timestamp) * 1000;
    if (sentAt < Math.floor(opensAt / 1000) * 1000 || sentAt > receivedAt) return outcome(200, 'IGNORED');
    let claimed;
    try { claimed = await claim(claimKey); }
    catch { return outcome(503, 'CLAIM_UNCONFIRMED'); }
    if (claimed !== true) return outcome(200, 'ALREADY_CLAIMED');
    const beforeSend = now();
    if (!active(beforeSend) || beforeSend < receivedAt) return outcome(200, 'WINDOW_CLOSED');

    try {
      await send({phoneNumberId, to:tester, text:'Runvara WhatsApp test reply.'});
      return outcome(200, 'REPLIED');
    } catch {
      // A lost response may follow a successful send. Keep the claim consumed.
      return outcome(200, 'REPLY_UNCONFIRMED');
    }
  };
}
