// Pure projection over one authorized snapshot. No provider, queue writes, saved
// prompts or generated commands. Only fixed questions go to the existing router.
import {evidenceInWorkspace} from './business-evidence-scope.mjs';
import {projectBusinessMemory} from './business-memory.mjs';
import {planCommanderCommand} from './commander-routing.mjs';
import {inspectCurrentImprovements} from './improvement-transactions.mjs';
import {assessOrderCoverage} from './order-coverage.mjs';

const labels = {operations:'Operations', shopify:'Shopify', stock:'Stock', compliance:'Compliance',
  finance:'Finance', supplier:'Suppliers', health_watch:'Connection health'};
const priorities = {blocked:0,review:1,info:2};
function route(question) {
  const names = planCommanderCommand(question).agentIds.map(id=>labels[id]).filter(Boolean);
  return names.join(' · ') || 'Owner';
}
function check(code, priority, question, title, observation, reason, nextStep) {
  return {code,priority,route:route(question),title,observation,reason,nextStep};
}

function scope(state,id,now) {
  if (!Number.isSafeInteger(now) || now < 0 || now > 8640000000000000 ||
      state?.workspace?.id !== id || !evidenceInWorkspace(state,id) || !evidenceInWorkspace(state.workspace,id)) return false;
  if (state.businessMemory !== undefined && (!evidenceInWorkspace(state.businessMemory,id) ||
      !Array.isArray(state.businessMemory.entries) ||
      !state.businessMemory.entries.every(r=>r?.workspaceId===id && evidenceInWorkspace(r,id)))) return false;
  if (!Array.isArray(state.workRecords) || state.workRecords.length>5000) return false;
  return state.workRecords.every(r=>evidenceInWorkspace(r,id) &&
    (r.source!=='dispatch' || (Array.isArray(r.history) && r.history.length>0 &&
      r.history.every(e=>evidenceInWorkspace(e,id) && Date.parse(e.at)<=now))));
}

export function buildOwnerReasoning(state,workspaceId,now=Date.now()) {
  const base={schema:'owner-reasoning/v1',mode:'review_only',executionAllowed:false,externalWrites:false,
    asOf:Number.isSafeInteger(now)&&now>=0&&now<=8640000000000000?now:0};
  const blocked={...base,coverage:'unavailable',headline:'Check the workspace evidence before deciding.',checks:[],metrics:null};
  try {
    if (!scope(state,workspaceId,now)) return blocked;
    const memory=projectBusinessMemory(state,now);
    const orders=assessOrderCoverage(state,workspaceId,now);
    const items=inspectCurrentImprovements(workspaceId,state,now);
    const dispatch=items.filter(x=>x.schema==='dispatch-reopen-evidence/v1');
    const imports=items.filter(x=>x.schema==='shopify-coverage-evidence/v1');
    if (imports.length!==Number(Boolean(orders.finding))) return blocked;
    const countStatus=status=>items.filter(x=>x.status===status).length;
    const metrics={dispatchFindings:dispatch.length,coverageFindings:imports.length,
      reviewed:countStatus('reviewed'),approved:countStatus('approved'),dismissed:countStatus('dismissed'),
      completed:memory.completed.length,openActions:memory.actions.length};
    const checks=[];
    let partial=orders.status==='not_supplied';
    const add=(...args)=>checks.push(check(...args));
    if (orders.status==='current') {
      const summary=orders.retained+' retained in Runvara out of '+orders.seen+' Shopify records checked.';
      if (orders.missing) {
        partial=true;
        add('order_gap','blocked','check Shopify order integration approvals','Review the Shopify import',
          summary+' Missing from this snapshot: '+orders.missing+'.',
          'Incomplete history can distort sales and dispatch decisions. The cause is unconfirmed.',
          'Compare the last successful import with Shopify. Review one recovery proposal before changing any records.');
        if (orders.capturedMissing || orders.zeroCancelledMissing) add('recorded_payments','review','review Shopify payments and approvals',
          'Check recorded payment events',
          'Missing records with a successful non-test sale or capture: '+orders.capturedMissing+'. Cancelled at zero with no transactions: '+orders.zeroCancelledMissing+'.',
          'A recorded sale is not proof of settlement, profit or dispatch.',
          'Match the transactions before recognising revenue. Keep cancelled orders separate.');
        if (orders.cancelledMissing || orders.testMissing) add('exclude_orders','blocked','review Shopify payments and approvals',
          'Hold uncertain orders out of sales estimates',
          'Missing records marked cancelled: '+orders.cancelledMissing+'. Marked as tests: '+orders.testMissing+'.',
          'A payment status alone cannot prove settlement or a refund.',
          'Check the original payment, test flag and any refund receipt separately.');
        if (orders.transitMissing) add('transit','review','review dispatch and Shopify',
          'Check the carrier reference','Missing records with an in-transit event: '+orders.transitMissing+'.',
          'A store event by itself cannot close a dispatch job.',
          'Match the order, active booking and carrier scan. Check for a replacement label first.');
      } else add('orders_match','info','check Shopify','Order references match',summary,
        'Matching identities do not establish payment, delivery or profit.',
        'Check receipts and current booking evidence separately.');
    } else if (orders.status!=='not_supplied') {
      partial=true;
      add('orders_unavailable','blocked','check Shopify integration','Recheck the order sources',
        orders.status==='stale'?'The order snapshot has expired.':'The order comparison could not be verified.',
        'Partial or mismatched sources cannot establish a missing order.',
        'Obtain complete, current reads for the same connected shop.');
    }
    const jobs=state.workRecords.filter(r=>r.source==='dispatch');
    if (!jobs.length) {
      partial=true;
      add('dispatch_unknown','blocked','review dispatch','Dispatch history is missing',
        'No dispatch jobs appear in the supplied work history.',
        'This does not show whether parcels were sent or whether work was reopened.',
        'Check the recorded booking and matching carrier handover before closing a job.');
    }
    if (dispatch.length) {
      add('reopened','review','review dispatch approvals','Investigate repeat dispatch work',
        'Jobs reopened at least twice: '+dispatch.length+'.',
        'A replacement booking may be legitimate. The history alone cannot establish a software fault.',
        'Compare the evidence in the improvement queue with the current booking before any handoff.');
    }
    // An acknowledgement silences a reminder, never the underlying evidence gap.
    const active=memory.actions.filter(x=>x.promptDue||x.status==='blocked'||x.code==='handover');
    const dispatchOpen=active.filter(x=>['check_handover','check_label','handover','prepare_label'].includes(x.code));
    const unresolved=dispatchOpen.some(x=>x.status==='blocked'||x.code==='handover');
    partial ||= unresolved;
    if (dispatchOpen.length) add('handover',unresolved?'blocked':'review','review dispatch','Check outstanding dispatch promises',
      'Booking or handover checks due: '+dispatchOpen.length+'. Overdue: '+dispatchOpen.filter(x=>x.urgency==='overdue').length+'.',
      'Buying postage does not establish carrier handover.',
      'Review the current label and scan against each open promise.');
    const stock=active.filter(x=>['review_reorder','review_supplier_follow_up'].includes(x.code));
    if (stock.length) add('stock_review','review','review stock and supplier approvals','Review stock and supplier commitments',
      'Stock or supplier decisions due: '+stock.length+'.',
      'These recommendations rely on recorded rules, counts or due dates.',
      'Verify the current physical count for any reorder and check the owner commitment before contacting a supplier.');
    const other=active.filter(x=>!dispatchOpen.includes(x)&&!stock.includes(x));
    if (other.length) {
      const gaps=other.filter(x=>x.status==='blocked').length;
      partial ||= gaps>0;
      add('memory_review',gaps?'blocked':'review','review operations approvals','Review saved business evidence',
        'Other checks due: '+other.length+'. Blocked by evidence: '+gaps+'.',
        'A saved observation may be incomplete, superseded or out of date.',
        'Inspect the recorded source and owner rule in Business memory before acting.');
    }
    if (items.length) {
      const pending=items.length-metrics.approved-metrics.dismissed;
      add('improvement_review',pending?'review':'info','review approvals','Improvement decisions',
        'Awaiting review or decision: '+pending+'. Approved for manual handoff: '+metrics.approved+'. Dismissed: '+metrics.dismissed+'.',
        'A decision applies only to the evidence version reviewed.',
        pending?'Check the proposal and its evidence in the improvement queue.':'No automatic changes follow an owner decision.');
    }
    if (!checks.length) add('limited','info','review operations','Recorded work only',
      'Matching handovers in memory: '+metrics.completed+'.','This review covers only the supplied history.',
      'Check for missing sources before treating it as complete.');
    checks.sort((a,b)=>priorities[a.priority]-priorities[b.priority]);
    return {...base,coverage:partial?'partial':'available',headline:checks[0].title,metrics,checks};
  } catch {return blocked;}
}
