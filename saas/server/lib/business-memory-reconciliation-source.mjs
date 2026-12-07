// Opaque local qualification for one reviewed receipt reconciliation.
// This is not provider authority and cannot be constructed from caller JSON.
import {createHash} from 'node:crypto';

export const MEMORY_RECONCILIATION_COVERAGE_LIMIT=100;
const issued=new WeakMap();
const key=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9:._-]{0,119}$/.test(value);
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const time=value=>Number.isSafeInteger(value)&&value>=0&&value<253402300799999;
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;
const exact=(value,fields)=>plain(value)&&Reflect.ownKeys(value).length===fields.length&&fields.every(field=>Object.hasOwn(value,field)&&
  Object.getOwnPropertyDescriptor(value,field)?.get===undefined&&Object.getOwnPropertyDescriptor(value,field)?.set===undefined);
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?
  Object.fromEntries(Object.keys(value).sort().map(field=>[field,canonical(value[field])])):value;
const hash=value=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
const fail=()=>{throw Object.assign(new TypeError('Invalid synthetic reconciliation receipt'),{code:'MEMORY_RECONCILIATION_RECEIPT_INVALID'});};
const coverageFields=['id','version','sourceObservedAt','snapshotDigest'];

export function issueSyntheticMemoryReconciliationReceipt(input){
  if(!exact(input,['schema','workspaceId','domain','provider','account','collection','proposalId','proposalVersion',
    'sourceObservedAt','snapshotDigest','covered'])||input.schema!=='business-memory-synthetic-reconciliation/v1'||
    !key(input.workspaceId)||!['payment','carrier'].includes(input.domain)||![input.provider,input.account,input.proposalId].every(key)||
    ![input.collection,input.proposalVersion,input.snapshotDigest].every(digest)||!time(input.sourceObservedAt)||
    !Array.isArray(input.covered)||!input.covered.length||input.covered.length>MEMORY_RECONCILIATION_COVERAGE_LIMIT)fail();
  const seen=new Set();
  for(const row of input.covered){
    if(!exact(row,coverageFields)||!key(row.id)||![row.version,row.snapshotDigest].every(digest)||!time(row.sourceObservedAt)||
      row.sourceObservedAt>=input.sourceObservedAt||seen.has(row.id))fail();
    seen.add(row.id);
  }
  const covered=[...input.covered].sort((a,b)=>a.id.localeCompare(b.id));
  const snapshot=freeze(structuredClone({...input,covered}));
  const token=Object.freeze({schema:'business-memory-synthetic-reconciliation-receipt/v1',reference:hash(snapshot)});
  issued.set(token,snapshot);return token;
}

export function inspectSyntheticMemoryReconciliationReceipt(receipt,expected){
  const base={schema:'business-memory-reconciliation-inspection/v1',qualification:'synthetic_only',
    liveBinding:'unverified',productionReady:false,externalWrites:false,status:'unverified'};
  const snapshot=receipt&&typeof receipt==='object'?issued.get(receipt):null;
  if(!snapshot)return Object.freeze({...base,reason:'trusted_synthetic_reconciliation_required'});
  const fields=['workspaceId','domain','provider','account','collection','proposalId','proposalVersion','sourceObservedAt','snapshotDigest','coverage'];
  if(!exact(expected,fields)||!key(expected.workspaceId)||!['payment','carrier'].includes(expected.domain)||
    ![expected.provider,expected.account,expected.proposalId].every(key)||
    ![expected.collection,expected.proposalVersion,expected.snapshotDigest].every(digest)||!time(expected.sourceObservedAt)||
    !Array.isArray(expected.coverage)||!expected.coverage.length||expected.coverage.length>MEMORY_RECONCILIATION_COVERAGE_LIMIT)
    return Object.freeze({...base,reason:'expected_reconciliation_invalid'});
  const normalized=[...expected.coverage].sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  if(normalized.some(row=>!exact(row,coverageFields)||!key(row.id)||![row.version,row.snapshotDigest].every(digest)||!time(row.sourceObservedAt)))
    return Object.freeze({...base,reason:'expected_coverage_invalid'});
  const checks=['workspaceId','domain','provider','account','collection','proposalId','proposalVersion','sourceObservedAt','snapshotDigest'];
  if(checks.some(field=>snapshot[field]!==expected[field])||hash(snapshot.covered)!==hash(normalized))
    return Object.freeze({...base,reason:'reconciliation_binding_mismatch'});
  return Object.freeze({...base,status:'verified',reason:'matching_synthetic_reconciliation',reference:receipt.reference,
    sourceObservedAt:snapshot.sourceObservedAt,snapshotDigest:snapshot.snapshotDigest,coverageDigest:hash(snapshot.covered)});
}
