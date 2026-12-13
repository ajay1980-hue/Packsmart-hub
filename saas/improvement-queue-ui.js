(function (root) {
  'use strict';
  const mounts = new WeakMap();
  const labels = {open:'Awaiting review', reviewed:'Reviewed', approved:'Approved for manual handoff', dismissed:'Dismissed'};
  const date = new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/London'});

  function mount(target, context) {
    if (!target) return;
    const ticket = {};
    mounts.set(target,ticket);
    target.replaceChildren();
    target.removeAttribute('aria-busy');
    target.hidden = !context.currentOwner();
    if (target.hidden) return;
    const active = () => mounts.get(target)===ticket && context.currentOwner();
    const add = (parent,tag,text) => {
      const element = target.ownerDocument.createElement(tag);
      element.textContent=text;
      parent.append(element);
      return element;
    };
    let busy=false;
    function button(parent,action,label,fn) {
      const element=add(parent,'button',label);
      element.type='button';
      element.className='secondary small-button';
      element.dataset.improvementAction=action;
      element.addEventListener('click',async()=>{
        if (busy || !active() || !target.contains(element)) return;
        busy=true;
        target.setAttribute('aria-busy','true');
        try { await fn(); }
        catch {
          if (active()) {
            rows.replaceChildren();
            status.textContent='Refresh the queue to check the current review and approval.';
          }
        }
        finally { busy=false; if (active()) target.removeAttribute('aria-busy'); }
      });
    }
    add(target,'h3','Software improvements');
    const status=add(target,'p','Review dispatch and Shopify order records before approving a brief to copy to Codex.');
    status.setAttribute('role','status');
    const rows=add(target,'div','');
    async function load() {
      const queue=await context.load();
      if (!active()) return null;
      if (queue?.workspaceId!==context.workspaceId || !Array.isArray(queue.items)) throw Error();
      if (!queue.items.every(item=>item && Object.hasOwn(labels,item.status) &&
          item.evidence?.workspaceId===context.workspaceId && item.evidence.findingId===item.id &&
          ['dispatch-reopen-evidence/v1','shopify-coverage-evidence/v1'].includes(item.evidence.schema) &&
          typeof item.id==='string' && typeof item.version==='string' && typeof item.brief==='string')) throw Error();
      for(const {evidence} of queue.items) {
        if (evidence?.schema !== 'shopify-coverage-evidence/v1') continue;
        const counts = [evidence.seen, evidence.retained, evidence.missing, evidence.cancelledMissing, evidence.transitMissing, evidence.testMissing];
        if (!counts.every(n => Number.isSafeInteger(n) && n >= 0) || evidence.missing > evidence.seen ||
            counts.slice(3).some(n => n > evidence.missing) ||
            ![evidence.observedAt,evidence.retainedAt].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 8640000000000000)) throw Error();
      }
      return queue.items;
    }
    function display(items) {
      rows.replaceChildren();
      status.textContent=items.length?'Automatic sending is off. Approve the exact brief before copying it to Codex.':'No findings in the available records.';
      for(const item of items) {
        const card=add(rows,'article','');
        card.dataset.improvementId=item.id;
        const evidence=item.evidence;
        const coverage=evidence?.schema==='shopify-coverage-evidence/v1';
        add(card,'h4',coverage?'Shopify order coverage':'Repeated dispatch reopening');
        add(card,'p',labels[item.status]);
        if (coverage) {
          add(card,'p','Missing from the saved snapshot · '+evidence.missing+' of '+evidence.seen+' Shopify sample records.');
          const details=add(card,'details','');
          add(details,'summary','Compare the records');
          add(details,'p','Shopify sample · '+evidence.seen+' records · '+date.format(evidence.observedAt)+' UK');
          add(details,'p','Saved snapshot · '+evidence.retained+' records · '+date.format(evidence.retainedAt)+' UK');
          add(details,'p','Missing records by category · '+evidence.cancelledMissing+' cancelled · '+evidence.transitMissing+' in transit · '+evidence.testMissing+' test');
          add(details,'p','Categories can overlap. The comparison does not establish the cause or confirm a sale, refund or handover.');
        } else if(Number.isSafeInteger(evidence?.count)) add(card,'p',evidence.count+' confirmed reopenings');
        if(typeof evidence?.impact==='string') add(card,'p',evidence.impact);
        if(!coverage && Array.isArray(evidence?.records) && evidence.records.length) {
          const details=add(card,'details','');
          add(details,'summary','Supporting records');
          for(const record of evidence.records) {
            if(!Number.isFinite(record?.reopenedAt) || Math.abs(record.reopenedAt)>8.64e15 ||
                ![record.closedRef,record.reopenedRef].every(ref=>typeof ref==='string')) continue;
            const line=add(details,'p',date.format(record.reopenedAt)+' UK · Closed '+record.closedRef+' · Reopened '+record.reopenedRef);
            line.style.overflowWrap='anywhere';
          }
        }
        const preview=add(card,'details','');
        add(preview,'summary','Preview Codex brief');
        const brief=add(preview,'pre',item.brief);
        brief.style.whiteSpace='pre-wrap'; brief.style.overflowWrap='anywhere';
        const actions=add(card,'div','');
        actions.className='button-row';
        const decision=(action,label)=>button(actions,action,label,async()=>{
          await context.decide(action,{id:item.id,version:item.version});
          if(active()) await refresh();
        });
        if(item.status==='open') decision('review','Mark reviewed');
        if(item.status==='reviewed') decision('approve','Approve manual handoff');
        if(item.status!=='dismissed') decision('dismiss',item.status==='approved'?'Revoke approval and dismiss':'Dismiss');
        if(item.status==='approved') button(actions,'copy','Copy approved brief',async()=>{
          const latest=await load();
          if(!latest) return;
          const verified=latest.find(row=>row.id===item.id && row.version===item.version && row.status==='approved' && row.brief===item.brief);
          if(!verified) { display(latest); status.textContent='The approval changed. Review the current brief.'; return; }
          try { await context.copy(verified.brief); if(active()) status.textContent='Brief copied. Paste it into your Codex chat.'; }
          catch {
            if(!active()) return;
            preview.open=true;
            const range=target.ownerDocument.createRange();
            range.selectNodeContents(brief);
            const selection=target.ownerDocument.getSelection();
            selection.removeAllRanges(); selection.addRange(range);
            status.textContent='Use your device’s Copy command on the selected approved brief.';
          }
        });
      }
    }
    async function refresh() { const items=await load(); if(items) display(items); }
    button(target,'open','Open or refresh queue',refresh);
  }
  if(typeof module!=='undefined') module.exports={mount};
  else root.RunvaraImprovementQueue={mount};
})(globalThis);
