// Isolated operator preview only. Never import credentials or start an app.
// Input is a minimized comparison from two independently authenticated reads.
// It is evidence for a review, never authority for operations or a live sync.
import {readFileSync} from 'node:fs';
import {previewRetainedOrderMemory} from '../lib/business-memory.mjs';
import {assessOrderCoverage} from '../lib/order-coverage.mjs';
import {buildOwnerReasoning} from '../lib/owner-reasoning.mjs';
import {collectFindings} from '../lib/improvement-findings.mjs';

function check(test) { if (!test) throw Error('Invalid or incomplete comparison'); }
try {
  const id=process.argv[2];
  check(process.env.NODE_ENV==='test' && !process.env.SUPABASE_URL && !process.env.SUPABASE_SERVICE_ROLE_KEY &&
    !process.env.OPENAI_API_KEY && process.argv.length===3 && /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,95}$/.test(id));
  const raw=readFileSync(0);
  check(raw.length<=1024*1024);
  const source=JSON.parse(raw.toString('utf8'));
  check(source.workspace?.id===id && Array.isArray(source.workRecords) && source.workRecords.length===0);
  check(Object.keys(source).sort().join() === 'channelData,connections,orderComparison,orders,workRecords,workspace');
  const now=Date.now();
  const coverage=assessOrderCoverage(source,id,now);
  check(coverage.status==='current');
  const at=source.orderComparison.retainedAt;
  const businessMemory=previewRetainedOrderMemory(source,id,at);
  const local={...source,businessMemory};
  const repeat=previewRetainedOrderMemory(local,id,at);
  check(JSON.stringify(businessMemory)===JSON.stringify(repeat));
  const summary=buildOwnerReasoning(local,id,now);
  const items=collectFindings(id,local,now);
  check(summary.metrics?.coverageFindings===items.length && items.length===Number(coverage.missing>0));
  check(!summary.executionAllowed && !summary.externalWrites && summary.metrics.approved===0);
  // No source identifiers, shop names, decision text or raw transaction values.
  const {finding,...counts}=coverage;
  console.log(JSON.stringify({kind:'isolated_snapshot_review',observedAt:source.orderComparison.observedAt,
    retainedAt:at,counts,summary,retainedObservations:businessMemory.entries.length-1,
    replayAdded:repeat.entries.length-businessMemory.entries.length,
    draft:items[0]?.brief??null}));
} catch {
  console.error('No review generated. Check workspace, source scope, completeness, age and isolated settings.');
  process.exitCode=1;
}
