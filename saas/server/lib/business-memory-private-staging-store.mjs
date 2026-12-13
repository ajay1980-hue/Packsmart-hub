import {constants} from 'node:fs';
import {lstat, open, opendir, realpath} from 'node:fs/promises';
import path from 'node:path';
import {evidenceInWorkspace} from './business-evidence-scope.mjs';

const snapshotName = 'snapshot.json';
const maximumBytes = 8 * 1024 * 1024;
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,119}$/.test(value);
const statOptions = {bigint: true};

function unavailable() {
  const code = 'MEMORY_PRIVATE_STAGING_STORAGE_UNAVAILABLE';
  throw Object.assign(new Error(code), {code});
}

function exactFields(value, fields) {
  return value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype &&
    Reflect.ownKeys(value).length === fields.length && fields.every(field => {
      const descriptor = Object.getOwnPropertyDescriptor(value, field);
      return descriptor?.enumerable && Object.hasOwn(descriptor, 'value');
    });
}

function sameInode(left, right) {
  return left.dev === right.dev && left.ino === right.ino && left.birthtimeNs === right.birthtimeNs;
}

async function assertDirectory(directory, directoryInfo, uid) {
  const found = await lstat(directory, statOptions);
  if (!found.isDirectory() || found.uid !== uid || (found.mode & 0o7777n) !== 0o700n ||
      !sameInode(found, directoryInfo) || await realpath(directory) !== directory) unavailable();
}

async function assertDedicated(directoryPath) {
  const entries = await opendir(directoryPath);
  try {
    if ((await entries.read())?.name !== snapshotName || await entries.read() !== null) unavailable();
  } finally {
    await entries.close();
  }
}

async function readSnapshot(filePath, uid) {
  const file = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await file.stat(statOptions);
    const mode = before.mode & 0o7777n;
    if (!before.isFile() || before.uid !== uid || before.nlink !== 1n ||
        (mode !== 0o600n && mode !== 0o400n) || before.size < 1n || before.size > BigInt(maximumBytes)) unavailable();
    const bytes = Buffer.alloc(Number(before.size) + 1);
    let length = 0;
    while (length < bytes.length) {
      const {bytesRead} = await file.read(bytes, length, bytes.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    const current = await lstat(filePath, statOptions);
    if (!sameInode(before, current) || before.ctimeNs !== current.ctimeNs ||
        length !== Number(before.size) || current.size !== before.size) unavailable();
    return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes.subarray(0, length)));
  } finally {
    await file.close();
  }
}

function assertWorkspaceContents(state, workspaceId) {
  if (state?.workspace?.id !== workspaceId || !Array.isArray(state.users)) unavailable();
  const pending = [state];
  while (pending.length) {
    const record = pending.pop();
    if (!Array.isArray(record) && !evidenceInWorkspace(record, workspaceId)) unavailable();
    for (const value of Object.values(record)) {
      if (value !== null && typeof value === 'object') pending.push(value);
    }
  }
}

// Read only an operator-provisioned, single-workspace snapshot. On Linux,
// resolving relative to an open directory descriptor keeps every file read
// inside the admitted directory even if its name changes during an await.
export async function openPrivateStagingStore(options) {
  try {
    if (!exactFields(options, ['directory', 'workspaceId', 'serviceId', 'releaseCommit'])) unavailable();
    const {directory, workspaceId, serviceId, releaseCommit} = options;
    if (process.platform !== 'linux' || typeof directory !== 'string' || directory !== path.resolve(directory) ||
        directory === path.parse(directory).root || !identifier(workspaceId) || !identifier(serviceId) ||
        typeof releaseCommit !== 'string' || !/^[a-f0-9]{40}$/.test(releaseCommit)) unavailable();
    const uid = BigInt(process.geteuid());
    let enrolled;
    async function load() {
      const handle = await open(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
      try {
        const current = await handle.stat(statOptions);
        if (enrolled && !sameInode(enrolled, current)) unavailable();
        await assertDirectory(directory, current, uid);
        const anchored = '/proc/self/fd/' + handle.fd;
        await assertDedicated(anchored);
        const record = await readSnapshot(path.join(anchored, snapshotName), uid);
        if (!exactFields(record, ['schema', 'environment', 'workspaceId', 'serviceId', 'releaseCommit', 'state']) ||
            record.schema !== 'business-memory-private-staging-snapshot/v1' || record.environment !== 'protected_staging' ||
            record.workspaceId !== workspaceId || record.serviceId !== serviceId || record.releaseCommit !== releaseCommit) unavailable();
        assertWorkspaceContents(record.state, workspaceId);
        await assertDirectory(directory, current, uid);
        if ((await handle.stat(statOptions)).ctimeNs !== current.ctimeNs) unavailable();
        enrolled = current;
        return record.state;
      } finally {
        await handle.close();
      }
    }
    await load();
    return Object.freeze({
      async get(id, request) {
        try {
          if (id !== workspaceId || !exactFields(request, ['exactSnapshot']) || request.exactSnapshot !== true) unavailable();
          return await load();
        } catch {
          unavailable();
        }
      }
    });
  } catch {
    unavailable();
  }
}
