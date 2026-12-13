// Read-only boundary for normalized, already-authenticated records. This does
// not authenticate a provider event or treat store allocations as physical stock.
import {evidenceInWorkspace} from './business-evidence-scope.mjs';
import {planStockFromMemory} from './business-memory-decision.mjs';
const key=x=>typeof x==='string' && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,95}$/.test(x);
const time=x=>Number.isSafeInteger(x)&&x>=0&&x<=8.64e15;
const quantity=x=>Number.isSafeInteger(x)&&x>=0&&x<=1_000_000_000;

export function planStockFromSources({workspaceId,sku,locationId,now,sourceRows}={}) {
  if(![workspaceId,sku,locationId].every(key)||!time(now)||!Array.isArray(sourceRows)||sourceRows.length>500) return null;
  const rows=[];
  const result=(raw,kind,type,recordedAt,value)=>({
    id:raw.recordId,workspaceId,subject:sku,kind,recordedAt,value,
    supersedes:raw.supersedes??null,expiresAt:raw.expiresAt??null,
    source:{workspaceId,type,ref:raw.sourceRef}
  });
  for(const raw of sourceRows) {
    if(raw?.workspaceId!==workspaceId||raw.sku!==sku||raw.locationId!==locationId||!evidenceInWorkspace(raw,workspaceId)) continue;
    const chronological=time(raw.observedAt)&&time(raw.receivedAt)&&raw.observedAt<=raw.receivedAt&&raw.receivedAt<=now;
    const observed=chronological?raw.observedAt:null;
    const units=raw.unit==='each'&&quantity(raw.quantity)?raw.quantity:null;
    if(raw.sourceKind==='confirmed_owner_rule'&&raw.authorRole==='owner')
      rows.push(result(raw,'reorder_threshold','verified_owner_decision',observed,{units}));
    if(raw.sourceKind==='verified_count'&&raw.inventoryBasis==='physical_available'&&raw.coverage==='exact_item_and_location')
      rows.push(result(raw,'available_stock','verified_inventory_read',observed,{units}));
    if(raw.sourceKind==='confirmed_owner_supplier_decision'&&raw.authorRole==='owner'&&key(raw.assignee)&&
      time(raw.dueAt)&&['open','done','hold'].includes(raw.status)) {
      if(raw.status==='open'&&raw.dueAt<raw.observedAt) continue;
      rows.push(result(raw,'supplier_follow_up','verified_owner_commitment',observed,
        {owner:raw.assignee,dueAt:raw.dueAt,state:raw.status}));
    }
  }
  return planStockFromMemory({workspaceId,sku,records:rows,now});
}
