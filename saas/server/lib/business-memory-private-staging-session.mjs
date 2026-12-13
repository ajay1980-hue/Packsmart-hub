import {verifySessionToken} from './security.mjs';

const identifier = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,119}$/.test(value);

function reject(code) {
  throw Object.assign(new Error(code), {code});
}

export function assertStagingSessionConfig({workspaceId, stagingSessionSecret, clock}) {
  if (!identifier(workspaceId) || typeof stagingSessionSecret !== 'string' ||
      stagingSessionSecret.length < 32 || typeof clock !== 'function') {
    reject('MEMORY_PRIVATE_STAGING_CONFIG_INVALID');
  }
}

function readTime(clock) {
  let now;
  try { now = clock(); } catch { /* Keep private clock diagnostics out of the result. */ }
  if (!Number.isSafeInteger(now) || now < 0) reject('MEMORY_SCOPE_DENIED');
  return now;
}

export function verifyPrivateStagingOwner(token, workspaceId, stagingSessionSecret, now) {
  if (typeof token !== 'string' || token.length > 8192 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token) ||
      !Number.isSafeInteger(now) || now < 0) reject('MEMORY_SCOPE_DENIED');
  const claims = verifySessionToken(token, stagingSessionSecret, Math.floor(now / 1000));
  if (claims?.role !== 'owner' || claims.workspaceId !== workspaceId || !identifier(claims.sub) ||
      !Number.isSafeInteger(claims.sessionVersion) || claims.sessionVersion < 1 ||
      !Number.isSafeInteger(claims.iat) || claims.iat < 0 ||
      !Number.isSafeInteger(claims.exp) || claims.exp <= claims.iat) reject('MEMORY_SCOPE_DENIED');
  const session = Object.freeze({workspaceId, userId: claims.sub, sessionVersion: claims.sessionVersion});
  return {session, expiresAtSeconds: claims.exp};
}

// Wrap only the read-only staging entry. Its retained owner/version checks
// still run on both sides of the independent evidence reads.
export function createPrivateStagingSessionReader({staging, workspaceId, stagingSessionSecret, clock = Date.now}) {
  assertStagingSessionConfig({workspaceId, stagingSessionSecret, clock});
  if (typeof staging?.read !== 'function') reject('MEMORY_PRIVATE_STAGING_CONFIG_INVALID');
  const inspect = staging.read.bind(staging);

  return Object.freeze({
    async read(token, selection, {signal} = {}) {
      if (signal !== undefined && (!(signal instanceof AbortSignal) || signal.aborted)) {
        reject('MEMORY_SCOPE_DENIED');
      }
      const startedAt = readTime(clock);
      const {session, expiresAtSeconds} = verifyPrivateStagingOwner(token, workspaceId, stagingSessionSecret, startedAt);
      try {
        return await inspect(session, selection);
      } finally {
        const finishedAt = readTime(clock);
        if (signal?.aborted || finishedAt < startedAt || Math.floor(finishedAt / 1000) >= expiresAtSeconds) {
          reject('MEMORY_SCOPE_DENIED');
        }
      }
    }
  });
}
