import { localAnswer } from './commander-calculator.mjs';

// Never accept an apparently complete calculation by truncating a second clause.
export function checkCommandLength(command) {
  const trimmed = String(command ?? '').trim();
  if (trimmed.length > 1000) throw Object.assign(new Error('Enter a command of up to 1,000 characters.'), { status: 400, code: 'COMMAND_TOO_LONG' });
  return trimmed;
}

// Match the entire request. A second clause must still reach normal review.
function quickLookup(input) {
  const q = input.replace(/\s+/g, ' ').replace(/^please /, '').replace(/[?.!]$/, '').trim();
  if (/^(?:how many (?:pending )?approvals (?:are pending|are there|do (?:we|i) have)|(?:count|show|how many) pending approvals|pending approval count)$/.test(q)) return 'compliance';
  if (/^(?:(?:how many|count|show) open orders(?: (?:are there|do (?:we|i) have))?|how many orders are open|open order count)$/.test(q)) return 'operations';
  if (/^(?:stock status|low stock count|how many (?:items|variants|products) are (?:low on|out of) stock)$/.test(q)) return 'stock';
  return null;
}

// The job planner and deterministic brief must interpret the same bounded command.
// This selects analysis only. Provider admission and approval decisions are separate.
export function planCommanderCommand(command) {
  const input = checkCommandLength(command).toLowerCase();
  const answer = localAnswer(input);
  const lookup = quickLookup(input);
  if (answer !== null || lookup) {
    return { agentIds: lookup ? [lookup] : [], requestedTier: 'deterministic', answer,
      spending: false, approvals: lookup === 'compliance', customerData: false };
  }
  const spending = /\b(?:spend(?:ing|s)?|spent|overspend(?:ing)?|expenditure|budgets?|payments?|pay|buy|purchas(?:e|es|ing))\b/.test(input);
  const approvals = /\b(?:approv(?:al[s]?|e[ds]?|ing)|sign[- ]?offs?|sign off|authori[sz]ation[s]?)\b/.test(input);
  // A customer-data review should not implicitly open the customer-service queue.
  // Keep the rest of the command so explicitly combined topics still contribute.
  const subjects = input.replace(/\b(?:(?:customers?|shoppers?|buyers?)(?:['’]s?)?[- ]+(?:personal[- ]+|contact[- ]+)?(?:data|records?|details|information|emails?|addresses)|(?:data|information|records?|details) (?:about|on|for) (?:our |the )?customers?|personal[- ]+(?:data|information|details)|data protection|privacy|consent|pii)\b/g, ' ');
  const customerData = subjects !== input;
  const selected = new Set();
  const matches = (pattern, agents) => { if (pattern.test(subjects)) agents.forEach(id => selected.add(id)); };
  matches(/broken|health|failed|failure|error|warning|credential|login|system|integration|what.?s wrong/, ['health_watch']);
  matches(/stock|inventory|reorder|need next week|running out/, ['stock']);
  matches(/price|pricing|margin|underpriced|overpriced|competitor/, ['pricing']);
  const decisionReview = spending || approvals || customerData;
  if (decisionReview) {
    matches(/\b(?:profit\w*|revenues?|vat|fees?|cash|cost\w*)\b/, ['finance']);
  } else {
    matches(/\b(?:profit\w*|money|revenues?|vat|fees?|cash|cost\w*|wasted)\b/, ['finance', 'pricing', 'sales']);
  }
  matches(/ebay|listing|promoted/, ['ebay']);
  matches(/shopify|checkout/, ['shopify']);
  if (!customerData) matches(/store|collection/, ['shopify']);
  matches(/seo|google|ranking|keyword|index|backlink/, ['seo']);
  matches(/market|campaign|social|advert|promotion/, ['marketing']);
  matches(/customer service|message|complaint|refund|delivery|damaged/, ['customer_service']);
  if (!customerData) matches(/customer/, ['customer_service']);
  matches(/sales|conversion|upsell|bundle|b2b|channel/, ['sales']);
  matches(/supplier|purchase|order stock|lead time|moq/, ['supplier']);
  matches(/operation|shipping|fulfil|fulfill|dispatch|automation|autopilot/, ['operations']);
  matches(/risk|compliance|security|refund|publish|delete/, ['compliance']);
  if (decisionReview) selected.add('compliance');
  matches(/new product|product scout|worth selling|product gate/, ['product_scout', 'supplier', 'pricing', 'seo', 'ebay', 'finance']);

  const businessHealth = /\bbusiness health\b/.test(input) && selected.size === 1 && selected.has('health_watch');
  const broadRequest = /\b(?:sort packsmart|today.?s priorit\w*|daily brief|(?:whole|entire) (?:business|company)|(?:business|company)[- ]wide)\b/.test(input)
    || /\bcheck everything(?:\s+(?:please|now|today))?[?.!]*$/.test(input);
  const wholeAudit = /^(?:(?:please|can|could|you|do|run|perform|give|me|a|the)\s+)*full audit(?: of (?:our |the |my )?(?:business|company|packsmart))?(?:\s+(?:please|now|today))?[?.!]*$/.test(input);
  const generalReview = businessHealth || (!selected.size && (broadRequest || wholeAudit));
  if (generalReview) {
    ['health_watch', 'finance', 'stock', 'pricing', 'shopify', 'ebay', 'sales'].forEach(id => selected.add(id));
  }
  // For an explicitly scoped review with no recognised subject, ask for the
  // subject locally instead of filling a provider brief with default findings.
  if (!selected.size && (/\b(?:review|audit|inspect|check)\s+\S/.test(input) ||
    /^(?:who|why|when|how|which|what|where|explain|define|tell me about)\b|\?$/.test(input))) {
    return { agentIds: [], requestedTier: 'deterministic', spending, approvals, customerData };
  }
  if (!selected.size) ['health_watch', 'finance', 'stock', 'sales'].forEach(id => selected.add(id));

  const quality = decisionReview || /\b(?:strategy|strategic|forecasts?|forecasting)\b/.test(input)
    || (generalReview && /full audit|everything|business health|whole business|entire business|business[- ]wide/.test(input));
  return { agentIds: [...selected], requestedTier: quality ? 'quality' : 'balanced', spending, approvals, customerData };
}
