// Local rehearsal only. The harness supplies two independent, persisted
// observations. A reconciliation request cannot choose a file or its contents.
import {constants} from 'node:fs';
import {lstat, open, realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';

const maxBytes = 16 * 1024;

export function createStagingFileReaders({bindingPath, readbackPath, checkAvailability = false}) {
  const directory = path.dirname(bindingPath);
  const temporaryRoot = path.resolve(tmpdir());
  if (bindingPath !== path.resolve(bindingPath) || readbackPath !== path.resolve(readbackPath) ||
      directory !== path.dirname(readbackPath) || path.dirname(directory) !== temporaryRoot ||
      directory === temporaryRoot || bindingPath === readbackPath) {
    throw new Error('Expected separate files in a temporary fixture directory');
  }

  function reader(file, role, verifierRef) {
    const source = {
      authorityId: 'synthetic-' + role + '-authority',
      sourceIdentity: 'synthetic-' + role + '-file',
      verifierRef,
      accessMode: 'read_only',
      async read(_request, {signal} = {}) {
        signal?.throwIfAborted();
        const stats = await lstat(directory);
        const owner = process.geteuid?.();
        const expectedDir = path.join(await realpath(temporaryRoot), path.basename(directory));
        if (!stats.isDirectory() || (stats.mode & 0o077) !== 0 || await realpath(directory) !== expectedDir ||
            (checkAvailability && (owner === undefined || stats.uid !== owner || (stats.mode & 0o7777) !== 0o700))) {
          throw new Error('Expected a private fixture directory');
        }
        // Non-blocking open lets us reject an accidental FIFO before reading.
        const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
          const info = await handle.stat();
          const mode = info.mode & 0o7777;
          if (!info.isFile() || info.nlink !== 1 || info.size > maxBytes ||
              (checkAvailability && (info.uid !== owner || (mode !== 0o600 && mode !== 0o400)))) {
            throw new Error('Expected a bounded, unaliased fixture file');
          }
          // Read one byte beyond the admitted size to catch growth after stat
          // without buffering an unbounded file.
          const bytes = Buffer.alloc(info.size + 1);
          let offset = 0;
          while (offset < bytes.length) {
            signal?.throwIfAborted();
            const {bytesRead} = await handle.read(bytes, offset, bytes.length - offset, offset);
            if (bytesRead === 0) break;
            offset += bytesRead;
          }
          signal?.throwIfAborted();
          if (offset !== info.size) throw new Error('Fixture changed during read');
          return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes.subarray(0, offset)));
        } finally {
          await handle.close();
        }
      }
    };
    if (checkAvailability === true) {
      source.checkAvailable = async ({signal} = {}) => {
        try {
          const observed = await source.read(undefined, {signal});
          signal?.throwIfAborted();
          if (observed?.schema === 'business-memory-synthetic-staging-' + role + '/v1' &&
              observed.verifierRef === verifierRef) return true;
        } catch {
          // The bootstrap receives no pathname, JSON excerpt or cancellation reason.
        }
        throw new Error('MEMORY_STAGING_FIXTURE_UNAVAILABLE');
      };
    }
    return Object.freeze(source);
  }

  return {
    bindingReader: reader(bindingPath, 'binding', 'config-verifier'),
    readbackReader: reader(readbackPath, 'readback', 'source-verifier')
  };
}
