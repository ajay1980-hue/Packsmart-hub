// Read-only resolution over trusted, normalized workspace records.
// The caller authenticates sources before converting them to this contract.
// This module does not query a provider, create authority, persist or send actions.
import { createHash } from 'node:crypto';
import { evidenceInWorkspace } from './business-evidence-scope.mjs';

const token=x=>typeof x==='string' && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,95}$/.test(x);
const ms=x=>Number.isSafeInteger(x) && x>=0 && x<=8.64e15;
const units=x=>Number.isSafeInteger(x)&&x>=0&&x<=1_000_000_000;
const stockAge=24*60*60*1000;
const expectedSource={reorder_threshold:'verified_owner_decision',available_stock:'verified_inventory_read',supplier_follow_up:'verified_owner_commitment'};
const explanation={
  reorder_threshold:'the owner’s reorder rule',
  available_stock:'a current verified stock count',
  supplier_follow_up:'the supplier follow-up record'
};

function admitted(row,workspaceId,sku,kind,now) {
  if(!row || row.workspaceId!==workspaceId || !evidenceInWorkspace(row,workspaceId) ||
     row.subject!==sku || row.kind!==kind || row.source?.workspaceId!==workspaceId ||
     !evidenceInWorkspace(row.source,workspaceId) || row.source.type!==expectedSource[kind] ||
     !token(row.source.ref) || !token(row.id) || !ms(row.recordedAt) || row.recordedAt>now ||
     !(row.supersedes===null||token(row.supersedes)) ||
     !(row.expiresAt===null||ms(row.expiresAt)&&row.expiresAt>row.recordedAt) ||
     !row.value || !evidenceInWorkspace(row.value,workspaceId)) return false;
  if(kind==='supplier_follow_up')
    return token(row.value.owner)&&ms(row.value.dueAt)&&['open','done','hold'].includes(row.value.state);
  return units(row.value.units);
}

// Only explicit supersession removes a head. A stale replacement does not
// revive an older value, and a missing ancestor or competing branch blocks.
function resolve(rows,workspaceId,sku,kind,now) {
  const selected=rows.filter(r=>r?.workspaceId===workspaceId && r.subject===sku && r.kind===kind &&
    r.source?.type===expectedSource[kind]);
  if(!selected.length) return {state:'missing',refs:[]};
  if(selected.some(row=>!admitted(row,workspaceId,sku,kind,now))) return {state:'review',refs:[]};
  const byId=new Map(selected.map(r=>[r.id,r]));
  if(byId.size!==selected.length) return {state:'conflict',refs:[]};
  const superseded=new Set();
  for(const row of selected){
    if(row.supersedes===null) continue;
    const predecessor=byId.get(row.supersedes);
    if(!predecessor||predecessor.recordedAt>=row.recordedAt) return {state:'review',refs:[]};
    superseded.add(predecessor.id);
  }
  const heads=selected.filter(row=>!superseded.has(row.id));
  const refs=[...new Set(heads.map(row=>row.source.ref))].sort();
  if(heads.length!==1) return {state:'conflict',refs};
  const head=heads[0];
  if(head.expiresAt!==null&&head.expiresAt<=now || kind==='available_stock'&&now-head.recordedAt>stockAge)
    return {state:'stale',refs};
  return {state:'current',refs,head};
}

export function planStockFromMemory({workspaceId,sku,records,now}={}) {
  if(!token(workspaceId)||!token(sku)||!ms(now)||!Array.isArray(records)||records.length>500) return null;
  const fields=Object.fromEntries(Object.keys(expectedSource).map(kind=>[kind,resolve(records,workspaceId,sku,kind,now)]));
  const [rule,stock,supplier]=Object.values(fields);
  const suggestions=[];
  const add=(code,reason,group)=>{
    const evidence=[...new Set(group.flatMap(k=>fields[k].refs))].sort();
    const suggestionId=createHash('sha256').update(JSON.stringify([workspaceId,sku,code,group.map(k=>fields[k].head?.id??fields[k].state),evidence])).digest('hex');
    suggestions.push({code,reason,evidence,suggestionId,execution:'review_only'});
  };
  for(const [kind,r] of Object.entries(fields)) {
    if(kind==='supplier_follow_up' && r.state==='missing') continue;
    if(r.state!=='current') add('check_'+kind,'Review '+explanation[kind]+' ('+r.state+').',[kind]);
  }
  if(rule.state==='current' && stock.state==='current' && stock.head.value.units<=rule.head.value.units)
    add('review_reorder','Verified stock is at or below the current reorder threshold. Review before ordering.',
      ['reorder_threshold','available_stock']);
  if(supplier.state==='current'&&supplier.head.value.state==='open'&&supplier.head.value.dueAt<=now)
    add('review_supplier_follow_up','Supplier follow-up is due for '+supplier.head.value.owner+'. Review before contacting.',
      ['supplier_follow_up']);
  return {schema:'runvara-stock-memory-plan/v1',workspaceId,sku,
    evidenceState:Object.fromEntries(Object.entries(fields).map(([kind,r])=>[kind,r.state])),
    suggestions,externalWrites:false};
}
