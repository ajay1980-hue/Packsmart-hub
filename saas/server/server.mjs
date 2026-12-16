import {createLiveSetup,LIVE_SETUP_PATH} from './lib/parcel2go-live-setup.mjs';
import {createParcel2GoOwnerQuoteMount,isParcel2GoOwnerQuotePath} from './lib/parcel2go-owner-quote-mount.mjs';
import {createParcel2GoTrackingOwnerMount,isParcel2GoTrackingPath,assertGenericTrackingDecisionAllowed} from './lib/parcel2go-tracking-owner.mjs';
import {createEntryPreflight,ENTRY_PREFLIGHT_PATH} from './lib/parcel2go-entry-preflight.mjs';
import {createWorkspaceLock} from './lib/workspace-lock.mjs';
import {createLiveCredentialEntryController, LIVE_ENTRY_PATH} from './lib/parcel2go-live-entry-controller.mjs';
import { assertGenericQuoteDecisionAllowed } from './lib/parcel2go-exact-approval.mjs';
import { inspectOrderPeriod, orderFinancialView, editorOrderRecord, FINANCIAL_QUALIFICATION_REASON } from './lib/order-analytics.mjs';
import crypto from 'node:crypto';
import { createMetaProductionController } from './lib/meta-production.mjs';
import { assertLocalDraftStorage, localDraftContext, saveLocalDraft, readLocalDraft } from './lib/marketing-local-draft.mjs';
import fs from 'node:fs/promises';
import http from 'node:http';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import {
  SlidingWindowLimiter,
  assertCsrf,
  clearSessionCookie,
  createEbayOAuthStateToken,
  createSessionToken,
  createConnectorOAuthState,
  verifyConnectorOAuthState,
  parseCookies,
  encryptCredentials,
  hashPasswordAsync,
  normalizeEmail,
  publicConnection,
  safeEqual,
  sanitizeError,
  sessionCookie,
  tokenFromRequest,
  validatePassword,
  verifyEbayOAuthStateToken,
  verifyPasswordAsync,
  verifySessionToken
} from './lib/security.mjs';
import { IntegrationService } from './lib/integrations.mjs';
import { ECONOMICS_FIELDS, ECONOMICS_TEXT_FIELDS, hasAmount } from './lib/profit.mjs';
import {
  APPROVAL_TYPES,
  AUTOMATION_DEFINITIONS,
  OPERATIONS_CALCULATION_VERSION,
  buildDailyBrief,
  deriveOperations,
  integrationMatrix,
  normalizeApprovalRequest,
  onboardingState
} from './lib/operations.mjs';
import { addAudit, createStore, getOrSeed, seedWorkspaceState, isLocalFileStore } from './lib/store.mjs';
import { createLocalBusinessMemory, projectBusinessMemory } from './lib/business-memory.mjs';
import { buildOwnerReasoning } from './lib/owner-reasoning.mjs';
import { createImprovementQueue } from './lib/improvement-queue.mjs';
import { briefHistoryList, briefHistoryIntegrity } from './lib/brief-history.mjs';
import { AGENT_DEFINITIONS, AUTONOMY_LEVELS, agentTeamSnapshot, recordAgentRun, runCommander } from './lib/agents.mjs';
import { questionReady } from './lib/general-question.mjs';
import { checkCommandLength } from './lib/commander-routing.mjs';
import { configureAutopilot, controlSnapshot, detectExceptions, detectOpportunities, ensureControl, governedApproval, modifyApproval, putDecision, requestOpportunityApproval, setExceptionStatus } from './lib/control.mjs';
import { recordWork } from './lib/events.mjs';
import { createOrderRecoveryRunner, orderRecoveryActor, publicOrderRecoveryObservation } from './lib/shopify-order-recovery-run.mjs';
import { createScheduler, monitoredSync } from './lib/scheduler.mjs';
import { assertEbayReadAdmission, ebayErrorCooldown, ebayReadCooldown, mergeEbayReadCooldown } from './lib/ebay-read-cooldown.mjs';
import { createAgentOperations } from './lib/agent-ops.mjs';
import { closePacksmartServer } from './lib/server-shutdown.mjs';
import { createStartupPolicy, QUIET_STARTUP_RESPONSE } from './lib/startup-mode.mjs';
import { quietCommercePreview } from './lib/quiet-commerce-preview.mjs';
import { assertQuietOwnerWorkspace, quietOwnerWorkspaceAvailable } from './lib/quiet-owner-workspace.mjs';
import { quietBusinessReview } from './lib/quiet-business-review.mjs';
import { OWNER_PRODUCT_READINESS_PATH } from './lib/owner-product-readiness.mjs';
import { CATALOGUE_PATH, createCatalogueImporter, catalogueStatus } from './lib/shopify-catalogue-import.mjs';
import { catalogueEvidenceRejectionReason } from './lib/shopify-catalogue-evidence.mjs';
import { SHOPIFY_DIAGNOSTIC_PATH, shopifyCredentialDiagnostic } from './lib/shopify-credential-metadata.mjs';
import { SHOPIFY_TOKEN_PATH, createShopifyTokenExchange } from './lib/shopify-token-exchange.mjs';
import {createShopifyRuntimeRenewal,runtimeRenewalAction,readRuntimeRenewalBody,SHOPIFY_RUNTIME_RENEWAL_PATH} from './lib/shopify-renewal-runtime.mjs';
import {assertRuntimeRenewalOwner,assertRuntimeRenewalIdentity,RUNTIME_RENEWAL_WORKSPACE} from './lib/shopify-renewal-runtime-permit.mjs';
import { PARCEL2GO_ENTRY_PATH, parcel2GoEntryStatus, parseParcel2GoEntry, saveParcel2GoEntry } from './lib/parcel2go-credential-entry.mjs';
import { PARCEL2GO_QUOTE_PATH, parcel2GoQuoteStatus, parseParcel2GoQuoteSubmission, runParcel2GoOwnerQuote } from './lib/parcel2go-quote-owner.mjs';
import { PILOT_BASE, isMaintenanceApproval, runQuietApprovalPilot } from './lib/quiet-approval-pilot.mjs';
import { CREATIVE_PILOT_BASE, creativePilotAction, runQuietCreativePilot } from './lib/quiet-creative-pilot.mjs';
import { prepareApprovalRequest, findApprovalRequest, createApprovalRequest } from './lib/approval-request.mjs';
import { createAiProvider } from './lib/ai-provider.mjs';
import { publicModelCatalog } from './lib/ai-economics.mjs';
import { CONNECTORS, connector, connectionCentre, connectionSettings, connectionError, validateAreas, saveConnectionSettings, activateConnection, disconnectConnection, beginConnectionSync, recoveryFor } from './lib/connection-centre.mjs';
import { proposeConnectionWrite, executeConnectionWrite, previewShopifyTagTest, readManualContentRequest,
  prepareObjectiveContentRequest, readObjectiveContentRequest } from './lib/connection-writes.mjs';
import { createGovernedRecordStage, assertGovernedRecordCreation, GOVERNED_RECORDS_PAUSED_MESSAGE } from './lib/governed-record-stage.mjs';
import { assertContentPilotConfiguration, assertContentProducerAdmission } from './lib/content-pilot.mjs';
import { isDescriptionEdit } from './lib/description-edit.mjs';
import { objectiveContentContext } from './lib/objective-content-source.mjs';
import { costSourceReviewContext, prepareCostSourceReview, publicEconomicsSources, publicCostSourceHistory, productCostSourceReviews } from './lib/cost-source-review.mjs';
import { createCostSourceStage, costSourceCreationEnabled, assertCostSourceCreation, COST_SOURCE_REVIEW_PAUSED_MESSAGE } from './lib/cost-source-stage.mjs';
import { publicConnectionWrite, publicApproval } from './lib/action-display.mjs';

import { launchMode, publicLaunch, issueInvite, validateInvite, requireLaunchAdmin } from './lib/launch.mjs';
import { onboardingJourney, saveOnboardingJourney } from './lib/onboarding.mjs';
import { intelligentConnections, providerReadiness, doctorNotifications, recommendations } from './lib/connection-intelligence.mjs';
import { queueFirstSync, runFirstSync } from './lib/connection-doctor.mjs';
import { disconnectMarketingProvider, draftMarketingCampaign, ensureMarketing, marketingCreativeCycle, marketingSnapshot, marketingRuntimeEnv, saveCanvaTemplate, saveMarketingProvider, testStoredMarketingProvider, updateMarketingSettings } from './lib/marketing.mjs';
import { reviewMetaMarketingCampaign } from './lib/marketing-campaign-review.mjs';
import { createCreativeIssuer, creativeAllowancesEnabled, creativeAllowanceError } from './lib/creative-allowance.mjs';
import { previewMetaMarketingPublication, prepareMetaMarketingPublication, readMetaMarketingPublication, metaPublicationChoices } from './lib/marketing-publication.mjs';
import { metaPublicationObservations, assertMetaObservationSimulation } from './lib/meta-publication-observation.mjs';
import { assertMetaContainerObserverMock, previewMetaContainerObserver, runMetaContainerObserver } from './lib/meta-container-observer.mjs';
import { addWebIntelligenceTarget, ensureWebIntelligence, runWebIntelligence, setWebIntelligenceTargetActive, updateWebIntelligenceSettings, webIntelligenceSnapshot } from './lib/web-intelligence.mjs';
import { canvaAuthorizationUrl, canvaRedirect, requestCanvaTokens, storeCanvaTokens, saveCanvaApplication, refreshCanvaCredentials } from './lib/marketing-oauth.mjs';
import { listCanvaBrandTemplates, advanceCampaignCreatives } from './lib/marketing-providers.mjs';
import { buildSupportReply, validateSupportInput, supportNeedsOrders, supportProductRequest, SUPPORT_ORIGINS, PUBLIC_SUPPORT_WORKSPACE, supportUnavailable } from './lib/customer-support.mjs';
import { PRODUCT_ONLY_SUPPORT_PATH, validateProductOnlyInput, productOnlySupportReply } from './lib/support-product-facts.mjs';
import { revenueEngineSnapshot, createLead, createQuote, recordIntentEvent, recordAttributionTouch, createExperiment, createOpportunityExperiment, recordExperimentMeasurement, verifyExperimentMeasurement } from './lib/revenue-engine.mjs';
import { deriveBusinessState } from './lib/business-state.mjs';
import { deriveBusinessGraph, deriveBusinessGraphSummary } from './lib/business-graph.mjs';
import { upsertBusinessObjective, businessObjectivesSnapshot, evaluateObjectivePlan } from './lib/business-objectives.mjs';
import { deriveOpportunityQueue } from './lib/opportunity-engine.mjs';
import { runGrowthCouncil } from './lib/growth-council.mjs';
import { deriveImpact } from './lib/impact-engine.mjs';
import { derivePortfolioAllocation } from './lib/portfolio-engine.mjs';
import { deriveExecutionPlan } from './lib/execution-plan.mjs';
import { deriveLearning } from './lib/learning-engine.mjs';
import { supportsReviewedActions, supportsReviewedActionSource, resolveRecordedActionEvidence, validateActionSelection } from './lib/reviewed-action-evidence.mjs';
import { publicBusinessOutcomeEvidence, publicBusinessOutcomeReview, selectedProtectedReceiptEvidence, outcomeContentSourceReadOptions, OUTCOME_RECEIPT_LINK_CONTRACT } from './lib/business-outcome-store.mjs';
import { prepareExperimentOutcomeMeasurement, assessExperimentOutcomeMeasurement } from './lib/experiment-measurements.mjs';
import { evidenceInWorkspace } from './lib/business-evidence-scope.mjs';

const CUSTOMER_ZERO_WORKSPACE = 'packsmart-solutions';
const VERSION = '6.15.2';
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

const STATIC_FILES = new Map([
  ['/parcel2go-live-setup.html', ['saas/parcel2go-live-setup.html', 'text/html; charset=utf-8']],
  ['/parcel2go-live-setup-ui.js', ['saas/parcel2go-live-setup-ui.js', 'text/javascript; charset=utf-8']],
  ['/parcel2go-entry-preflight.html', ['saas/parcel2go-entry-preflight.html', 'text/html; charset=utf-8']],
  ['/parcel2go-entry-preflight-ui.js', ['saas/parcel2go-entry-preflight-ui.js', 'text/javascript; charset=utf-8']],
  ['/parcel2go-live-entry.html', ['saas/parcel2go-live-entry.html', 'text/html; charset=utf-8']],
  ['/parcel2go-live-entry-ui.js', ['saas/parcel2go-live-entry-ui.js', 'text/javascript; charset=utf-8']],
  ['/', ['saas/index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['saas/index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['saas/app.js', 'text/javascript; charset=utf-8']],
  ['/commander-questions.js', ['saas/commander-questions.js', 'text/javascript; charset=utf-8']],
  ['/commander-calculator.mjs', ['saas/server/lib/commander-calculator.mjs', 'text/javascript; charset=utf-8']],
  ['/dispatch-memory-ui.js', ['saas/dispatch-memory-ui.js', 'text/javascript; charset=utf-8']],
  ['/improvement-queue-ui.js', ['saas/improvement-queue-ui.js', 'text/javascript; charset=utf-8']],
  ['/shopify-runtime-renewal-ui.js', ['saas/shopify-runtime-renewal-ui.js', 'text/javascript; charset=utf-8']],
  ['/approval-request-ui.js', ['saas/approval-request-ui.js', 'text/javascript; charset=utf-8']],
  ['/maintenance-approval-ui.js', ['saas/maintenance-approval-ui.js', 'text/javascript; charset=utf-8']],
  ['/maintenance-creative-ui.js', ['saas/maintenance-creative-ui.js', 'text/javascript; charset=utf-8']],
  ['/creative-allowance-ui.js', ['saas/creative-allowance-ui.js', 'text/javascript; charset=utf-8']],
  ['/presentation.js', ['saas/presentation.js', 'text/javascript; charset=utf-8']],
  ['/control-ui.js', ['saas/control-ui.js', 'text/javascript; charset=utf-8']],
  ['/outcomes-ui.js', ['saas/outcomes-ui.js', 'text/javascript; charset=utf-8']],
  ['/activity-ui.js', ['saas/activity-ui.js', 'text/javascript; charset=utf-8']],
  ['/brief-history-ui.js', ['saas/brief-history-ui.js', 'text/javascript; charset=utf-8']],
  ['/connections-ui.js', ['saas/connections-ui.js', 'text/javascript; charset=utf-8']],
  ['/parcel2go-entry-ui.js', ['saas/parcel2go-entry-ui.js', 'text/javascript; charset=utf-8']],
  ['/parcel2go-quote-ui.js', ['saas/parcel2go-quote-ui.js', 'text/javascript; charset=utf-8']],
  ['/meta-production-ui.js', ['saas/meta-production-ui.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['saas/styles.css', 'text/css; charset=utf-8']],
  ['/commander-questions.css', ['saas/commander-questions.css', 'text/css; charset=utf-8']],
  ['/favicon.svg', ['saas/favicon.svg', 'image/svg+xml']]
]);

function matchesStaticEtag(ifNoneMatch, etag) {
  if (typeof ifNoneMatch !== 'string') return false;
  const value = ifNoneMatch.replace(/^[ \t]+|[ \t]+$/g, '');
  if (value === '*') return true;
  // If-None-Match uses weak comparison. Parse quoted tags without splitting
  // embedded commas; ignore empty list members and reject malformed fields.
  const members = /[ \t]*(?:(?:W\/)?("[\x21\x23-\x7e\x80-\xff]*"))?[ \t]*(?:,|$)/gy;
  let matched = false;
  while (members.lastIndex < value.length) {
    const member = members.exec(value);
    if (!member || !member[0].length) return false;
    if (member[1] === etag) matched = true;
  }
  return matched;
}

const PLANS = Object.freeze({
  starter: { name: 'Starter', indicativeMonthlyGbp: 29, features: ['1 workspace', 'Shopify connection', 'Profit and approval controls'] },
  growth: { name: 'Growth', indicativeMonthlyGbp: 79, features: ['All Starter features', 'eBay and social commerce', 'Daily operations brief'] },
  pro: { name: 'Pro', indicativeMonthlyGbp: 149, features: ['All Growth features', 'Advanced automation', 'Priority support'] }
});

function truthy(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value || '').toLowerCase());
}

function clamp(value, minimum, maximum, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(minimum, Math.min(maximum, number)) : fallback;
}

function cleanEconomics(value = {}) {
  const clean = {};
  for (const field of ECONOMICS_FIELDS) {
    if (!Object.hasOwn(value, field)) continue;
    const raw = value[field];
    if (raw === '' || raw === null || raw === undefined) clean[field] = '';
    else {
      const number = hasAmount(raw) ? Number(raw) : NaN;
      const maximum = ['marginFloor', 'supplierVatRate'].includes(field) ? 100 : field === 'boxQuantity' ? 100000000 : 1000000;
      if (!Number.isFinite(number) || number < 0 || number > maximum) {
        throw Object.assign(new Error(`Invalid ${field} value`), { status: 400, code: 'VALIDATION_FAILED' });
      }
      // Unit inputs can contain sub-penny source costs. Keep the admitted
      // number; rounding each unit here changes later quantity aggregates.
      clean[field] = number;
    }
  }
  for (const field of ECONOMICS_TEXT_FIELDS) {
    if (!Object.hasOwn(value, field)) continue;
    clean[field] = text(value[field], field === 'notes' ? 1000 : 160);
  }
  if (Object.hasOwn(value, 'supplierVatRecoverable')) {
    if (value.supplierVatRecoverable === '' || value.supplierVatRecoverable === null || value.supplierVatRecoverable === undefined) clean.supplierVatRecoverable = null;
    else if (value.supplierVatRecoverable === true || value.supplierVatRecoverable === 'true') clean.supplierVatRecoverable = true;
    else if (value.supplierVatRecoverable === false || value.supplierVatRecoverable === 'false') clean.supplierVatRecoverable = false;
    else throw Object.assign(new Error('Invalid supplier VAT recovery treatment'), { status: 400, code: 'VALIDATION_FAILED' });
  }
  return clean;
}

function cleanOrderCosts(value = {}) {
  const clean = {};
  for (const field of ['actualShippingCost', 'paymentFees', 'channelFees', 'advertisingCost', 'otherVariableCosts']) {
    if (!Object.hasOwn(value, field)) continue;
    const raw = value[field];
    if (raw === '' || raw === null || raw === undefined) clean[field] = null;
    else {
      const number = hasAmount(raw) ? Number(raw) : NaN;
      if (!Number.isFinite(number) || number < 0 || number > 10000000) throw Object.assign(new Error(`Invalid ${field} value`), { status: 400, code: 'VALIDATION_FAILED' });
      clean[field] = Number(number.toFixed(4));
    }
  }
  return clean;
}

function text(value, max = 200) {
  return String(value || '').trim().slice(0, max);
}

function cleanShopifyCredentials(value) {
  const storeDomain = text(value?.storeDomain, 253).toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
  const clientId = text(value?.clientId, 200);
  const clientSecret = String(value?.clientSecret || '').trim();
  const accessToken = String(value?.accessToken || '').trim();
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(storeDomain)) {
    throw Object.assign(new Error('Enter the permanent .myshopify.com store domain'), { status: 400, code: 'SHOPIFY_DOMAIN_INVALID' });
  }
  if (accessToken) {
    if (clientId || clientSecret) throw Object.assign(new Error('Use either an Admin API access token or client credentials, not both'), { status: 400, code: 'SHOPIFY_AUTH_METHOD_AMBIGUOUS' });
    if (accessToken.length < 16 || accessToken.length > 512 || /\s/.test(accessToken)) {
      throw Object.assign(new Error('The Shopify Admin API access token is incomplete or contains spaces'), { status: 400, code: 'SHOPIFY_ACCESS_TOKEN_INVALID' });
    }
    return { storeDomain, accessToken };
  }
  if (!clientId) throw Object.assign(new Error('Enter the Shopify Client ID, or use an Admin API access token'), { status: 400, code: 'SHOPIFY_CLIENT_ID_REQUIRED' });
  if (!/^[A-Za-z0-9_-]{8,200}$/.test(clientId)) throw Object.assign(new Error('The Shopify Client ID is incomplete or contains invalid characters'), { status: 400, code: 'SHOPIFY_CLIENT_ID_INVALID' });
  if (!clientSecret) throw Object.assign(new Error('Enter the Shopify Client secret'), { status: 400, code: 'SHOPIFY_CLIENT_SECRET_REQUIRED' });
  if (clientSecret.length < 16 || clientSecret.length > 512 || /\s/.test(clientSecret)) throw Object.assign(new Error('The Shopify Client secret is incomplete or contains spaces'), { status: 400, code: 'SHOPIFY_CLIENT_SECRET_INVALID' });
  return { storeDomain, clientId, clientSecret };
}

function cleanEbayCredentials(value) {
  let parsed;
  try { parsed = new URL(text(value?.baseUrl, 2048)); }
  catch { throw Object.assign(new Error('Enter the HTTPS URL of the existing eBay Manager backend'), { status: 400, code: 'EBAY_URL_INVALID' }); }
  const hostname = parsed.hostname.toLowerCase();
  const ipHostname = hostname.replace(/^\[|\]$/g, '');
  if (
    parsed.protocol !== 'https:' || parsed.username || parsed.password ||
    isIP(ipHostname) || hostname === 'localhost' || hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') || hostname.endsWith('.internal')
  ) {
    throw Object.assign(new Error('The eBay Manager must use a public HTTPS URL without embedded credentials'), { status: 400, code: 'EBAY_URL_INVALID' });
  }
  const expectedAccount = text(value?.expectedAccount, 100);
  if (!/^[A-Za-z0-9._-]{2,100}$/.test(expectedAccount)) {
    throw Object.assign(new Error('Enter the expected eBay seller username'), { status: 400, code: 'EBAY_ACCOUNT_INVALID' });
  }
  const apiToken = String(value?.apiToken || '').trim();
  if (apiToken.length > 2048 || /[\r\n]/.test(apiToken)) {
    throw Object.assign(new Error('The eBay Manager API token is invalid'), { status: 400, code: 'EBAY_TOKEN_INVALID' });
  }
  return { baseUrl: parsed.origin, expectedAccount, apiToken };
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    passwordChangeRequired: Boolean(user.passwordChangeRequired)
  };
}

function csvCell(value) {
  let string = value === null || value === undefined ? '' : String(value);
  if (typeof value === 'string' && /^[\s]*[=+@\-]/.test(string)) string = `'${string}`;
  return /[",\r\n]/.test(string) ? `"${string.replaceAll('"', '""')}"` : string;
}

function accountingCsv(state) {
  const inspection = inspectOrderPeriod(state, { startAt: '1970-01-01T00:00:00.000Z', endAt: new Date().toISOString() });
  // Existing financial columns remain present but cannot claim accounting
  // amounts. Exact normalized fields are separate, explicitly recorded columns.
  const headings = [
    'order_id', 'order_date', 'channel', 'financial_status', 'gross_revenue', 'net_revenue',
    'vat_tax', 'refunds', 'shipping_charged', 'landed_cost', 'packing_cost', 'handling_cost',
    'actual_shipping_cost', 'payment_fees', 'channel_fees', 'advertising_cost', 'other_variable_cost',
    'gross_profit', 'operating_contribution', 'margin_percent', 'profit_basis', 'missing_inputs',
    'source_identity_hash', 'cancelled', 'recorded_currency', 'currency_status', 'source_period_status',
    'period_start_utc', 'period_end_utc_exclusive', 'retained_cohort_complete', 'financial_qualification',
    'numeric_cost_inputs_complete', 'recorded_total', 'recorded_current_total', 'recorded_refunds',
    'recorded_tax', 'recorded_current_tax', 'recorded_discounts', 'recorded_shipping_charged',
    'recorded_net_total', 'recorded_net_ex_current_tax', 'known_recorded_amounts', 'unknown_recorded_amounts',
    'excluded_conflicting_identities', 'scan_complete', 'output_complete', 'eligibility_resolved',
    'excluded_scope_rows', 'missing_identity_rows', 'invalid_date_orders', 'available_source_rows', 'scanned_source_rows',
    'refund_field_basis', 'tax_field_basis'
  ];
  const evidence = inspection.evidence;
  if (!inspection.rows.length && !evidence?.completeness.retainedCohortComplete) throw Object.assign(new Error('Recorded evidence export unavailable: no eligible rows and scan, identity or collection evidence is incomplete'), { status: 409, code: 'ORDER_EVIDENCE_INCOMPLETE' });
  const rows = inspection.rows.map(row => {
    const order = editorOrderRecord(row.order), values = row.recordedAmounts;
    const monetary = Object.values(values);
    return [order.name || order.id, row.createdAt, row.provider, row.financialStatus,
      ...Array(16).fill(null), 'unqualified_normalized_order_evidence', FINANCIAL_QUALIFICATION_REASON,
      row.identityHash, row.cancelled, row.currency, row.currency ? 'unverified_recorded_code' : 'missing_or_malformed', 'unverified',
      inspection.period.startAt, inspection.period.endAt, evidence.completeness.retainedCohortComplete, 'unavailable', row.costNumbersComplete,
      ...['total', 'currentTotal', 'refunds', 'tax', 'currentTax', 'discounts', 'shippingCharged', 'netTotal', 'netTotalExCurrentTax'].map(field => values[field]),
      monetary.filter(value => value !== null).length, monetary.filter(value => value === null).length,
      evidence.counts.conflictingIdentities, evidence.completeness.scanComplete, evidence.completeness.outputComplete, evidence.completeness.eligibilityResolved,
      evidence.counts.invalidScopeRows + evidence.counts.invalidLineScopeOrders, evidence.counts.missingIdentityRows, evidence.counts.invalidDateOrders, evidence.counts.availableOrders, evidence.counts.scannedOrders,
      'unverified_may_be_derived', 'unverified_original_or_current'
    ].map(csvCell).join(',');
  });
  return [headings.join(','), ...rows].join('\r\n') + '\r\n';
}

function stripeConfigured(env) {
  return Boolean(env.STRIPE_SECRET_KEY && env.APP_PUBLIC_URL && (
    env.STRIPE_PRICE_STARTER || env.STRIPE_PRICE_GROWTH || env.STRIPE_PRICE_PRO
  ));
}

function stripePrice(env, plan) {
  return {
    starter: env.STRIPE_PRICE_STARTER,
    growth: env.STRIPE_PRICE_GROWTH,
    pro: env.STRIPE_PRICE_PRO
  }[plan] || null;
}

async function createStripeCheckout(env, session, plan) {
  const price = stripePrice(env, plan);
  if (!truthy(env.BILLING_CHECKOUT_ENABLED)) {
    throw Object.assign(new Error('Paid checkout is disabled during customer-zero testing'), { status: 403, code: 'BILLING_DISABLED' });
  }
  if (!env.STRIPE_SECRET_KEY || !price || !env.APP_PUBLIC_URL) {
    throw Object.assign(new Error('Stripe checkout is not configured for this plan'), { status: 503, code: 'BILLING_NOT_CONFIGURED' });
  }
  const params = new URLSearchParams();
  params.set('mode', 'subscription');
  params.set('line_items[0][price]', price);
  params.set('line_items[0][quantity]', '1');
  params.set('success_url', `${env.APP_PUBLIC_URL.replace(/\/$/, '')}/?billing=success`);
  params.set('cancel_url', `${env.APP_PUBLIC_URL.replace(/\/$/, '')}/?billing=cancelled`);
  params.set('customer_email', session.email);
  params.set('client_reference_id', session.workspaceId);
  params.set('metadata[workspace_id]', session.workspaceId);
  params.set('metadata[plan]', plan);
  params.set('subscription_data[metadata][workspace_id]', session.workspaceId);
  params.set('subscription_data[metadata][plan]', plan);

  const response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: params,
    signal: AbortSignal.timeout(20000)
  });
  let data = {};
  try { data = await response.json(); } catch {}
  if (!response.ok || !data.url) {
    throw Object.assign(new Error('Stripe checkout creation failed'), { status: 502, code: 'STRIPE_REQUEST_FAILED' });
  }
  return { id: data.id, url: data.url };
}

function verifyStripeSignature(env, raw, header) {
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !header) return false;
  const parsed = {};
  for (const part of String(header).split(',')) {
    const [key, value] = part.split('=');
    if (key && value && parsed[key] === undefined) parsed[key] = value;
  }
  const timestamp = Number(parsed.t);
  const signature = parsed.v1;
  if (!timestamp || !signature || Math.abs(Math.floor(Date.now() / 1000) - timestamp) > 300) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${raw.toString('utf8')}`).digest('hex');
  return safeEqual(signature, expected);
}

export function createPacksmartServer(customEnv = process.env, options = {}) {
  const env = { ...customEnv };
  const startupPolicy = createStartupPolicy(env, STATIC_FILES.keys());
  const governedRecordStage = createGovernedRecordStage(env);
  // No production issuer/config parser is installed. Only trusted composition
  // can supply a reviewed opaque pilot; broad producer admission must stay off.
  const contentPilot = options.contentPilot ?? null;
  const metaObservationSimulation = options.metaObservationSimulation ?? null;
  if (metaObservationSimulation !== null) assertMetaObservationSimulation(metaObservationSimulation);
  if (contentPilot !== null) assertContentPilotConfiguration(contentPilot, governedRecordStage);
  const costSourceStage = createCostSourceStage(env);
  const store = options.store || createStore(env, { fetchImpl: options.fetchImpl });
  const dispatchMemoryRehearsal = options.dispatchMemoryRehearsal ?? null;
  const stockMemoryRehearsal = options.stockMemoryRehearsal ?? null;
  const businessMemoryRehearsal = options.businessMemoryRehearsal ?? false;
  const improvementEnabled = options.improvementLoopRehearsal === true;
  if (typeof businessMemoryRehearsal !== 'boolean') throw new Error('Invalid memory fixture mode');
  if ((dispatchMemoryRehearsal !== null || stockMemoryRehearsal !== null || businessMemoryRehearsal || improvementEnabled) &&
      (env.NODE_ENV !== 'test' || !isLocalFileStore(store) || env.SUPABASE_URL || env.SUPABASE_SERVICE_ROLE_KEY || options.schedulerEnabled !== false ||
       options.agentOpsEnabled !== false ||
       (dispatchMemoryRehearsal !== null && typeof dispatchMemoryRehearsal.queue !== 'function') ||
       (stockMemoryRehearsal !== null && typeof stockMemoryRehearsal !== 'function'))) {
    throw new Error('Dispatch memory requires a local test fixture');
  }
  const localBusinessMemory = businessMemoryRehearsal ? createLocalBusinessMemory({
    store, env, schedulerEnabled: options.schedulerEnabled, agentOpsEnabled: options.agentOpsEnabled
  }) : null;
  const improvementQueue = improvementEnabled ? createImprovementQueue({store}) : null;
  function withRehearsalMemory(payload, auth, req) {
    if ((!dispatchMemoryRehearsal && !stockMemoryRehearsal && !businessMemoryRehearsal && !improvementEnabled) || auth.user.role !== 'owner' ||
      auth.user.active !== true || auth.state.users.filter(user => user.id === auth.session.sub).length !== 1 ||
      Number(auth.user.sessionVersion || 1) !== Number(auth.session.sessionVersion || 1) || auth.user.passwordChangeRequired || auth.state.workspace.id !== auth.session.workspaceId ||
      req.socket.localAddress !== '127.0.0.1' || req.socket.remoteAddress !== '127.0.0.1') return payload;
    const workspaceId=auth.state.workspace.id, now=Date.now(), updates={};
    if (!evidenceInWorkspace(auth.state,workspaceId) || !evidenceInWorkspace(auth.state.workspace,workspaceId) ||
        !evidenceInWorkspace(auth.user,workspaceId) || auth.user.id !== auth.session.sub ||
        !Number.isSafeInteger(auth.session.exp) || auth.session.exp * 1000 <= now) return payload;
    if (improvementEnabled) payload = {...payload, improvementQueueAvailable:true};
    if (businessMemoryRehearsal) {
      try { updates.businessMemory=projectBusinessMemory(auth.state,now); }
      catch { updates.businessMemory={schema:'business-memory-display/v1',coverage:'unavailable',actions:[],completed:[]}; }
      if (improvementEnabled) updates.reasoningBrief=buildOwnerReasoning(auth.state,workspaceId,now);
    }
    try {
      const source=dispatchMemoryRehearsal?.queue(workspaceId,now);
      if (source?.schema==='dispatch-memory/v1' && ['recorded_jobs','partial'].includes(source.coverage) &&
        Array.isArray(source.items)) {
        const items=source.items.slice(0,200).map(({orderRef,owner,dueAt,status,urgency,nextAction})=>
          ({orderRef,owner,dueAt,status,urgency,nextAction}));
        updates.dispatchMemory={schema:source.schema,coverage:source.coverage,items};
      }
    } catch { /* No data is safer than a fabricated empty state. */ }
    try {
      const plans=stockMemoryRehearsal?.(workspaceId,now);
      const permitted=new Set(['check_reorder_threshold','check_available_stock','check_supplier_follow_up',
        'review_reorder','review_supplier_follow_up']);
      if (Array.isArray(plans) && plans.length<=50 && plans.every(plan=>plan?.workspaceId===workspaceId &&
        plan.schema==='runvara-stock-memory-plan/v1' && plan.externalWrites===false &&
        typeof plan.sku==='string' && Array.isArray(plan.suggestions) && plan.suggestions.length<=5)) {
        updates.stockMemory={schema:'stock-memory-display/v1',items:plans.flatMap(plan=>plan.suggestions
          .filter(row=>row?.execution==='review_only' && permitted.has(row.code) && typeof row.reason==='string')
          .map(({reason,code})=>({sku:plan.sku,reason,code})))};
      }
    } catch { /* No data is safer than a fabricated empty state. */ }
    return Object.keys(updates).length?{...payload,dashboard:{...payload.dashboard,...updates}}:payload;
  }
  if(startupPolicy.quietOwnerProductReadiness&&(store.provider!=='supabase'||typeof store.getIdentity!=='function'||typeof store.getOwnerProductReadiness!=='function')) {
    throw Object.assign(new Error('Owner product readiness requires bounded identity and product readers'),{code:'QUIET_OWNER_PRODUCT_READINESS_UNAVAILABLE'});
  }
  if (startupPolicy.approvalPilot && store.provider !== 'supabase') throw Object.assign(new Error('Maintenance pilot requires Supabase persistence'), { code: 'QUIET_APPROVAL_PILOT_UNAVAILABLE' });
  if (startupPolicy.quietPublicSupport && (store.provider !== 'supabase' || typeof store.getPublicSupportOrders !== 'function')) {
    throw Object.assign(new Error('Quiet public support requires the bounded Supabase reader'), { code:'QUIET_PUBLIC_SUPPORT_UNAVAILABLE' });
  }
  if(startupPolicy.quietSupportProducts&&typeof store.getPublicSupportProduct!=='function') {
    throw Object.assign(new Error('Product support requires its bounded saved-product reader'),{code:'QUIET_SUPPORT_PRODUCTS_UNAVAILABLE'});
  }
  if(startupPolicy.quietProductOnlySupport&&(store.provider!=='supabase'||typeof store.getPublicSupportProduct!=='function')) {
    throw Object.assign(new Error('Product-only support requires the bounded Supabase product reader'),{code:'QUIET_PRODUCT_ONLY_SUPPORT_UNAVAILABLE'});
  }
  const metaContainerObserverMock = options.metaContainerObserverMock ?? null;
  if (metaContainerObserverMock !== null) assertMetaContainerObserverMock(metaContainerObserverMock,store,env);
  const localDraftStorage = options.localDraftStorage ?? null;
  if (localDraftStorage !== null) assertLocalDraftStorage(localDraftStorage, store, env, repoRoot);
  const integrations = options.integrations || new IntegrationService(env, { fetchImpl: options.fetchImpl || fetch, repoRoot });
  const orderRecovery = createOrderRecoveryRunner({store,integrations,env});
  const catalogueImporter = createCatalogueImporter({store,integrations,env,policy:startupPolicy.catalogue,fetchImpl:options.fetchImpl || fetch});
  const shopifyTokenExchange = createShopifyTokenExchange({store,integrations,env,policy:startupPolicy.shopifyTokenExchange,fetchImpl:options.fetchImpl || fetch});
  const aiProvider = options.aiProvider || createAiProvider({ env, store, fetchImpl: options.fetchImpl || fetch });
  const isProduction = env.NODE_ENV === 'production';
  const secureCookies = isProduction || String(env.APP_PUBLIC_URL || '').startsWith('https://');
  const publicUrl = env.APP_PUBLIC_URL || (secureCookies ? 'https://packsmart-ops.onrender.com' : 'http://localhost:8787');
  const metaProduction = createMetaProductionController({env, store, integrations});
  const metaAssetLimiter = new SlidingWindowLimiter({limit: 30, windowMs: 60000, blockMs: 60000});
  const allowBearer = truthy(env.ALLOW_BEARER_AUTH);
  const loginLimiter = new SlidingWindowLimiter({
    limit: clamp(env.LOGIN_ATTEMPT_LIMIT, 3, 30, 8),
    windowMs: clamp(env.LOGIN_WINDOW_MS, 60000, 86400000, 15 * 60 * 1000),
    blockMs: clamp(env.LOGIN_BLOCK_MS, 60000, 86400000, 15 * 60 * 1000)
  });
  const activationLimiter = new SlidingWindowLimiter({
    limit: clamp(env.ACTIVATION_ATTEMPT_LIMIT, 3, 20, 6),
    windowMs: clamp(env.ACTIVATION_WINDOW_MS, 60000, 86400000, 15 * 60 * 1000),
    blockMs: clamp(env.ACTIVATION_BLOCK_MS, 60000, 86400000, 30 * 60 * 1000)
  });
  const locks = new Map();
  let draining = false, drainPromise;
  const requests = new Set(), integrityTasks = new Set();
  const apiLimiter = new SlidingWindowLimiter({ limit: 240, windowMs: 60000, blockMs: 60000 });
  const activityReadLimiter = new SlidingWindowLimiter({ limit: 10, windowMs: 60000, blockMs: 60000 });
  const commandLimiter = new SlidingWindowLimiter({ limit: 10, windowMs: 60000, blockMs: 60000 });
  const objectiveReviewLimiter = new SlidingWindowLimiter({ limit: 3, windowMs: 60000, blockMs: 60000 });
  const connectionWriteLimiter = new SlidingWindowLimiter({ limit: 10, windowMs: 3600000, blockMs: 3600000 });
  const contentRequestReadLimiter = new SlidingWindowLimiter({ limit: 20, windowMs: 60000, blockMs: 60000 });
  const objectiveContentLimiter = new SlidingWindowLimiter({ limit: 20, windowMs: 60000, blockMs: 60000 });
  const costSourceLimiter = new SlidingWindowLimiter({ limit: 20, windowMs: 60000, blockMs: 60000 });
  const automationArchiveLimiter = new SlidingWindowLimiter({ limit: 10, windowMs: 60000, blockMs: 60000 });
  const outcomeReadLimiter = new SlidingWindowLimiter({ limit: 10, windowMs: 60000, blockMs: 60000 });
  const outcomeDraftLimiter = new SlidingWindowLimiter({ limit: 5, windowMs: 60000, blockMs: 60000 });
  const outcomePublicationLimiter = new SlidingWindowLimiter({ limit: 3, windowMs: 60000, blockMs: 60000 });
  const signupLimiter = new SlidingWindowLimiter({ limit: 10, windowMs: 60000, blockMs: 60000 });
  const supportLimiter = new SlidingWindowLimiter({ limit: 20, windowMs: 60000, blockMs: 5 * 60000 });
  let healthPending;
  let healthSnapshot;
  const startedAt = new Date().toISOString();

  function headers(contentType = 'application/json; charset=utf-8', cache = 'no-store') {
    return {
      'Content-Type': contentType,
      'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
      ...(secureCookies ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {})
    };
  }

  function send(res, status, body, extraHeaders = {}) {
    const payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    res.writeHead(status, { ...headers(), ...extraHeaders });
    res.end(payload);
  }

  function redirectHome(res, ebayResult) {
    const location = new URL('/', publicUrl);
    location.searchParams.set('ebay', ebayResult);
    res.writeHead(303, {
      ...headers('text/plain; charset=utf-8'),
      Location: location.toString()
    });
    res.end('Returning to Packsmart Ops');
  }

  async function rawBody(req, maxBytes = 1024 * 1024) {
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      total += chunk.length;
      if (total > maxBytes) throw Object.assign(new Error('Request too large'), { status: 413, code: 'REQUEST_TOO_LARGE' });
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  async function jsonBody(req, maxBytes) {
    const contentType = String(req.headers['content-type'] || '').split(';')[0];
    if (contentType && contentType !== 'application/json') {
      throw Object.assign(new Error('Content-Type must be application/json'), { status: 415, code: 'CONTENT_TYPE_INVALID' });
    }
    const raw = await rawBody(req, maxBytes);
    if (!raw.length) return {};
    try {
      const parsed = JSON.parse(raw.toString('utf8'), (key, value) => {
        if (['__proto__', 'prototype', 'constructor'].includes(key)) throw new Error('Reserved key');
        return value;
      });
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Object required');
      return parsed;
    }
    catch { throw Object.assign(new Error('Invalid JSON'), { status: 400, code: 'JSON_INVALID' }); }
  }

  async function serveStatic(pathname, res, { head = false, ifNoneMatch } = {}) {
    const item = STATIC_FILES.get(pathname);
    if (!item) return false;
    const [relative, contentType] = item;
    try {
      const body = await fs.readFile(new URL(relative, `file://${repoRoot}/`));
      // Hash the exact bytes read for this response, never cached file metadata.
      const etag = `"sha256-${crypto.createHash('sha256').update(body).digest('hex')}"`;
      const notModified = matchesStaticEtag(ifNoneMatch, etag);
      const csp = "default-src 'self'; connect-src 'self'; img-src 'self' https://cdn.shopify.com data:; style-src 'self'; script-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'";
      const privateEntryAsset=['/parcel2go-live-setup.html','/parcel2go-live-setup-ui.js','/parcel2go-entry-preflight.html','/parcel2go-entry-preflight-ui.js','/parcel2go-live-entry.html','/parcel2go-live-entry-ui.js'].includes(pathname);
      const cacheControl = privateEntryAsset ? 'no-store' : ['/','/index.html','/app.js','/commander-questions.js','/commander-calculator.mjs','/presentation.js','/control-ui.js','/outcomes-ui.js','/activity-ui.js','/brief-history-ui.js','/connections-ui.js'].includes(pathname) ? 'no-cache' : 'public, max-age=300';
      res.writeHead(notModified ? 304 : 200, {
        ...headers(contentType, cacheControl),
        ETag: etag,
        'Content-Security-Policy': csp,
        ...(privateEntryAsset?{'Referrer-Policy':'no-referrer'}:{})
      });
      res.end(head || notModified ? undefined : body);
    } catch {
      send(res, 404, { error: 'Static file not found', code: 'NOT_FOUND' });
    }
    return true;
  }

  function requestIp(req) {
    return text(String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0], 80);
  }

  function sessionFrom(req) {
    const token = tokenFromRequest(req, { allowBearer, secure: secureCookies });
    return verifySessionToken(token, env.SESSION_SECRET);
  }

  async function authenticate(req, res, { identityOnly = false, exactSnapshot = false, readBudget = null, runtimeOwner = false } = {}) {
    readBudget?.assertActive();
    const session = sessionFrom(req);
    if (!session) {
      send(res, 401, { error: 'Authentication required', code: 'AUTH_REQUIRED' });
      return null;
    }
    if(runtimeOwner){
      if(session.role!=='owner'||session.workspaceId!==RUNTIME_RENEWAL_WORKSPACE||store.provider!=='supabase'||typeof store.getIdentity!=='function'){
        send(res,403,{error:'Intended owner required',code:'OWNER_REQUIRED'});return null;
      }
      try {assertRuntimeRenewalIdentity({session,state:await store.getIdentity(session.workspaceId)});}
      catch {send(res,403,{error:'Owner session unavailable',code:'OWNER_REQUIRED'});return null;}
    }
    const state = identityOnly && store.getIdentity ? (readBudget
      ? await readBudget.run(signal => store.getIdentity(session.workspaceId, { signal }))
      : await store.getIdentity(session.workspaceId))
      : exactSnapshot ? await store.get(session.workspaceId, { exactSnapshot: true }) : await store.get(session.workspaceId);
    const user = state?.users?.find(item => item.id === session.sub);
    if (!state || !user || user.active === false || Number(user.sessionVersion || 1) !== Number(session.sessionVersion || 1)) {
      send(res, 401, { error: 'Session is no longer valid', code: 'SESSION_INVALID' }, {
        'Set-Cookie': clearSessionCookie({ secure: secureCookies })
      });
      return null;
    }
    return { session, state, user };
  }

  function requireOwner(auth) {
    if (!['owner', 'admin'].includes(auth.user.role)) {
      throw Object.assign(new Error('Owner or admin access required'), { status: 403, code: 'ROLE_DENIED' });
    }
  }

  function requireApprover(auth) {
    if (auth.user.role !== 'owner') throw Object.assign(new Error('Workspace owner approval required'), { status: 403, code: 'OWNER_APPROVAL_REQUIRED' });
  }

  const withWorkspaceLock = createWorkspaceLock(locks);
  const shopifyRuntimeRenewal=createShopifyRuntimeRenewal({env,store,integrations,withWorkspaceLock,fetchImpl:options.fetchImpl||fetch});
  const parcel2goLiveSetup = createLiveSetup({env,store,withWorkspaceLock});
  const parcel2goEntryPreflight = createEntryPreflight({env,store});
  const parcel2goLiveEntry = createLiveCredentialEntryController({env,store,withWorkspaceLock});
  const parcel2goOwnerQuote = createParcel2GoOwnerQuoteMount({env,store,withWorkspaceLock});
  const parcel2goTracking = createParcel2GoTrackingOwnerMount({env,store,withWorkspaceLock});

  async function mutate(auth, callback, { persist = true } = {}) {
    return withWorkspaceLock(auth.session.workspaceId, async () => {
      const state = await store.get(auth.session.workspaceId);
      if (!state) throw Object.assign(new Error('Workspace not found'), { status: 404, code: 'WORKSPACE_NOT_FOUND' });
      const currentUser = state.users.find(item => item.id === auth.user.id);
      if (!currentUser || currentUser.active === false || currentUser.role !== auth.user.role || Number(currentUser.sessionVersion || 1) !== Number(auth.session.sessionVersion || 1)) throw Object.assign(new Error('Session changed; sign in again'), { status: 401, code: 'SESSION_INVALID' });
      const result = await callback(state);
      if (persist) await store.save(auth.session.workspaceId, state);
      return result;
    });
  }

  function briefSourceSignature(state) {
    const source = {
      calculationVersion: OPERATIONS_CALCULATION_VERSION,
      products: state.products || [],
      orders: state.orders || [],
      economics: publicEconomicsSources(state.economics || {}),
      advertisingCosts: state.advertisingCosts || [],
      // Hash persisted inputs; computed snapshots include read-time timestamps.
      revenueEngine: state.revenueEngine || {},
      approvals: state.approvals || [],
      integrationStatus: Object.fromEntries(Object.entries(state.integrationStatus || {}).map(([key, value]) => [key, { status: value.status, source: value.source, lastError: value.lastError, lastSyncAt: ['supabase', 'reporting', 'render'].includes(key) ? null : value.lastSyncAt }])),
      automations: state.automations || {},
      suppliers: state.suppliers || [],
      decisions: (state.decisions || []).filter(item => item.status === 'active').map(item => item.id),
      exceptions: (state.exceptions || []).map(item => [item.id, item.status]),
      automationFailures: (state.automationRuns || []).filter(item => ['FAILED', 'BLOCKED'].includes(item.status)).map(item => item.id)
    };
    return crypto.createHash('sha256').update(JSON.stringify(source)).digest('hex').slice(0, 32);
  }

  function currentBrief(state, operations = null) {
    const today = new Date().toISOString().slice(0, 10);
    const sourceSignature = briefSourceSignature(state);
    const existing = (state.dailyBriefs || []).find(brief =>
      String(brief.generatedAt || '').startsWith(today) &&
      brief.logic === 'deterministic-v2' &&
      brief.sourceSignature === sourceSignature
    );
    if (existing) return existing;
    const brief = { ...buildDailyBrief(state, {
      operations,
      lowStockThreshold: state.settings?.lowStockThreshold ?? clamp(env.LOW_STOCK_THRESHOLD, 0, 100000, 20),
      marginFloor: state.settings?.marginFloor ?? clamp(env.MARGIN_FLOOR_PERCENT, 0, 100, 20)
    }), sourceSignature };
    brief.attention = { exceptions: (state.exceptions || []).filter(item => item.present && ['open', 'acknowledged'].includes(item.status)).length,
      approvals: (state.approvals || []).filter(item => item.status === 'pending').length,
      failedAutomations: (state.automationRuns || []).filter(item => ['FAILED', 'BLOCKED'].includes(item.status) && item.startedAt.startsWith(today)).length,
      opportunities: (state.opportunities || []).filter(item => item.present && item.status === 'open').length };
    brief.summary += ` ${brief.attention.exceptions} open exceptions; ${brief.attention.failedAutomations} failed or blocked automations today; ${brief.attention.opportunities} opportunities to review.`;
    state.dailyBriefs = [brief, ...(state.dailyBriefs || [])];
    addAudit(state, { type: 'daily_operations_brief_generated', actor: 'system', detail: { briefId: brief.id, logic: brief.logic } });
    return brief;
  }

  function bootstrapPayload(state, user, csrf) {
    const operations = deriveOperations(state, {
      lowStockThreshold: state.settings?.lowStockThreshold ?? clamp(env.LOW_STOCK_THRESHOLD, 0, 100000, 20),
      marginFloor: state.settings?.marginFloor ?? clamp(env.MARGIN_FLOOR_PERCENT, 0, 100, 20)
    });
    const brief = currentBrief(state, operations);
    const businessState = deriveBusinessState(state, { operations });
    const learning = deriveLearning(state);
    const opportunityQueue = deriveOpportunityQueue(businessState, { learning });
    const growthCouncil = runGrowthCouncil(businessState, opportunityQueue);
    const impact = deriveImpact(state);
    const portfolio = derivePortfolioAllocation(state);
    const executionPlan = deriveExecutionPlan(portfolio);
    return {
      version: VERSION,
      workspace: state.workspace,
      user: publicUser(user),
      ...(!startupPolicy.quiet && user.role === 'owner' && !user.passwordChangeRequired &&
        questionReady(state, state.workspace.id, env, aiProvider) ? {generalQuestionsEnabled:true} : {}),
      launchAdmin: state.workspace.id === CUSTOMER_ZERO_WORKSPACE && user.role === 'owner' && normalizeEmail(user.email) === normalizeEmail(env.PACKSMART_ADMIN_EMAIL || 'sales@packsmartsolutions.com'),
      csrf,
      products: state.products || [],
      orders: operations.orderProfitability.map(({ profitability, ...order }) => order),
      orderDetailCoverage: operations.orderDetailCoverage,
      economics: publicEconomicsSources(state.economics || {}),
      suppliers: state.suppliers || [],
      costHistory: publicCostSourceHistory(state.costHistory || []),
      advertisingCosts: state.advertisingCosts || [],
      revenueEngine: revenueEngineSnapshot(state),
      hypergrowth: { businessState, opportunityQueue, growthCouncil, impact, learning, portfolio, executionPlan },
      shippingProviders: state.shippingProviders || [],
      settings: state.settings || {},
      automations: state.automations || {},
      automationDefinitions: AUTOMATION_DEFINITIONS,
      marketing: marketingSnapshot(state, env),
      webIntelligence: webIntelligenceSnapshot(state, env),
      approvals: (state.approvals || []).map(publicApproval),
      subscription: state.subscription || null,
      connections: (state.connections || []).map(publicConnection),
      connectionCentre: intelligentConnections(state, integrations, { persistence:store.diagnostics?.() || {}, scheduler:scheduler.status }).map(channel=>channel.id === 'shopify' ? {...channel,orderRecovery:{available:orderRecovery.available()},orderRecoveryObservation:publicOrderRecoveryObservation(state)} : channel),
      connectionNotifications: doctorNotifications(state),
      connectionRecommendations: recommendations(state, connectionCentre(state, integrations)),
      connectionWrites: (state.connectionWrites || []).slice(0, 50).map(publicConnectionWrite),
      integrations: integrationMatrix(state, env, operations),
      ebayOAuth: integrations.ebayOAuthStatus(state),
      ebay: state.ebay || null,
      dashboard: operations,
      brief,
      onboarding: { ...onboardingState(state, env, operations), journey: onboardingJourney(state) },
      aiTeam: agentTeamSnapshot(state),
      agentDefinitions: AGENT_DEFINITIONS,
      autonomyLevels: AUTONOMY_LEVELS,
      agentActivity: (state.agentActivity || []).slice(0, 100).map(item => ({ ...item, historical: item.calculationVersion !== OPERATIONS_CALCULATION_VERSION })),
      agentRuns: (state.agentRuns || []).slice(0, 20).map(item => ({ ...item, historical: item.calculationVersion !== OPERATIONS_CALCULATION_VERSION })),
      storage: store.provider,
      ...controlSnapshot(state)
    };
  }

  async function activateOwner(req, res) {
    const configuredToken = String(env.OWNER_ACTIVATION_TOKEN || '');
    if (configuredToken.length < 32 || !env.SESSION_SECRET || String(env.SESSION_SECRET).length < 32) {
      send(res, 404, { error: 'Owner activation is unavailable', code: 'ACTIVATION_UNAVAILABLE' });
      return;
    }
    const key = requestIp(req);
    const rate = activationLimiter.check(key);
    if (!rate.allowed) {
      send(res, 429, { error: 'Too many activation attempts. Try again later.', code: 'ACTIVATION_RATE_LIMITED' }, {
        'Retry-After': String(Math.ceil(rate.retryAfterMs / 1000))
      });
      return;
    }
    const body = await jsonBody(req, 32768);
    if (!safeEqual(body.token, configuredToken)) {
      activationLimiter.fail(key);
      await new Promise(resolve => setTimeout(resolve, 120));
      send(res, 401, { error: 'Activation link is invalid or expired', code: 'ACTIVATION_INVALID' });
      return;
    }
    const passwordHash = await hashPasswordAsync(body.newPassword);
    const adminEmail = normalizeEmail(env.PACKSMART_ADMIN_EMAIL || 'sales@packsmartsolutions.com');
    const result = await withWorkspaceLock(CUSTOMER_ZERO_WORKSPACE, async () => {
      const state = await getOrSeed(store, CUSTOMER_ZERO_WORKSPACE, env, {
        email: adminEmail,
        name: 'Packsmart Solutions Ltd',
        slug: CUSTOMER_ZERO_WORKSPACE
      });
      const user = state.users.find(item => item.email === adminEmail && item.role === 'owner');
      if (!user) throw Object.assign(new Error('Packsmart owner account was not found'), { status: 404, code: 'OWNER_NOT_FOUND' });
      if (user.passwordHash || !user.passwordChangeRequired) {
        throw Object.assign(new Error('Owner activation has already been completed'), { status: 409, code: 'ACTIVATION_USED' });
      }
      user.passwordHash = passwordHash;
      user.passwordChangeRequired = false;
      user.sessionVersion = Number(user.sessionVersion || 1) + 1;
      user.updatedAt = new Date().toISOString();
      addAudit(state, { type: 'owner_account_activated', actor: user.id, detail: { sessionsRevoked: true } });
      await store.save(CUSTOMER_ZERO_WORKSPACE, state);
      return { state, user };
    });
    activationLimiter.reset(key);
    const token = createSessionToken({
      userId: result.user.id,
      workspaceId: CUSTOMER_ZERO_WORKSPACE,
      email: result.user.email,
      role: result.user.role,
      sessionVersion: result.user.sessionVersion
    }, env.SESSION_SECRET, clamp(env.SESSION_TTL_SECONDS, 900, 86400, 12 * 60 * 60));
    const session = verifySessionToken(token, env.SESSION_SECRET);
    send(res, 200, {
      workspace: result.state.workspace,
      user: publicUser(result.user),
      csrf: session.csrf,
      expiresAt: new Date(session.exp * 1000).toISOString()
    }, { 'Set-Cookie': sessionCookie(token, { secure: secureCookies, maxAge: session.exp - Math.floor(Date.now() / 1000) }) });
  }

  async function login(req, res) {
    const maintenance = startupPolicy.quietOwnerLogin;
    const assertLoginActive = () => {
      if (draining || req.aborted || res.destroyed) throw Object.assign(new Error('Maintenance sign-in interrupted'), { status: 503, code: 'MAINTENANCE_LOGIN_INTERRUPTED' });
    };
    if (maintenance && (store.provider !== 'supabase' || typeof store.getIdentity !== 'function' || typeof store.recordMaintenanceLogin !== 'function')) {
      throw Object.assign(new Error('Maintenance sign-in persistence unavailable'), { status: 503, code: 'MAINTENANCE_LOGIN_UNAVAILABLE' });
    }
    if (!env.SESSION_SECRET || String(env.SESSION_SECRET).length < 32) {
      send(res, 503, { error: 'Server authentication is not configured', code: 'AUTH_NOT_CONFIGURED' });
      return;
    }
    const body = await jsonBody(req, 32768);
    const email = normalizeEmail(body.email);
    const key = crypto.createHash('sha256').update(email).digest('hex');
    const rate = loginLimiter.check(key);
    if (!rate.allowed) {
      send(res, 429, { error: 'Too many sign-in attempts. Try again later.', code: 'LOGIN_RATE_LIMITED' }, {
        'Retry-After': String(Math.ceil(rate.retryAfterMs / 1000))
      });
      return;
    }
    if (!validEmail(email)) {
      loginLimiter.fail(key);
      send(res, 401, { error: 'Invalid email or password', code: 'LOGIN_FAILED' });
      return;
    }

    let found = await store.findUserByEmail(email);
    const adminEmail = normalizeEmail(env.PACKSMART_ADMIN_EMAIL || 'sales@packsmartsolutions.com');
    if (!maintenance && !found && email === adminEmail) {
      const state = await getOrSeed(store, CUSTOMER_ZERO_WORKSPACE, env, { email: adminEmail, name: 'Packsmart Solutions Ltd', slug: CUSTOMER_ZERO_WORKSPACE });
      found = { ...state.users[0], workspaceId: CUSTOMER_ZERO_WORKSPACE };
    }
    const state = found ? await (maintenance ? store.getIdentity(found.workspaceId) : store.get(found.workspaceId)) : null;
    const user = state?.users?.find(item => item.id === found?.id);
    const suppliedPassword = String(body.password || '');
    const valid = Boolean(user?.active !== false && (!maintenance || (state?.workspace?.id === found?.workspaceId
      && user?.role === 'owner' && user?.passwordHash && normalizeEmail(user.email) === email)) && (
      user?.passwordHash
        ? await verifyPasswordAsync(suppliedPassword, user.passwordHash)
        : Boolean(env.PACKSMART_ADMIN_PASSWORD) && found?.workspaceId === CUSTOMER_ZERO_WORKSPACE && email === adminEmail && safeEqual(suppliedPassword, env.PACKSMART_ADMIN_PASSWORD)
    ));
    if (!valid) {
      loginLimiter.fail(key);
      await new Promise(resolve => setTimeout(resolve, 120));
      send(res, 401, { error: 'Invalid email or password', code: 'LOGIN_FAILED' });
      return;
    }
    loginLimiter.reset(key);
    await withWorkspaceLock(found.workspaceId, async () => {
      if (maintenance) {
        assertLoginActive();
        await store.recordMaintenanceLogin(found.workspaceId, user, { beforeCommit: assertLoginActive });
        assertLoginActive();
        return;
      }
      const fresh = await store.get(found.workspaceId);
      const current = fresh?.users.find(item => item.id === user.id);
      if (!current || current.active === false || current.passwordHash !== user.passwordHash || current.sessionVersion !== user.sessionVersion) throw Object.assign(new Error('Account changed; sign in again'), { status: 401, code: 'SESSION_INVALID' });
      addAudit(fresh, { type: 'user_login', actor: user.id, detail: { method: user.passwordHash ? 'workspace-password' : 'customer-zero-bootstrap' } });
      await store.save(found.workspaceId, fresh);
    });
    if (maintenance) assertLoginActive();
    const token = createSessionToken({
      userId: user.id,
      workspaceId: found.workspaceId,
      email: user.email,
      role: user.role,
      sessionVersion: user.sessionVersion || 1
    }, env.SESSION_SECRET, clamp(env.SESSION_TTL_SECONDS, 900, 86400, 12 * 60 * 60));
    const session = verifySessionToken(token, env.SESSION_SECRET);
    send(res, 200, {
      workspace: state.workspace,
      user: publicUser(user),
      ...(maintenance ? { maintenance: true } : {}),
      csrf: session.csrf,
      expiresAt: new Date(session.exp * 1000).toISOString()
    }, { 'Set-Cookie': sessionCookie(token, { secure: secureCookies, maxAge: session.exp - Math.floor(Date.now() / 1000) }) });
  }

  async function signup(req, res) {
    if (String(env.SESSION_SECRET || '').length < 32 || String(env.CREDENTIALS_KEY || '').length < 32) throw Object.assign(new Error('Account creation is temporarily unavailable.'), { status: 503, code: 'AUTH_NOT_CONFIGURED' });
    const rate = signupLimiter.check(requestIp(req));
    if (!rate.allowed) { send(res, 429, { error: 'Too many signup attempts. Try again later.', code: 'SIGNUP_RATE_LIMITED' }); return; }
    signupLimiter.fail(requestIp(req));
    const launchState = await store.get(CUSTOMER_ZERO_WORKSPACE);
    const mode = launchMode(launchState, env);
    if (mode === 'closed') {
      send(res, 404, { error: 'Beta onboarding is not open yet', code: 'BETA_CLOSED' });
      return;
    }
    const body = await jsonBody(req, 65536);
    const email = normalizeEmail(body.email);
    const name = text(body.businessName, 120);
    if (!validEmail(email) || name.length < 2) throw Object.assign(new Error('Valid business name and email are required'), { status: 400, code: 'VALIDATION_FAILED' });
    const invitation = mode === 'beta' ? validateInvite(launchState, body.invitation, email) : null;
    if (await store.findUserByEmail(email)) throw Object.assign(new Error('An account already exists for this email'), { status: 409, code: 'ACCOUNT_EXISTS' });
    const passwordHash = await hashPasswordAsync(body.password);
    const slugBase = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'workspace';
    const workspaceId = invitation ? `beta-${invitation.id}` : `${slugBase}-${crypto.randomBytes(8).toString('hex')}`;
    const state = seedWorkspaceState(env, { workspaceId, name, slug: workspaceId, email, passwordHash, plan: PLANS[body.plan] ? body.plan : 'starter' });
    state.users[0].passwordChangeRequired = false;
    state.subscription.betaAccess = mode === 'beta';
    state.subscription.status = mode === 'beta' ? 'beta' : 'pending';
    if (invitation) state.invitationId = invitation.id;
    addAudit(state, { type: 'beta_account_created', actor: state.users[0].id, detail: { plan: state.subscription.plan } });
    await store.save(workspaceId, state);
    const user = state.users[0];
    const token = createSessionToken({ userId: user.id, workspaceId, email, role: 'owner', sessionVersion: 1 }, env.SESSION_SECRET);
    const session = verifySessionToken(token, env.SESSION_SECRET);
    send(res, 201, { workspace: state.workspace, user: publicUser(user), csrf: session.csrf, expiresAt:new Date(session.exp * 1000).toISOString() }, {
      'Set-Cookie': sessionCookie(token, { secure: secureCookies })
    });
  }

  async function ebayOAuthCallback(url, res) {
    const token = String(url.searchParams.get('state') || '');
    const oauthState = verifyEbayOAuthStateToken(token, env.SESSION_SECRET);
    if (!oauthState) {
      send(res, 400, { error: 'eBay connection request is invalid or expired', code: 'EBAY_OAUTH_STATE_INVALID' });
      return;
    }

    await withWorkspaceLock(oauthState.workspaceId, async () => {
      const state = await store.get(oauthState.workspaceId);
      const challenge = state?.oauthChallenges?.find(item =>
        item.provider === 'ebay' && item.nonce === oauthState.nonce && item.userId === oauthState.userId
      );
      const user = state?.users?.find(item => item.id === oauthState.userId && item.active !== false);
      if (!state || !challenge || Date.parse(challenge.expiresAt || 0) <= Date.now() || !user || !['owner', 'admin'].includes(user.role)) {
        send(res, 400, { error: 'eBay connection request is invalid or expired', code: 'EBAY_OAUTH_CHALLENGE_INVALID' });
        return;
      }

      state.oauthChallenges = (state.oauthChallenges || []).filter(item => item.nonce !== oauthState.nonce);
      if (url.searchParams.get('error')) {
        addAudit(state, { type: 'ebay_oauth_declined', actor: user.id, detail: { readOnly: true } });
        await store.save(oauthState.workspaceId, state);
        redirectHome(res, 'declined');
        return;
      }

      const code = String(url.searchParams.get('code') || '');
      if (!code) {
        addAudit(state, { type: 'ebay_oauth_failed', actor: user.id, detail: { code: 'EBAY_AUTHORIZATION_CODE_MISSING' } });
        await store.save(oauthState.workspaceId, state);
        redirectHome(res, 'error');
        return;
      }

      try {
        const authorization = await integrations.exchangeEbayAuthorizationCode(code);
        const identity = await integrations.ebayIdentity(authorization.accessToken);
        const account = String(identity.username || '');
        const expectedAccount = String(env.EBAY_EXPECTED_ACCOUNT || 'packsmartsolutions20');
        if (!account || account.toLowerCase() !== expectedAccount.toLowerCase()) {
          throw Object.assign(new Error('Unexpected eBay seller account'), { status: 403, code: 'EBAY_ACCOUNT_MISMATCH' });
        }
        const now = new Date().toISOString();
        const marketplaceId = String(env.EBAY_MARKETPLACE_ID || 'EBAY_GB');
        const existing = (state.connections || []).find(item => item.provider === 'ebay_oauth');
        const connection = existing || { id: `conn_${crypto.randomUUID()}`, provider: 'ebay_oauth', createdAt: now };
        connection.label = 'eBay read-only OAuth';
        connection.status = 'configured';
        connection.capabilities = ['identity', 'inventory', 'listings', 'drafts', 'orders', 'fees', 'promotions'];
        connection.metadata = { account, marketplaceId, listingCount: 0, draftCount: 0, channel: 'direct_oauth' };
        connection.lastError = null;
        connection.encryptedCredentials = encryptCredentials({
          mode: 'direct_oauth',
          refreshToken: authorization.refreshToken,
          scopes: authorization.scopes,
          expectedAccount,
          marketplaceId,
          refreshTokenExpiresAt: authorization.refreshTokenExpiresIn > 0
            ? new Date(Date.now() + authorization.refreshTokenExpiresIn * 1000).toISOString()
            : null
        }, env.CREDENTIALS_KEY);
        connection.updatedAt = now;
        state.connections = [connection, ...(state.connections || []).filter(item => item.id !== connection.id)];
        addAudit(state, { type: 'ebay_oauth_connected', actor: user.id, detail: { account, marketplaceId, readOnly: true, existingManagerPreserved: true } });
        try {
          const status = await integrations.syncEbay(state);
          addAudit(state, { type: 'ebay_read_sync', actor: user.id, detail: { status: status.status, source: status.source || 'manager' } });
        } catch (syncError) {
          connection.status = 'error';
          connection.lastError = syncError.code || 'EBAY_SYNC_FAILED';
          state.integrationStatus = {
            ...(state.integrationStatus || {}),
            ebay: { ...state.integrationStatus?.ebay, ...mergeEbayReadCooldown([ebayReadCooldown(state), ebayErrorCooldown(syncError)]), status: 'error', detail: 'eBay authorization was saved, but its first read sync needs retrying.', lastSyncAt: state.integrationStatus?.ebay?.lastSyncAt || null, lastError: connection.lastError, upstreamStatus: syncError.upstreamStatus || state.integrationStatus?.ebay?.upstreamStatus || null }
          };
          addAudit(state, { type: 'ebay_read_sync_failed', actor: user.id, detail: { code: connection.lastError } });
        }
        await store.save(oauthState.workspaceId, state);
        redirectHome(res, 'connected');
      } catch (error) {
        addAudit(state, { type: 'ebay_oauth_failed', actor: user.id, detail: { code: error.code || 'EBAY_OAUTH_FAILED' } });
        await store.save(oauthState.workspaceId, state);
        redirectHome(res, error.code === 'EBAY_ACCOUNT_MISMATCH' ? 'account-mismatch' : 'error');
      }
    });
  }

  function oauthCookie(provider, value, clear = false) {
    return `runvara_oauth_${provider}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${clear ? 0 : 600}${secureCookies ? '; Secure' : ''}`;
  }

  async function startCanvaOAuth(auth, res) {
    requireApprover(auth);
    const nonce = crypto.randomBytes(32).toString('base64url'), browserNonce = crypto.randomBytes(32).toString('base64url');
    const verifier = crypto.randomBytes(48).toString('base64url');
    const challenge = { provider: 'marketing_canva', nonce, userId: auth.user.id, sessionVersion: auth.user.sessionVersion || 1, cookieHash: crypto.createHash('sha256').update(browserNonce).digest('hex'), verifier, expiresAt: new Date(Date.now() + 600000).toISOString() };
    const token = createConnectorOAuthState({ workspaceId: auth.session.workspaceId, userId: auth.user.id, provider: 'marketing_canva', nonce }, env.SESSION_SECRET);
    const authorizationUrl = await mutate(auth, async state => {
      const authorizationUrl = canvaAuthorizationUrl(state, env, token, verifier);
      state.oauthChallenges = [challenge, ...(state.oauthChallenges || []).filter(item => item.provider !== challenge.provider && Date.parse(item.expiresAt) > Date.now())].slice(0, 10);
      addAudit(state, { type: 'marketing_canva_authorisation_started', actor: auth.user.id, detail: { provider: 'canva' } });
      return authorizationUrl;
    });
    send(res, 200, { authorizationUrl }, { 'Set-Cookie': oauthCookie('marketing_canva', browserNonce) });
  }

  async function canvaOAuthCallback(url, req, res) {
    const token = verifyConnectorOAuthState(url.searchParams.get('state'), env.SESSION_SECRET);
    // The Strict session cookie is absent on cross-site OAuth returns; the
    // Lax nonce cookie binds this callback to the initiating browser instead.
    const session = sessionFrom(req);
    if (!token || token.provider !== 'marketing_canva' || (session && (session.workspaceId !== token.workspaceId || session.sub !== token.userId))) throw connectionError('Return to Runvara and reconnect Canva from the same browser.', 'OAUTH_STATE_INVALID');
    const browserNonce = parseCookies(req.headers.cookie).runvara_oauth_marketing_canva || '';
    await withWorkspaceLock(token.workspaceId, async () => {
      const state = await store.get(token.workspaceId);
      const user = state?.users?.find(item => item.id === token.userId && item.active !== false);
      const challenge = state?.oauthChallenges?.find(item => item.provider === token.provider && item.nonce === token.nonce && item.userId === token.userId);
      if (!user || user.role !== 'owner' || !challenge || Date.parse(challenge.expiresAt) <= Date.now() || Number(user.sessionVersion || 1) !== Number(challenge.sessionVersion) || (session && Number(session.sessionVersion || 1) !== Number(challenge.sessionVersion)) || !browserNonce || !safeEqual(challenge.cookieHash, crypto.createHash('sha256').update(browserNonce).digest('hex'))) throw connectionError('This Canva sign-in has expired or cannot be verified. Reconnect.', 'OAUTH_STATE_INVALID');
      state.oauthChallenges = state.oauthChallenges.filter(item => item.nonce !== token.nonce);
      // Commit single-use challenge consumption before exchanging the code.
      await store.save(token.workspaceId, state);
      let result = 'authorised';
      try {
        if (url.searchParams.get('error')) throw connectionError('Canva sign-in was cancelled.', 'OAUTH_DECLINED');
        const code = url.searchParams.get('code');
        if (!code || code.length > 8192) throw connectionError('Canva returned an invalid code.', 'OAUTH_CODE_INVALID');
        ensureMarketing(state);
        state.marketing.providers.canva ||= {};
        const tokens = await requestCanvaTokens(state, env, { grant_type: 'authorization_code', code, code_verifier: challenge.verifier, redirect_uri: canvaRedirect(env) }, options.fetchImpl || fetch);
        storeCanvaTokens(state, env, tokens);
        // Commit the encrypted grant before any subsequent provider operation.
        await store.save(token.workspaceId, state);
        addAudit(state, { type: 'marketing_canva_authorised', actor: user.id, detail: { provider: 'canva', tokenRefreshSupported: true } });
      } catch (error) {
        result = 'action_required';
        ensureMarketing(state);
        const record = state.marketing.providers.canva ||= {};
        Object.assign(record, { status: 'action_required', lastError: /^[A-Z0-9_]{1,80}$/.test(error.code || '') ? error.code : 'CANVA_AUTH_REQUIRED', lastTestStatus: 'failed' });
        addAudit(state, { type: 'marketing_canva_authorisation_failed', actor: user.id, detail: { code: record.lastError } });
      }
      await store.save(token.workspaceId, state);
      res.writeHead(303, { ...headers(), Location: `/?canva=${result}#marketing`, 'Set-Cookie': oauthCookie('marketing_canva', '', true) }); res.end();
    });
  }

  async function startConnectorOAuth(provider, auth, body, res) {
    connector(provider);
    if (!integrations.oauthReady(provider, auth.state)) throw connectionError('Secure sign-in for this channel is not available yet. Request access or skip this channel for now.', 'OAUTH_NOT_CONFIGURED', 409);
    if (provider === 'meta' && body.catalogAccess && body.confirmCatalogAccess !== 'meta') throw connectionError('Confirm Meta catalogue access, which includes provider-side read and write permissions.', 'PERMISSION_CONFIRMATION_REQUIRED');
    if (provider === 'meta' && body.businessInstagramAccess && (!body.writeAccess || body.confirmBusinessInstagramAccess !== 'meta')) throw connectionError('Confirm the additional Meta business permissions.', 'PERMISSION_CONFIRMATION_REQUIRED');
    if ((body.writeAccess || body.allowAccountChange || body.catalogAccess || body.businessInstagramAccess) && auth.user.role !== 'owner') throw connectionError('Only the workspace owner can authorise write access or change the connected account.', 'OWNER_APPROVAL_REQUIRED', 403);
    if (body.writeAccess && body.confirmWriteAccess !== provider) throw connectionError('Confirm the request for channel write access.', 'PERMISSION_CONFIRMATION_REQUIRED');
    const nonce = crypto.randomBytes(32).toString('base64url'), browserNonce = crypto.randomBytes(32).toString('base64url');
    const challenge = { provider, nonce, userId: auth.user.id, sessionVersion: auth.user.sessionVersion || 1, expiresAt: new Date(Date.now() + 600000).toISOString(), cookieHash: crypto.createHash('sha256').update(browserNonce).digest('hex'),
      storeDomain: provider === 'shopify' ? String(body.storeDomain || '').trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/$/, '') : null,
      catalogAccess: provider === 'meta' && body.catalogAccess === true, businessInstagramAccess: provider === 'meta' && body.businessInstagramAccess === true,
      writeAccess: body.writeAccess === true, includeCustomers: body.includeCustomers === true, allowAccountChange: body.allowAccountChange === true,
      verifier: crypto.randomBytes(40).toString('base64url') };
    const stateToken = createConnectorOAuthState({ workspaceId: auth.session.workspaceId, userId: auth.user.id, provider, nonce }, env.SESSION_SECRET);
    const authorizationUrl = integrations.authorizationUrl(provider, stateToken, auth.state, challenge);
    await mutate(auth, async state => {
      state.oauthChallenges = [challenge, ...(state.oauthChallenges || []).filter(item => item.provider !== provider && Date.parse(item.expiresAt) > Date.now())].slice(0, 10);
      addAudit(state, { type: 'connection_authorisation_started', actor: auth.user.id, detail: { provider, writeAccessRequested: challenge.writeAccess, catalogAccessRequested: challenge.catalogAccess, businessInstagramAccessRequested: challenge.businessInstagramAccess, allowAccountChange: challenge.allowAccountChange } });
    });
    send(res, 200, { authorizationUrl, expiresAt: challenge.expiresAt, readOnly: true, providerWriteAccessRequested: Boolean(challenge.writeAccess || challenge.catalogAccess), existingManagerPreserved: provider === 'ebay' }, { 'Set-Cookie': oauthCookie(provider, browserNonce) });
  }

  async function connectorOAuthCallback(provider, url, req, res) {
    const token = verifyConnectorOAuthState(url.searchParams.get('state'), env.SESSION_SECRET);
    if (!token || token.provider !== provider || !Object.hasOwn(CONNECTORS, provider)) throw connectionError('This connection request has expired. Return to Runvara and choose Connect again.', 'OAUTH_STATE_INVALID');
    const browserNonce = parseCookies(req.headers.cookie)[`runvara_oauth_${provider}`] || '';
    await withWorkspaceLock(token.workspaceId, async () => {
      const state = await store.get(token.workspaceId);
      const challenge = state?.oauthChallenges?.find(item => item.provider === provider && item.nonce === token.nonce && item.userId === token.userId);
      const user = state?.users?.find(item => item.id === token.userId && item.active !== false);
      if (!challenge || Date.parse(challenge.expiresAt) <= Date.now() || !user || !['owner', 'admin'].includes(user.role) || Number(user.sessionVersion || 1) !== Number(challenge.sessionVersion) || !browserNonce || !safeEqual(challenge.cookieHash, crypto.createHash('sha256').update(browserNonce).digest('hex'))) throw connectionError('This sign-in could not be verified. Return to Runvara and reconnect from the same browser.', 'OAUTH_STATE_INVALID');
      if ((challenge.writeAccess || challenge.catalogAccess || challenge.businessInstagramAccess || challenge.allowAccountChange) && user.role !== 'owner') throw connectionError('The workspace owner must authorise this access.', 'OWNER_APPROVAL_REQUIRED', 403);
      state.oauthChallenges = state.oauthChallenges.filter(item => item.nonce !== token.nonce);
      // Persist single-use consumption before contacting a provider. CAS prevents
      // a second process from exchanging the same code or overwriting a new grant.
      await store.save(token.workspaceId, state);
      let result = 'connected';
      try {
        if (url.searchParams.get('error')) throw connectionError('Connection was cancelled.', 'OAUTH_DECLINED');
        const credentials = await integrations.exchangeConnectorCode(provider, url, challenge);
        const identity = await integrations.connectorIdentity(provider, credentials);
        if (!identity.accountId && !identity.account) throw connectionError('The channel did not confirm an account.', 'ACCOUNT_UNCONFIRMED');
        const key = provider === 'ebay' ? 'ebay_oauth' : provider;
        const existing = (state.connections || []).find(item => item.provider === key);
        const expectedEbay = token.workspaceId === String(env.EBAY_ENV_WORKSPACE_ID || CUSTOMER_ZERO_WORKSPACE) ? String(env.EBAY_EXPECTED_ACCOUNT || 'packsmartsolutions20') : existing?.metadata?.account;
        if (provider === 'ebay' && expectedEbay && identity.account.toLowerCase() !== expectedEbay.toLowerCase() && !challenge.allowAccountChange) throw connectionError('Reconnect the seller already used by this workspace, or explicitly confirm a different account.', 'ACCOUNT_MISMATCH');
        const oldIdentity = provider === 'shopify' ? existing?.metadata?.shopDomain : existing?.metadata?.accountId;
        const newIdentity = provider === 'shopify' ? identity.shopDomain : identity.accountId;
        if (oldIdentity && oldIdentity !== newIdentity && !challenge.allowAccountChange) throw connectionError('A different account was selected. Confirm the account change in Runvara first.', 'ACCOUNT_MISMATCH');
        if (provider === 'ebay') { credentials.expectedAccount = identity.account; credentials.marketplaceId = String(env.EBAY_MARKETPLACE_ID || 'EBAY_GB'); }
        const now = new Date().toISOString();
        const record = existing || { id: `conn_${crypto.randomUUID()}`, provider: key, createdAt: now };
        Object.assign(record, { label: connector(provider).name, status: 'connected', encryptedCredentials: encryptCredentials(credentials, env.CREDENTIALS_KEY), metadata: { ...identity, grantedScopes: identity.grantedScopes || credentials.scopes || [], ...(provider === 'ebay' ? { marketplaceId: credentials.marketplaceId, channel: 'direct_oauth' } : {}) }, lastError: null, updatedAt: now, lastCheckedAt: now });
        state.connections = [record, ...(state.connections || []).filter(item => item.id !== record.id)];
        activateConnection(state, provider, user.id);
        if (state.connectionAuthAttention) delete state.connectionAuthAttention[provider];
        state.integrationStatus = { ...state.integrationStatus, [provider]: { ...state.integrationStatus?.[provider], status: 'connected', lastError: null, detail: 'Connected successfully. Choose what to sync.' } };
        integrations.clearConnectionCache(state, provider);
        addAudit(state, { type: 'connection_authorised', actor: user.id, detail: { provider, account: identity.shopDomain || identity.account, readOnlyPolicy: true, writeAccessRequested: challenge.writeAccess, catalogAccessRequested: Boolean(challenge.catalogAccess), businessInstagramAccessRequested: Boolean(challenge.businessInstagramAccess) } });
        if (!existing) {
          state.connectionSettings[provider].managedReadSchedule = true;
          if (provider === 'shopify' && challenge.includeCustomers) state.connectionSettings[provider].areas = [...new Set([...state.connectionSettings[provider].areas, 'customers'])];
        }
        queueFirstSync(state, provider, user.id);
        if (provider === 'ebay') addAudit(state, { type:'ebay_oauth_connected', actor:user.id, detail:{provider, account:identity.account, existingManagerPreserved:true, readOnly:true} });
        await store.save(token.workspaceId, state);
        // Return immediately so the customer can watch persisted read progress.
        // The same workspace lock remains held until the first read is saved.
        const destination = provider === 'ebay' ? `${publicUrl.replace(/\/$/, '')}/?ebay=connected` : `/?channel=${encodeURIComponent(provider)}&connection=connected`;
        res.writeHead(303, { ...headers(), Location:destination, 'Set-Cookie':oauthCookie(provider, '', true) }); res.end();
        try {
          await runFirstSync(state, provider, { integrations, readSync:monitoredSync, save:() => store.save(token.workspaceId, state) });
          addAudit(state, { type:provider === 'ebay' ? 'ebay_read_sync' : existing ? 'connection_reconnect_read_sync' : 'connection_initial_read_sync', actor:user.id, detail:{provider, readOnly:true} });
        } catch (error) {
          if (/PERSISTENCE|SUPABASE|STATE_CONFLICT/.test(error.code || '')) throw error;
          // A saved connection is retained if its first read is interrupted.
          addAudit(state, { type:'connection_first_sync_interrupted', actor:user.id, detail:{provider} });
        }
      } catch (error) {
        if (res.headersSent) throw error;
        result = error.code === 'OAUTH_DECLINED' ? 'cancelled' : error.code === 'ACCOUNT_MISMATCH' ? 'account-mismatch' : 'failed';
        if (error.code === 'ACCOUNT_MISMATCH' || error.code === 'ACCOUNT_UNCONFIRMED') state.connectionAuthAttention = {...state.connectionAuthAttention,[provider]:{code:error.code,at:new Date().toISOString()}};
        addAudit(state, { type: 'connection_authorisation_failed', actor: user.id, detail: { provider, code: /^[A-Z0-9_]+$/.test(error.code || '') ? error.code : 'OAUTH_FAILED' } });
      }
      await store.save(token.workspaceId, state);
      const destination = provider === 'ebay' ? `${publicUrl.replace(/\/$/, '')}/?ebay=${result}` : `/?channel=${encodeURIComponent(provider)}&connection=${result}`;
      if (!res.headersSent) { res.writeHead(303, { ...headers(), Location: destination, 'Set-Cookie': oauthCookie(provider, '', true) }); res.end(); }
    });
  }

  async function stripeWebhook(req, res) {
    const raw = await rawBody(req, 2 * 1024 * 1024);
    if (!verifyStripeSignature(env, raw, req.headers['stripe-signature'])) {
      send(res, 400, { error: 'Invalid Stripe signature', code: 'STRIPE_SIGNATURE_INVALID' });
      return;
    }
    let event;
    try { event = JSON.parse(raw.toString('utf8')); }
    catch { throw Object.assign(new Error('Invalid Stripe event'), { status: 400, code: 'STRIPE_EVENT_INVALID' }); }
    const object = event?.data?.object || {};
    const workspaceId = text(object?.metadata?.workspace_id || object?.client_reference_id, 100);
    if (!workspaceId) {
      send(res, 200, { received: true, ignored: true });
      return;
    }
    await withWorkspaceLock(workspaceId, async () => {
      const state = await store.get(workspaceId);
      if (!state || workspaceId === CUSTOMER_ZERO_WORKSPACE) {
        send(res, 200, { received: true, ignored: true });
        return;
      }
      if (!event.id || !Number.isFinite(event.created)) throw Object.assign(new Error('Invalid Stripe event identity'), { status: 400, code: 'STRIPE_EVENT_INVALID' });
      state.billingEvents ||= [];
      if (state.billingEvents.some(item => item.id === event.id)) { send(res, 200, { received: true, duplicate: true }); return; }
      const outdated = event.created < (state.subscription?.lastEventCreated || 0);
      if (!outdated && event.type === 'checkout.session.completed') {
        state.subscription = {
          ...state.subscription,
          plan: object.metadata?.plan || state.subscription?.plan || 'unknown',
          status: 'checkout_completed',
          stripeCustomerId: object.customer || null,
          stripeSubscriptionId: object.subscription || null,
          updatedAt: new Date().toISOString()
        };
      } else if (!outdated && (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted')) {
        state.subscription = {
          ...state.subscription,
          plan: object.metadata?.plan || state.subscription?.plan || 'unknown',
          status: object.status || (event.type.endsWith('deleted') ? 'cancelled' : 'unknown'),
          stripeCustomerId: object.customer || state.subscription?.stripeCustomerId || null,
          stripeSubscriptionId: object.id || state.subscription?.stripeSubscriptionId || null,
          updatedAt: new Date().toISOString()
        };
      }
      state.billingEvents.push({ id: event.id, created: event.created, type: event.type, ignored: outdated });
      if (!outdated) state.subscription.lastEventCreated = event.created;
      addAudit(state, { type: 'stripe_webhook', actor: 'stripe', detail: { eventId: event.id, eventType: event.type, outdated } });
      await store.save(workspaceId, state);
      send(res, 200, { received: true });
    });
  }

  const handleRequest = async (req, res) => {
    const requestId = crypto.randomUUID();
    res.setHeader('X-Request-Id', requestId);
    let readinessRead = null;
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;
      // Like private credential entry, this surface has its own exact quiet-mode
      // activation and owner boundary. It stays inside normal request tracking.
      if (isParcel2GoTrackingPath(pathname)) {
        if (!parcel2goTracking) { send(res,503,{error:'Tracking review disabled',code:'PARCEL2GO_TRACKING_DISABLED'},{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});return; }
        if (req.url !== pathname) { send(res,404,{error:'Unavailable'},{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});return; }
        await parcel2goTracking.handle(req,res);return;
      }
      if (isParcel2GoOwnerQuotePath(pathname)) {
        if (!parcel2goOwnerQuote) { send(res,503,{error:'Owner quote disabled',code:'PARCEL2GO_OWNER_QUOTE_DISABLED'},{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});return; }
        await parcel2goOwnerQuote.handle(req,res);return;
      }
      if (pathname === LIVE_SETUP_PATH) { if (!parcel2goLiveSetup) { send(res,503,{error:'Private setup disabled'},{'Cache-Control':'no-store'});return; } const r=await parcel2goLiveSetup.handleSetup(req,res);send(res,r.status,r.body,r.headers);return; }
      if (pathname === LIVE_ENTRY_PATH && parcel2goLiveSetup) { const r=await parcel2goLiveSetup.handleEntry(req,res);send(res,r.status,r.body,r.headers);return; }
      if (pathname === ENTRY_PREFLIGHT_PATH) { if (!parcel2goEntryPreflight) { send(res,503,{error:'Entry preflight disabled'},{'Cache-Control':'no-store'});return; } const r=await parcel2goEntryPreflight.handle(req,res);send(res,r.status,r.body,r.headers);return; }
      if (pathname === LIVE_ENTRY_PATH) { if (!parcel2goLiveEntry) { send(res,503,{error:'Live credential entry is not available',code:'PARCEL2GO_LIVE_ENTRY_DISABLED'},{'Cache-Control':'no-store'}); return; } const result=await parcel2goLiveEntry.handle(req,res);send(res,result.status,result.body,result.headers);return; }
      const pilotRoute = ['request', 'reconcile', 'reject'].some(action => pathname === PILOT_BASE + action);
      const creativePilotRoute = pathname.startsWith(CREATIVE_PILOT_BASE);
      const catalogueRoute = pathname === CATALOGUE_PATH;
      const productReadinessRoute = pathname === OWNER_PRODUCT_READINESS_PATH;
      const shopifyDiagnosticRoute = pathname === SHOPIFY_DIAGNOSTIC_PATH;
      const shopifyTokenRoute = startupPolicy.quiet && pathname === SHOPIFY_TOKEN_PATH;
      const runtimeRenewalRoute=runtimeRenewalAction(req.method,pathname);
      const parcel2goEntryRoute = pathname === PARCEL2GO_ENTRY_PATH;
      const parcel2goQuoteRoute = pathname === PARCEL2GO_QUOTE_PATH;
      const businessMemoryRoute = pathname.startsWith('/api/business-memory/');
      const improvementRoute = pathname === '/api/improvements' || pathname.startsWith('/api/improvements/');

      // This is a local synthetic owner interaction, not a production ingestion
      // or approval mount. Derive the origin from the bound socket, never from
      // forwarded headers or the caller's workspace/host claims.
      const businessMemoryOrigin = `http://127.0.0.1:${req.socket.localPort}`;
      if (improvementRoute) {
        res.setHeader('Cache-Control','no-store');
        const read = pathname === '/api/improvements' && req.method === 'GET';
        const decision = /^\/api\/improvements\/(review|approve|dismiss)$/.test(pathname) && req.method === 'POST';
        if (!improvementQueue || (!read && !decision) || req.url !== pathname ||
            req.socket.localAddress !== '127.0.0.1' || req.socket.remoteAddress !== '127.0.0.1') {
          send(res,404,{code:'NOT_FOUND'}); return;
        }
        if (req.headers.authorization || req.headers.host !== new URL(businessMemoryOrigin).host ||
            ((decision || req.headers.origin) && req.headers.origin !== businessMemoryOrigin) ||
            (req.headers['sec-fetch-site'] && !['same-origin','none'].includes(req.headers['sec-fetch-site']))) {
          send(res,403,{code:'ORIGIN_DENIED'}); return;
        }
      }
      if (businessMemoryRoute) {
        if (!localBusinessMemory || req.method !== 'POST' ||
          !['/api/business-memory/correct-rule', '/api/business-memory/acknowledge',
            '/api/business-memory/propose-reconciliation', '/api/business-memory/review-reconciliation'].includes(pathname) ||
          req.socket.localAddress !== '127.0.0.1' || req.socket.remoteAddress !== '127.0.0.1') {
          send(res, 404, {error:'API route not found',code:'NOT_FOUND'}); return;
        }
        if (req.url !== pathname) throw Object.assign(new Error('Memory controls do not accept query overrides'), {status:400,code:'MEMORY_REQUEST_INVALID'});
        if (req.headers.authorization) throw Object.assign(new Error('Owner cookie required'), {status:401,code:'AUTH_REQUIRED'});
        if (req.headers.host !== new URL(businessMemoryOrigin).host || req.headers.origin !== businessMemoryOrigin ||
          (req.headers['sec-fetch-site'] && !['same-origin','none'].includes(req.headers['sec-fetch-site']))) {
          throw Object.assign(new Error('Local same-origin request required'), {status:403,code:'ORIGIN_DENIED'});
        }
      }

      // Reject before any body, authentication, persistence or provider work,
      // including GET callbacks and reads that normally refresh or save state.
      if (!startupPolicy.allowsRequest(req.method, pathname)) {
        send(res, 503, QUIET_STARTUP_RESPONSE);
        return;
      }
      if(runtimeRenewalRoute){
        res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
        if(!shopifyRuntimeRenewal||req.url!==pathname){send(res,409,{error:'Renewal request unavailable',code:'SHOPIFY_RUNTIME_REFUSED'});return;}
        // Never admit bearer authentication on this exact owner-cookie path.
        if(req.headers.authorization){send(res,401,{error:'Owner cookie required',code:'AUTH_REQUIRED'});return;}
      }
      if (pathname===PRODUCT_ONLY_SUPPORT_PATH) {
        if(!startupPolicy.quietProductOnlySupport||!['POST','OPTIONS'].includes(req.method)) {send(res,503,QUIET_STARTUP_RESPONSE);return;}
        if(req.url!==PRODUCT_ONLY_SUPPORT_PATH) throw Object.assign(new Error('Product-only support does not accept path or query overrides'),{status:400,code:'PRODUCT_ONLY_INPUT_INVALID'});
      }
      if(parcel2goEntryRoute){
        if(!startupPolicy.quietOwnerWorkspace||!startupPolicy.parcel2goCredentialWindow||store.provider!=='supabase'||!['GET','POST'].includes(req.method)){send(res,503,QUIET_STARTUP_RESPONSE);return;}
        if(req.url!==PARCEL2GO_ENTRY_PATH)throw Object.assign(new Error('Private entry accepts no overrides'),{status:400,code:'PARCEL2GO_ENTRY_INPUT_INVALID'});
        res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
      }
      if(parcel2goQuoteRoute){
        if(!startupPolicy.quietOwnerWorkspace||!startupPolicy.parcel2goQuoteWindow||store.provider!=='supabase'||!['GET','POST'].includes(req.method)){send(res,503,QUIET_STARTUP_RESPONSE);return;}
        if(req.url!==PARCEL2GO_QUOTE_PATH)throw Object.assign(new Error('Sandbox quote accepts no overrides'),{status:400,code:'PARCEL2GO_QUOTE_INPUT_INVALID'});
        res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
      }
      if(productReadinessRoute) {
        if(!startupPolicy.quietOwnerProductReadiness||req.method!=='GET') {send(res,503,QUIET_STARTUP_RESPONSE);return;}
        if(req.url!==OWNER_PRODUCT_READINESS_PATH)throw Object.assign(new Error('Product readiness accepts no overrides'),{status:400,code:'PRODUCT_READINESS_INPUT_INVALID'});
        readinessRead=startupPolicy.productReadinessWindow.beginRead();
        req.once('aborted',readinessRead.cancel);
        res.once('close',readinessRead.cancel);
      }
      if (catalogueRoute && (!startupPolicy.quietOwnerWorkspace || !startupPolicy.catalogue || store.provider !== 'supabase' || !['GET','POST'].includes(req.method))) {
        send(res,503,QUIET_STARTUP_RESPONSE); return;
      }
      if (catalogueRoute && url.search) throw Object.assign(new Error('Catalogue request overrides are not supported'), {status:400,code:'SHOPIFY_CATALOGUE_INPUT_INVALID'});
      if (shopifyTokenRoute) {
        if (!startupPolicy.shopifyTokenExchange || store.provider !== 'supabase' || !['GET','POST'].includes(req.method)) { send(res,503,QUIET_STARTUP_RESPONSE); return; }
        if (url.search) throw Object.assign(new Error('Token exchange overrides are not supported'),{status:400,code:'SHOPIFY_TOKEN_INPUT_INVALID'});
      }
      if (shopifyDiagnosticRoute) {
        if (!startupPolicy.quietShopifyDiagnostic || store.provider !== 'supabase' || req.method !== 'GET') { send(res,503,QUIET_STARTUP_RESPONSE); return; }
        if (url.search) throw Object.assign(new Error('Diagnostic overrides are not supported'), {status:400,code:'SHOPIFY_DIAGNOSTIC_INPUT_INVALID'});
      }

      // This narrow preview is never admitted in normal mode or via a hydrated fallback.
      if (pathname === '/api/maintenance/commerce' && (!startupPolicy.quietCommercePreview || store.provider !== 'supabase')) {
        send(res, 503, QUIET_STARTUP_RESPONSE); return;
      }
      if (startupPolicy.quietOwnerWorkspace && pathname === '/api/bootstrap') {
        if (store.provider !== 'supabase') { send(res, 503, QUIET_STARTUP_RESPONSE); return; }
        if (url.search) throw Object.assign(new Error('Owner workspace does not accept query overrides'), { status: 400, code: 'QUIET_OWNER_WORKSPACE_INPUT_INVALID' });
      }
      if (pilotRoute) {
        if (!startupPolicy.approvalPilot || req.method !== 'POST') { send(res, 503, QUIET_STARTUP_RESPONSE); return; }
        if (url.search) throw Object.assign(new Error('Maintenance pilot does not accept query overrides'), { code: 'MAINTENANCE_PILOT_INPUT_INVALID', status: 400 });
        const signed = sessionFrom(req);
        if (!signed) { send(res, 401, { error: 'Authentication required', code: 'AUTH_REQUIRED' }); return; }
        startupPolicy.approvalPilot.assertScope(signed);
      }
      if (creativePilotRoute) {
        if (!startupPolicy.creativePilot || !creativePilotAction(req.method, pathname)) { send(res, 503, QUIET_STARTUP_RESPONSE); return; }
        if (url.search) throw Object.assign(new Error('Maintenance creative test does not accept query overrides'), { code: 'MAINTENANCE_CREATIVE_INPUT_INVALID', status: 400 });
        const signed = sessionFrom(req);
        if (!signed) { send(res, 401, { error: 'Authentication required', code: 'AUTH_REQUIRED' }); return; }
        startupPolicy.creativePilot.assertScope(signed);
      }

      if (['GET', 'HEAD'].includes(req.method) && pathname === '/api/health') {
        if (!healthSnapshot || Date.now() - healthSnapshot.checkedMs > 5000) {
          healthPending ||= (async () => {
            let persistence = false;
            try { persistence = await store.ping(); } catch {}
            healthSnapshot = { persistence, checkedMs: Date.now() };
          })().finally(() => { healthPending = null; });
          await healthPending;
        }
        const persistence = healthSnapshot.persistence;
        const authConfigured = Boolean(env.SESSION_SECRET && String(env.SESSION_SECRET).length >= 32);
        const encryptionConfigured = Boolean(env.CREDENTIALS_KEY && String(env.CREDENTIALS_KEY).length >= 32);
        const persistenceDetails = typeof store.diagnostics === 'function' ? store.diagnostics() : null;
        const primaryPersistence = persistenceDetails?.primaryPersistence ?? persistence;
        const stateSizeSafe = !persistenceDetails || persistenceDetails.stateSizeStatus !== 'critical';
        const ready = persistence && primaryPersistence && stateSizeSafe && (!isProduction || (store.provider === 'supabase' && authConfigured && encryptionConfigured));
        send(res, ready ? 200 : 503, req.method === 'HEAD' ? '' : {
          ok: ready,
          version: VERSION,
          commit: env.RENDER_GIT_COMMIT || null,
          startedAt,
          startupMode: startupPolicy.mode,
          quietOwnerWorkspace: startupPolicy.quietOwnerWorkspace,
          quietOwnerProductReadiness: startupPolicy.quietOwnerProductReadiness,
          quietShopifyCatalogue: Boolean(startupPolicy.catalogue?.available()),
          quietShopifyDiagnostic: startupPolicy.quietShopifyDiagnostic,
          quietShopifyTokenExchange: Boolean(startupPolicy.shopifyTokenExchange?.available()),
          ownerShopifyRuntimeRenewal: Boolean(shopifyRuntimeRenewal),
          quietParcel2GoCredentialEntry: Boolean(startupPolicy.parcel2goCredentialWindow?.available()),
          quietParcel2GoSandboxQuote: Boolean(startupPolicy.parcel2goQuoteWindow?.available()),
          quietOwnerLogin: startupPolicy.quietOwnerLogin,
          quietCommercePreview: startupPolicy.quietCommercePreview,
          quietPublicSupport: startupPolicy.quietPublicSupport,
          quietSupportProducts: startupPolicy.quietSupportProducts,
          quietProductOnlySupport: startupPolicy.quietProductOnlySupport,
          quietApprovalPilot: startupPolicy.approvalPilot?.status() || { open: false, expiresAt: null },
          quietCreativePilot: startupPolicy.creativePilot?.status() || { open: false, expiresAt: null },
          checkedAt: new Date(healthSnapshot.checkedMs).toISOString(),
          checkCacheMaxAgeMs: 5000,
          storage: store.provider,
          productionReady: !startupPolicy.quiet && persistence && primaryPersistence && stateSizeSafe && store.provider === 'supabase' && authConfigured && encryptionConfigured,
          persistence: persistenceDetails,
          agentOps: { running: agentOps?.status?.running || false, lastTickAt: agentOps?.status?.lastTickAt || null, lastError: agentOps?.status?.lastError || null },
          checks: {
            persistence,
            primaryPersistence,
            stateSizeSafe,
            authentication: authConfigured,
            credentialEncryption: encryptionConfigured,
            billingCharging: truthy(env.BILLING_CHECKOUT_ENABLED)
          }
        });
        return;
      }

      if (isProduction && pathname.startsWith('/api/') && store.provider !== 'supabase') throw Object.assign(new Error('Durable persistence must be configured before using production'), { status: 503, code: 'PERSISTENCE_REQUIRED' });

      if (pathname.startsWith('/api/meta-publication-assets/')) {
        const match = pathname.match(/^\/api\/meta-publication-assets\/production-v1\/([a-f0-9]{64})\/([a-f0-9]{64})\.jpg$/);
        const key = requestIp(req), allowed = metaAssetLimiter.check(key).allowed;
        metaAssetLimiter.fail(key);
        if (req.method !== 'GET' || !match || url.search || !allowed || !metaProduction.enabled) {
          send(res, 404, {error: 'Asset unavailable', code: 'NOT_FOUND'}); return;
        }
        try {
          const response = await metaProduction.deliver(match[1], match[2]);
          res.writeHead(200, {...headers(), ...Object.fromEntries(response.headers)});
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch {send(res, 404, {error: 'Asset unavailable', code: 'NOT_FOUND'});}
        return;
      }

      if ((req.method === 'OPTIONS' || req.method === 'POST') && [ '/api/public/support', PRODUCT_ONLY_SUPPORT_PATH ].includes(pathname)) {
        const origin = String(req.headers.origin || '');
        const allowedOrigins = new Set(SUPPORT_ORIGINS);
        if (origin && !allowedOrigins.has(origin)) throw Object.assign(new Error('Origin not allowed'), { status: 403, code: 'ORIGIN_DENIED' });
        const corsOrigin = origin || 'https://packsmartsolutions.com';
        res.setHeader('Access-Control-Allow-Origin', corsOrigin);
        res.setHeader('Vary', 'Origin');
        if (req.method === 'OPTIONS') {
          res.writeHead(204, {
            ...headers(),
            'Access-Control-Allow-Origin': corsOrigin,
            'Access-Control-Allow-Methods': 'POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type',
            'Access-Control-Max-Age': '600',
            Vary: 'Origin'
          });
          res.end();
          return;
        }
        const supportIp = 'ip:' + requestIp(req);
        const rate = supportLimiter.check(supportIp);
        // A conservative instance cap also bounds callers that vary forwarded IPs.
        const instanceRate = supportLimiter.check('instance');
        if (!rate.allowed || !instanceRate.allowed) throw Object.assign(new Error('Too many support requests; try again shortly'), { status: 429, code: 'SUPPORT_RATE_LIMITED' });
        supportLimiter.fail(supportIp);
        supportLimiter.fail('instance');
        if(pathname===PRODUCT_ONLY_SUPPORT_PATH) {
          if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(String(req.headers['content-type']||''))) throw Object.assign(new Error('Product-only support requires JSON'),{status:415,code:'PRODUCT_ONLY_INPUT_INVALID'});
          const sku=validateProductOnlyInput(await jsonBody(req,512));
          let facts;
          try {facts=await store.getPublicSupportProduct(PUBLIC_SUPPORT_WORKSPACE,sku);}
          catch {throw supportUnavailable();}
          send(res,200,productOnlySupportReply(facts),{'Access-Control-Allow-Origin':corsOrigin,Vary:'Origin'});
          return;
        }
        const body = validateSupportInput(await jsonBody(req, 8192));
        let state = { orders:[] };
        if (supportNeedsOrders(body)) {
          if (typeof store.getPublicSupportOrders !== 'function') throw supportUnavailable();
          try { state = { orders:await store.getPublicSupportOrders(PUBLIC_SUPPORT_WORKSPACE) }; }
          catch { throw supportUnavailable(); }
        }
        const productSku=startupPolicy.quietSupportProducts?supportProductRequest(body):null;
        if(productSku){
          if(typeof store.getPublicSupportProduct!=='function')throw supportUnavailable();
          try {state={supportProductFacts:await store.getPublicSupportProduct(PUBLIC_SUPPORT_WORKSPACE,productSku)};}
          catch {throw supportUnavailable();}
        }
        const result = buildSupportReply(state, body);
        send(res, 200, result, { 'Access-Control-Allow-Origin': corsOrigin, Vary: 'Origin' });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/webhooks/stripe') {
        await stripeWebhook(req, res);
        return;
      }
      if (req.method === 'POST' && pathname === '/api/auth/activate-owner') {
        await activateOwner(req, res);
        return;
      }
      if (req.method === 'POST' && pathname === '/api/auth/login') {
        if (startupPolicy.quietOwnerLogin && url.search) throw Object.assign(new Error('Maintenance sign-in does not accept query overrides'), { status: 400, code: 'MAINTENANCE_LOGIN_INPUT_INVALID' });
        await login(req, res);
        return;
      }
      if (req.method === 'GET' && pathname === '/api/auth/signup-options') {
        send(res, 200, publicLaunch(await store.get(CUSTOMER_ZERO_WORKSPACE), env)); return;
      }
      if (req.method === 'POST' && pathname === '/api/auth/signup') {
        await signup(req, res);
        return;
      }
      if (req.method === 'GET' && pathname === '/api/marketing/providers/canva/oauth/callback') {
        await canvaOAuthCallback(url, req, res); return;
      }
      const connectorCallback = pathname.match(/^\/api\/integrations\/([a-z_]+)\/oauth\/callback$/);
      if (req.method === 'GET' && connectorCallback && (connectorCallback[1] !== 'ebay' || verifyConnectorOAuthState(url.searchParams.get('state'), env.SESSION_SECRET))) {
        await connectorOAuthCallback(connectorCallback[1], url, req, res); return;
      }
      if (req.method === 'GET' && pathname === '/api/integrations/ebay/oauth/callback') {
        await ebayOAuthCallback(url, res);
        return;
      }

      if (pathname.startsWith('/api/')) {
        if (req.method === 'GET' && pathname === '/api/activity') {
          // This verified-session precheck can only deny. Every admitted request
          // still performs fresh identity, role and session checks below.
          const signedSession = sessionFrom(req);
          if (signedSession) {
            const activityScope = signedSession.workspaceId;
            if (!activityReadLimiter.check(activityScope).allowed) throw Object.assign(new Error('Activity request limit reached'), { status: 429, code: 'ACTIVITY_RATE_LIMITED' });
            activityReadLimiter.fail(activityScope);
          }
        }
        const auth = await authenticate(req, res, { runtimeOwner: runtimeRenewalRoute, readBudget: readinessRead, exactSnapshot: improvementRoute || businessMemoryRoute || runtimeRenewalRoute || parcel2goQuoteRoute || parcel2goEntryRoute || shopifyTokenRoute || shopifyDiagnosticRoute || catalogueRoute || (startupPolicy.quietOwnerWorkspace && pathname === '/api/bootstrap') || creativePilotRoute || pilotRoute || ['/api/maintenance/commerce', '/api/actions', '/api/actions/reconcile'].includes(pathname), identityOnly: productReadinessRoute || pathname.startsWith('/api/agents/questions') || pathname.startsWith('/api/objective-content/') || pathname === '/api/activity' || pathname.startsWith('/api/business-outcomes') || (req.method === 'POST' && /^\/api\/connection-writes\/[a-z0-9_-]+\/execute$/i.test(pathname)) || (req.method === 'GET' && /^\/api\/automation-runs\/[^/]+\/archive$/.test(pathname)) || pathname === '/api/auth/session' || (req.method === 'GET' && /^\/api\/connections\/shopify\/content-requests\/[A-Za-z0-9_-]{16,100}$/.test(pathname)) || (req.method === 'GET' && pathname === '/api/operator/provider-usage') || (req.method === 'POST' && pathname === '/api/business-objectives/reviews') || (req.method === 'GET' && /^\/api\/business-objectives\/reviews\/job_[A-Za-z0-9_-]{1,100}$/.test(pathname)) });
        if (!auth) return;
        const workspaceReadCompletedAt = new Date().toISOString();
        if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
          if (businessMemoryRoute || improvementRoute) assertCsrf(req, auth.session, businessMemoryOrigin);
          else assertCsrf(req, auth.session, publicUrl);
        }
        if (improvementRoute) {
          const session = {workspaceId:auth.session.workspaceId,userId:auth.session.sub,sessionVersion:auth.session.sessionVersion};
          if (auth.user.role !== 'owner' || auth.user.active !== true || auth.user.passwordChangeRequired) {
            send(res,403,{code:'OWNER_REQUIRED'}); return;
          }
          let result;
          if (req.method === 'GET') result = await improvementQueue.read(session);
          else {
            if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] || '')) {
              send(res,415,{code:'CONTENT_TYPE_INVALID'}); return;
            }
            result = await improvementQueue.decide(session,pathname.split('/').pop(),await jsonBody(req,2048));
          }
          send(res,200,{...result,workspaceId:session.workspaceId}); return;
        }
        if (businessMemoryRoute) {
          requireApprover(auth);
          if (auth.user.active !== true || auth.user.passwordChangeRequired) {
            throw Object.assign(new Error('Current owner session required'), {status:403,code:'MEMORY_OWNER_REQUIRED'});
          }
          if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(String(req.headers['content-type'] || ''))) {
            throw Object.assign(new Error('Memory controls require JSON'), {status:415,code:'CONTENT_TYPE_INVALID'});
          }
          const body = await jsonBody(req, 4096);
          const operation = {
            '/api/business-memory/correct-rule':{method:'correctRule',fields:['ruleId','version','value']},
            '/api/business-memory/acknowledge':{method:'acknowledge',fields:['actionId','version','urgency']},
            '/api/business-memory/propose-reconciliation':{method:'proposeReconciliation',fields:['sourceId','version']},
            '/api/business-memory/review-reconciliation':{method:'reviewReconciliation',fields:['proposalId','version']}
          }[pathname];
          const fields = operation.fields;
          if (Object.keys(body).length !== fields.length || fields.some(key => !Object.hasOwn(body,key))) {
            throw Object.assign(new Error('Unexpected memory request fields'), {status:400,code:'MEMORY_REQUEST_INVALID'});
          }
          const session = {workspaceId:auth.session.workspaceId,userId:auth.session.sub,sessionVersion:auth.session.sessionVersion};
          try {
            const changed = await localBusinessMemory[operation.method](session,body,Date.now());
            const businessMemory = await localBusinessMemory.read(session,Date.now());
            send(res,200,{changed,businessMemory,externalWrites:false}); return;
          } catch (error) {
            const status = ['MEMORY_OWNER_REQUIRED','MEMORY_SCOPE_DENIED'].includes(error.code) ? 403
              : ['MEMORY_CORRECTION_CONFLICT','MEMORY_RECONCILIATION_CONFLICT','MEMORY_EVENT_CONFLICT','STATE_CONFLICT'].includes(error.code) ? 409
                : ['MEMORY_RECORD_INVALID','MEMORY_VALUE_INVALID','MEMORY_CORRECTION_INVALID'].includes(error.code) ? 400
                  : ['MEMORY_CAPACITY','MEMORY_REVIEW_LIMIT','MEMORY_UNAVAILABLE','MEMORY_HISTORY_INVALID'].includes(error.code) ? 409 : 500;
            throw Object.assign(new Error(status === 409 ? 'Memory changed or is unavailable; refresh before reviewing again.'
              : status === 403 ? 'Current workspace owner required.' : status === 400 ? 'Invalid memory request.' : 'Memory operation unavailable.'),
            {status,code:error.code || 'MEMORY_UNAVAILABLE'});
          }
        }
        if(runtimeRenewalRoute){
          const cancellation=new AbortController(),interrupt=()=>cancellation.abort();
          req.once('aborted',interrupt);res.once('close',interrupt);
          const action=pathname.slice(SHOPIFY_RUNTIME_RENEWAL_PATH.length+1);
          try {
            assertRuntimeRenewalOwner(auth);
            if(draining||req.aborted||res.destroyed)throw Error('Interrupted');
            let result;
            if(req.method==='GET'){
              if(action==='review'){const review=shopifyRuntimeRenewal.review(auth);result={schema:'runvara-shopify-runtime-review/v2',review,remainingMs:Math.max(0,Date.parse(review.expiresAt)-Date.now())};}
              else result=shopifyRuntimeRenewal.ownerStatus(auth);
            }
            else {
              if(req.headers.origin!==new URL(publicUrl).origin||req.headers['sec-fetch-site']&&!['same-origin','none'].includes(req.headers['sec-fetch-site']))throw Error('Origin refused');
              const body=await readRuntimeRenewalBody(req);
              if(action==='verify')result=await shopifyRuntimeRenewal.verify(auth,body,{signal:cancellation.signal});
              else{
                await shopifyRuntimeRenewal[action==='close'?'revoke':action](auth,body,{signal:cancellation.signal});
                const state=await store.get(auth.session.workspaceId,{exactSnapshot:true});
                result=shopifyRuntimeRenewal.ownerStatus({...auth,state});
              }
            }
            if(draining||req.aborted||res.destroyed)throw Error('Interrupted');
            send(res,200,result,{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
          } catch {
            if(!res.destroyed)send(res,409,action==='verify'
              ?{error:'Shopify access could not be verified.',code:'SHOPIFY_RUNTIME_VERIFICATION_FAILED'}
              :{error:'Stopped. Check the saved result; do not repeat an uncertain action.',code:'SHOPIFY_RUNTIME_STOPPED'},{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
          } finally {req.off('aborted',interrupt);res.off('close',interrupt);}
          return;
        }
        const mutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
        if (auth.user.passwordChangeRequired && !['/api/auth/session', '/api/auth/logout', '/api/auth/change-password'].includes(pathname)) throw Object.assign(new Error('Replace the temporary password before accessing business data'), { status: 403, code: 'PASSWORD_CHANGE_REQUIRED' });
        if (mutating && auth.user.role === 'viewer' && !['/api/auth/logout', '/api/auth/change-password'].includes(pathname)) throw Object.assign(new Error('Read-only workspace access'), { status: 403, code: 'ROLE_DENIED' });
        const rateKey = `${auth.session.workspaceId}:${auth.user.id}`;
        const rate = apiLimiter.check(rateKey);
        if (!rate.allowed) throw Object.assign(new Error('Request limit reached; try again shortly'), { status: 429, code: 'API_RATE_LIMITED' });
        apiLimiter.fail(rateKey);
        if(productReadinessRoute) {
          assertQuietOwnerWorkspace(auth,{inspectEvidence:false});
          let result;
          try { result=await readinessRead.run(signal=>store.getOwnerProductReadiness(auth.session.workspaceId,{signal})); }
          catch {throw Object.assign(new Error('Saved product readiness is unavailable'),{status:503,code:'PRODUCT_READINESS_UNAVAILABLE'});}
          // Recheck expiry, revocation and role after the bounded saved-data read.
          const current=await authenticate(req,res,{identityOnly:true,readBudget:readinessRead});if(!current)return;
          assertQuietOwnerWorkspace(current,{inspectEvidence:false});
          if(draining||req.aborted||res.destroyed)throw Object.assign(new Error('Readiness check interrupted'),{status:503,code:'PRODUCT_READINESS_UNAVAILABLE'});
          if(!sessionFrom(req)){send(res,401,{error:'Authentication required',code:'AUTH_REQUIRED'});return;}
          readinessRead.assertActive();
          send(res,200,result,{'Cache-Control':'no-store'});return;
        }
        if(parcel2goEntryRoute){
          assertQuietOwnerWorkspace(auth,{inspectEvidence:false});
          if(req.method==='GET'){send(res,200,parcel2GoEntryStatus(startupPolicy.parcel2goCredentialWindow,auth),{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});return;}
          let body;
          try{
            if(req.headers.origin!==new URL(publicUrl).origin)throw Error('ORIGIN');
            if(String(req.headers['content-type']||'').split(';')[0]!=='application/json')throw Error('TYPE');
            body=parseParcel2GoEntry(await rawBody(req,12288));
            const result=await withWorkspaceLock(auth.session.workspaceId,async()=>{
              const state=await store.get(auth.session.workspaceId,{exactSnapshot:true});
              return saveParcel2GoEntry({window:startupPolicy.parcel2goCredentialWindow,store,key:env.CREDENTIALS_KEY,auth:{...auth,state},body,
                assertCurrent:()=>{if(draining||req.aborted||res.destroyed)throw Error('ENTRY_INTERRUPTED');}});
            });
            send(res,200,result,{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
          }catch{
            // Never echo a body, credential value, database or parser exception.
            send(res,409,{error:'Credential save is unconfirmed or refused. Check saved status; do not repeat it.',code:'PARCEL2GO_ENTRY_UNCONFIRMED'},{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
          }finally{if(body){body.clientId='';body.clientSecret='';}}
          return;
        }
        if(parcel2goQuoteRoute){
          assertQuietOwnerWorkspace(auth,{inspectEvidence:false});
          const window=startupPolicy.parcel2goQuoteWindow;
          if(req.method==='GET'){send(res,200,parcel2GoQuoteStatus(window,auth),{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});return;}
          const interrupted=()=>{if(!res.writableEnded)window.close();};
          try{
            if(req.headers.origin!==new URL(publicUrl).origin)throw Error('ORIGIN');
            if(String(req.headers['content-type']||'').split(';')[0]!=='application/json')throw Error('TYPE');
            const body=parseParcel2GoQuoteSubmission(await rawBody(req,2048));
            req.once('aborted',interrupted);res.once('close',interrupted);
            const result=await withWorkspaceLock(auth.session.workspaceId,async()=>{
              const state=await store.get(auth.session.workspaceId,{exactSnapshot:true});
              return runParcel2GoOwnerQuote({window,store,key:env.CREDENTIALS_KEY,auth:{...auth,state},body,sandboxRequest:options.parcel2goSandboxRequest,
                assertCurrent:()=>{if(draining||req.aborted||res.destroyed)throw Error('QUOTE_INTERRUPTED');}});
            });
            send(res,200,result,{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
          }catch{send(res,409,{error:'Sandbox quote is unconfirmed or refused. Check saved receipt; do not repeat it.',code:'PARCEL2GO_QUOTE_UNCONFIRMED'},{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});}
          finally{req.removeListener('aborted',interrupted);res.removeListener('close',interrupted);}
          return;
        }
        if (shopifyTokenRoute) {
          assertQuietOwnerWorkspace(auth);
          if (req.method === 'GET') { send(res,200,shopifyTokenExchange.status(auth.state),{'Cache-Control':'no-store'}); return; }
          const body=await jsonBody(req,2048);
          const result=await withWorkspaceLock(auth.session.workspaceId,async()=>{
            const state=await store.get(auth.session.workspaceId,{exactSnapshot:true});
            return shopifyTokenExchange.run({...auth,state},body,()=>{
              if(draining || req.aborted || res.destroyed) throw Object.assign(new Error('Token exchange interrupted'),{code:'SHOPIFY_TOKEN_INTERRUPTED',status:503});
            });
          });
          send(res,200,result,{'Cache-Control':'no-store'}); return;
        }
        if (catalogueRoute) {
          assertQuietOwnerWorkspace(auth);
          if (req.method === 'GET') { send(res,200,catalogueStatus(auth.state,startupPolicy.catalogue)); return; }
          const body = await jsonBody(req,2048);
          const result = await withWorkspaceLock(auth.session.workspaceId, async () => {
            const state = await store.get(auth.session.workspaceId,{exactSnapshot:true});
            return catalogueImporter.run({...auth,state},body,()=>{
              if(draining || req.aborted || res.destroyed) throw Object.assign(new Error('Catalogue request interrupted'),{code:'SHOPIFY_CATALOGUE_INTERRUPTED',status:503});
            });
          });
          send(res,200,result); return;
        }
        if (shopifyDiagnosticRoute) {
          send(res,200,shopifyCredentialDiagnostic(auth,integrations,env), {'Cache-Control':'no-store'}); return;
        }
        if (creativePilotRoute) {
          requireOwner(auth);
          const body = req.method === 'GET' ? { requestId: startupPolicy.creativePilot.descriptor.requestId } : await jsonBody(req, 2048);
          const assertActive = () => {
            if (draining || req.aborted || res.destroyed) throw Object.assign(new Error('Maintenance creative test interrupted'), { status: 503, code: 'MAINTENANCE_CREATIVE_INTERRUPTED' });
          };
          const result = await withWorkspaceLock(auth.session.workspaceId, () => runQuietCreativePilot({
            pilot: startupPolicy.creativePilot, store, auth, env, operation: pathname.slice(CREATIVE_PILOT_BASE.length), body, assertActive }));
          send(res, 200, result); return;
        }
        if (pilotRoute) {
          requireApprover(auth);
          const body = await jsonBody(req, 2048);
          const assertActive = () => {
            if (draining || req.aborted || res.destroyed) throw Object.assign(new Error('Maintenance test interrupted'), { status: 503, code: 'MAINTENANCE_PILOT_INTERRUPTED' });
          };
          const result = await withWorkspaceLock(auth.session.workspaceId, () => runQuietApprovalPilot({
            pilot: startupPolicy.approvalPilot, store, auth, operation: pathname.slice(PILOT_BASE.length), body, assertActive }));
          send(res, 200, result); return;
        }
        const consumeOutcome = limiter => {
          if (!limiter.check(rateKey).allowed) throw Object.assign(new Error('Outcome request limit reached; review the current result before retrying'), { status: 429, code: 'OUTCOME_RATE_LIMITED' });
          limiter.fail(rateKey);
        };

        if (pathname.startsWith('/api/meta-production/')) {
          requireApprover(auth);
          if (url.search) throw Object.assign(new Error('Publication requests do not accept query overrides'), {status: 400, code: 'META_PRODUCTION_INPUT_INVALID'});
          const match = pathname.match(/^\/api\/meta-production\/campaigns\/([A-Za-z0-9][A-Za-z0-9_.:-]{0,159})\/(context|proposals|requests\/([A-Za-z0-9_-]{16,100})(?:\/(image|decision|execute))?)$/);
          if (!match) {send(res, 404, {error: 'Publication request not found', code: 'NOT_FOUND'}); return;}
          const session = {workspaceId: auth.session.workspaceId, userId: auth.user.id, sessionVersion: Number(auth.session.sessionVersion || 1)};
          const [, campaignId, route, savedRequestId, action] = match;
          let result;
          if (req.method === 'GET' && route === 'context') result = await metaProduction.context(campaignId, session);
          else if (req.method === 'GET' && savedRequestId && !action) result = await metaProduction.read(campaignId, savedRequestId, session);
          else if (req.method === 'GET' && savedRequestId && action === 'image') result = await metaProduction.image(campaignId, savedRequestId, session);
          else if (req.method === 'POST' && route === 'proposals') {
            const body = await jsonBody(req, 2900000);
            result = await withWorkspaceLock(session.workspaceId, () => metaProduction.prepare(campaignId, body, session));
          } else if (req.method === 'POST' && savedRequestId && ['decision', 'execute'].includes(action)) {
            const body = await jsonBody(req, 20000);
            result = await withWorkspaceLock(session.workspaceId, () => metaProduction[action === 'decision' ? 'decide' : 'execute'](campaignId, savedRequestId, body, session));
          } else {send(res, 405, {error: 'Method not allowed', code: 'METHOD_NOT_ALLOWED'}); return;}
          send(res, 200, result); return;
        }

        if (pathname === '/api/business-outcomes' || pathname.startsWith('/api/business-outcomes/')) {
          const workspaceId = auth.session.workspaceId;
          const reviewActor = { id: auth.user.id, sessionVersion: Number(auth.session.sessionVersion || 1) };
          if ([...url.searchParams.keys()].length) throw Object.assign(new Error('Outcome reads do not accept tenant or query overrides'), { status: 400, code: 'OUTCOME_REQUEST_INVALID' });
          const consume = consumeOutcome;
          const decodeId = raw => {
            let id;
            try { id = decodeURIComponent(raw); } catch {}
            if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(id)) throw Object.assign(new Error('Invalid outcome source identifier'), { status: 400, code: 'OUTCOME_REQUEST_INVALID' });
            return id;
          };
          if (req.method === 'GET' && pathname === '/api/business-outcomes') {
            consume(outcomeReadLimiter);
            const result = await store.businessOutcomeSummary(workspaceId);
            send(res, 200, { workspaceId, summary: result.summary, current: result.publications }); return;
          }
          const source = pathname.match(/^\/api\/business-outcomes\/experiments\/([^/]+)(\/measurement)?$/);
          if (source && req.method === 'GET' && !source[2]) {
            requireOwner(auth); consume(outcomeReadLimiter);
            const result = await store.getBusinessOutcomeReview(workspaceId, decodeId(source[1]), reviewActor);
            send(res, 200, publicBusinessOutcomeReview(result)); return;
          }
          const receiptRead = pathname.match(/^\/api\/business-outcomes\/experiments\/([^/]+)\/content-sources$/);
          if (receiptRead && req.method === 'POST') {
            requireOwner(auth); consume(outcomeReadLimiter);
            const selection = outcomeContentSourceReadOptions(await jsonBody(req, 1024));
            const result = await store.getBusinessOutcomeReview(workspaceId, decodeId(receiptRead[1]), reviewActor, selection);
            send(res, 200, publicBusinessOutcomeReview(result)); return;
          }
          if (source && req.method === 'PUT' && source[2]) {
            requireOwner(auth); consume(outcomeDraftLimiter);
            const id = decodeId(source[1]), body = await jsonBody(req, 16384);
            const selection = validateActionSelection(body.actionSelection);
            if (selection) assertGovernedRecordCreation(governedRecordStage);
            let reusedAction = null, reuseSourceMeasurement = null, actionLinkContract = null, sourceReview = null, receiptEvidence = null;
            if (selection) {
              if (selection.reuseVersionId) {
                // Resolve immutable reuse first so a protected version can never
                // trigger a legacy compatibility fallback. An old-column fallback
                // produces unlinked evidence only and cannot pass this check.
                const evidence = await store.getBusinessOutcomeEvidence(workspaceId, selection.reuseVersionId);
                if (evidence.publication.version.source.experimentId !== id || !evidence.sourceAction) throw Object.assign(new Error('Selected immutable action is not available for this experiment'), { status: 409, code: 'OUTCOME_ACTION_INVALID' });
                reusedAction = evidence.sourceAction; reuseSourceMeasurement = evidence.sourceMeasurement;
              }
              const compatible = await store.getBusinessOutcomeReview(workspaceId, id, reviewActor, { receipt: selection.receipt ?? null,
                requireReceiptContract: reuseSourceMeasurement?.schema === 'runvara-experiment-measurement/v4', resolveSavedSource: false });
              sourceReview = compatible;
              if (!supportsReviewedActions(compatible.actionLinkContract)) throw Object.assign(new Error('Reviewed action linking requires the compatible storage contract'), { status: 503, code: 'OUTCOME_ACTION_STORAGE_UNAVAILABLE' });
              actionLinkContract = compatible.actionLinkContract;
              if (selection.receipt) {
                if (compatible.receiptLinkContract !== OUTCOME_RECEIPT_LINK_CONTRACT || !(receiptEvidence = selectedProtectedReceiptEvidence(compatible))) throw Object.assign(new Error('Protected content source storage is unavailable'), { status: 503, code: 'OUTCOME_RECEIPT_STORAGE_UNAVAILABLE' });
              }
              if (reuseSourceMeasurement?.schema === 'runvara-experiment-measurement/v4' && compatible.receiptLinkContract !== OUTCOME_RECEIPT_LINK_CONTRACT) throw Object.assign(new Error('Protected content source storage is unavailable'), { status: 503, code: 'OUTCOME_RECEIPT_STORAGE_UNAVAILABLE' });
            }
            const result = await mutate(auth, async state => {
              const owned = (value, depth = 0) => depth <= 4 && evidenceInWorkspace(value, workspaceId)
                && ['workspace', 'tenant'].every(key => !value[key] || typeof value[key] !== 'object' || owned(value[key], depth + 1));
              const actors = (state.users || []).filter(user => user.id === auth.user.id);
              const matches = Array.isArray(state.revenueEngine?.experiments) ? state.revenueEngine.experiments.filter(item => item?.id === id) : [];
              if (!owned(state) || !owned(state.workspace) || !owned(state.revenueEngine) || matches.length !== 1 || !owned(matches[0])
                || actors.length !== 1 || !owned(actors[0]) || actors[0].passwordChangeRequired) {
                throw Object.assign(new Error('Experiment is not available in this workspace'), { status: 404, code: 'OUTCOME_SOURCE_NOT_FOUND' });
              }
              // A closed stage cannot remove, replace or silently down-convert a
              // previously linked draft, even when the client omits selection.
              const forwardMeasurement = measurement => measurement != null && (measurement.schema !== 'runvara-experiment-measurement/v1'
                || Object.hasOwn(measurement, 'intervention') || Object.hasOwn(measurement, 'receiptSource')
                || measurement.links?.action != null || measurement.links?.approval != null);
              if (forwardMeasurement(matches[0].outcomeMeasurement)) assertGovernedRecordCreation(governedRecordStage);
              if ((selection?.receipt || reuseSourceMeasurement?.schema === 'runvara-experiment-measurement/v4')
                && state._revision !== sourceReview.workspaceRevision) throw Object.assign(new Error('Workspace changed; reload before editing'), { status: 409, code: 'OUTCOME_WORKSPACE_CONFLICT' });
              if (matches[0].outcomeMeasurement?.schema === 'runvara-experiment-measurement/v4' && !Object.hasOwn(body, 'actionSelection')) throw Object.assign(new Error('Choose explicitly whether to retain, replace or remove the protected content source'), { status: 409, code: 'MEASUREMENT_INVALID' });
              const actionEvidence = selection && !selection.receipt ? reusedAction ?? resolveRecordedActionEvidence(state, selection.actionId) : null;
              if (selection && !selection.receipt && !supportsReviewedActionSource(actionLinkContract, actionEvidence)) throw Object.assign(new Error('Objective action linking requires the forward storage contract'), { status: 503, code: 'OUTCOME_ACTION_STORAGE_UNAVAILABLE' });
              const measurement = prepareExperimentOutcomeMeasurement(body, { workspaceId, experimentId: id,
                actorId: auth.user.id, now: new Date(), previousMeasurement: matches[0].outcomeMeasurement ?? null,
                ...(selection?.receipt ? { receiptEvidence } : selection ? { actionEvidence, reuseVersionId: selection.reuseVersionId ?? null, ...(reuseSourceMeasurement ? { reuseSourceMeasurement } : {}) } : {}) });
              if (forwardMeasurement(measurement)) assertGovernedRecordCreation(governedRecordStage);
              matches[0].outcomeMeasurement = measurement;
              const assessment = assessExperimentOutcomeMeasurement(measurement, { workspaceId, experimentId: id, now: new Date() });
              addAudit(state, { type: 'experiment_outcome_measurement_recorded', actor: auth.user.id,
                detail: { experimentId: id, revision: measurement.revision, measurementDigest: measurement.digest, published: false } });
              return { measurement, assessment, committedState: state };
            });
            send(res, 200, { workspaceId, workspaceRevision: result.committedState._revision,
              measurement: result.measurement, assessment: result.assessment }); return;
          }
          if (req.method === 'POST' && pathname === '/api/business-outcomes/publish') {
            requireApprover(auth); consume(outcomePublicationLimiter);
            const input = await jsonBody(req, 4096);
            const result = await withWorkspaceLock(workspaceId, () => store.publishBusinessOutcome(workspaceId,
              { id: auth.user.id, sessionVersion: Number(auth.session.sessionVersion || 1) }, input,
              { governedRecordStage, publicationEnabled: String(env.BUSINESS_OUTCOME_PUBLICATION_ENABLED ?? 'true').trim().toLowerCase() === 'true' }));
            // Publication owns its atomic state/ledger/audit transaction. Never
            // follow it with a stale generic state.save or auto-retry callback.
            send(res, 200, result); return;
          }
          const version = pathname.match(/^\/api\/business-outcomes\/versions\/(outcome_version_[a-f0-9]{64})$/);
          if (req.method === 'GET' && version) {
            consume(outcomeReadLimiter);
            send(res, 200, publicBusinessOutcomeEvidence(await store.getBusinessOutcomeEvidence(workspaceId, version[1]), { workspaceId })); return;
          }
          throw Object.assign(new Error('Outcome route not found'), { status: 404, code: 'NOT_FOUND' });
        }

        if (pathname === '/api/admin/launch' || pathname === '/api/admin/invitations') {
          requireLaunchAdmin(auth, env);
          if (req.method === 'GET' && pathname === '/api/admin/launch') {
            send(res, 200, { ...publicLaunch(auth.state, env), invitations: (auth.state.launchControl?.invitations || []).map(({ tokenHash, ...invite }) => invite) }); return;
          }
          if (req.method === 'PUT' && pathname === '/api/admin/launch') {
            const body = await jsonBody(req, 4096);
            if (!['closed', 'beta', 'public'].includes(body.mode) || (body.mode === 'public' && body.confirm !== 'ENABLE PUBLIC SIGNUP')) throw Object.assign(new Error('Select a valid launch mode and explicitly confirm public signup.'), { status: 400, code: 'LAUNCH_MODE_INVALID' });
            const result = await mutate(auth, async state => {
              state.launchControl = { ...state.launchControl, mode: body.mode };
              addAudit(state, { type: 'launch_mode_changed', actor: auth.user.id, detail: { mode: body.mode } });
              return publicLaunch(state, env);
            });
            send(res, 200, result); return;
          }
          if (req.method === 'POST' && pathname === '/api/admin/invitations') {
            const body = await jsonBody(req, 4096);
            const result = await mutate(auth, async state => {
              const issued = issueInvite(state, body.email, auth.user.id);
              return { ...issued, url: `${publicUrl.replace(/\/$/, '')}/#invite=${issued.token}` };
            });
            send(res, 201, result); return;
          }
          if (req.method === 'DELETE' && pathname === '/api/admin/invitations') {
            const body = await jsonBody(req, 4096);
            await mutate(auth, async state => {
              const invite = state.launchControl?.invitations?.find(item => item.id === body.id);
              if (!invite) throw Object.assign(new Error('Invitation not found'), { status: 404 });
              invite.revoked = true;
              addAudit(state, { type: 'beta_invitation_revoked', actor: auth.user.id, detail: { invitationId: invite.id } });
            });
            send(res, 200, { ok: true }); return;
          }
        }

        if (req.method === 'GET' && pathname === '/api/auth/session') {
          send(res, 200, { workspace: auth.state.workspace, user: publicUser(auth.user), csrf: auth.session.csrf, expiresAt: new Date(auth.session.exp * 1000).toISOString(),
            ...(startupPolicy.quiet ? { maintenance: true } : {}),
            ...(startupPolicy.quietOwnerWorkspace && quietOwnerWorkspaceAvailable(auth) ? { ownerWorkspace: true } : {}),
            ...(startupPolicy.approvalPilot?.metadata(auth) ? { approvalPilot: startupPolicy.approvalPilot.metadata(auth) } : {}),
            ...(startupPolicy.creativePilot?.metadata(auth) ? { creativePilot: startupPolicy.creativePilot.metadata(auth) } : {}),
            ...(startupPolicy.quietCommercePreview && auth.user.role === 'owner' && !auth.user.passwordChangeRequired ? { savedCommercePreview: true } : {}) });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/maintenance/commerce') {
          send(res, 200, quietCommercePreview(auth)); return;
        }

        if (req.method === 'POST' && pathname === '/api/auth/logout') {
          await mutate(auth, async state => {
            const user = state.users.find(item => item.id === auth.user.id);
            user.sessionVersion = Number(user.sessionVersion || 1) + 1;
            addAudit(state, { type: 'user_logout', actor: auth.user.id, detail: { sessionsRevoked: true } });
          });
          send(res, 200, { ok: true }, { 'Set-Cookie': clearSessionCookie({ secure: secureCookies }) });
          return;
        }

        if (req.method === 'POST' && pathname === '/api/auth/change-password') {
          const body = await jsonBody(req, 32768);
          validatePassword(body.newPassword);
          if (!auth.user.passwordChangeRequired && !await verifyPasswordAsync(body.currentPassword, auth.user.passwordHash)) {
            throw Object.assign(new Error('Current password is incorrect'), { status: 401, code: 'PASSWORD_INCORRECT' });
          }
          const result = await mutate(auth, async state => {
            const user = state.users.find(item => item.id === auth.user.id);
            user.passwordHash = await hashPasswordAsync(body.newPassword);
            user.passwordChangeRequired = false;
            user.sessionVersion = Number(user.sessionVersion || 1) + 1;
            user.updatedAt = new Date().toISOString();
            addAudit(state, { type: 'owner_password_changed', actor: user.id, detail: { sessionsRevoked: true } });
            return user;
          });
          const token = createSessionToken({
            userId: result.id,
            workspaceId: auth.session.workspaceId,
            email: result.email,
            role: result.role,
            sessionVersion: result.sessionVersion
          }, env.SESSION_SECRET);
          const session = verifySessionToken(token, env.SESSION_SECRET);
          send(res, 200, { workspace:auth.state.workspace, user: publicUser(result), csrf: session.csrf, expiresAt:new Date(session.exp * 1000).toISOString() }, {
            'Set-Cookie': sessionCookie(token, { secure: secureCookies })
          });
          return;
        }

        if (req.method === 'POST' && pathname === '/api/business-objectives/reviews') {
          requireOwner(auth);
          const body = await jsonBody(req, 2048);
          if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !['objectiveId','objectiveRevision'].includes(key))) {
            throw Object.assign(new Error('Only a saved objective ID and revision may be submitted'), {status:400,code:'VALIDATION_FAILED'});
          }
          const rate = objectiveReviewLimiter.check(rateKey);
          if (!rate.allowed) throw Object.assign(new Error('Objective review frequency limit reached; reuse or inspect the current review'), {status:429,code:'OBJECTIVE_REVIEW_RATE_LIMITED'});
          objectiveReviewLimiter.fail(rateKey);
          const result = await agentOps.enqueueObjectiveReview(auth.session.workspaceId, body, {actorId:auth.user.id,sessionVersion:Number(auth.session.sessionVersion || 1)});
          send(res, 202, result); return;
        }
        const objectiveReviewJob = pathname.match(/^\/api\/business-objectives\/reviews\/(job_[A-Za-z0-9_-]{1,100})$/);
        if (req.method === 'GET' && objectiveReviewJob) {
          requireOwner(auth);
          if ([...url.searchParams.keys()].some(key => key !== 'report') || (url.searchParams.has('report') && !['true','false'].includes(url.searchParams.get('report')))) {
            throw Object.assign(new Error('Invalid objective review read options'), {status:400,code:'VALIDATION_FAILED'});
          }
          const result = await agentOps.objectiveReview(auth.session.workspaceId, objectiveReviewJob[1], {includeReport:url.searchParams.get('report') === 'true'}, {actorId:auth.user.id,sessionVersion:Number(auth.session.sessionVersion || 1)});
          send(res, 200, result); return;
        }

        const automationArchive = pathname.match(/^\/api\/automation-runs\/([^/]+)\/archive$/);
        if (req.method === 'GET' && automationArchive) {
          let runId;
          try { runId = decodeURIComponent(automationArchive[1]); }
          catch { throw Object.assign(new Error('Invalid automation record identifier'), {status:400,code:'VALIDATION_FAILED'}); }
          const recordId = url.searchParams.get('recordId'), sha256 = url.searchParams.get('sha256');
          if (!runId || runId.length > 180 || runId !== runId.trim() || /[\u0000-\u001f\u007f]/.test(runId)
            || [...url.searchParams.keys()].some(key => !['recordId','sha256'].includes(key))
            || url.searchParams.getAll('recordId').length !== 1 || url.searchParams.getAll('sha256').length !== 1
            || !/^automation-v1:[0-9a-f]{64}$/.test(recordId || '') || !/^[0-9a-f]{64}$/.test(sha256 || '')) {
            throw Object.assign(new Error('Invalid archived automation reference'), {status:400,code:'VALIDATION_FAILED'});
          }
          const archiveRate = automationArchiveLimiter.check(rateKey);
          if (!archiveRate.allowed) throw Object.assign(new Error('Archived evidence read limit reached; try again shortly'), {status:429,code:'AUTOMATION_ARCHIVE_RATE_LIMITED'});
          automationArchiveLimiter.fail(rateKey);
          const workspaceId = auth.session.workspaceId;
          const archiveRef = {schema:'runvara-automation-run-archive/v1',table:'runvara_history',workspaceId,collection:'automationRuns',runId,recordId,sha256};
          const run = await store.getArchivedAutomationRun(workspaceId, runId, archiveRef);
          if (!run) throw Object.assign(new Error('Archived automation evidence is unavailable'), {status:404,code:'AUTOMATION_ARCHIVE_NOT_FOUND'});
          send(res, 200, {workspaceId,runId,run,source:'immutable_automation_archive'}); return;
        }

        if (req.method === 'GET' && pathname === '/api/business-objectives') {
          send(res, 200, businessObjectivesSnapshot(auth.state, {workspaceId:auth.session.workspaceId}));
          return;
        }
        if (req.method === 'PUT' && pathname === '/api/business-objectives') {
          requireOwner(auth);
          const body = await jsonBody(req, 16384);
          const result = await mutate(auth, async state => {
            const objective = upsertBusinessObjective(state, body, {workspaceId:auth.session.workspaceId, actorId:auth.user.id, governedRecordStage});
            addAudit(state, {type:'business_objective_configured', actor:auth.user.id,
              detail:{objectiveId:objective.id, revision:objective.revision, metric:objective.metric, status:objective.status,
                executionPolicyMode:objective.executionPolicy?.mode || 'preparation_only', externalWrites:false}});
            return {objective, snapshot:businessObjectivesSnapshot(state, {workspaceId:auth.session.workspaceId})};
          });
          send(res, 200, result); return;
        }
        if (req.method === 'POST' && pathname === '/api/business-objectives/evaluate') {
          requireOwner(auth);
          const body = await jsonBody(req, 16384);
          send(res, 200, evaluateObjectivePlan(auth.state, body, {workspaceId:auth.session.workspaceId}));
          return;
        }

        if (req.method === 'GET' && pathname === '/api/business-graph') {
          // On-demand projection of already persisted records. No provider calls,
          // writes, recurring refreshes or caller-selected tenant are permitted.
          const detailed = url.searchParams.get('detail') === 'true';
          const options = { workspaceId: auth.session.workspaceId, ...(detailed ? {nodeLimit:200, edgeLimit:400, recordLimit:50, scanLimit:2000} : {}) };
          if (url.searchParams.has('outcomes')) {
            if (url.searchParams.getAll('outcomes').length !== 1 || url.searchParams.get('outcomes') !== 'current'
              || [...url.searchParams.keys()].some(key => !['outcomes', 'detail'].includes(key))
              || url.searchParams.getAll('detail').length > 1 || (url.searchParams.has('detail') && !['true', 'false'].includes(url.searchParams.get('detail')))) {
              throw Object.assign(new Error('Current graph inspection accepts only outcomes=current and an optional detail flag'), { status: 400, code: 'OUTCOME_REQUEST_INVALID' });
            }
            consumeOutcome(outcomeReadLimiter);
            options.inspectCurrentOutcomes = true;
            options.workspaceSnapshot = { revision: auth.state._revision ?? null, readCompletedAt: workspaceReadCompletedAt };
            try {
              options.outcomeSnapshot = await store.businessOutcomeSummary(auth.session.workspaceId);
              // The existing adapter's generatedAt is captured when its bounded
              // current-head read completes, not a database commit timestamp.
              options.outcomeReadCompletedAt = options.outcomeSnapshot.summary?.generatedAt ?? null;
            } catch (error) {
              if (error.code === 'WORKSPACE_MISMATCH') throw error;
              options.outcomeUnavailableReason = ['OUTCOME_STORAGE_UNAVAILABLE', 'OUTCOME_READ_UNAVAILABLE', 'OUTCOME_RESPONSE_TOO_LARGE', 'OUTCOME_PUBLICATION_INVALID', 'OUTCOME_COVERAGE_UNAVAILABLE'].includes(error.code)
                ? error.code : 'OUTCOME_READ_UNAVAILABLE';
            }
          }
          send(res, 200, detailed ? deriveBusinessGraph(auth.state, options) : deriveBusinessGraphSummary(auth.state, options));
          return;
        }

        if (req.method === 'GET' && pathname === '/api/bootstrap') {
          if (startupPolicy.quietOwnerWorkspace) {
            assertQuietOwnerWorkspace(auth);
            // Existing renderers may derive briefs/audit/defaults. They receive
            // only a detached copy; this branch never hydrates or saves it.
            const detached = structuredClone(auth.state);
            const payload = bootstrapPayload(detached, detached.users.find(user => user.id === auth.user.id), auth.session.csrf);
            // The owner review is optional and read-only. Never infer a comparison
            // from the dashboard's transformed data, or enable rehearsal routes.
            const reasoningBrief = quietBusinessReview(auth, Date.now());
            if (reasoningBrief) payload.dashboard = { ...payload.dashboard, reasoningBrief };
            const productReadinessRemainingMs = startupPolicy.productReadinessWindow?.remainingMs() ?? 0;
            send(res, 200, { ...payload, ownerWorkspace: true, automaticWorkPaused: true,
              catalogueImport: catalogueStatus(auth.state,startupPolicy.catalogue),
              shopifyCredentialDiagnosticAvailable: startupPolicy.quietShopifyDiagnostic,
              shopifyRuntimeRenewal: {enabled:Boolean(shopifyRuntimeRenewal)},
              productReadinessAvailable: productReadinessRemainingMs > 0,
              productReadinessExpiresAt: startupPolicy.productReadinessWindow?.expiresAt ?? null,
              productReadinessRemainingMs,
              ...(startupPolicy.parcel2goCredentialWindow ? {parcel2goCredentialEntry:parcel2GoEntryStatus(startupPolicy.parcel2goCredentialWindow,auth)} : {}),
              ...(startupPolicy.parcel2goQuoteWindow ? {parcel2goSandboxQuote:parcel2GoQuoteStatus(startupPolicy.parcel2goQuoteWindow,auth)} : {}),
              ...(startupPolicy.shopifyTokenExchange ? { shopifyTokenExchange: shopifyTokenExchange.status(auth.state) } : {}),
              workspaceSnapshotAt: auth.state.workspace.updatedAt ?? null,
              brief: { ...payload.brief, transient: true } }); return;
          }
          if (locks.has(auth.session.workspaceId) || auth.state.controlSignature === briefSourceSignature(auth.state)) {
            send(res, 200, withRehearsalMemory(bootstrapPayload(auth.state, auth.user, auth.session.csrf), auth, req)); return;
          }
          const payload = await withWorkspaceLock(auth.session.workspaceId, async () => {
            const state = await store.get(auth.session.workspaceId);
            const briefIdsBefore = new Set((state.dailyBriefs || []).map(item => item.id));
            // Dashboard reads never call providers. Scheduler and explicit sync own refreshes.
            ensureControl(state);
            const signature = briefSourceSignature(state);
            const controlChanged = state.controlSignature !== signature;
            if (controlChanged) { detectExceptions(state); detectOpportunities(state); }
            const payload = bootstrapPayload(state, auth.user, auth.session.csrf);
            state.controlSignature = briefSourceSignature(state);
            if (controlChanged || !briefIdsBefore.has(payload.brief.id)) await store.save(auth.session.workspaceId, state);
            return payload;
          });
          send(res, 200, withRehearsalMemory(payload, auth, req));
          return;
        }

        if (req.method === 'POST' && pathname === '/api/migrate-pilot') {
          requireOwner(auth);
          if (auth.session.workspaceId !== CUSTOMER_ZERO_WORKSPACE) throw Object.assign(new Error('Pilot migration belongs to customer-zero'), { status: 403, code: 'MIGRATION_SCOPE_DENIED' });
          const body = await jsonBody(req, 512 * 1024);
          const migrationId = text(body.migrationId || 'browser-pilot-v1', 120);
          const result = await mutate(auth, async state => {
            if (state.migrations?.[migrationId]) return { alreadyMigrated: true, ...state.migrations[migrationId] };
            const economicsEntries = Object.entries(body.economics || {}).slice(0, 1000);
            let economicsImported = 0;
            for (const [rawSku, rawEconomics] of economicsEntries) {
              const sku = text(rawSku, 160);
              if (!sku || !rawEconomics || typeof rawEconomics !== 'object') continue;
              const incoming = cleanEconomics(rawEconomics);
              const existing = state.economics[sku] || {};
              const merged = { ...existing };
              for (const [field, value] of Object.entries(incoming)) {
                if ((merged[field] === '' || merged[field] === null || merged[field] === undefined) && value !== '') merged[field] = value;
              }
              state.economics[sku] = merged;
              economicsImported += 1;
            }
            let automationsImported = 0;
            for (const [id, enabled] of Object.entries(body.automations || {})) {
              if (!Object.hasOwn(state.automations, id)) continue;
              state.automations[id] = Boolean(enabled);
              automationsImported += 1;
            }
            const importedApprovals = Array.isArray(body.approvals) ? body.approvals.slice(0, 500) : [];
            for (const item of importedApprovals) {
              if (!item?.type || !APPROVAL_TYPES[item.type]) continue;
              state.approvals.push({
                id: `approval_migrated_${crypto.randomUUID()}`,
                type: item.type,
                action: text(item.action || APPROVAL_TYPES[item.type], 180),
                reason: text(item.reason || 'Migrated pilot approval record', 1000),
                financialImpact: Number.isFinite(Number(item.financialImpact)) ? Number(item.financialImpact) : null,
                expectedBenefit: text(item.expectedBenefit || 'Historical pilot record', 1000),
                risk: text(item.risk || 'Historical record; external execution disabled', 1000),
                requestedBy: auth.user.id,
                source: 'pilot-migration',
                payload: {},
                status: 'pending',
                createdAt: item.createdAt || new Date().toISOString(),
                decidedAt: null,
                decidedBy: null,
                executedExternally: false,
                executionStatus: 'not_connected'
              });
            }
            const record = { economicsImported, automationsImported, approvalsImported: importedApprovals.length, migratedAt: new Date().toISOString() };
            state.migrations = { ...(state.migrations || {}), [migrationId]: record };
            addAudit(state, { type: 'pilot_data_migrated', actor: auth.user.id, detail: record });
            return record;
          });
          send(res, 200, result);
          return;
        }

        if (req.method === 'GET' && pathname === '/api/economics/source-review') {
          requireOwner(auth);
          const keys = ['productId', 'variantId', 'sku'];
          if ([...url.searchParams.keys()].length !== keys.length || keys.some(key => url.searchParams.getAll(key).length !== 1)) {
            throw Object.assign(new Error('Choose one exact product, variant and SKU.'), { status: 400, code: 'COST_SOURCE_INPUT_INVALID' });
          }
          if (!costSourceLimiter.check(rateKey).allowed) throw Object.assign(new Error('Source review limit reached. Wait before checking again.'), { status: 429, code: 'COST_SOURCE_RATE_LIMITED' });
          costSourceLimiter.fail(rateKey);
          const context = costSourceReviewContext(auth.state, Object.fromEntries(keys.map(key => [key, url.searchParams.get(key)])),
            { userId: auth.user.id, sessionVersion: auth.session.sessionVersion, workspaceId: auth.session.workspaceId });
          send(res, 200, { ...context, producerEnabled: costSourceCreationEnabled(costSourceStage) }); return;
        }

        if (req.method === 'PUT' && pathname === '/api/economics') {
          requireOwner(auth);
          const body = await jsonBody(req, 32768);
          const sku = text(body.sku, 160);
          if (!sku) throw Object.assign(new Error('SKU is required'), { status: 400, code: 'VALIDATION_FAILED' });
          if (Object.hasOwn(body, 'sourceReview')) {
            if (Object.keys(body).some(key => !['sku', 'sourceReview'].includes(key)) || body.sku !== sku
              || !body.sourceReview || body.sourceReview.sku !== sku) throw Object.assign(
              new Error('Record sources for the exact saved costs in a separate request.'), { status: 400, code: 'COST_SOURCE_INPUT_INVALID' });
            if (!costSourceLimiter.check(rateKey).allowed) throw Object.assign(new Error('Source review limit reached. Wait before checking again.'), { status: 429, code: 'COST_SOURCE_RATE_LIMITED' });
            costSourceLimiter.fail(rateKey);
            const result = await mutate(auth, async state => {
              const actor = { userId: auth.user.id, sessionVersion: auth.session.sessionVersion, workspaceId: auth.session.workspaceId };
              const plan = prepareCostSourceReview(state, body.sourceReview, actor);
              if (!plan.duplicate) {
                assertCostSourceCreation(costSourceStage);
                state.economics[sku] = plan.economics;
                state.costHistory = [plan.historyEvent, ...(state.costHistory || [])];
                addAudit(state, { type: 'cost_source_review_recorded', actor: auth.user.id,
                  detail: { reviewId: plan.record.id, sku, attested: true, financialAuthority: false } });
                const verifyCurrent = snapshot => {
                  const retained = prepareCostSourceReview(snapshot, body.sourceReview, actor);
                  if (!retained.duplicate || !retained.current || retained.record.id !== plan.record.id
                    || retained.record.requestDigest !== plan.record.requestDigest) throw Object.assign(
                    new Error('The reviewed saved costs changed before this source review was committed.'), { status: 409, code: 'COST_SOURCE_STALE' });
                };
                const previousRevision = state._revision;
                const saved = await store.save(auth.session.workspaceId, state, { ownedSnapshot: true,
                  beforeCommit: snapshot => { verifyCurrent(state); if (snapshot !== state) verifyCurrent(snapshot); } });
                try {
                  if (typeof state._revision !== 'string' || state._revision === previousRevision || saved?._revision !== state._revision) throw new Error('Unconfirmed revision');
                  verifyCurrent(saved);
                } catch {
                  throw Object.assign(new Error('Check this exact request in saved source history before trying again.'),
                    { status: 503, code: 'COST_SOURCE_SAVE_UNCONFIRMED' });
                }
              }
              return { schema: 'runvara-cost-source-save/v1', target: plan.record.target,
                requestId: body.sourceReview.requestId, record: plan.record, current: plan.current, duplicate: plan.duplicate };
            }, { persist: false });
            send(res, 200, result); return;
          }
          const incoming = cleanEconomics(body.economics);
          const economics = await mutate(auth, async state => {
            const before = { ...(state.economics[sku] || {}) };
            const next = { ...before, ...incoming, updatedAt: new Date().toISOString() };
            const changedFields = Object.keys(incoming).filter(field => JSON.stringify(before[field]) !== JSON.stringify(next[field]));
            state.economics[sku] = next;
            if (changedFields.length) {
              state.costHistory = [{
                id: `cost_${crypto.randomUUID()}`,
                sku,
                changedBy: auth.user.id,
                changedFields,
                before: Object.fromEntries(changedFields.map(field => [field, before[field] ?? null])),
                after: Object.fromEntries(changedFields.map(field => [field, next[field] ?? null])),
                createdAt: next.updatedAt
              }, ...(state.costHistory || [])];
              addAudit(state, { type: 'economics_updated', actor: auth.user.id, detail: { sku, changedFields } });
            }
            return next;
          });
          send(res, 200, { sku, economics: publicEconomicsSources({ [sku]: economics })[sku] });
          return;
        }

        if (req.method === 'POST' && pathname === '/api/suppliers') {
          requireOwner(auth);
          const body = await jsonBody(req, 32768);
          const name = text(body.name, 120);
          if (name.length < 2) throw Object.assign(new Error('Supplier name is required'), { status: 400, code: 'VALIDATION_FAILED' });
          const supplier = await mutate(auth, async state => {
            if ((state.suppliers || []).some(item => item.name.toLowerCase() === name.toLowerCase())) throw Object.assign(new Error('This supplier already exists'), { status: 409, code: 'SUPPLIER_EXISTS' });
            const now = new Date().toISOString();
            const next = { id: `supplier_${crypto.randomUUID()}`, name, active: true, notes: text(body.notes, 1000), createdAt: now, updatedAt: now };
            state.suppliers = [...(state.suppliers || []), next];
            addAudit(state, { type: 'supplier_created', actor: auth.user.id, detail: { supplierId: next.id, name: next.name } });
            return next;
          });
          send(res, 201, { supplier });
          return;
        }

        const supplierMatch = pathname.match(/^\/api\/suppliers\/([^/]+)$/);
        if (req.method === 'PUT' && supplierMatch) {
          requireOwner(auth);
          const body = await jsonBody(req, 32768);
          const supplier = await mutate(auth, async state => {
            const current = (state.suppliers || []).find(item => item.id === supplierMatch[1]);
            if (!current) throw Object.assign(new Error('Supplier not found'), { status: 404, code: 'SUPPLIER_NOT_FOUND' });
            if (Object.hasOwn(body, 'name')) {
              const name = text(body.name, 120);
              if (name.length < 2) throw Object.assign(new Error('Supplier name is required'), { status: 400, code: 'VALIDATION_FAILED' });
              current.name = name;
            }
            if (Object.hasOwn(body, 'notes')) current.notes = text(body.notes, 1000);
            if (Object.hasOwn(body, 'active')) current.active = Boolean(body.active);
            current.updatedAt = new Date().toISOString();
            addAudit(state, { type: 'supplier_updated', actor: auth.user.id, detail: { supplierId: current.id } });
            return current;
          });
          send(res, 200, { supplier });
          return;
        }

        const orderEconomicsMatch = pathname.match(/^\/api\/orders\/([^/]+)\/economics$/);
        if (req.method === 'PUT' && orderEconomicsMatch) {
          requireOwner(auth);
          const body = await jsonBody(req, 32768);
          const costs = cleanOrderCosts(body);
          const result = await mutate(auth, async state => {
            const matches = (Array.isArray(state.orders) ? state.orders : []).filter(item => item && item.id === decodeURIComponent(orderEconomicsMatch[1]));
            if (!matches.length) throw Object.assign(new Error('Order not found'), { status: 404, code: 'ORDER_NOT_FOUND' });
            const order = matches[0];
            const sourceKey = item => Object.hasOwn(item, 'externalId') ? item.externalId : item.id;
            const identityCopies = (state.orders || []).filter(item => item && item.provider === order.provider && sourceKey(item) === sourceKey(order));
            const inspection = inspectOrderPeriod(state, { startAt: '1970-01-01T00:00:00.000Z', endAt: new Date().toISOString() });
            if (matches.length !== 1 || identityCopies.length !== 1 || !inspection.rows.some(row => row.order === order && row.costOverrideScopeValid)) {
              throw Object.assign(new Error('Order identity is ambiguous or unqualified; costs were not changed'), { status: 409, code: 'ORDER_IDENTITY_UNQUALIFIED' });
            }

            Object.assign(order, costs, { costUpdatedAt: new Date().toISOString() });
            order.costOverrides = { ...order.costOverrides, ...costs };
            addAudit(state, { type: 'order_costs_updated', actor: auth.user.id, detail: { orderId: order.id, changedFields: Object.keys(costs) } });
            const updated = inspectOrderPeriod(state, inspection.period);
            return { order: editorOrderRecord(order), profitability: orderFinancialView(updated, updated.rows.find(row => row.order === order)) };
          });
          send(res, 200, result);
          return;
        }

        if (req.method === 'POST' && pathname === '/api/advertising-costs') {
          requireOwner(auth);
          const body = await jsonBody(req, 32768);
          const channel = text(body.channel, 50).toLowerCase();
          if (!/^[a-z0-9_]+$/.test(channel) || !hasAmount(body.spend)) throw Object.assign(new Error('Channel and spend are required'), { status: 400, code: 'VALIDATION_FAILED' });
          const spend = Number(body.spend);
          const revenueMissing = body.attributableRevenue === '' || body.attributableRevenue === null || body.attributableRevenue === undefined;
          if (!revenueMissing && !hasAmount(body.attributableRevenue)) throw Object.assign(new Error('Advertising revenue is invalid'), { status: 400, code: 'VALIDATION_FAILED' });
          const attributableRevenue = revenueMissing ? null : Number(body.attributableRevenue);
          const periodTimestamp = body.date ? Date.parse(body.date) : Date.now();
          if (spend < 0 || spend > 10000000 || !Number.isFinite(periodTimestamp) || (attributableRevenue !== null && (!Number.isFinite(attributableRevenue) || attributableRevenue < 0 || attributableRevenue > 100000000))) throw Object.assign(new Error('Advertising amounts or date are invalid'), { status: 400, code: 'VALIDATION_FAILED' });
          const record = await mutate(auth, async state => {
            const now = new Date().toISOString();
            const next = { id: `adcost_${crypto.randomUUID()}`, channel, spend: Number(spend.toFixed(2)), attributableRevenue: attributableRevenue === null ? null : Number(attributableRevenue.toFixed(2)), date: new Date(periodTimestamp).toISOString(), source: 'manual', createdAt: now, updatedAt: now };
            state.advertisingCosts = [next, ...(state.advertisingCosts || [])].slice(0, 5000);
            addAudit(state, { type: 'advertising_cost_recorded', actor: auth.user.id, detail: { recordId: next.id, channel, spend: next.spend } });
            return next;
          });
          send(res, 201, { record });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/web-intelligence') { send(res, 200, webIntelligenceSnapshot(auth.state, env)); return; }
        if (req.method === 'PUT' && pathname === '/api/web-intelligence/settings') {
          requireOwner(auth); const body = await jsonBody(req, 32768);
          const settings = await mutate(auth, async state => { const next = updateWebIntelligenceSettings(state, body); addAudit(state, { type: 'web_intelligence_settings_updated', actor: auth.user.id, detail: next }); return next; });
          send(res, 200, { settings }); return;
        }
        if (req.method === 'POST' && pathname === '/api/web-intelligence/targets') {
          requireOwner(auth); const body = await jsonBody(req, 32768);
          const target = await mutate(auth, async state => { const next = addWebIntelligenceTarget(state, body); addAudit(state, { type: 'web_intelligence_target_saved', actor: auth.user.id, detail: { targetId: next.id, kind: next.kind, url: next.url } }); return next; });
          send(res, 201, { target }); return;
        }
        const webTargetMatch = pathname.match(/^\/api\/web-intelligence\/targets\/([^/]+)$/);
        if (req.method === 'PUT' && webTargetMatch) {
          requireOwner(auth); const body = await jsonBody(req, 32768);
          const target = await mutate(auth, async state => { const next = setWebIntelligenceTargetActive(state, decodeURIComponent(webTargetMatch[1]), body.active); addAudit(state, { type: 'web_intelligence_target_status_changed', actor: auth.user.id, detail: { targetId: next.id, active: next.active } }); return next; });
          send(res, 200, { target }); return;
        }
        if (req.method === 'POST' && pathname === '/api/web-intelligence/scan') {
          requireOwner(auth); const body = await jsonBody(req, 32768);
          const result = await mutate(auth, async state => {
            ensureWebIntelligence(state);
            const next = await runWebIntelligence(state, { actor: auth.user.id,
              targetId: Object.hasOwn(body, 'targetId') ? body.targetId : null });
            addAudit(state, { type: next.blocked ? 'web_intelligence_scan_blocked' : 'web_intelligence_scan_no_work',
              actor: auth.user.id, detail: next });
            return next;
          });
          const blocked = result.blocked > 0;
          send(res, blocked ? 409 : 200, { result, ...(blocked ? { code: result.reason, error: result.ownerAction } : {}) }); return;
        }

        if (req.method === 'GET' && pathname === '/api/marketing') {
          send(res, 200, marketingSnapshot(auth.state, env));
          return;
        }

        const marketingReviewMatch = pathname.match(/^\/api\/marketing\/campaigns\/([^/]+)\/review\/meta$/);
        if (req.method === 'GET' && marketingReviewMatch) {
          requireOwner(auth);
          if (url.searchParams.size) throw Object.assign(new Error('Campaign review accepts no scope or authority overrides'), { status: 400, code: 'VALIDATION_FAILED' });
          send(res, 200, reviewMetaMarketingCampaign(auth.state, marketingReviewMatch[1]));
          return;
        }

        const containerObserverMatch = pathname.match(/^\/api\/connection-writes\/(write_[a-f0-9-]{36})\/meta-container-status$/);
        if (containerObserverMatch && ['GET','POST'].includes(req.method)) {
          requireOwner(auth);
          if (url.searchParams.size) throw connectionError('Observer scope overrides are not supported.','META_CONTAINER_OBSERVER_INPUT_INVALID');
          if (!metaContainerObserverMock) throw connectionError('Live container observation is closed.','META_CONTAINER_OBSERVER_CLOSED',409);
          const session = {workspaceId:auth.session.workspaceId,userId:auth.user.id,sessionVersion:Number(auth.session.sessionVersion||1)};
          const value = req.method==='GET'
            ? await previewMetaContainerObserver(metaContainerObserverMock,containerObserverMatch[1],session)
            : await runMetaContainerObserver(metaContainerObserverMock,containerObserverMatch[1],session,await jsonBody(req,256));
          send(res,200,value);return;
        }
        const metaObservationMatch = pathname.match(/^\/api\/connection-writes\/(write_[a-f0-9-]{36})\/meta-observations$/);
        if (metaObservationMatch && ['GET','POST'].includes(req.method)) {
          requireOwner(auth);
          if (url.searchParams.size) throw connectionError('Observation scope overrides are not supported.', 'META_OBSERVATION_INPUT_INVALID');
          let requestId = null;
          if (req.method === 'POST') {
            const input = await jsonBody(req, 256);
            if (!input || Object.keys(input).length !== 1 || typeof input.requestId !== 'string') throw connectionError('One observation request reference is required.', 'META_OBSERVATION_INPUT_INVALID');
            requestId = input.requestId;
          }
          const session = { workspaceId: auth.session.workspaceId, userId: auth.user.id, sessionVersion: Number(auth.session.sessionVersion || 1) };
          send(res, 200, await metaPublicationObservations(store, metaObservationMatch[1], session,
            { capability: metaObservationSimulation, requestId })); return;
        }

        const localDraftMatch = pathname.match(/^\/api\/marketing\/campaigns\/([^/]+)\/local-review-drafts(?:\/(context|requests\/([A-Za-z0-9_-]+)(\/image)?))?$/);
        if (localDraftMatch && ['GET','POST'].includes(req.method)) {
          requireApprover(auth);
          const session = { workspaceId:auth.session.workspaceId,userId:auth.user.id,sessionVersion:Number(auth.session.sessionVersion || 1) };
          if (!localDraftStorage) {
            if (req.method==='GET' && localDraftMatch[2]==='context' && !url.searchParams.size) {
              send(res,200,{available:false,publishingEnabled:false,notice:'Local JPEG review storage is not configured. Production image storage and posting remain closed.'});return;
            }
            throw connectionError('Local review storage is unavailable.','LOCAL_DRAFT_STORAGE_CLOSED');
          }
          if (req.method==='GET' && localDraftMatch[2]==='context' && (url.searchParams.size===0
            || url.searchParams.size===1 && url.searchParams.getAll('pageId').length===1)) {
            send(res,200,{available:true,...await localDraftContext(localDraftStorage,localDraftMatch[1],url.searchParams.get('pageId'),session)});return;
          }
          if (req.method==='GET' && localDraftMatch[3] && !url.searchParams.size) {
            const result=await readLocalDraft(localDraftStorage,localDraftMatch[1],localDraftMatch[3],session,{image:Boolean(localDraftMatch[4])});
            if(localDraftMatch[4] && result.bytes) send(res,200,{mediaType:'image/jpeg',base64:result.bytes.toString('base64')});
            else send(res,result.found===false?404:200,result);
            return;
          }
          if (req.method==='POST' && !localDraftMatch[2] && !url.searchParams.size) {
            const body=await jsonBody(req,2800000);
            send(res,200,await saveLocalDraft(localDraftStorage,localDraftMatch[1],body,session));return;
          }
          throw connectionError('Unsupported local draft request.','LOCAL_DRAFT_INPUT_INVALID');
        }

        const metaPublicationMatch = pathname.match(/^\/api\/marketing\/campaigns\/([^/]+)\/publication\/meta(?:\/(preview|choices|requests\/([A-Za-z0-9_-]+)))?$/);
        if (metaPublicationMatch && ['GET', 'POST'].includes(req.method)) {
          requireApprover(auth);
          const session = { workspaceId: auth.session.workspaceId, userId: auth.user.id,
            sessionVersion: Number(auth.session.sessionVersion || 1) };
          if (req.method === 'GET' && metaPublicationMatch[2] === 'choices' && !url.searchParams.size) {
            send(res, 200, metaPublicationChoices(auth.state, metaPublicationMatch[1], session)); return;
          }
          if (req.method === 'GET' && metaPublicationMatch[2] === 'preview') {
            const keys = ['pageId', 'creativeRequestId', 'assetUrl'];
            if (url.searchParams.size !== keys.length || !keys.every(key => url.searchParams.getAll(key).length === 1)) throw connectionError('Select one exact Page and creative asset.', 'META_PUBLICATION_INPUT_INVALID');
            send(res, 200, previewMetaMarketingPublication(auth.state, metaPublicationMatch[1],
              Object.fromEntries(keys.map(key => [key, url.searchParams.get(key)])), session)); return;
          }
          if (req.method === 'GET' && metaPublicationMatch[3] && !url.searchParams.size) {
            send(res, 200, readMetaMarketingPublication(auth.state, metaPublicationMatch[1], metaPublicationMatch[3], session)); return;
          }
          if (req.method === 'POST' && !metaPublicationMatch[2] && !url.searchParams.size) {
            const body = await jsonBody(req, 32768);
            const result = await mutate(auth, state => prepareMetaMarketingPublication(state, metaPublicationMatch[1], body, session,
              { persist: options => store.save(session.workspaceId, state, options), durableStore: store.provider === 'supabase' }), { persist: false });
            send(res, 200, result); return;
          }
          throw connectionError('Unsupported publication request or query override.', 'META_PUBLICATION_INPUT_INVALID');
        }

        if (req.method === 'PUT' && pathname === '/api/marketing/settings') {
          requireOwner(auth);
          const body = await jsonBody(req, 32768);
          const settings = await mutate(auth, async state => {
            const next = updateMarketingSettings(state, body, auth.user.id);
            addAudit(state, { type: 'marketing_settings_updated', actor: auth.user.id, detail: { mode: next.mode, enabled: next.enabled, autoCreative: next.autoCreative, autoPublishOrganic: next.autoPublishOrganic } });
            return next;
          });
          send(res, 200, { settings });
          return;
        }

        if (req.method === 'PUT' && pathname === '/api/marketing/providers/canva/application') {
          requireApprover(auth); const body = await jsonBody(req, 32768);
          await mutate(auth, async state => { ensureMarketing(state); saveCanvaApplication(state, body, env, auth.user.id); addAudit(state, { type: 'marketing_canva_application_saved', actor: auth.user.id, detail: { provider: 'canva' } }); });
          send(res, 200, { ok: true }); return;
        }
        if (req.method === 'POST' && pathname === '/api/marketing/providers/canva/oauth/start') {
          await startCanvaOAuth(auth, res); return;
        }
        if (req.method === 'POST' && pathname === '/api/marketing/providers/canva/refresh') {
          requireApprover(auth);
          const result = await mutate(auth, async state => {
            const result = await testStoredMarketingProvider(state, 'canva', env, { force: true, persist: () => store.save(auth.session.workspaceId, state), fetchImpl: options.fetchImpl || fetch });
            addAudit(state, { type: 'marketing_canva_token_refresh_tested', actor: auth.user.id, detail: { ok: result.ok, code: result.code || null } }); return result;
          });
          send(res, result.ok ? 200 : 422, result.ok ? { result } : result); return;
        }
        if (req.method === 'GET' && pathname === '/api/marketing/providers/canva/templates') {
          requireOwner(auth);
          const result = await mutate(auth, async state => {
            ensureMarketing(state);
            await refreshCanvaCredentials(state, env, { persist: () => store.save(auth.session.workspaceId, state), fetchImpl: options.fetchImpl || fetch });
            return listCanvaBrandTemplates(marketingRuntimeEnv(state, env), url.searchParams.get('continuation') || '');
          });
          send(res, 200, result); return;
        }
        if (req.method === 'PUT' && pathname === '/api/marketing/providers/canva/template') {
          requireOwner(auth); const body = await jsonBody(req, 32768);
          const result = await mutate(auth, async state => {
            const result = await saveCanvaTemplate(state, body.brandTemplateId, env, { persist: () => store.save(auth.session.workspaceId, state), fetchImpl: options.fetchImpl || fetch });
            addAudit(state, { type: 'marketing_canva_template_selected', actor: auth.user.id, detail: { fieldCount: result.fieldCount } }); return result;
          });
          send(res, 200, { result }); return;
        }

        const marketingProviderMatch = pathname.match(/^\/api\/marketing\/providers\/(canva|runway)$/);
        if (marketingProviderMatch && req.method === 'PUT') {
          requireOwner(auth);
          const body = await jsonBody(req, 32768);
          const provider = marketingProviderMatch[1];
          const result = await mutate(auth, async state => {
            saveMarketingProvider(state, provider, body, env, auth.user.id);
            const tested = await testStoredMarketingProvider(state, provider, env, { persist: () => store.save(auth.session.workspaceId, state), fetchImpl: options.fetchImpl || fetch });
            addAudit(state, { type: 'marketing_provider_connected', actor: auth.user.id, detail: { provider, status: tested.ok ? 'connected' : 'action_required' } });
            return tested;
          });
          send(res, result.ok ? 200 : 422, result.ok ? { result } : result); return;
        }

        const marketingProviderTestMatch = pathname.match(/^\/api\/marketing\/providers\/(canva|runway)\/test$/);
        if (marketingProviderTestMatch && req.method === 'POST') {
          requireOwner(auth);
          const provider = marketingProviderTestMatch[1];
          const result = await mutate(auth, async state => {
            const tested = await testStoredMarketingProvider(state, provider, env, { persist: () => store.save(auth.session.workspaceId, state), fetchImpl: options.fetchImpl || fetch });
            addAudit(state, { type: 'marketing_provider_tested', actor: auth.user.id, detail: { provider, status: tested.ok ? 'connected' : 'action_required' } });
            return tested;
          });
          send(res, result.ok ? 200 : 422, result.ok ? { result } : result); return;
        }

        if (marketingProviderMatch && req.method === 'DELETE') {
          requireOwner(auth);
          const provider = marketingProviderMatch[1];
          await mutate(auth, async state => {
            disconnectMarketingProvider(state, provider, auth.user.id, env);
            if (provider === 'canva') state.oauthChallenges = (state.oauthChallenges || []).filter(item => item.provider !== 'marketing_canva');
            addAudit(state, { type: 'marketing_provider_disconnected', actor: auth.user.id, detail: { provider } });
          });
          send(res, 200, { ok: true }); return;
        }

        if (req.method === 'POST' && pathname === '/api/marketing/campaigns') {
          requireOwner(auth);
          const campaign = await mutate(auth, async state => {
            const next = draftMarketingCampaign(state, { source: 'owner' });
            addAudit(state, { type: 'marketing_campaign_prepared', actor: auth.user.id, detail: { campaignId: next.id, sku: next.product.sku, channels: next.channels } });
            return next;
          });
          send(res, 201, { campaign });
          return;
        }

        const creativeReviewMatch = pathname.match(/^\/api\/marketing\/campaigns\/([^/]+)\/creatives\/([^/]+)\/allowance$/);
        const creativeDecisionMatch = pathname.match(/^\/api\/marketing\/creative-allowances\/([^/]+)\/decision$/);
        if (creativeReviewMatch && ['GET','POST'].includes(req.method) || creativeDecisionMatch && req.method === 'POST') {
          requireApprover(auth);
          if (!creativeAllowancesEnabled(env)) throw creativeAllowanceError('CREATIVE_ALLOWANCES_DISABLED');
          if (store.provider !== 'supabase' || typeof store.creativeAllowanceRpc !== 'function') throw creativeAllowanceError('CREATIVE_DURABLE_STORE_REQUIRED', 503);
          const result = await withWorkspaceLock(auth.session.workspaceId, async () => {
            const state = await store.get(auth.session.workspaceId, { exactSnapshot: true });
            if (creativeDecisionMatch) {
              const body = await jsonBody(req, 2048);
              if (Object.keys(body).some(key => !['revision','decision'].includes(key))) throw creativeAllowanceError('CREATIVE_ALLOWANCE_INPUT_INVALID', 400);
              return store.creativeAllowanceRpc('decide', auth.session.workspaceId, { auth, approvalId: creativeDecisionMatch[1], ...body });
            }
            const campaigns = state.marketing?.campaigns?.filter(row => row.id === creativeReviewMatch[1]) || [];
            const requests = campaigns[0]?.creativeRequests?.filter(row => row.id === creativeReviewMatch[2]) || [];
            if (campaigns.length !== 1 || requests.length !== 1) throw creativeAllowanceError('CREATIVE_REQUEST_INVALID', 404);
            if (req.method === 'GET') return store.creativeAllowanceRpc('review', auth.session.workspaceId, { auth, requestId: requests[0].id });
            const body = await jsonBody(req, 2048);
            if (Object.keys(body).length !== 1 || typeof body.operationId !== 'string') throw creativeAllowanceError('CREATIVE_ALLOWANCE_INPUT_INVALID', 400);
            if (requests[0].status !== 'pending' || requests[0].safety?.origin !== 'server_created') throw creativeAllowanceError('CREATIVE_REQUEST_NOT_FRESH');
            const prepared = [];
            const issuer = createCreativeIssuer({ store, state, env, auth, operationId: body.operationId, prepared });
            const advanced = await advanceCampaignCreatives(campaigns[0], marketingRuntimeEnv(state, env), { state,
              durableStore: true, persist: () => { throw creativeAllowanceError('CREATIVE_PREPARATION_MUST_NOT_DISPATCH'); },
              authorizePhase: issuer, eligible: row => row.id === requests[0].id });
            if (prepared.length !== 1) throw creativeAllowanceError(advanced.reason || 'CREATIVE_PREPARATION_FAILED', 409);
            return prepared[0];
          });
          send(res, 200, { allowance: result }); return;
        }

        const marketingCreativeMatch = pathname.match(/^\/api\/marketing\/campaigns\/([^/]+)\/creatives\/advance$/);
        if (req.method === 'POST' && marketingCreativeMatch) {
          requireOwner(auth);
          const result = await mutate(auth, async state => {
            ensureMarketing(state);
            const campaign = state.marketing.campaigns.find(item => item.id === marketingCreativeMatch[1]);
            if (!campaign) throw Object.assign(new Error('Marketing campaign not found'), { status: 404, code: 'MARKETING_CAMPAIGN_NOT_FOUND' });
            const advanced = await marketingCreativeCycle(state, { env, campaignId: campaign.id, authorizePhase: createCreativeIssuer({ store, state, env }),
              durableStore: store.provider === 'supabase', persist: () => store.save(auth.session.workspaceId, state) });
            addAudit(state, { type: 'marketing_creatives_advanced', actor: auth.user.id, detail: { campaignId: campaign.id,
              advanced: advanced.advanced, effects: advanced.effects, reason: advanced.reason,
              statuses: campaign.creativeRequests?.map(item => [item.provider, item.status]) || [] } });
            return { campaign, advanced: advanced.advanced, effects: advanced.effects, reason: advanced.reason, ownerAction: advanced.ownerAction };
          });
          const blocked = result.effects?.blockedSubmissions > 0 && !result.advanced;
          const creativeFailure = { CREATIVE_STATUS_READ_FAILED: 503, CREATIVE_PROVIDER_JOB_FAILED: 422, CREATIVE_PROVIDER_NOT_AVAILABLE: 409 }[result.reason];
          send(res, creativeFailure || (blocked ? 409 : 200), { ...result, ...(blocked || creativeFailure ? { code: result.reason,
            error: result.ownerAction || 'This creative phase needs review before a new provider submission. Existing provider job IDs and connections are preserved.' } : {}) });
          return;
        }

        const marketingApprovalMatch = pathname.match(/^\/api\/marketing\/campaigns\/([^/]+)\/request-publish-approval$/);
        if (req.method === 'POST' && marketingApprovalMatch) {
          requireOwner(auth);
          const approval = await mutate(auth, async state => {
            ensureMarketing(state);
            const campaign = state.marketing.campaigns.find(item => item.id === marketingApprovalMatch[1]);
            if (!campaign) throw Object.assign(new Error('Marketing campaign not found'), { status: 404, code: 'MARKETING_CAMPAIGN_NOT_FOUND' });
            if (campaign.publish?.approvalId) {
              const existing = state.approvals.find(item => item.id === campaign.publish.approvalId);
              if (existing) return existing;
            }
            const next = normalizeApprovalRequest({
              type: 'social_commerce_publish',
              action: `Publish marketing campaign for ${campaign.product.title}`,
              reason: 'Runvara Marketing Autopilot prepared this campaign from recorded stock, margin and sales evidence.',
              financialImpact: null,
              expectedBenefit: 'Promote an in-stock product above the configured margin floor across selected organic channels.',
              risk: 'Customer-facing content. Review copy, creative assets and destination links before publication.',
              source: 'marketing-autopilot',
              agentId: 'marketing',
              evidence: campaign.evidence || [],
              payload: { marketingCampaignId: campaign.id }
            }, auth.user.id);
            state.approvals.unshift(next);
            campaign.publish = { ...(campaign.publish || {}), approvalRequired: true, approvalId: next.id, status: 'awaiting_approval' };
            campaign.status = 'awaiting_approval';
            campaign.updatedAt = new Date().toISOString();
            addAudit(state, { type: 'marketing_publish_approval_requested', actor: auth.user.id, detail: { campaignId: campaign.id, approvalId: next.id } });
            return next;
          });
          send(res, 202, { approvalRequired: true, approval: publicApproval(approval), executedExternally: false });
          return;
        }

        if (req.method === 'PUT' && pathname === '/api/automations') {
          requireOwner(auth);
          const body = await jsonBody(req, 32768);
          const ruleId = text(body.id, 80);
          const result = await mutate(auth, async state => {
            if (!Object.hasOwn(state.automations || {}, ruleId) || typeof body.enabled !== 'boolean') throw Object.assign(new Error('Known rule and boolean enabled value are required'), { status: 400, code: 'VALIDATION_FAILED' });
            state.automations[ruleId] = Boolean(body.enabled);
            addAudit(state, { type: 'automation_rule_updated', actor: auth.user.id, detail: { id: ruleId, enabled: state.automations[ruleId] } });
            return state.automations[ruleId];
          });
          send(res, 200, { id: ruleId, enabled: result });
          return;
        }

        if (req.method === 'POST' && (pathname === '/api/actions' || pathname === '/api/actions/reconcile')) {
          if (url.search) throw Object.assign(new Error('Approval requests do not accept query overrides'), { status: 400, code: 'APPROVAL_REQUEST_INPUT_INVALID' });
          const body = await jsonBody(req, 128 * 1024);
          const intent = prepareApprovalRequest(body, auth.user.id);
          if (pathname === '/api/actions/reconcile') {
            const approval = findApprovalRequest(auth.state, auth, intent);
            send(res, 200, { requestId: intent.requestId, found: Boolean(approval), approval: approval ? publicApproval(approval) : null, executedExternally: false });
            return;
          }
          const result = await withWorkspaceLock(auth.session.workspaceId, () => createApprovalRequest({ store, auth, intent,
            admit: (state, approval) => { if (governedApproval(state, approval)) assertGovernedRecordCreation(governedRecordStage); }
          }));
          send(res, result.replayed ? 200 : 202, { requestId: intent.requestId, approvalRequired: true,
            approval: publicApproval(result.approval), replayed: result.replayed, executedExternally: false });
          return;
        }

        const approvalMatch = pathname.match(/^\/api\/approvals\/([^/]+)\/decision$/);
        if (req.method === 'POST' && approvalMatch) {
          requireApprover(auth);
          const body = await jsonBody(req, 32768);
          const decision = body.decision === 'approved' ? 'approved' : body.decision === 'rejected' ? 'rejected' : null;
          if (!decision) throw Object.assign(new Error('Decision must be approved or rejected'), { status: 400, code: 'VALIDATION_FAILED' });
          const result = await mutate(auth, async state => {
            const approval = (state.approvals || []).find(item => item.id === approvalMatch[1]);
            if (!approval) throw Object.assign(new Error('Approval request not found'), { status: 404, code: 'APPROVAL_NOT_FOUND' });
            assertGenericQuoteDecisionAllowed(approval);
            assertGenericTrackingDecisionAllowed(approval);
            if (isMaintenanceApproval(approval) && decision === 'approved') throw Object.assign(new Error('Maintenance test requests cannot be approved or executed'), { status: 403, code: 'MAINTENANCE_PILOT_EXECUTION_FORBIDDEN' });
            if (approval.type === 'protected_meta_production_publication') throw Object.assign(new Error('Review the exact retained image, caption and destination in the publication panel'), {status: 409, code: 'META_PRODUCTION_EXACT_CONSENT_REQUIRED'});
            if (approval.status !== 'pending') throw Object.assign(new Error('Approval already decided'), { status: 409, code: 'APPROVAL_ALREADY_DECIDED' });
            if ((body.revision ?? 1) !== (approval.revision || 1)) throw Object.assign(new Error('Approval changed; review its current revision'), { status: 409, code: 'APPROVAL_CONFLICT' });
            const connectionWrite = (state.connectionWrites || []).find(item => item.id === approval.payload?.connectionWriteId && item.approvalId === approval.id && item.digest === approval.payload?.digest && item.status === 'pending_approval' && (approval.revision || 1) === 1);
            if (decision === 'approved' && connectionWrite && (contentPilot !== null || isDescriptionEdit(connectionWrite.input))) {
              assertContentProducerAdmission(governedRecordStage, contentPilot, state, connectionWrite);
            } else if (decision === 'approved' && governedApproval(state, approval)) {
              assertGovernedRecordCreation(governedRecordStage);
            }
            approval.status = decision;
            approval.decidedAt = new Date().toISOString();
            approval.decidedBy = auth.user.id;
            approval.decisionNote = text(body.note, 500) || null;
            approval.executedExternally = false;
            if (connectionWrite) connectionWrite.status = decision === 'approved' ? 'ready' : 'rejected';
            approval.executionStatus = connectionWrite ? decision === 'approved' ? 'ready' : 'cancelled' : 'not_connected';
            approval.workStatus = decision === 'approved' ? connectionWrite ? 'PLANNED' : 'BLOCKED' : 'COMPLETED';
            approval.history = [...(approval.history || []), { revision: approval.revision || 1, status: decision, actor: auth.user.id, at: approval.decidedAt, note: approval.decisionNote }];
            recordWork(state, { id: approval.id, title: approval.action, source: 'approval-centre', status: approval.workStatus,
              evidence: [{ type: 'approval_decision', id: approval.id, detail: connectionWrite ? decision === 'approved' ? 'Approved; review and apply the exact change in the Connection Centre.' : 'Rejected; no channel change made.' : `${decision}; external execution unavailable` }], executedExternally: false });
            addAudit(state, { type: 'approval_decided', actor: auth.user.id, detail: { approvalId: approval.id, decision, executedExternally: false } });
            return approval;
          });
          send(res, 200, { approval: publicApproval(result), executedExternally: false });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/approvals') {
          send(res, 200, { approvals: (auth.state.approvals || []).map(publicApproval) });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/audit') {
          const limit = clamp(url.searchParams.get('limit'), 1, 500, 250);
          send(res, 200, { events: (auth.state.audit || []).slice(0, limit) });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/brief') {
          const brief = await withWorkspaceLock(auth.session.workspaceId, async () => {
            const state = await store.get(auth.session.workspaceId);
            const previous = state.dailyBriefs?.[0]?.id;
            const value = currentBrief(state);
            if (previous !== value.id) await store.save(auth.session.workspaceId, state);
            return value;
          });
          send(res, 200, { brief });
          return;
        }

        const questionJob = pathname.match(/^\/api\/agents\/questions\/(job_[a-f0-9-]{36})$/);
        if (pathname === '/api/agents/questions' || questionJob) {
          requireApprover(auth);
          if (auth.session.role !== 'owner' || startupPolicy.quiet || draining || env.RUNVARA_GENERAL_QUESTIONS_ENABLED !== 'true')
            throw Object.assign(new Error('General questions unavailable'), {status:409,code:'GENERAL_QUESTION_UNAVAILABLE'});
          if (url.search || req.method !== (questionJob ? 'GET' : 'POST'))
            throw Object.assign(new Error('Invalid question request'), {status:400,code:'GENERAL_QUESTION_INVALID'});
          const identity = {actorId:auth.user.id, sessionVersion:auth.session.sessionVersion,
            expiresAt:auth.session.exp * 1000, login:crypto.createHash('sha256').update(auth.session.jti).digest('hex')};
          if (questionJob) {
            const reply = await agentOps.questionStatus(auth.session.workspaceId, questionJob[1], identity);
            const current = await authenticate(req, res, {identityOnly:true});
            if (!current) return;
            requireApprover(current);
            send(res, 200, reply, {'Cache-Control':'no-store'});
          } else {
            const rate = commandLimiter.check(rateKey);
            if (!rate.allowed) throw Object.assign(new Error('Command limit reached'), {status:429,code:'COMMAND_RATE_LIMITED'});
            commandLimiter.fail(rateKey);
            const body = await jsonBody(req, 8192);
            const receipt = await agentOps.enqueueQuestion(auth.session.workspaceId, body, identity);
            send(res, 202, receipt, {'Cache-Control':'no-store'});
          }
          return;
        }

        if (req.method === 'POST' && pathname === '/api/agents/command') {
          const rate = commandLimiter.check(rateKey);
          if (!rate.allowed) throw Object.assign(new Error('Commander frequency limit reached'), { status: 429, code: 'COMMAND_RATE_LIMITED' });
          commandLimiter.fail(rateKey);
          const body = await jsonBody(req, 32768);
          const command = text(checkCommandLength(body.command), 1000);
          if (!command) throw Object.assign(new Error('Command required'), { status: 400, code: 'COMMAND_REQUIRED' });
          const runId = `agent_run_${crypto.randomUUID()}`;
          await mutate(auth, async state => { recordWork(state, { id: runId, title: command, source: 'commander', status: 'IN PROGRESS', evidence: [] }); });
          try {
          const run = await mutate(auth, async state => {
            const next = await runCommander(state, command, {
              actor: auth.user.id, runId, lowStockThreshold: state.settings?.lowStockThreshold ?? 20,
              marginFloor: state.settings?.marginFloor ?? 20
            });
            recordAgentRun(state, next, auth.user.id);
            addAudit(state, { type: 'commander_run_completed', actor: auth.user.id, detail: { runId: next.id, routedAgents: next.routedAgents, status: next.status } });
            return next;
          });
          send(res, 200, { run, executedExternally: false });
          } catch (error) {
            try { await mutate(auth, async state => recordWork(state, { id: runId, title: command, source: 'commander', status: error.code === 'COMMANDER_DISABLED' ? 'BLOCKED' : 'FAILED', errorCode: error.code || 'COMMAND_FAILED', evidence: [{ type: 'command_failure', id: runId, detail: error.code || 'COMMAND_FAILED' }] })); }
            catch { /* A failed persistence write cannot be claimed as completed. */ }
            throw error;
          }
          return;
        }

        if (req.method === 'GET' && pathname === '/api/agents') {
          send(res, 200, { team: agentTeamSnapshot(auth.state), activity: (auth.state.agentActivity || []).slice(0, 250), runs: (auth.state.agentRuns || []).slice(0, 50), autonomyLevels: AUTONOMY_LEVELS });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/control') {
          send(res, 200, { ...controlSnapshot(auth.state), scheduler: scheduler.status, agentOps: agentOps.status }); return;
        }

        if (req.method === 'GET' && pathname === '/api/agent-ops') {
          send(res, 200, await agentOps.workspaceSnapshot(auth.session.workspaceId, auth.state)); return;
        }
        if (req.method === 'PUT' && pathname === '/api/agent-ops') {
          requireOwner(auth);
          const body = await jsonBody(req, 8192);
          const settings = await agentOps.configureWorkspace(auth.session.workspaceId, body, auth.user.id);
          send(res, 200, { settings }); return;
        }
        if (req.method === 'POST' && pathname === '/api/agent-ops/jobs') {
          requireOwner(auth);
          const body = await jsonBody(req, 32768);
          const job = await agentOps.enqueue(auth.session.workspaceId, body, auth.user.id);
          send(res, 202, { job }); return;
        }
        const agentJobRetry = pathname.match(/^\/api\/agent-ops\/jobs\/([^/]+)\/retry$/);
        if (req.method === 'POST' && agentJobRetry) {
          requireOwner(auth);
          const job = await agentOps.retry(auth.session.workspaceId, text(agentJobRetry[1], 120), {actorId:auth.user.id,sessionVersion:Number(auth.session.sessionVersion || 1)});
          send(res, 202, { job }); return;
        }
        if (pathname === '/api/activity') {
          requireOwner(auth);
          if (req.method !== 'GET') throw Object.assign(new Error('Activity is read only'), { status: 405, code: 'ACTIVITY_READ_ONLY' });
          if ([...url.searchParams.keys()].length || Number(req.headers['content-length'] || 0) > 0 || req.headers['transfer-encoding']) {
            throw Object.assign(new Error('Activity scope comes from the signed-in workspace'), { status: 400, code: 'ACTIVITY_REQUEST_INVALID' });
          }
          const observed = store.activitySnapshot?.(auth.session.workspaceId);
          if (!observed || observed.schema !== 'runvara-activity/v1' || observed.workspaceId !== auth.session.workspaceId) {
            throw Object.assign(new Error('Activity observations are unavailable'), { status: 503, code: 'ACTIVITY_UNAVAILABLE' });
          }
          // Explicit projection keeps internal instance/unattributed counters out
          // of a tenant-admin response, even if later diagnostics grow fields.
          const fields = ['schema','workspaceId','instanceId','instanceStartedAt','observedSince','snapshotAt','coverage','db','hotState','jobs','rateWindow','anomalies'];
          const result = Object.fromEntries(fields.map(key => [key, observed[key]]));
          if (Buffer.byteLength(JSON.stringify(result)) > 32768) throw Object.assign(new Error('Activity observations exceed the response bound'), { status: 503, code: 'ACTIVITY_UNAVAILABLE' });
          send(res, 200, result); return;
        }

        if (req.method === 'GET' && pathname === '/api/operator/provider-usage') {
          requireLaunchAdmin(auth, env);
          const workspaceId = text(url.searchParams.get('workspaceId') || auth.session.workspaceId, 256);
          const month = url.searchParams.get('month') || new Date().toISOString().slice(0,7);
          const summary = await store.providerUsageSummary(workspaceId, month);
          send(res, 200, {workspaceId, source:'governed_reservations_only', excludesLegacyUsage:true, excludesProviderBill:true, ...summary});
          return;
        }
        if (req.method === 'GET' && pathname === '/api/operator/agent-ops') {
          requireLaunchAdmin(auth, env);
          send(res, 200, { ...(await agentOps.fleetSnapshot()), modelCatalog:publicModelCatalog(), aiProviderConfigured:Boolean(aiProvider.enabled) }); return;
        }
        const operatorAgentOpsWorkspace = pathname.match(/^\/api\/operator\/agent-ops\/workspaces\/([^/]+)$/);
        if (req.method === 'PUT' && operatorAgentOpsWorkspace) {
          requireLaunchAdmin(auth, env);
          const body = await jsonBody(req, 8192);
          const settings = await agentOps.configureWorkspace(text(operatorAgentOpsWorkspace[1], 160), body, auth.user.id);
          send(res, 200, { settings }); return;
        }
        const operatorAgentOpsRetry = pathname.match(/^\/api\/operator\/agent-ops\/workspaces\/([^/]+)\/jobs\/([^/]+)\/retry$/);
        if (req.method === 'POST' && operatorAgentOpsRetry) {
          requireLaunchAdmin(auth, env);
          const job = await agentOps.retry(text(operatorAgentOpsRetry[1], 160), text(operatorAgentOpsRetry[2], 160), {actorId:auth.user.id,sessionVersion:Number(auth.session.sessionVersion || 1)});
          send(res, 202, { job }); return;
        }
        if (req.method === 'GET' && pathname === '/api/briefs') {
          if (url.searchParams.has('view')) {
            if (url.searchParams.get('view') !== 'history') throw Object.assign(new Error('Unsupported brief view'), { status: 400, code: 'INVALID_BRIEF_VIEW' });
            send(res, 200, { briefs: briefHistoryList(auth.state), limit: 30 }); return;
          }
          send(res, 200, { briefs: auth.state.dailyBriefs || [] }); return;
        }
        const historicalBrief = pathname.match(/^\/api\/briefs\/([^/]+)$/);
        if (req.method === 'GET' && historicalBrief) {
          let briefId;
          try { briefId = decodeURIComponent(historicalBrief[1]); }
          catch { throw Object.assign(new Error('Invalid brief identifier'), { status: 400, code: 'INVALID_BRIEF_ID' }); }
          // Authentication already loaded this exact workspace. Reuse that trusted
          // snapshot; the client can select a retained ID, never an archive pointer.
          const retained = (auth.state.dailyBriefs || []).find(item => item?.id === briefId);
          const brief = await store.getBrief(auth.session.workspaceId, briefId, { state: auth.state });
          if (!brief) throw Object.assign(new Error('Brief not found'), { status: 404, code: 'BRIEF_NOT_FOUND' });
          send(res, 200, { brief, integrity: briefHistoryIntegrity(retained, { workspaceId: auth.session.workspaceId, verified: true }) }); return;
        }
        if (req.method === 'PUT' && pathname === '/api/autopilot') {
          requireOwner(auth);
          const body = await jsonBody(req, 32768);
          const autopilot = await mutate(auth, async state => configureAutopilot(state, body, auth.user.id));
          send(res, 200, { autopilot }); return;
        }
        if (req.method === 'POST' && pathname === '/api/autopilot/run') {
          requireOwner(auth);
          send(res, 200, await scheduler.runWorkspace(auth.session.workspaceId, { manual: true })); return;
        }
        if (req.method === 'POST' && pathname === '/api/decision-memory') {
          requireOwner(auth);
          const body = await jsonBody(req, 16384);
          const decision = await mutate(auth, async state => putDecision(state, body, auth.user.id));
          send(res, 201, { decision }); return;
        }
        const decisionMemoryMatch = pathname.match(/^\/api\/decision-memory\/([^/]+)$/);
        if (req.method === 'PUT' && decisionMemoryMatch) {
          requireOwner(auth);
          const body = await jsonBody(req, 16384);
          const decision = await mutate(auth, async state => putDecision(state, body, auth.user.id, decisionMemoryMatch[1]));
          send(res, 200, { decision }); return;
        }
        const exceptionMatch = pathname.match(/^\/api\/exceptions\/([^/]+)$/);
        if (req.method === 'PATCH' && exceptionMatch) {
          const body = await jsonBody(req, 16384);
          const exception = await mutate(auth, async state => setExceptionStatus(state, exceptionMatch[1], body, auth.user.id));
          send(res, 200, { exception }); return;
        }
        const opportunityMatch = pathname.match(/^\/api\/opportunities\/([^/]+)\/approval$/);
        if (req.method === 'POST' && opportunityMatch) {
          const approval = await mutate(auth, async state => requestOpportunityApproval(state, opportunityMatch[1], auth.user.id));
          send(res, 202, { approval: publicApproval(approval), executedExternally: false }); return;
        }
        const opportunityExperimentMatch = pathname.match(/^\/api\/opportunities\/([^/]+)\/experiment$/);
        if (req.method === 'POST' && opportunityExperimentMatch) {
          requireOwner(auth);
          const body = await jsonBody(req, 32768);
          const experiment = await mutate(auth, async state => {
            const opportunity = (state.opportunities || []).find(item => item.id === opportunityExperimentMatch[1]);
            if (!opportunity) throw Object.assign(new Error('Opportunity not found'), { status:404, code:'OPPORTUNITY_NOT_FOUND' });
            const existing = opportunity.experimentId ? state.revenueEngine?.experiments?.find(item => item.id === opportunity.experimentId) : null;
            if (existing && !['completed','closed'].includes(String(existing.status || '').toLowerCase())) return existing;
            const item = createOpportunityExperiment(state, opportunity, body, auth.user.id);
            addAudit(state, { type:'opportunity_experiment_created', actor:auth.user.id, detail:{ opportunityId:opportunity.id, experimentId:item.id, externalWrites:false } });
            return item;
          });
          send(res, 201, { experiment, executedExternally:false }); return;
        }
        const modifyMatch = pathname.match(/^\/api\/approvals\/([^/]+)$/);
        if (req.method === 'PATCH' && modifyMatch) {
          requireApprover(auth);
          const body = await jsonBody(req, 32768);
          const approval = await mutate(auth, async state => {
            if ((state.approvals || []).some(a => a.id === modifyMatch[1] && a.type === 'protected_meta_production_publication')) {
              throw Object.assign(new Error('Retained publication proposals cannot be rewritten'), {status: 409, code: 'META_PRODUCTION_APPROVAL_PROTECTED'});
            }
            return modifyApproval(state, modifyMatch[1], body, auth.user.id, { governedRecordStage });
          });
          send(res, 200, { approval: publicApproval(approval), executedExternally: false }); return;
        }

        const agentSettingMatch = pathname.match(/^\/api\/agents\/([^/]+)\/settings$/);
        if (req.method === 'PUT' && agentSettingMatch) {
          requireOwner(auth);
          const body = await jsonBody(req, 32768);
          const agentId = text(agentSettingMatch[1], 80);
          if (!AGENT_DEFINITIONS.some(item => item.id === agentId)) throw Object.assign(new Error('Unknown agent'), { status: 404, code: 'AGENT_NOT_FOUND' });
          const autonomy = Number(body.autonomy);
          if (![0, 1, 2, 3].includes(autonomy)) throw Object.assign(new Error('Autonomy must be level 0, 1, 2 or 3'), { status: 400, code: 'VALIDATION_FAILED' });
          const setting = await mutate(auth, async state => {
            const previous = state.agentSettings?.[agentId] || {};
            if (body.enabled !== undefined && typeof body.enabled !== 'boolean') throw Object.assign(new Error('Enabled must be a boolean'), { status: 400, code: 'VALIDATION_FAILED' });
            const next = { ...previous, autonomy, enabled: body.enabled === undefined ? previous.enabled !== false : body.enabled };
            state.agentSettings = { ...(state.agentSettings || {}), [agentId]: next };
            addAudit(state, { type: 'agent_autonomy_updated', actor: auth.user.id, detail: { agentId, autonomy, enabled: next.enabled } });
            return next;
          });
          send(res, 200, { agentId, setting });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/revenue-engine') {
          send(res, 200, revenueEngineSnapshot(auth.state)); return;
        }
        if (req.method === 'PUT' && pathname === '/api/hypergrowth/settings') {
          requireOwner(auth);
          const body = await jsonBody(req, 16384);
          const settings = await mutate(auth, async state => {
            const next = { ...(state.settings || {}) };
            if (Object.hasOwn(body, 'growthCapacityHours')) {
              if (body.growthCapacityHours === null || body.growthCapacityHours === '') delete next.growthCapacityHours;
              else {
                const value = Number(body.growthCapacityHours);
                if (!Number.isFinite(value) || value < 0 || value > 168) throw Object.assign(new Error('Growth capacity hours must be between 0 and 168'), { status:400, code:'VALIDATION_FAILED' });
                next.growthCapacityHours = Math.round(value * 2) / 2;
              }
            }
            if (Object.hasOwn(body, 'maxConcurrentGrowthExperiments')) {
              if (body.maxConcurrentGrowthExperiments === null || body.maxConcurrentGrowthExperiments === '') delete next.maxConcurrentGrowthExperiments;
              else {
                const value = Number(body.maxConcurrentGrowthExperiments);
                if (!Number.isInteger(value) || value < 1 || value > 20) throw Object.assign(new Error('Max concurrent growth experiments must be between 1 and 20'), { status:400, code:'VALIDATION_FAILED' });
                next.maxConcurrentGrowthExperiments = value;
              }
            }
            state.settings = next;
            addAudit(state, { type:'hypergrowth_capacity_updated', actor:auth.user.id, detail:{
              growthCapacityHours:next.growthCapacityHours ?? null,
              maxConcurrentGrowthExperiments:next.maxConcurrentGrowthExperiments ?? null
            }});
            return { growthCapacityHours:next.growthCapacityHours ?? null, maxConcurrentGrowthExperiments:next.maxConcurrentGrowthExperiments ?? null };
          });
          send(res, 200, { settings }); return;
        }
        if (req.method === 'POST' && pathname === '/api/revenue-engine/leads') {
          requireOwner(auth);
          const body = await jsonBody(req, 32768);
          const lead = await mutate(auth, async state => {
            const item = createLead(state, body, auth.user.id);
            addAudit(state, { type: 'revenue_lead_created', actor: auth.user.id, detail: { leadId: item.id } });
            return item;
          });
          send(res, 201, { lead }); return;
        }
        if (req.method === 'POST' && pathname === '/api/revenue-engine/quotes') {
          requireOwner(auth);
          const body = await jsonBody(req, 65536);
          const quote = await mutate(auth, async state => {
            const item = createQuote(state, body, auth.user.id);
            addAudit(state, { type: 'revenue_quote_drafted', actor: auth.user.id, detail: { quoteId: item.id, customerFacing: false } });
            return item;
          });
          send(res, 201, { quote, executedExternally: false }); return;
        }
        if (req.method === 'POST' && pathname === '/api/revenue-engine/intent') {
          const body = await jsonBody(req, 32768);
          const event = await mutate(auth, async state => recordIntentEvent(state, body, auth.user.id));
          send(res, 201, { event, executedExternally: false }); return;
        }
        if (req.method === 'POST' && pathname === '/api/revenue-engine/attribution') {
          requireOwner(auth);
          const body = await jsonBody(req, 32768);
          const touch = await mutate(auth, async state => {
            const item = recordAttributionTouch(state, body, auth.user.id);
            addAudit(state, { type: 'attribution_evidence_recorded', actor: auth.user.id, detail: { orderId: item.orderId, kind: item.kind } });
            return item;
          });
          send(res, 201, { touch }); return;
        }

        if (req.method === 'POST' && pathname === '/api/revenue-engine/experiments') {
          requireOwner(auth);
          const body = await jsonBody(req, 32768);
          const experiment = await mutate(auth, async state => {
            const item = createExperiment(state, body, auth.user.id);
            addAudit(state, { type: 'revenue_experiment_created', actor: auth.user.id, detail: { experimentId: item.id, kind: item.kind, externalWrites: false } });
            return item;
          });
          send(res, 201, { experiment, executedExternally:false }); return;
        }

        const experimentMeasure = pathname.match(/^\/api\/revenue-engine\/experiments\/([^/]+)\/measure$/);
        if (req.method === 'POST' && experimentMeasure) {
          requireOwner(auth);
          const body = await jsonBody(req, 32768);
          const experiment = await mutate(auth, async state => {
            const item = recordExperimentMeasurement(state, text(experimentMeasure[1], 180), body, auth.user.id);
            addAudit(state, { type: 'revenue_experiment_measured', actor: auth.user.id, detail: { experimentId:item.id, method:item.impact?.method || null, verified:false } });
            return item;
          });
          send(res, 200, { experiment, verified:false, executedExternally:false }); return;
        }

        const experimentVerify = pathname.match(/^\/api\/revenue-engine\/experiments\/([^/]+)\/verify$/);
        if (req.method === 'POST' && experimentVerify) {
          requireApprover(auth);
          const body = await jsonBody(req, 32768);
          const experiment = await mutate(auth, async state => {
            const item = verifyExperimentMeasurement(state, text(experimentVerify[1], 180), body, auth.user.id);
            addAudit(state, { type: 'revenue_experiment_verified', actor: auth.user.id, detail: { experimentId:item.id, method:item.impact?.method || null, verified:true } });
            return item;
          });
          send(res, 200, { experiment, verified:true, executedExternally:false }); return;
        }

        if (req.method === 'GET' && pathname === '/api/reports/accounting.csv') {
          const csv = accountingCsv(auth.state);
          send(res, 200, csv, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="packsmart-operations-${new Date().toISOString().slice(0, 10)}.csv"`
          });
          return;
        }

        const objectiveContentRead = pathname.match(/^\/api\/objective-content\/requests\/([A-Za-z0-9_-]{16,100})$/);
        if (pathname === '/api/objective-content/context' && req.method === 'GET'
          || pathname === '/api/objective-content/requests' && req.method === 'POST' || objectiveContentRead && req.method === 'GET') {
          requireApprover(auth);
          if (!objectiveContentLimiter.check(rateKey).allowed) throw connectionError('Objective content review limit reached. Wait before checking again.', 'OBJECTIVE_CONTENT_RATE_LIMITED', 429);
          objectiveContentLimiter.fail(rateKey);
          const session = { workspaceId: auth.session.workspaceId, userId: auth.session.sub, sessionVersion: Number(auth.session.sessionVersion || 1) };
          const loadJob = jobId => store.getAgentJob(session.workspaceId, jobId, { includeReport: true });
          const contextRead = pathname === '/api/objective-content/context';
          if (contextRead ? [...url.searchParams.keys()].length !== 2 || url.searchParams.getAll('jobId').length !== 1 || url.searchParams.getAll('opportunityId').length !== 1
            : [...url.searchParams.keys()].length !== 0) throw connectionError('Invalid exact source read options.', 'OBJECTIVE_CONTENT_INPUT_INVALID');
          const body = req.method === 'POST' ? await jsonBody(req, 24000) : null;
          const result = await mutate(auth, async state => {
            if (contextRead) {
              const context = await objectiveContentContext(state, url.searchParams.get('jobId'), url.searchParams.get('opportunityId'), session, loadJob);
              return { ...context, costSources: productCostSourceReviews(state, context.product.id, session) };
            }
            return objectiveContentRead ? readObjectiveContentRequest(state, objectiveContentRead[1], session, loadJob)
              : prepareObjectiveContentRequest(state, body, session, { loadJob, governedRecordStage, persist: options => store.save(session.workspaceId, state, options) });
          }, { persist: false });
          send(res, 200, result); return;
        }
        const contentRequestRead = pathname.match(/^\/api\/connections\/shopify\/content-requests\/([A-Za-z0-9_-]{16,100})$/);
        if (req.method === 'GET' && contentRequestRead) {
          requireOwner(auth);
          if ([...url.searchParams.keys()].length) throw connectionError('Exact content request reads do not accept query overrides.', 'WRITE_CONTENT_INPUT_INVALID');
          if (!contentRequestReadLimiter.check(rateKey).allowed) throw connectionError('Content request check limit reached. Wait before checking again.', 'WRITE_REQUEST_RATE_LIMITED', 429);
          contentRequestReadLimiter.fail(rateKey);
          const result = await mutate(auth, state => {
            if (state.workspace?.id !== auth.session.workspaceId) throw connectionError('Workspace identity changed. Sign in and review the request again.', 'WORKSPACE_MISMATCH', 403);
            return readManualContentRequest(state, contentRequestRead[1], auth.user.id);
          }, { persist: false });
          send(res, 200, result); return;
        }
        const orderRecoveryAction = pathname.match(/^\/api\/connections\/shopify\/order-recovery(?:\/(start|resume))?$/);
        if (orderRecoveryAction && (req.method === 'GET' && !orderRecoveryAction[1] || req.method === 'POST' && orderRecoveryAction[1])) {
          requireOwner(auth);
          if ([...url.searchParams.keys()].length) throw connectionError('Review retained orders without query overrides.', 'ORDER_RECOVERY_SELECTION_INVALID');
          const actor = orderRecoveryActor(auth.session);
          const body = req.method === 'POST' ? await jsonBody(req,4096) : null;
          const result = await mutate(auth,state=>req.method === 'GET' ? orderRecovery.preview(state,actor) : orderRecovery.run(state,actor,orderRecoveryAction[1],body),{persist:false});
          send(res,200,result); return;
        }
        if (req.method === 'GET' && pathname === '/api/connection-centre') {
          const channels = intelligentConnections(auth.state, integrations, { persistence:store.diagnostics?.() || {}, scheduler:scheduler.status }).map(channel=>channel.id === 'shopify' ? {...channel,orderRecovery:{available:orderRecovery.available()},orderRecoveryObservation:publicOrderRecoveryObservation(auth.state)} : channel);
          send(res, 200, { channels, writes:(auth.state.connectionWrites || []).slice(0,50).map(publicConnectionWrite), autopilotEnabled:Boolean(auth.state.autopilot?.enabled), journey:onboardingJourney(auth.state), notifications:doctorNotifications(auth.state), recommendations:recommendations(auth.state,channels) }); return;
        }
        if (req.method === 'GET' && pathname === '/api/operator/providers') {
          requireLaunchAdmin(auth, env);
          const providers = providerReadiness(auth.state, integrations, {operator:true}).map(p => ({...p, activeConnections:0, waitingForAccess:0, recentFailures:[], outageEvidence:[]}));
          for (const workspaceId of await store.listWorkspaceIds()) {
            const state = await store.get(workspaceId); if (!state) continue;
            for (const provider of providers) {
              const record = state.connections?.find(r => r.provider === (provider.id === 'ebay' ? 'ebay_oauth' : provider.id));
              if (record?.encryptedCredentials && !connectionSettings(state,provider.id).disconnected) provider.activeConnections++;
              if (state.connectionSettings?.[provider.id]?.supportRequestedAt && !record?.encryptedCredentials) provider.waitingForAccess++;
              const recent = (state.audit || []).filter(e => e.detail?.provider === provider.id && ['connection_doctor_repair_failure','connection_doctor_provider_outage','connection_authorisation_failed'].includes(e.type));
              for (const e of recent.slice(0,5)) {
                const evidence = {type:e.type,at:e.createdAt,code:e.detail.code || null};
                if (e.type === 'connection_doctor_provider_outage') provider.outageEvidence.push(evidence);
                else provider.recentFailures.push(evidence);
              }
              provider.recentFailures = provider.recentFailures.sort((a,b)=>b.at.localeCompare(a.at)).slice(0,20);
              provider.outageEvidence = provider.outageEvidence.sort((a,b)=>b.at.localeCompare(a.at)).slice(0,10);
            }
          }
          send(res,200,{providers,scheduler:{...scheduler.status},persistence:store.diagnostics?.() || null}); return;
        }
        const connectorStart = pathname.match(/^\/api\/integrations\/([a-z_]+)\/oauth\/start$/);
        if (req.method === 'POST' && connectorStart) {
          requireOwner(auth); await startConnectorOAuth(connectorStart[1], auth, await jsonBody(req, 8192), res); return;
        }
        if (req.method === 'POST' && pathname === '/api/connections/shopify/write-preview') {
          requireApprover(auth);
          const body = await jsonBody(req, 4096);
          send(res, 200, await previewShopifyTagTest(auth.state, body.productId, integrations)); return;
        }
        const channelAction = pathname.match(/^\/api\/connections\/([a-z_]+)\/(settings|disconnect|test|refresh|sync|setup-request|writes)$/);
        if (channelAction && ['POST', 'PUT'].includes(req.method)) {
          requireOwner(auth);
          const [, provider, action] = channelAction; connector(provider);
          const body = await jsonBody(req, 24000);
          const result = await mutate(auth, async state => {
            if (action === 'settings') return { settings: saveConnectionSettings(state, provider, body, auth.user) };
            if (action === 'disconnect') { disconnectConnection(state, provider, body, auth.user.id, integrations); return { ok: true }; }
            if (action === 'setup-request') {
              const settings = connectionSettings(state, provider); settings.supportRequestedAt = new Date().toISOString(); settings.revision++;
              state.connectionSettings = { ...state.connectionSettings, [provider]: settings };
              addAudit(state, { type: 'connection_setup_requested', actor: auth.user.id, detail: { provider } });
              return { ok:true, message:'Access requested. Your data is safe. You can continue with another channel while access is being prepared.' };
            }
            if (action === 'writes') {
              if (provider === 'shopify' && body.operation === 'product_content' && state.workspace?.id !== auth.session.workspaceId) throw connectionError('Workspace identity changed. Sign in and review the request again.', 'WORKSPACE_MISMATCH', 403);
              const retainedWrites = new Set(state.connectionWrites || []);
              const write = proposeConnectionWrite(state, provider, body, auth.user.id, { governedRecordStage, contentPilot });
              // Exact reconciliation returns the retained object. Only a new
              // request creates approval/audit state and needs a workspace save.
              const created = !retainedWrites.has(write);
              if (created) await store.save(auth.session.workspaceId, state);
              return { write };
            }
            try {
              if (action === 'sync') {
                assertEbayReadAdmission(state, provider);
                // A products-only retry cannot erase the budget of an uncertain
                // automatic orders read. Validate explicit scope before reset.
                const protectedOrderBudget = provider === 'shopify' && state.connectionDoctor?.shopify?.orderReadBinding;
                const firstSync = state.connectionFirstSync?.[provider];
                const retryFirstSync = firstSync && firstSync.status !== 'completed' && !body.areas;
                const requestedAreas = body.areas === undefined
                  ? retryFirstSync ? Object.keys(firstSync.areas).filter(area => firstSync.areas[area] !== 'completed') : connectionSettings(state, provider).areas
                  : validateAreas(provider, body.areas);
                const deferOrderReset = provider === 'shopify' && state.integrationStatus?.shopify?.orderRecovery && retryFirstSync && requestedAreas.includes('orders');
                if (!deferOrderReset && (!protectedOrderBudget || requestedAreas.includes('orders'))) state.connectionDoctor = {...state.connectionDoctor,[provider]:{}};
                else if (requestedAreas.some(area => ['products','variants','inventory','prices'].includes(area))) delete state.connectionDoctor[provider].pendingReadAttempts;
                if (state.connectionFirstSync?.[provider] && state.connectionFirstSync[provider].status !== 'completed' && !body.areas) {
                  const firstSync = await runFirstSync(state,provider,{integrations,readSync:monitoredSync,save:()=>store.save(auth.session.workspaceId,state),retryFailedOnly:true,onExplicitOrderAdmission:()=>{ if (deferOrderReset) state.connectionDoctor = {...state.connectionDoctor,shopify:{}}; }});
                  return {status:state.integrationStatus?.[provider],firstSync};
                }
                const run = beginConnectionSync(state, provider, { areas: body.areas, actor: auth.user.id });
                await store.save(auth.session.workspaceId, state);
                return { status: await monitoredSync(state, integrations, provider, { areas: run.areas, run }), run };
              }
              if (action === 'refresh' && !integrations.refreshSupported(state, provider)) throw connectionError('This connection must be renewed by signing in again.', 'REFRESH_UNSUPPORTED', 409);
              const checked = await integrations.testConnection(state, provider, { refresh: action === 'refresh' });
              addAudit(state, { type: action === 'refresh' ? 'connection_credentials_refreshed' : 'connection_tested', actor: auth.user.id, detail: { provider, ok: true } });
              return checked;
            } catch (error) {
              const code = /^[A-Z0-9_]{1,80}$/.test(error.code || '') ? error.code : 'CONNECTION_READ_FAILED';
              if (provider === 'ebay' && error.cooldownDeferred) throw error;
              if (['SYNC_IN_PROGRESS', 'CONNECTION_DISCONNECTED', 'REFRESH_UNSUPPORTED', 'SYNC_AREAS_INVALID'].includes(code)) return { failure: { error: error.message, code, status: error.status || 400 } };
              state.integrationStatus = { ...state.integrationStatus, [provider]: { ...state.integrationStatus?.[provider], ...(provider === 'ebay' ? mergeEbayReadCooldown([ebayReadCooldown(state), ebayErrorCooldown(error)]) : {}), status: /AUTH|CREDENTIAL|TOKEN|PERMISSION/.test(code) ? 'auth_expired' : 'degraded', lastError: code, lastFailureAt: new Date().toISOString() } };
              addAudit(state, { type: 'connection_action_failed', actor: auth.user.id, detail: { provider, action, code } });
              return { failure: { error: recoveryFor(provider, state.integrationStatus[provider]).message, code, status: 422 } };
            }
          }, { persist: action !== 'writes' });
          if (result.failure) send(res, result.failure.status, result.failure);
          else send(res, 200, action === 'writes' ? { write: publicConnectionWrite(result.write) } : result);
          return;
        }
        const executeWrite = pathname.match(/^\/api\/connection-writes\/([a-z0-9_-]+)\/execute$/i);
        if (req.method === 'POST' && executeWrite) {
          requireApprover(auth);
          const executionRate = connectionWriteLimiter.check(auth.session.workspaceId);
          if (!executionRate.allowed) throw Object.assign(new Error('Connection execution frequency limit reached; try again later'), { status: 429, code: 'WRITE_EXECUTION_RATE_LIMITED' });
          connectionWriteLimiter.fail(auth.session.workspaceId);
          const write = await mutate(auth, state => executeConnectionWrite(state, executeWrite[1], auth.user.id, integrations, options => store.save(auth.session.workspaceId, state, options), { loadFreshState: context => store.getConnectionWriteContext(auth.session.workspaceId, context), loadObjectiveJob: jobId => store.getAgentJob(auth.session.workspaceId, jobId, { includeReport: true }), durableStore: store.provider === 'supabase',
            protectedContentReceipts: store.contentExecutionReceiptCapability, governedRecordStage, contentPilot,
            actorSession: { workspaceId: auth.session.workspaceId, userId: auth.session.sub, sessionVersion: Number(auth.session.sessionVersion || 1) } }), { persist: false });
          send(res, 200, { write: publicConnectionWrite(write), executedExternally: write.status === 'completed' }); return;
        }

        if (req.method === 'GET' && pathname === '/api/integrations') {
          send(res, 200, { integrations: integrationMatrix(auth.state, env), ebayOAuth: integrations.ebayOAuthStatus(auth.state), ebay: auth.state.ebay || null });
          return;
        }

        if (req.method === 'POST' && pathname === '/api/integrations/sync') {
          requireOwner(auth);
          const results = await mutate(auth, async state => {
            const output = {};
            const providers = Object.keys(CONNECTORS).filter(provider => {
              const configured = provider === 'shopify' ? integrations.shopifyRefreshAvailable(state) : provider === 'ebay' ? integrations.ebayConfigured(state) : Boolean(state.connections?.some(item => item.provider === provider && item.encryptedCredentials));
              return configured && !connectionSettings(state, provider).disconnected;
            });
            // A wholly deferred eBay request has nothing to commit. Other
            // selected providers may still complete and save their own reads.
            if (providers.length === 1 && providers[0] === 'ebay') assertEbayReadAdmission(state);
            for (const provider of providers) {
              try {
                const run = beginConnectionSync(state, provider, { actor: auth.user.id });
                await store.save(auth.session.workspaceId, state);
                output[provider] = await monitoredSync(state, integrations, provider, { run });
              } catch { output[provider] = state.integrationStatus?.[provider] || { status: 'error' }; }
            }
            state.integrationStatus = { ...(state.integrationStatus || {}), ...output };
            addAudit(state, { type: 'commerce_read_sync', actor: auth.user.id, detail: { providers: Object.keys(output), statuses: Object.fromEntries(Object.entries(output).map(([id, value]) => [id, value.status])) } });
            return output;
          });
          send(res, 200, { integrations: results, readOnly: true, writesEnabled: false });
          return;
        }

        if (req.method === 'POST' && pathname === '/api/integrations/shopify/sync') {
          requireOwner(auth);
          const outcome = await mutate(auth, async state => {
            try {
              let run;
              if (state.integrationStatus?.shopify?.orderRecovery && state.integrationStatus.shopify.orderRecovery.status !== 'committed') {
                run = beginConnectionSync(state,'shopify',{actor:auth.user.id,integrations});
                await store.save(auth.session.workspaceId,state);
              }
              const result = await monitoredSync(state, integrations, 'shopify',{run});
              addAudit(state, { type: 'shopify_read_sync', actor: auth.user.id, detail: { status: result.status, source: result.source } });
              return { status: result, error: null };
            } catch (error) {
              const failedStatus = {
                ...state.integrationStatus?.shopify,
                status: state.products?.length ? 'degraded' : 'error',
                detail: 'The live Shopify read connection could not be verified; last known catalogue data was retained.',
                lastSyncAt: state.integrationStatus?.shopify?.lastSyncAt || null,
                lastError: error.code || 'SHOPIFY_SYNC_FAILED'
                , lastFailureAt: new Date().toISOString()
              };
              state.integrationStatus = { ...(state.integrationStatus || {}), shopify: failedStatus };
              const connection = (state.connections || []).find(item => item.provider === 'shopify');
              if (connection) { connection.status = 'error'; connection.lastError = failedStatus.lastError; }
              addAudit(state, { type: 'shopify_read_sync_failed', actor: auth.user.id, detail: { code: failedStatus.lastError } });
              return { status: failedStatus, error: { status: 422, code: failedStatus.lastError } };
            }
          });
          if (outcome.error) {
            throw Object.assign(new Error('Shopify could not verify this read-only connection. Check the app is installed and the credentials are current.'), outcome.error);
          }
          send(res, 200, { status: outcome.status, readOnly: true });
          return;
        }

        if (req.method === 'POST' && pathname === '/api/integrations/ebay/sync') {
          requireOwner(auth);
          const outcome = await mutate(auth, async state => {
            try {
              const result = await monitoredSync(state, integrations, 'ebay');
              addAudit(state, { type: 'ebay_read_sync', actor: auth.user.id, detail: { status: result.status, account: result.account || null } });
              return { status: result, error: null };
            } catch (error) {
              if (error.cooldownDeferred) throw error;
              const failedStatus = {
                ...state.integrationStatus?.ebay,
                ...mergeEbayReadCooldown([ebayReadCooldown(state), ebayErrorCooldown(error)]),
                status: 'error',
                detail: 'The eBay read connection could not be verified; the existing Manager was not changed.',
                lastSyncAt: state.integrationStatus?.ebay?.lastSyncAt || null,
                lastFailureAt: new Date().toISOString(),
                lastError: error.code || 'EBAY_SYNC_FAILED'
              };
              state.integrationStatus = {
                ...(state.integrationStatus || {}),
                ebay: failedStatus
              };
              const connection = integrations.ebayConnection(state);
              if (connection) { connection.status = 'error'; connection.lastError = failedStatus.lastError; }
              addAudit(state, { type: 'ebay_read_sync_failed', actor: auth.user.id, detail: { code: error.code || 'EBAY_SYNC_FAILED' } });
              return { status: failedStatus, error: { status: 422, code: error.code || 'EBAY_SYNC_FAILED' } };
            }
          });
          if (outcome.error) {
            throw Object.assign(new Error('The eBay read connection could not be verified. Check the saved connection and seller account.'), outcome.error);
          }
          send(res, 200, { status: outcome.status, readOnly: true, writesEnabled: false });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/connections') {
          send(res, 200, { connections: (auth.state.connections || []).map(publicConnection) });
          return;
        }

        if (req.method === 'POST' && pathname === '/api/connections') {
          requireOwner(auth);
          if (!env.CREDENTIALS_KEY || String(env.CREDENTIALS_KEY).length < 32) throw Object.assign(new Error('Credential encryption is not configured'), { status: 503, code: 'ENCRYPTION_NOT_CONFIGURED' });
          const body = await jsonBody(req, 128 * 1024);
          const provider = text(body.provider, 50).toLowerCase();
          if (!['shopify', 'ebay'].includes(provider) || !body.credentials || typeof body.credentials !== 'object' || Array.isArray(body.credentials)) {
            throw Object.assign(new Error('Provider and credentials are required'), { status: 400, code: 'VALIDATION_FAILED' });
          }
          const credentials = provider === 'shopify' ? cleanShopifyCredentials(body.credentials) : cleanEbayCredentials(body.credentials);
          const connection = await mutate(auth, async state => {
            const now = new Date().toISOString();
            const existing = (state.connections || []).find(item => item.provider === provider);
            const next = existing || { id: `conn_${crypto.randomUUID()}`, provider, createdAt: now };
            next.label = provider === 'shopify' ? 'Shopify' : 'eBay Manager';
            next.status = 'configured';
            next.capabilities = provider === 'shopify'
              ? ['catalogue', 'inventory', 'orders']
              : ['status', 'listings', 'drafts', 'orders', 'fees', 'promotions'];
            next.metadata = provider === 'shopify'
              ? { shopDomain: credentials.storeDomain }
              : { account: credentials.expectedAccount, marketplaceId: 'EBAY_GB' };
            next.lastError = null;
            next.encryptedCredentials = encryptCredentials(credentials, env.CREDENTIALS_KEY);
            next.updatedAt = now;
            state.connections = [next, ...(state.connections || []).filter(item => item.id !== next.id)];
            activateConnection(state, provider, auth.user.id);
            addAudit(state, { type: 'connection_configured', actor: auth.user.id, detail: { provider, readOnly: true } });
            return next;
          });
          send(res, 200, { connection: publicConnection(connection), verified: false });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/billing') {
          send(res, 200, {
            subscription: auth.state.subscription,
            customerZeroFree: auth.session.workspaceId === CUSTOMER_ZERO_WORKSPACE,
            checkoutEnabled: truthy(env.BILLING_CHECKOUT_ENABLED) && auth.session.workspaceId !== CUSTOMER_ZERO_WORKSPACE,
            checkoutConfigured: stripeConfigured(env),
            plans: PLANS
          });
          return;
        }

        if (req.method === 'POST' && pathname === '/api/billing/checkout') {
          requireOwner(auth);
          if (auth.session.workspaceId === CUSTOMER_ZERO_WORKSPACE) throw Object.assign(new Error('Packsmart customer-zero remains internal and free'), { status: 403, code: 'CUSTOMER_ZERO_FREE' });
          const body = await jsonBody(req, 32768);
          const plan = text(body.plan, 30).toLowerCase();
          if (!PLANS[plan]) throw Object.assign(new Error('Unknown subscription plan'), { status: 400, code: 'VALIDATION_FAILED' });
          const checkout = await createStripeCheckout(env, auth.session, plan);
          await mutate(auth, async state => addAudit(state, { type: 'billing_checkout_created', actor: auth.user.id, detail: { plan, checkoutSessionId: checkout.id } }));
          send(res, 200, checkout);
          return;
        }

        if (req.method === 'POST' && pathname === '/api/onboarding') {
          requireOwner(auth);
          const body = await jsonBody(req, 8192);
          const result = await mutate(auth, async state => saveOnboardingJourney(state, body, auth.user));
          send(res, 200, result);
          return;
        }

        if (req.method === 'GET' && pathname === '/api/onboarding') {
          send(res, 200, { ...onboardingState(auth.state, env), journey: onboardingJourney(auth.state) });
          return;
        }

        send(res, 404, { error: 'API route not found', code: 'NOT_FOUND' });
        return;
      }

      if (['GET', 'HEAD'].includes(req.method) && await serveStatic(pathname, res, { head: req.method === 'HEAD', ifNoneMatch: req.headers['if-none-match'] })) return;
      send(res, 404, { error: 'Not found', code: 'NOT_FOUND' });
    } catch (error) {
      const safe = sanitizeError(error);
      const rawPath = String(req.url || '').split('?')[0];
      const path = rawPath.startsWith('/api/meta-publication-assets/') ? '/api/meta-publication-assets/[redacted]' : rawPath.slice(0, 200);
      const log = { event: 'request_error', requestId, method: req.method, path, status: safe.status, code: safe.code };
      if (rawPath === CATALOGUE_PATH && req.method === 'POST') {
        const reason = catalogueEvidenceRejectionReason(error);
        if (reason) log.catalogueEvidenceReason = reason;
      }
      console.error(JSON.stringify(log));
      if (!res.headersSent) send(res, safe.status, { error: safe.code === 'GOVERNED_RECORDS_PAUSED' ? GOVERNED_RECORDS_PAUSED_MESSAGE
        : safe.code === 'COST_SOURCE_REVIEW_PAUSED' ? COST_SOURCE_REVIEW_PAUSED_MESSAGE
          : safe.code === 'COST_SOURCE_SAVE_UNCONFIRMED' ? 'The save could not be confirmed. Check this exact request in saved source history before trying again.' : safe.publicMessage, code: safe.code });
    } finally {
      if(readinessRead) {
        req.removeListener('aborted',readinessRead.cancel);
        res.removeListener('close',readinessRead.cancel);
        readinessRead.dispose();
      }
    }
  };
  const server = http.createServer((req, res) => {
    if (draining) {
      send(res, 503, { error: 'The server is stopping. Check saved activity before retrying any change.', code: 'SERVER_DRAINING' }, { Connection: 'close' });
      return;
    }
    // Register before invoking an async handler: authentication can still be
    // waiting before any workspace lock exists when shutdown begins.
    let finished;
    const pending = new Promise(resolve => { finished = resolve; });
    requests.add(pending);
    void handleRequest(req, res).catch(() => {
      if (!res.headersSent) send(res, 500, { error: 'Request failed', code: 'REQUEST_FAILED' });
      else res.destroy();
    }).finally(() => { requests.delete(pending); finished(); });
  });

  const scheduler = createScheduler({ store, integrations, withWorkspaceLock, currentBrief, env,
    enabled: !startupPolicy.quiet && (options.schedulerEnabled ?? isProduction), intervalMs: clamp(env.AUTOPILOT_TICK_MS, 15000, 3600000, 60000) });
  const agentOps = createAgentOperations({ store, integrations, withWorkspaceLock, aiProvider, env,
    enabled: !startupPolicy.quiet && (options.agentOpsEnabled ?? isProduction), intervalMs: clamp(env.AGENT_OPS_TICK_MS, 1000, 60000, 2500) });
  if (startupPolicy.quiet) {
    // Keep explicit worker ticks closed too; disabled start() cannot reopen them.
    scheduler.stop();
    agentOps.stop();
  }
  let integrityTimer = null;
  const performIntegrityCheck = async () => {
    if (startupPolicy.quiet || draining || store.provider !== 'supabase' || typeof store.integrityCheck !== 'function') return;
    try {
      let result = await store.integrityCheck(CUSTOMER_ZERO_WORKSPACE);
      if (!result.healthy && !draining) {
        console.warn(JSON.stringify({ event: 'persistence_integrity_warning', ...result }));
        await withWorkspaceLock(CUSTOMER_ZERO_WORKSPACE, async () => {
          if (draining) return;
          const state = await store.get(CUSTOMER_ZERO_WORKSPACE);
          if (draining) return;
          if (state) await store.save(CUSTOMER_ZERO_WORKSPACE, state);
        });
        if (draining) return;
        result = await store.integrityCheck(CUSTOMER_ZERO_WORKSPACE);
        console.log(JSON.stringify({ event: 'persistence_integrity_repaired', ...result }));
      }
    } catch (error) {
      console.warn(JSON.stringify({ event: 'persistence_integrity_check_failed', code: error.code || 'PERSISTENCE_UNAVAILABLE' }));
    }
  };
  const runIntegrityCheck = () => {
    if (startupPolicy.quiet || draining) return;
    let finished;
    const pending = new Promise(resolve => { finished = resolve; });
    integrityTasks.add(pending);
    void performIntegrityCheck().finally(() => { integrityTasks.delete(pending); finished(); });
  };
  server.once('listening', () => {
    if (startupPolicy.quiet || draining) return;
    scheduler.start();
    agentOps.start();
    runIntegrityCheck();
    integrityTimer = setInterval(runIntegrityCheck, clamp(env.PERSISTENCE_INTEGRITY_CHECK_MS, 300000, 86400000, 3600000));
    integrityTimer.unref?.();
  });
  server.once('close', () => {
    shopifyRuntimeRenewal?.close();
    parcel2goTracking?.close();
    parcel2goOwnerQuote?.close();
    startupPolicy.parcel2goQuoteWindow?.close();
    parcel2goLiveSetup?.close();
    parcel2goEntryPreflight?.close();
    parcel2goLiveEntry?.close();
    scheduler.stop();
    agentOps.stop();
    if (integrityTimer) clearInterval(integrityTimer);
  });
  server.headersTimeout = 15000;
  server.requestTimeout = 120000;
  const drain = () => {
    if (drainPromise) return drainPromise;
    draining = true;
    shopifyRuntimeRenewal?.close();
    parcel2goTracking?.close();
    parcel2goOwnerQuote?.close();
    startupPolicy.parcel2goQuoteWindow?.close();
    parcel2goLiveSetup?.close();
    parcel2goEntryPreflight?.close();
    parcel2goLiveEntry?.close();
    startupPolicy.approvalPilot?.close();
    scheduler.stop(); agentOps.stop();
    if (integrityTimer) { clearInterval(integrityTimer); integrityTimer = null; }
    // Worker drains close their admission synchronously and include late claim
    // replies and final bookkeeping. Existing requests retain their results;
    // no new request or integrity cycle can add work after this boundary.
    const settleWorker = worker => { try { return worker.drain(); } catch { return Promise.reject(new Error('WORKER_DRAIN_FAILED')); } };
    const workers = Promise.allSettled([settleWorker(scheduler), settleWorker(agentOps)]);
    drainPromise = (async () => {
      await Promise.all([...requests, ...integrityTasks]);
      const [schedulerResult, agentResult] = await workers;
      await Promise.all([...locks.values()]);
      if (schedulerResult.status !== 'fulfilled' || agentResult.status !== 'fulfilled') throw new Error('WORKER_DRAIN_FAILED');
      return Object.freeze({ settled: true, scheduler: schedulerResult.value, agentOps: agentResult.value });
    })();
    return drainPromise;
  };
  server.packsmart = { store, integrations, aiProvider, env, scheduler, agentOps, drain };
  Object.defineProperty(server.packsmart, 'startupMode', { value: startupPolicy.mode, enumerable: true });
  return server;
}

export async function start() {
  const port = Number(process.env.PORT || 8787);
  const server = createPacksmartServer(process.env);
  server.listen(port, '0.0.0.0', () => {
    console.log(JSON.stringify({ event: 'server_started', service: 'packsmart-ops', version: VERSION, port, storage: server.packsmart.store.provider, startupMode: server.packsmart.startupMode }));
  });
  const shutdown = async signal => {
    console.log(JSON.stringify({ event: 'server_stopping', signal }));
    const result = await closePacksmartServer(server);
    console.log(JSON.stringify({ event: result.timedOut ? 'server_shutdown_timeout' : result.settled ? 'server_shutdown_settled' : 'server_shutdown_failed', ...result }));
    process.exit(result.settled ? 0 : 1);
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) start();
