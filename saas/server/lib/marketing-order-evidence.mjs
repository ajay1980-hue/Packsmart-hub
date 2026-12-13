// Descriptive memory over normalized, already authenticated fixtures. Does
// not allocate spend, claim causal uplift, or loosen existing learning gates.
import {createHash} from 'node:crypto';
import {evidenceInWorkspace} from './business-evidence-scope.mjs';
const key=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9:._-]{0,119}$/.test(x);
const time=x=>Number.isSafeInteger(x)&&x>=0&&x<=8.64e15;
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const providers=new Set(['shopify','ebay','tiktok_shop','amazon','meta']);
const own=(row,w)=>row?.workspaceId===w&&evidenceInWorkspace(row,w);
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');

export function classifyMarketingOrderEvidence(workspaceId,snapshot,now) {
  if(!key(workspaceId)||!own(snapshot,workspaceId)||snapshot.schema!=='marketing-order-memory/v1'||
    !time(now)||![snapshot.orders,snapshot.links,snapshot.recorded].every(x=>Array.isArray(x)&&x.length<=500))
    return null;
  const orderGroups=new Map(), claimants=new Map(), links=new Map();
  const group=(map,k,row)=>{if(!map.has(k))map.set(k,[]);map.get(k).push(row);};
  const receipts=new Set(snapshot.recorded.filter(r=>own(r,workspaceId)&&r.source==='committed_order_outcome'&&sha(r.key)).map(r=>r.key));
  const orderKey=row=>JSON.stringify([row.provider,row.account,row.orderId]);
  const hasIdentity=row=>own(row,workspaceId)&&providers.has(row.provider)&&key(row.account)&&key(row.orderId);
  for(const row of snapshot.orders){
    if(!hasIdentity(row)||row.source!=='verified_payment_read')continue;
    const k=orderKey(row);
    group(orderGroups,k,row);
    if(key(row.transactionId)) {
      const t=JSON.stringify([row.provider,row.account,row.transactionId]);
      if(!claimants.has(t)) claimants.set(t,new Set());
      claimants.get(t).add(k);
    }
  }
  for(const row of snapshot.links){
    if(hasIdentity(row)&&row.source==='verified_order_action_receipt'&&key(row.actionId)&&key(row.receiptRef)&&
      key(row.transactionId)&&time(row.actionAt)&&time(row.linkedAt)&&row.actionAt<=row.linkedAt&&row.linkedAt<=now)
      group(links,orderKey(row),row);
  }
  let genuinePaid=0,lastSeenTest=0,unverified=0,conflicts=0,linkedOrders=0,unknownAttribution=0,alreadyRecorded=0;
  const newEvidence=[];
  const paymentVector=r=>[r.mode,r.status,r.transactionId,r.amountPence,r.currency,r.paidAt,r.paymentRef];
  for(const [identity,rows] of [...orderGroups].sort(([a],[b])=>a.localeCompare(b))){
    const facts=new Set(rows.map(r=>JSON.stringify(paymentVector(r))));
    const row=rows[0],transaction=JSON.stringify([row.provider,row.account,row.transactionId]);
    if(facts.size!==1 || (claimants.get(transaction)?.size??0)>1){conflicts++;continue;}
    if(row.mode==='test'){lastSeenTest++;continue;}
    if(row.mode!=='live'||row.status!=='captured'||!key(row.transactionId)||!key(row.paymentRef)||
      !Number.isSafeInteger(row.amountPence)||row.amountPence<=0||typeof row.currency!=='string'||!/^[A-Z]{3}$/.test(row.currency)||
      !time(row.paidAt)||row.paidAt>now){unverified++;continue;}
    genuinePaid++;
    const found=(links.get(identity)??[]).filter(x=>x.transactionId===row.transactionId&&x.actionAt<=row.paidAt&&x.linkedAt>=row.paidAt);
    const actions=[...new Set(found.map(x=>x.actionId))].sort();
    const actionId=actions.length===1?actions[0]:null;
    if(actionId) linkedOrders++; else unknownAttribution++;
    const refs=[row.paymentRef,...new Set(found.filter(x=>x.actionId===actionId).map(x=>x.receiptRef).sort())];
    const evidenceKey=digest([workspaceId,identity,paymentVector(row),actionId,refs]);
    if(receipts.has(evidenceKey)){alreadyRecorded++;continue;}
    newEvidence.push({evidenceKey,amountPence:row.amountPence,currency:row.currency,paymentRef:row.paymentRef,
      attribution:actionId?'action_linked_not_causal':'unknown',...(actionId?{actionId,actionReceiptRefs:refs.slice(1)}:{})});
  }
  return {schema:'marketing-order-memory-summary/v1',workspaceId,genuinePaid,testOrdersExcluded:lastSeenTest,
    unverified,conflicts,linkedOrders,unknownAttribution,alreadyRecorded,newEvidence,
    comparableForGuidance:false,externalWrites:false};
}
