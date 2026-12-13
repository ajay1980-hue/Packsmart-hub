import {createPublicKey} from 'node:crypto';
import {openStagingInputDescriptors} from '../lib/business-memory-private-staging-descriptors.mjs';
import {startAuthenticatedPrivateMemoryStaging} from '../lib/business-memory-private-staging-entry.mjs';
import {verifyPrivateStagingOwner} from '../lib/business-memory-private-staging-session.mjs';
import {isStagingProposalSelection} from '../lib/business-memory-staging-service.mjs';
import {cleanCandidateCommit} from './business-memory-candidate-commit.mjs';

const help = [
  'Usage: node saas/server/scripts/inspect-private-memory-staging.mjs',
  'Read one JSON request with token and selection from piped stdin.',
  'The trusted launcher supplies four read-only files on descriptors 3 through 6:',
  'operator manifest, staging session key, signed binding packet, signed readback packet.',
  'See saas/docs/business-memory-staging-adapter-checkpoint.md for the input formats.'
].join('\n');
const reportable = new Set([
  'MEMORY_OPERATOR_REQUEST_INVALID', 'MEMORY_OPERATOR_MANIFEST_INVALID', 'MEMORY_OPERATOR_RELEASE_MISMATCH',
  'MEMORY_PRIVATE_STAGING_INPUT_UNAVAILABLE', 'MEMORY_PRIVATE_STAGING_CONFIG_INVALID',
  'MEMORY_PRIVATE_STAGING_STORAGE_UNAVAILABLE', 'MEMORY_PRIVATE_STAGING_SOURCE_UNAVAILABLE',
  'MEMORY_SCOPE_DENIED', 'MEMORY_OWNER_REQUIRED', 'MEMORY_RECORD_INVALID', 'MEMORY_RECONCILIATION_CONFLICT',
  'MEMORY_STAGING_READ_UNAVAILABLE', 'MEMORY_STAGING_ADAPTER_READ_FAILED', 'MEMORY_STAGING_ADAPTER_INVALID',
  'MEMORY_STAGING_QUALIFICATION_INVALID'
]);

function fail(code) {
  throw Object.assign(new Error(code), {code});
}

function exact(record, keys) {
  return record !== null && typeof record === 'object' && Object.getPrototypeOf(record) === Object.prototype &&
    Object.keys(record).length === keys.length && keys.every(key => Object.hasOwn(record, key));
}

function parseJson(bytes, errorCode) {
  try {
    return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
  } catch {
    fail(errorCode);
  }
}

async function readRequest() {
  const code = 'MEMORY_OPERATOR_REQUEST_INVALID';
  if (process.stdin.isTTY) fail(code);
  const bytes = Buffer.alloc(16 * 1024);
  let length = 0;
  const timer = setTimeout(() => process.stdin.destroy(new Error(code)), 10000);
  try {
    for await (const chunk of process.stdin) {
      if (length + chunk.length > bytes.length) fail(code);
      length += chunk.copy(bytes, length);
    }
    const request = parseJson(bytes.subarray(0, length), code);
    if (!exact(request, ['token', 'selection']) || !isStagingProposalSelection(request.selection)) fail(code);
    return request;
  } catch {
    fail(code);
  } finally {
    clearTimeout(timer);
    bytes.fill(0);
  }
}

function sourcePublicKey(encoded) {
  const code = 'MEMORY_OPERATOR_MANIFEST_INVALID';
  try {
    if (typeof encoded !== 'string' || !encoded.length || encoded.length > 512) fail(code);
    const der = Buffer.from(encoded, 'base64');
    const key = createPublicKey({key: der, type: 'spki', format: 'der'});
    if (key.asymmetricKeyType !== 'ed25519' || key.export({type: 'spki', format: 'der'}).toString('base64') !== encoded) fail(code);
    return key;
  } catch {
    fail(code);
  }
}

function startupOptions(inputs) {
  const code = 'MEMORY_OPERATOR_MANIFEST_INVALID';
  const manifest = parseJson(inputs.manifestBytes, code);
  if (!exact(manifest, ['schema', 'directory', 'workspaceId', 'serviceId', 'releaseCommit', 'approvedSources']) ||
      manifest.schema !== 'business-memory-staging-operator/v1' || !exact(manifest.approvedSources, ['binding', 'readback'])) fail(code);
  const {directory, workspaceId, serviceId, releaseCommit} = manifest;
  const approvedSources = {}, signedSources = {};
  for (const role of ['binding', 'readback']) {
    const record = manifest.approvedSources[role];
    if (!exact(record, ['authorityId', 'sourceIdentity', 'verifierRef', 'publicKey'])) fail(code);
    const {publicKey, ...identity} = record;
    approvedSources[role] = identity;
    signedSources[role] = {publicKey: sourcePublicKey(publicKey), load: role === 'binding' ? inputs.bindingLoad : inputs.readbackLoad};
  }
  let stagingSessionSecret;
  try {
    stagingSessionSecret = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(inputs.secretBytes);
  } catch {
    fail(code);
  }
  return {directory, workspaceId, serviceId, releaseCommit, stagingSessionSecret, approvedSources, signedSources};
}

function requireRelease(expected) {
  try {
    if (cleanCandidateCommit() === expected) return;
  } catch {
    // A dirty tree and a Git failure both leave the executing release unverified.
  }
  fail('MEMORY_OPERATOR_RELEASE_MISMATCH');
}

async function inspect() {
  const {token, selection} = await readRequest();
  const inputs = await openStagingInputDescriptors();
  let options;
  try { options = startupOptions(inputs); } finally { inputs.secretBytes.fill(0); }
  requireRelease(options.releaseCommit);
  const startedAt = Date.now();
  // Refuse an untrusted caller before startup reads either evidence packet.
  const {expiresAtSeconds} = verifyPrivateStagingOwner(token, options.workspaceId, options.stagingSessionSecret, startedAt);
  const entry = await startAuthenticatedPrivateMemoryStaging(options);
  const result = await entry.read(token, selection);
  requireRelease(options.releaseCommit);
  const finishedAt = Date.now();
  if (finishedAt < startedAt || Math.floor(finishedAt / 1000) >= expiresAtSeconds) fail('MEMORY_SCOPE_DENIED');
  return result;
}

try {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    process.stdout.write(help + '\n');
  } else {
    if (args.length) fail('MEMORY_OPERATOR_REQUEST_INVALID');
    process.stdout.write(JSON.stringify(await inspect()) + '\n');
  }
} catch (error) {
  const code = reportable.has(error?.code) ? error.code : 'MEMORY_OPERATOR_INSPECTION_FAILED';
  process.stderr.write(JSON.stringify({error: code}) + '\n');
  process.exitCode = 1;
}
