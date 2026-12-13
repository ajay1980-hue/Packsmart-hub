// First offline business-memory slice. Not mounted in production.
// The tracking reader must supply authenticated, normalized carrier facts,
// not inbox text, raw callbacks, purchases, or a user's free-text claim.
import {DatabaseSync} from 'node:sqlite';
const key=x=>typeof x==='string' && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,79}$/.test(x);
const time=x=>Number.isSafeInteger(x) && x>=0;
const handover=new Set(['drop_off_scanned','carrier_collected','carrier_in_transit','delivered']);
const horizon=24*60*60*1000;
const maxJobs=200;

export function openDispatchMemory({mode,filename}={}) {
  if(mode!=='synthetic-dispatch/v1' || typeof filename!=='string' || !filename.endsWith('.sqlite')) throw new TypeError('Local rehearsal only');
  const db=new DatabaseSync(filename);
  db.exec(`PRAGMA busy_timeout=1000;
    CREATE TABLE IF NOT EXISTS dispatch_jobs (
      workspace TEXT NOT NULL, job TEXT NOT NULL, order_ref TEXT NOT NULL, assignee TEXT NOT NULL,
      promise_ref TEXT NOT NULL, promised_at INTEGER NOT NULL, due_at INTEGER NOT NULL,
      booking TEXT, booked_at INTEGER, evidence_ref TEXT, handed_at INTEGER,
      PRIMARY KEY(workspace,job)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS dispatch_prompt_receipts (
      workspace TEXT NOT NULL, job TEXT NOT NULL, stage TEXT NOT NULL,
      evidence_version TEXT NOT NULL, PRIMARY KEY(workspace,job,stage,evidence_version)
    ) STRICT;`);
  const add=db.prepare('INSERT INTO dispatch_jobs (workspace,job,order_ref,assignee,promise_ref,promised_at,due_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT DO NOTHING');
  const read=db.prepare('SELECT * FROM dispatch_jobs WHERE workspace=? AND job=?');
  const list=db.prepare('SELECT * FROM dispatch_jobs WHERE workspace=? AND handed_at IS NULL ORDER BY due_at, job LIMIT ?');
  const attach=db.prepare('UPDATE dispatch_jobs SET booking=?, booked_at=? WHERE workspace=? AND job=? AND handed_at IS NULL AND (booked_at IS NULL OR booked_at<?)');
  const hand=db.prepare('UPDATE dispatch_jobs SET evidence_ref=?, handed_at=? WHERE workspace=? AND job=? AND booking=? AND booked_at=? AND handed_at IS NULL');
  const versionSQL="CASE WHEN booking IS NULL THEN 'unbooked' ELSE 'booking:' || booking || ':' || booked_at END";
  const receipt=db.prepare(`INSERT INTO dispatch_prompt_receipts
    SELECT workspace,job,?,${versionSQL} FROM dispatch_jobs
    WHERE workspace=? AND job=? AND assignee=? AND handed_at IS NULL AND ${versionSQL}=?
    ON CONFLICT DO NOTHING`);
  const promptVersion=row=>row.booking===null?'unbooked':'booking:'+row.booking+':'+row.booked_at;
  const seen=db.prepare('SELECT 1 FROM dispatch_prompt_receipts WHERE workspace=? AND job=? AND stage=? AND evidence_version=?');
  const view=(row,now)=>{
    const urgency=now>=row.due_at?'overdue':row.due_at-now<=horizon?'due_soon':'upcoming';
    const status=row.handed_at!==null?'handed_over':row.booking?'label_ready_handover_unverified':'needs_label';
    return {id:row.job,orderRef:row.order_ref,owner:row.assignee,promiseRef:row.promise_ref,dueAt:row.due_at,
      status,urgency:status==='handed_over'?null:urgency,proofRef:row.evidence_ref,
      nextAction:status==='handed_over'?null:row.booking?'Hand the parcel to the carrier and keep proof of posting.':'Prepare the parcel and obtain its approved postage.'};
  };
  const fields=(workspace,job)=>key(workspace)&&key(job);
  return Object.freeze({
    remember({workspace,job,orderRef,owner,promiseRef,promisedAt,dueAt}={}) {
      if(!fields(workspace,job)||![orderRef,owner,promiseRef].every(key)||!time(promisedAt)||!time(dueAt)||dueAt<promisedAt) return false;
      return add.run(workspace,job,orderRef,owner,promiseRef,promisedAt,dueAt).changes===1;
    },
    recordBooking({workspace,job,orderRef,booking,bookedAt,now}={}) {
      if(!fields(workspace,job)||![booking,orderRef].every(key)||!time(bookedAt)||!time(now)||bookedAt>now) return false;
      const row=read.get(workspace,job);
      if(!row || row.order_ref!==orderRef || bookedAt<row.promised_at || row.booking===booking) return false;
      return attach.run(booking,bookedAt,workspace,job,bookedAt).changes===1;
    },
    recordHandover({workspace,job,orderRef,booking,source,stage,proofRef,observedAt,now}={}) {
      if(!fields(workspace,job)||![booking,orderRef,proofRef].every(key)||source!=='verified_carrier_tracking'||
        !handover.has(stage)||!time(observedAt)||!time(now)||observedAt>now) return false;
      const row=read.get(workspace,job);
      if(!row || row.order_ref!==orderRef || row.booking!==booking || row.booked_at===null || observedAt<row.booked_at) return false;
      return hand.run(proofRef,observedAt,workspace,job,booking,row.booked_at).changes===1;
    },
    get(workspace,job,now) {
      if(!fields(workspace,job)||!time(now)) return null;
      const row=read.get(workspace,job);return row?view(row,now):null;
    },
    queue(workspace,now) {
      if(!key(workspace)||!time(now)) return {schema:'dispatch-memory/v1',items:[],coverage:'unavailable'};
      const rows=list.all(workspace,maxJobs+1);
      return {schema:'dispatch-memory/v1',items:rows.slice(0,maxJobs).map(row=>{
        const item=view(row,now);
        const version=promptVersion(row);
        return {...item,promptVersion:version,promptDue:item.urgency!=='upcoming' && now>=row.promised_at &&
          !seen.get(workspace,row.job,item.urgency,version)};
      }),coverage:rows.length>maxJobs?'partial':'recorded_jobs'};
    },
    // Records a reminder acknowledgement only, never sends a notification.
    acknowledgePrompt({workspace,job,owner,urgency,version,now}={}) {
      if(!fields(workspace,job)||!key(owner)||!time(now)) return false;
      const row=read.get(workspace,job);
      if(!row||row.assignee!==owner||now<row.promised_at || row.handed_at!==null || promptVersion(row)!==version) return false;
      const item=view(row,now);
      if(item.urgency!=='due_soon' && item.urgency!=='overdue'||item.urgency!==urgency) return false;
      return receipt.run(item.urgency,workspace,job,owner,version).changes===1;
    },
    close:()=>db.close()
  });
}
