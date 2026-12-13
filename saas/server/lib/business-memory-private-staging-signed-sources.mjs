import {KeyObject, verify} from 'node:crypto';
import {
  isStagingMetadataIdentifier, validatedStagingSourceMetadata
} from './business-memory-reconciliation-staging-adapter.mjs';

const roles = ['binding', 'readback'];
const identityFields = ['authorityId', 'sourceIdentity', 'verifierRef'];
const attestationFields = ['schema', 'role', ...identityFields, 'metadata'];
const maxPayloadBytes = 16 * 1024;

function fieldsMatch(value, fields) {
  return value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype &&
    Reflect.ownKeys(value).length === fields.length && fields.every(name => {
      const descriptor = Object.getOwnPropertyDescriptor(value, name);
      return descriptor?.enumerable && Object.hasOwn(descriptor, 'value');
    });
}

function deny(code) {
  throw Object.assign(new Error(code), {code});
}

function enrolled(role, identity, source) {
  if (!fieldsMatch(identity, identityFields) || !identityFields.every(field => isStagingMetadataIdentifier(identity[field])) ||
      !fieldsMatch(source, ['publicKey', 'load']) || typeof source.load !== 'function' ||
      !(source.publicKey instanceof KeyObject) || source.publicKey.type !== 'public' ||
      source.publicKey.asymmetricKeyType !== 'ed25519') {
    deny('MEMORY_PRIVATE_STAGING_CONFIG_INVALID');
  }
  return Object.freeze({role, ...identity, publicKey: source.publicKey, load: source.load});
}

function verifiedReader(source, context, workspaceId, clock) {
  const {role, authorityId, sourceIdentity, verifierRef, publicKey, load} = source;
  async function observe(signal) {
    try {
      signal?.throwIfAborted();
      const envelope = await load({signal});
      signal?.throwIfAborted();
      if (!fieldsMatch(envelope, ['payload', 'signature']) ||
          !(envelope.payload instanceof Uint8Array) || !envelope.payload.byteLength || envelope.payload.byteLength > maxPayloadBytes ||
          !(envelope.signature instanceof Uint8Array) || envelope.signature.byteLength !== 64) {
        deny('MEMORY_STAGING_SIGNED_SOURCE_INVALID');
      }
      // Verify and parse the very same bytes. The loader never receives the
      // request's tenant, proposal, or expected digest to reflect back.
      const payload = Buffer.from(envelope.payload);
      if (!verify(null, payload, publicKey, Buffer.from(envelope.signature))) deny('MEMORY_STAGING_SIGNED_SOURCE_INVALID');
      const record = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(payload));
      if (!fieldsMatch(record, attestationFields) || record.schema !== 'business-memory-staging-attestation/v1' ||
          record.role !== role || !identityFields.every(field => record[field] === source[field])) {
        deny('MEMORY_STAGING_SIGNED_SOURCE_INVALID');
      }
      return validatedStagingSourceMetadata(record.metadata, role, context, workspaceId, verifierRef, clock());
    } catch {
      // The source may include private diagnostics or cancellation details.
      deny('MEMORY_STAGING_SIGNED_SOURCE_INVALID');
    }
  }
  return Object.freeze({
    authorityId, sourceIdentity, verifierRef, accessMode: 'read_only',
    async checkAvailable({signal} = {}) { await observe(signal); return true; },
    async read(_request, {signal} = {}) { return observe(signal); }
  });
}

export function createSignedStagingReaders({workspaceId, serviceId, releaseCommit, approvedSources, signedSources, clock = Date.now}) {
  if (![workspaceId, serviceId].every(isStagingMetadataIdentifier) ||
      typeof releaseCommit !== 'string' || !/^[a-f0-9]{40}$/.test(releaseCommit) || typeof clock !== 'function' ||
      !fieldsMatch(approvedSources, roles) || !fieldsMatch(signedSources, roles)) {
    deny('MEMORY_PRIVATE_STAGING_CONFIG_INVALID');
  }
  const binding = enrolled('binding', approvedSources.binding, signedSources.binding);
  const readback = enrolled('readback', approvedSources.readback, signedSources.readback);
  const bindingIdentities = new Set(identityFields.map(field => binding[field]));
  if (binding.publicKey.equals(readback.publicKey) || binding.load === readback.load ||
      identityFields.some(field => bindingIdentities.has(readback[field]))) {
    deny('MEMORY_PRIVATE_STAGING_CONFIG_INVALID');
  }
  const context = Object.freeze({environment: 'protected_staging', serviceId, releaseCommit});
  return Object.freeze({
    bindingReader: verifiedReader(binding, context, workspaceId, clock),
    readbackReader: verifiedReader(readback, context, workspaceId, clock)
  });
}
