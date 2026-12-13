import {fstat, read} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {promisify} from 'node:util';

const statDescriptor = promisify(fstat);
const readDescriptor = promisify(read);
const signatureBytes = 64;
const evidenceBytes = signatureBytes + 16 * 1024;
const limits = [[1, 16 * 1024], [1, 4 * 1024], [signatureBytes + 1, evidenceBytes], [signatureBytes + 1, evidenceBytes]];

function unavailable() {
  const code = 'MEMORY_PRIVATE_STAGING_INPUT_UNAVAILABLE';
  throw Object.assign(new Error(code), {code});
}

async function inspect(fd, minSize, maxSize) {
  const stat = await statDescriptor(fd, {bigint: true});
  const mode = stat.mode & 0o7777n;
  if (!stat.isFile() || stat.nlink !== 1n || (stat.uid !== 0n && stat.uid !== BigInt(process.geteuid())) ||
      (mode !== 0o400n && mode !== 0o600n) || stat.size < BigInt(minSize) || stat.size > BigInt(maxSize)) unavailable();

  // Linux fdinfo records the descriptor's actual open flags in octal.
  // O_PATH is metadata-only and also has zero access-mode bits.
  const info = await readFile('/proc/self/fdinfo/' + fd, 'utf8');
  const match = /^flags:[ \t]+([0-7]+)$/m.exec(info);
  if (!match || (BigInt('0o' + match[1]) & (0o3n | 0o10000000n)) !== 0n) unavailable();
  return stat;
}

async function enrolledInput(fd, [minSize, maxSize]) {
  const admitted = await inspect(fd, minSize, maxSize);
  async function unchanged() {
    const current = await inspect(fd, minSize, maxSize);
    if (current.dev !== admitted.dev || current.ino !== admitted.ino || current.size !== admitted.size ||
        current.ctimeNs !== admitted.ctimeNs || current.birthtimeNs !== admitted.birthtimeNs) unavailable();
  }
  return {
    identity: admitted.dev + ':' + admitted.ino,
    async bytes(signal) {
      signal?.throwIfAborted();
      await unchanged();
      const bytes = Buffer.alloc(Number(admitted.size));
      try {
        let offset = 0;
        while (offset < bytes.length) {
          signal?.throwIfAborted();
          const {bytesRead} = await readDescriptor(fd, bytes, offset, bytes.length - offset, offset);
          if (bytesRead === 0) unavailable();
          offset += bytesRead;
        }
        await unchanged();
        signal?.throwIfAborted();
        return bytes;
      } catch {
        bytes.fill(0);
        unavailable();
      }
    }
  };
}

function packetLoader(input) {
  return async ({signal} = {}) => {
    try {
      const bytes = await input.bytes(signal);
      return {signature: bytes.subarray(0, signatureBytes), payload: bytes.subarray(signatureBytes)};
    } catch {
      unavailable();
    }
  };
}

// The launcher owns the four preopened descriptors. Positional reads neither
// advance their file offsets nor reopen a caller-controlled path.
export async function openStagingInputDescriptors(fds = [3, 4, 5, 6]) {
  try {
    if (process.platform !== 'linux' || !Array.isArray(fds) || fds.length !== limits.length ||
        !Array.from(fds).every(fd => Number.isSafeInteger(fd) && fd >= 3 && fd <= 0x7fffffff) ||
        new Set(fds).size !== limits.length) unavailable();
    const inputs = await Promise.all(fds.map((fd, index) => enrolledInput(fd, limits[index])));
    if (new Set(inputs.map(input => input.identity)).size !== inputs.length) unavailable();
    const [manifest, secret, binding, readback] = inputs;
    const manifestBytes = await manifest.bytes();
    const secretBytes = await secret.bytes();
    return Object.freeze({manifestBytes, secretBytes, bindingLoad: packetLoader(binding), readbackLoad: packetLoader(readback)});
  } catch {
    unavailable();
  }
}
