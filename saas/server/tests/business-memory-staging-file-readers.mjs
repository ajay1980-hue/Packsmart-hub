// Local rehearsal only. The harness supplies two independent, persisted
// observations. A reconciliation request cannot choose a file or its contents.
import {constants} from 'node:fs';
import {lstat, open, realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';

const maxBytes = 16 * 1024;

export function createStagingFileReaders({bindingPath, readbackPath}) {
  const directory = path.dirname(bindingPath);
  const temporaryRoot = path.resolve(tmpdir());
  if (bindingPath !== path.resolve(bindingPath) || readbackPath !== path.resolve(readbackPath) ||
      directory !== path.dirname(readbackPath) || path.dirname(directory) !== temporaryRoot ||
      directory === temporaryRoot || bindingPath === readbackPath) {
    throw new Error('Expected separate files in a temporary fixture directory');
  }

  function reader(file, role, verifierRef) {
    return Object.freeze({
      authorityId: 'synthetic-' + role + '-authority',
      sourceIdentity: 'synthetic-' + role + '-file',
      verifierRef,
      accessMode: 'read_only',
      async read(_request, {signal} = {}) {
        signal?.throwIfAborted();
        const stats = await lstat(directory);
        const expectedDir = path.join(await realpath(temporaryRoot), path.basename(directory));
        if (!stats.isDirectory() || (stats.mode & 0o077) !== 0 || await realpath(directory) !== expectedDir) {
          throw new Error('Expected a private fixture directory');
        }
        // Non-blocking open lets us reject an accidental FIFO before reading.
        const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
          const info = await handle.stat();
          if (!info.isFile() || info.nlink !== 1 || info.size > maxBytes) {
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
          return JSON.parse(bytes.toString('utf8', 0, offset));
        } finally {
          await handle.close();
        }
      }
    });
  }

  return {
    bindingReader: reader(bindingPath, 'binding', 'config-verifier'),
    readbackReader: reader(readbackPath, 'readback', 'source-verifier')
  };
}
