import {openPrivateStagingStore} from './business-memory-private-staging-store.mjs';
import {assertStagingSessionConfig, createPrivateStagingSessionReader} from './business-memory-private-staging-session.mjs';
import {createSignedStagingReaders} from './business-memory-private-staging-signed-sources.mjs';
import {createProtectedStagingReconciliationAdapter} from './business-memory-reconciliation-staging-adapter.mjs';
import {createMemoryStagingReadService} from './business-memory-staging-service.mjs';

const identityFields = ['authorityId', 'sourceIdentity', 'verifierRef'];
const readerFields = [...identityFields, 'accessMode', 'read', 'checkAvailable'];
const sharedStartupFields = ['directory', 'workspaceId', 'serviceId', 'releaseCommit', 'approvedSources'];
const startupFields = [...sharedStartupFields, 'bindingReader', 'readbackReader'];

function hasFields(object, required, optional = []) {
  if (!object || Object.getPrototypeOf(object) !== Object.prototype) return false;
  const fields = Reflect.ownKeys(object);
  return required.every(field => Object.hasOwn(object, field)) && fields.every(field => {
    const descriptor = Object.getOwnPropertyDescriptor(object, field);
    return (required.includes(field) || optional.includes(field)) && descriptor.enumerable && Object.hasOwn(descriptor, 'value');
  });
}

function rejectStartup() {
  throw Object.assign(new Error('MEMORY_PRIVATE_STAGING_CONFIG_INVALID'), {code: 'MEMORY_PRIVATE_STAGING_CONFIG_INVALID'});
}

// Host-facing composition. Validate the explicitly supplied staging signing
// key before opening storage or probing either evidence source.
export async function startAuthenticatedPrivateMemoryStaging(options) {
  const signed = hasFields(options, [...sharedStartupFields, 'stagingSessionSecret', 'signedSources'], ['clock']);
  if (!signed && !hasFields(options, [...startupFields, 'stagingSessionSecret'], ['clock'])) rejectStartup();
  const {stagingSessionSecret, signedSources, ...startup} = options;
  const {workspaceId, serviceId, releaseCommit, approvedSources, clock = Date.now} = startup;
  const sessionConfig = {workspaceId, stagingSessionSecret, clock};
  assertStagingSessionConfig(sessionConfig);
  if (signed) {
    const readers = createSignedStagingReaders({workspaceId, serviceId, releaseCommit, approvedSources, signedSources, clock});
    Object.assign(startup, readers);
  }
  const staging = await startPrivateMemoryStaging(startup);
  return createPrivateStagingSessionReader({staging, ...sessionConfig});
}

function enrolledReader(reader, approved) {
  if (!hasFields(reader, readerFields) || !hasFields(approved, identityFields)) rejectStartup();
  const {checkAvailable, ...capability} = reader;
  if (typeof checkAvailable !== 'function' || !identityFields.every(field => capability[field] === approved[field])) rejectStartup();
  return {checkAvailable, capability};
}

async function requireAvailable(checkAvailable) {
  const controller = new AbortController();
  let timer;
  try {
    const timeout = new Promise(resolve => {
      timer = setTimeout(() => { resolve(false); controller.abort(); }, 10000);
    });
    const ready = await Promise.race([timeout, checkAvailable({signal: controller.signal})]);
    if (ready === true && !controller.signal.aborted) return;
  } catch {
    // Reader exceptions can contain private source details.
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  const code = 'MEMORY_PRIVATE_STAGING_SOURCE_UNAVAILABLE';
  throw Object.assign(new Error(code), {code});
}

// Private in-process entry. The operator supplies the release, approved identities
// and capabilities at boot. Only a trusted caller with an authenticated owner
// session may invoke read. Nothing from a request can select a directory or reader.
export async function startPrivateMemoryStaging(options) {
  if (!hasFields(options, startupFields, ['clock'])) rejectStartup();
  const {directory, workspaceId, serviceId, releaseCommit, approvedSources, bindingReader, readbackReader, clock = Date.now} = options;
  if (!hasFields(approvedSources, ['binding', 'readback'])) rejectStartup();
  const binding = enrolledReader(bindingReader, approvedSources.binding);
  const readback = enrolledReader(readbackReader, approvedSources.readback);
  if (new Set([binding.checkAvailable, readback.checkAvailable, binding.capability.read, readback.capability.read]).size !== 4) rejectStartup();
  const adapter = createProtectedStagingReconciliationAdapter({
    bindingReader: binding.capability,
    readbackReader: readback.capability,
    clock
  });
  const context = Object.freeze({environment: 'protected_staging', serviceId, releaseCommit});
  const store = await openPrivateStagingStore({directory, workspaceId, serviceId, releaseCommit});
  await requireAvailable(binding.checkAvailable);
  await requireAvailable(readback.checkAvailable);
  const service = createMemoryStagingReadService({context, adapter, store, clock});

  return Object.freeze({
    async read(session, selection) {
      if (!session || Object.getOwnPropertyDescriptor(session, 'workspaceId')?.value !== workspaceId) {
        throw Object.assign(new Error('MEMORY_SCOPE_DENIED'), {code: 'MEMORY_SCOPE_DENIED'});
      }
      const {status, inspection} = await service.read(session, selection);
      // The lower-level service also issues commit capabilities. The private
      // inspection caller gets only display metadata and cannot record a decision.
      const {schema, status: evidenceStatus, domain, reason, qualification, liveBinding, serviceId, releaseCommit} = inspection;
      const publicInspection = Object.freeze({
        schema, status: evidenceStatus, domain, reason, qualification, liveBinding, serviceId, releaseCommit,
        productionReady: false, externalWrites: false
      });
      return Object.freeze({status, inspection: publicInspection, productionReady: false, externalWrites: false});
    }
  });
}
