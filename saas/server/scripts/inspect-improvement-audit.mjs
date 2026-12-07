import {constants} from 'node:fs';
import {open} from 'node:fs/promises';
import {inspectImprovementAudit} from '../lib/improvement-transactions.mjs';

const maxSnapshotBytes = 64 * 1024 * 1024;
const usage = 'Usage: node inspect-improvement-audit.mjs SNAPSHOT WORKSPACE_ID';

class InspectionError extends Error {}

function validWorkspaceId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(id) &&
    id !== 'prototype' && !Object.hasOwn(Object.prototype, id);
}

async function readSnapshot(filename) {
  // Inspect the opened file. An atomic rename cannot switch the inode between
  // validation and reading. O_NONBLOCK also prevents waiting on a named pipe.
  if (constants.O_NONBLOCK === undefined || constants.O_NOFOLLOW === undefined)
    throw new InspectionError('SAFE_FILE_OPEN_UNAVAILABLE');
  const handle = await open(filename, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const before = await handle.stat({bigint:true});
    if (!before.isFile() || before.size === 0n) throw new InspectionError('SNAPSHOT_INVALID');
    if (before.size > BigInt(maxSnapshotBytes)) throw new InspectionError('SNAPSHOT_TOO_LARGE');
    const buffer = Buffer.alloc(Number(before.size));
    let offset = 0;
    while (offset < buffer.length) {
      const {bytesRead} = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) throw new InspectionError('SNAPSHOT_CHANGED');
      offset += bytesRead;
    }
    const after = await handle.stat({bigint:true});
    if (before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs)
      throw new InspectionError('SNAPSHOT_CHANGED');
    try {
      return JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(buffer));
    } catch {
      throw new InspectionError('SNAPSHOT_INVALID');
    }
  } finally {
    await handle.close();
  }
}

async function main(args) {
  const [filename, workspaceId] = args;
  if (args.length !== 2 || !filename || filename.startsWith('-') ||
      /^(?:[A-Za-z][\w+.-]*:\/\/|[\\/]{2})/.test(filename) || !validWorkspaceId(workspaceId))
    throw new InspectionError(usage);
  const snapshot = await readSnapshot(filename);
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot))
    throw new InspectionError('SNAPSHOT_INVALID');
  if (!Object.hasOwn(snapshot, workspaceId) || snapshot[workspaceId]?.workspace?.id !== workspaceId)
    throw new InspectionError('WORKSPACE_UNAVAILABLE');
  return inspectImprovementAudit(workspaceId, snapshot[workspaceId]);
}

try {
  const summary = await main(process.argv.slice(2));
  process.stdout.write(JSON.stringify(summary) + '\n');
} catch (error) {
  const knownErrors = new Map([
    ['WORKSPACE_MISMATCH', 'WORKSPACE_UNAVAILABLE'],
    ['IMPROVEMENT_AUDIT_INVALID', 'IMPROVEMENT_AUDIT_INVALID']
  ]);
  const message = error instanceof InspectionError ? error.message : knownErrors.get(error?.code) ?? 'INSPECTION_FAILED';
  process.stderr.write(JSON.stringify({error:message}) + '\n');
  process.exitCode = message === usage ? 2 : 1;
}
