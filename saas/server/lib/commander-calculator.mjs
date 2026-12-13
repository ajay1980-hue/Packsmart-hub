// The shared calculator accepts a complete expression only. No evaluation of
// executable input, workspace access, history, or conversion of missing data.
const number = String.raw`(\d{1,12}(?:\.\d{1,6})?)`;
const math = new RegExp('^' + number + '\\s*([+*/×÷−-]|x|plus|minus|times|divided by)\\s*' + number + '$');
const percentage = new RegExp('^' + number + '\\s*(?:%|per ?cent)\\s+of\\s+(£?)' + number + '$');
const trading = new RegExp('^(?:(?:gross )?margin(?: and markup)?|markup)[,:]? cost £' + number + ',? (?:sell |price |sell for )£' + number + '$');
const units = new RegExp('^(?:convert )?' + number + '\\s*(mg|g|kg|mm|cm|m|km)\\s+(?:in|to)\\s+(mg|g|kg|mm|cm|m|km)$');
const scales = { mg: 1n, g: 1000n, kg: 1000000n, mm: 1n, cm: 10n, m: 1000n, km: 1000000n };
const fixed = value => {
  const [whole, part = ''] = value.split('.');
  return BigInt(whole + part.padEnd(6, '0'));
};
function display(n, d, prefix = '', unit = '') {
  if (!d) return 'Division by zero is undefined.';
  const sign = n < 0n ? '−' : '';
  const value = (n < 0n ? -n : n) * 1000000n;
  const rounded = (value + d / 2n) / d;
  const fraction = String(rounded % 1000000n).padStart(6, '0').replace(/0+$/, '');
  if (n && !rounded) return sign + prefix + String(n < 0n ? -n : n) + '/' + d + unit;
  return (value % d ? '≈ ' : '') + sign + prefix + (rounded / 1000000n) +
    (fraction ? '.' + fraction : '') + unit;
}

export function localAnswer(input) {
  if (typeof input !== 'string' || input.length > 1000) return null;
  const q = input.trim().toLowerCase().replace(/\s+/g, ' ')
    .replace(/^(?:what is|what['’]s|calculate|how much is) /, '').replace(/\s*[?=]$/, '');
  const pct = percentage.exec(q);
  if (pct) return display(fixed(pct[1]) * fixed(pct[3]), 100000000000000n, pct[2]);
  const trade = trading.exec(q);
  if (trade) {
    const cost = fixed(trade[1]), price = fixed(trade[2]);
    const difference = price - cost;
    const percent = base => base ? display(difference * 100n, base, '', '%') : 'undefined (zero base)';
    return 'Gross margin ' + percent(price) + ' · Markup ' + percent(cost) +
      ' · Difference ' + display(difference, 1000000n, '£') + '. Uses only the figures supplied on the same VAT basis.';
  }
  const conversion = units.exec(q);
  if (conversion) {
    const [, amount, from, to] = conversion;
    if (from.endsWith('g') !== to.endsWith('g')) return 'Mass and length measure different things. Choose two units of the same kind.';
    return display(fixed(amount) * scales[from], 1000000n * scales[to], '', ' ' + to);
  }
  const calc = math.exec(q);
  if (!calc) return null;
  const a = fixed(calc[1]), b = fixed(calc[3]);
  switch (calc[2]) {
    case '+': case 'plus': return display(a + b, 1000000n);
    case '-': case '−': case 'minus': return display(a - b, 1000000n);
    case '/': case '÷': case 'divided by': return display(a, b);
    default: return display(a * b, 1000000000000n);
  }
}

if (typeof window !== 'undefined') window.RunvaraCalculate = localAnswer;

// A conservative screen shared by the device and the server. It cannot prove
// that arbitrary free text is anonymous. Only the owner can submit reviewed text.
const privateTerms = /\b(?:packsmart|runvara|my|our|ours|we|workspace|tenant|customers?|contacts?|addresses?|postcodes?|emails?|phone|mobile|orders?|invoices?|tracking|shipments?|suppliers?|accounts?|passwords?|passcodes?|secrets?|tokens?|credentials?|bearer|iban|sort code|api[ _-]?key|access[ _-]?key|private[ _-]?key|session[ _-]?id|card number|bank details|refunds?|approvals?|payroll|inventory|stock|revenue|profit|sales|margins?|spend|payments?)\b/i;
const externalOrCurrent = /\b(?:today|tonight|tomorrow|yesterday|now|this (?:week|month|year)|current(?:ly)?|latest|live|news|weather|exchange rates?|who (?:is|won) (?:the )?(?:president|prime minister)|medical|medication|medicine|symptoms?|diagnos\w*|dosage|dose|legal|lawyer|solicitor|tax|invest\w*|financial|insurance|pension|emergency|safety|security|password|approve|authori[sz]e|buy|pay|send|publish|deploy|delete|cancel|submit|execute|change|update|transfer|book|schedule|run|upload|post|place|call)\b/i;
const identifiers = /[@#<>{}=_\\/:]|\b(?:sk-|pk-|ghp-|www\.|[a-z0-9-]+\.(?:com|uk|org|net|io)\b|[a-z]{1,2}\d[a-z0-9]?\s*\d[a-z]{2}\b)|(?:\d[ .()+-]*){6,}|[a-z0-9-]{28,}|\b\d{1,5}\s+(?:\w+\s+){1,3}(?:street|road|lane|drive|avenue|close|way|st|rd)\b/i;
// Obvious private identifiers must also stay out of paid business briefs.
// Keep the deterministic business review available even when this check fires.
const privateIdentifiers = /\b(?:api[ _-]?key|(?:access|refresh|auth|session)[ _-]?token|client[ _-]?secret|password|bearer\s+\S+|sk-[a-z0-9_-]{10,}|(?:customer|invoice|tracking|shipment|account|order|booking)\s*(?:(?:id|no\.?|number|ref(?:erence)?)\s*)?[:#=-]?\s*(?=[a-z0-9-]*\d)[a-z0-9-]{3,}|[a-z]{2}\d{9}gb)\b|@\S+|#\d{3,}|(?:\d[ \-().]*){10,}|https?:\/\/\S+[?#]\S+/i;
export function containsPrivateDetails(input) {
  if (typeof input !== 'string') return false;
  const plain = input.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ');
  return privateIdentifiers.test(plain);
}
export function allowedGeneralQuestion(question) {
  if (typeof question !== 'string' || !question.trim() || question.length > 1000 ||
      question !== question.trim() || /[\p{C}\p{Zl}\p{Zp}]/u.test(question)) return false;
  const normalized = question.normalize('NFKC').replace(/\s+/g, ' ');
  return normalized.length <= 1000 && localAnswer(normalized) === null &&
    /^(?:who|what|when|where|why|how|which|is|are|can|could|would|do|does|did|explain|describe|define|compare|give|tell|summari[sz]e|write|translate|suggest|list|outline)\b/i.test(normalized) &&
    !containsPrivateDetails(normalized) && !privateTerms.test(normalized) && !externalOrCurrent.test(normalized) && !identifiers.test(normalized);
}
if (typeof window !== 'undefined') window.RunvaraAllowQuestion = allowedGeneralQuestion;
