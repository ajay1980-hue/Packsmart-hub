// Synthetic identities only. This fixture creates no live request and writes
// no external state; the initial credential admission uses the existing mock.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { fixture as liveFixture } from './parcel2go-live-integrated-fixture.mjs';
import { KEY } from './parcel2go-sandbox-fixture.mjs';
import { createSessionToken, verifySessionToken } from '../lib/security.mjs';
import { createParcel2GoTrackingOwnerMount, PARCEL2GO_TRACKING_PATH } from '../lib/parcel2go-tracking-owner.mjs';

export const ORIGIN = 'https://synthetic-tracking.example.test';
export const PARCEL = 'synthetic-tracking-parcel';
export const ORDER_LINE = '123456789';

export async function trackingPostgrestSeed() {
  const fixture = await liveFixture(), at = fixture.getTime();
  const workspaceId = fixture.config.trustedBinding.workspaceId;
  const state = structuredClone(fixture.fake.states.get(workspaceId));
  state.orders = [{ id: 'tracking-order', provider: 'shopify', externalId: '1008', shopDomain: 'fixture.myshopify.com', workspaceId }];
  state.connections.push({ id: 'shopify-fixture', provider: 'shopify', status: 'connected', metadata: { shopDomain: 'fixture.myshopify.com' } });
  const user = state.users[0];
  const token = createSessionToken({ workspaceId, userId: user.id, email: user.email, role: 'owner', csrf: fixture.session.csrf }, KEY);
  const session = verifySessionToken(token, KEY, at / 1000);
  const config = {
    schema: 'runvara-parcel2go-tracking-activation/v1', requestId: fixture.config.requestId,
    trustedBinding: fixture.config.trustedBinding, expectedClientId: fixture.config.expectedClientId,
    credentialAdmissionRequestId: fixture.config.credentialAdmissionRequestId,
    expectedCredentialReceiptHash: fixture.config.expectedCredentialReceiptHash, termsReference: fixture.config.termsReference,
    target: { internalOrderId: 'tracking-order', orderLineId: ORDER_LINE, expectedParcelNumber: PARCEL, parcelCount: 1 },
    expiresAt: fixture.config.expiresAt, scope: 'one_tracking_read_only'
  };
  const env = {
    RUNVARA_STARTUP_MODE: 'quiet', RUNVARA_QUIET_OWNER_WORKSPACE: 'enabled/v1',
    RUNVARA_QUIET_PARCEL2GO_TRACKING: 'enabled/v1', RUNVARA_PARCEL2GO_TRACKING_CONFIG: JSON.stringify(config),
    APP_PUBLIC_URL: ORIGIN, SESSION_SECRET: KEY, CREDENTIALS_KEY: KEY
  };
  return { state, at, workspaceId, config, env, token, session };
}

export function trackingPostgrestOwner(seed, store) {
  const mount = createParcel2GoTrackingOwnerMount({
    env: seed.env, store, now: () => seed.at, monotonic: () => performance.now(),
    // Deliberately no process-local lock. The qualification must rely on the
    // actual primary CAS, including when two independent processes compete.
    withWorkspaceLock: async (workspaceId, run) => { assert.equal(workspaceId, seed.workspaceId); return run(); }
  });
  assert.ok(mount);
  const send = async body => {
    const response = await mount.handleRequest(new Request(ORIGIN + PARCEL2GO_TRACKING_PATH, {
      method: body === undefined ? 'GET' : 'POST', headers: {
        cookie: '__Host-packsmart_session=' + seed.token, origin: ORIGIN,
        'x-csrf-token': seed.session.csrf, 'content-type': 'application/json'
      }, ...(body === undefined ? {} : { body: JSON.stringify(body) })
    }));
    return { status: response.status, body: await response.json() };
  };
  const prepare = dto => ({ action: 'prepare', requestId: seed.config.requestId, declaration: {
    targetHash: dto.target.targetHash, parcelCount: 1, bookedAt: new Date(seed.at - 7200000).toISOString(),
    generationStartedAt: new Date(seed.at - 7200000).toISOString(), evidenceRef: 'synthetic-booking-confirmation',
    acknowledgedOwnerReviewed: true, reuseBindingId: null, reuseBindingVersion: null
  } });
  const approve = dto => ({ action: 'approve', requestId: seed.config.requestId, approvalId: dto.approvalId,
    confirmation: { revision: 1, operationHash: dto.operationHash, confirmed: true } });
  const execute = dto => ({ action: 'execute', requestId: seed.config.requestId, approvalId: dto.approvalId,
    confirmation: { operationHash: dto.operationHash, confirmed: true } });
  return { mount, send, prepare, approve, execute };
}

export function trackingPostgrestResponse(at) {
  const timestamp = new Date(at - 3600000).toISOString();
  return { Results: [{ ParcelNumber: PARCEL, CourierId: 1, Timestamp: timestamp, StatusCode: '10', StatusCodeType: null, DeliveryType: 'Collection' }],
    Stage: 'Collected', UsesStages: true, IsInError: false, Collected: timestamp };
}
