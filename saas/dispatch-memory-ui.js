(function(root) {
  function render(target, feed, document) {
    if (!target) return;
    const available = feed?.schema === 'dispatch-memory/v1' &&
      ['recorded_jobs','partial'].includes(feed.coverage) && Array.isArray(feed.items);
    target.hidden = !available;
    target.replaceChildren();
    if (!available) return;
    const add = (parent, tag, value) => {
      const el = document.createElement(tag); el.textContent = value; parent.append(el);return el;
    };
    add(target,'h3','Dispatch next actions');
    if(feed.coverage==='partial') add(target,'p','Some dispatch records aren’t included.');
    const items = feed.items.filter(x=>x && typeof x.orderRef==='string' && typeof x.owner==='string' &&
      typeof x.nextAction==='string' && Number.isSafeInteger(x.dueAt) && Math.abs(x.dueAt)<=8.64e15 &&
      ['needs_label','label_ready_handover_unverified'].includes(x.status) &&
      ['overdue','due_soon','upcoming'].includes(x.urgency));
    if(!items.length) {add(target,'p','No open dispatch promises in the available records.');return;}
    const list=document.createElement('ul'); target.append(list);
    const date = new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/London'});
    const priority={overdue:'Overdue',due_soon:'Due soon',upcoming:'Upcoming'};
    for(const row of items.slice(0,8)){
      const li=document.createElement('li');list.append(li);
      add(li,'strong',row.orderRef + ' · ' + priority[row.urgency]);
      add(li,'p',row.nextAction);
      add(li,'small',row.owner+' · Due '+date.format(row.dueAt)+' UK');
    }
    if(items.length>8) add(target,'p','Showing the first 8 of '+items.length+' recorded actions.');
  }
  function renderStock(target, feed, document) {
    if(!target) return;
    const available=feed?.schema==='stock-memory-display/v1' && Array.isArray(feed.items);
    target.hidden=!available;
    target.replaceChildren();
    if(!available) return;
    const add=(parent,tag,text)=>{const el=document.createElement(tag);el.textContent=text;parent.append(el);return el;};
    add(target,'h3','Stock and supplier checks');
    if(!feed.items.length) {add(target,'p','No stock or supplier checks in the available records.');return;}
    const list=document.createElement('ul'); target.append(list);
    for(const row of feed.items.slice(0,8)) {
      if(typeof row?.sku!=='string'||typeof row.reason!=='string') continue;
      const item=document.createElement('li');list.append(item);
      add(item,'strong',row.sku);
      add(item,'p',row.reason);
    }
    if(feed.items.length>8) add(target,'p','Showing the first 8 recorded checks.');
  }
  function renderMemory(target,feed,document,handlers) {
    if(!target)return;
    const renderToken={};target.memoryRenderToken=renderToken;
    target.replaceChildren();
    target.hidden=feed?.schema!=='business-memory-display/v1';
    if(target.hidden)return;
    const add=(parent,tag,text)=>{const el=document.createElement(tag);el.textContent=text;parent.append(el);return el;};
    add(target,'h3','Business memory and next actions');
    if(feed.coverage==='unavailable'){add(target,'p','Memory unavailable. Check the saved records before acting.');return;}
    add(target,'p','Synthetic local rehearsal · recorded evidence only');
    const m=feed.marketing;
    if(m) add(target,'p',`${m.observedPaid} verified paid orders · ${m.testOrdersExcluded} test orders excluded · ${m.unknownAttribution} attribution unknown · ${m.actionLinkedNotCausal} action-linked, not causal.`);
    add(target,'p','A campaign link does not prove it caused a sale. Review suggestions are not completed actions.');
    const date=new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/London'});
    const controls=feed.mode==='local_synthetic'&&feed.ownerControls?.schema==='business-memory-owner-controls/v1'&&
      Array.isArray(feed.ownerControls.rules)&&typeof handlers?.acknowledge==='function'&&typeof handlers?.correctRule==='function'&&typeof handlers?.isCurrent==='function';
    let busy=false;
    const current=()=>target.memoryRenderToken===renderToken&&handlers.isCurrent();
    const status=controls?add(target,'p',''):null;
    if(status){status.dataset.memoryControlStatus='';status.setAttribute('role','status');status.setAttribute('aria-live','polite');}
    const submit=async(action,payload)=>{
      if(busy)return;
      if(!current()){status.textContent='This memory view has changed. Refresh before reviewing or correcting a rule.';return;}
      busy=true;
      const inputs=Array.from(target.querySelectorAll('[data-memory-acknowledge], [data-memory-rule-id] input, [data-memory-rule-id] select, [data-memory-correct-rule], [data-memory-prepare-reconciliation], [data-memory-review-reconciliation]'));
      inputs.forEach(input=>{input.disabled=true;});
      status.textContent='Saving the local owner record…';
      try {
        const result=await handlers[action](payload);
        const saved={acknowledge:'Marked as reviewed. The action remains open and needs separate approval.',correctRule:'Correction saved. The previous rule remains in history.',
          proposeReconciliation:'Evidence review prepared. The source remains blocked until stronger evidence is verified.',reviewReconciliation:'Proposal marked as reviewed. The source remains blocked; no approval or completion was granted.'};
        if(current()) status.textContent=result?.changed===false?'No new record was saved. Refresh and check the current evidence.':saved[action];
      } catch(error) {
        if(current()) status.textContent=error?.code==='MEMORY_CORRECTION_CONFLICT'?'The rule changed. Refresh and review its latest version before correcting it.':
          error?.code==='MEMORY_RECONCILIATION_CONFLICT'?'The source or proposal changed. Refresh and review the latest evidence before continuing.':'Could not save this owner record. Refresh and check its status before trying again.';
      } finally {
        busy=false;
        if(current())inputs.forEach(input=>{input.disabled=false;});
      }
    };
    const list=add(target,'ol','');
    for(const a of feed.actions.slice(0,20)){
      const li=add(list,'li','');li.dataset.actionId=a.actionId;
      const urgency={due_soon:'Due soon',overdue:'Overdue',upcoming:'Upcoming',review:'Needs review'};
      add(li,'strong',a.subject+' · '+(a.status==='blocked'?'Needs checking':'Proposed')+' · '+urgency[a.urgency]);
      add(li,'p',a.reason);
      add(li,'p',a.owner+' · '+(a.dueAt===null?'Due date needs setting':date.format(a.dueAt)+' UK'));
      const proof=add(li,'details','');proof.open=a.status==='blocked'&&['check_handover','check_label'].includes(a.code);add(proof,'summary','Supporting evidence');
      add(proof,'small',(a.sources.join(', ')||'Needs verification')+(a.observedAt===null?'':' · observed '+date.format(a.observedAt)+' UK'));
      add(li,'p',a.approval+(a.promptDue?' · Review pending':' · No repeat prompt'));
      if(controls&&a.promptDue){
        const button=add(li,'button','Mark as reviewed');button.type='button';button.dataset.memoryAcknowledge='';
        button.addEventListener('click',()=>submit('acknowledge',{actionId:a.actionId,version:a.version,urgency:a.urgency}));
      }
    }
    if(feed.actions.length>20)add(target,'p',`Showing 20 of ${feed.actions.length} recorded actions.`);
    if(!feed.actions.length)add(target,'p','No next actions in the available records.');
    if(feed.completed.length){
      add(target,'h4','Completed on verified evidence');
      const format={year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',
        timeZone:'Europe/London',timeZoneName:'short'};
      const seconds=new Intl.DateTimeFormat('en-GB',format);
      const milliseconds=new Intl.DateTimeFormat('en-GB',{...format,fractionalSecondDigits:3});
      function showTime(card,label,ms,field,stamp=seconds) {
        if(!Number.isSafeInteger(ms)||ms<0||ms>8.64e15){add(card,'p',label+' time unavailable');return;}
        const line=add(card,'p',label+' · '),time=add(line,'time',stamp.format(ms));
        time.dateTime=new Date(ms).toISOString();time.dataset[field]='';
      }
      for(const c of feed.completed){
        const card=add(target,'article','');card.dataset.memoryCompleted='';card.style.overflowWrap='anywhere';
        add(card,'strong',c.subject);add(card,'p',c.reason);
        add(card,'p',typeof c.source==='string'&&c.source?'Source · '+c.source:'Source unavailable');
        const stamp=Number.isSafeInteger(c.eventObservedAt)&&Number.isSafeInteger(c.sourceObservedAt)&&
          c.eventObservedAt!==c.sourceObservedAt&&Math.floor(c.eventObservedAt/1000)===Math.floor(c.sourceObservedAt/1000)
          ?milliseconds:seconds;
        showTime(card,'Matching scan',c.eventObservedAt,'memoryScanTime',stamp);
        showTime(card,'Receipt observation',c.sourceObservedAt,'memoryReceiptTime',stamp);
        if(c.eventObservedAt==null && c.observedAt!=null)showTime(card,'Record observed',c.observedAt,'memoryRecordTime');
      }
    }
    const reconciliation=feed.reconciliation;
    if(reconciliation?.schema==='business-memory-reconciliation/v1'&&Array.isArray(reconciliation.candidates)&&Array.isArray(reconciliation.items)){
      const section=add(target,'section','');section.dataset.memoryReconciliation='';section.style.overflowWrap='anywhere';add(section,'h4','Evidence reconciliation');
      add(section,'p','Prepare a review of missing or conflicting evidence. A proposal or review never clears a source blocker, counts a sale, confirms posting or approves an action.');
      add(section,'p','Synthetic evidence only. Live provider and account binding remain unverified.');
      const canWrite=controls&&typeof handlers.proposeReconciliation==='function'&&typeof handlers.reviewReconciliation==='function';
      const requirements=(parent,values)=>{
        add(parent,'p','Evidence still required:');const list=add(parent,'ul','');
        for(const text of Array.isArray(values)?values.slice(0,12):[])if(typeof text==='string')add(list,'li',text);
      };
      const evidence=(parent,record)=>{
        const details=add(parent,'details','');details.dataset.memoryReconciliationEvidence='';add(details,'summary','Evidence behind this proposal');
        const rows=Array.isArray(record.evidence)?record.evidence:[];
        for(const row of rows.slice(0,20)){
          if(!row||!['id','kind','subject','status','summary','sourceRef'].every(key=>typeof row[key]==='string')||
            !Number.isSafeInteger(row.observedAt)||row.observedAt<0||row.observedAt>8.64e15)continue;
          const entry=add(details,'article','');entry.dataset.memoryReconciliationEvidenceId=row.id;
          add(entry,'strong',row.subject+' · '+row.kind+' · '+row.status);
          add(entry,'p',row.summary);add(entry,'small',row.sourceRef+' · observed '+date.format(row.observedAt)+' UK');
        }
        if(!rows.length)add(details,'p','No additional retained evidence is available in this review dossier.');
        if(record.evidenceTruncated||rows.length>20)add(details,'p','Showing up to 20 retained evidence summaries. The full evidence basis remains bound to this proposal.');
      };
      for(const candidate of reconciliation.candidates.slice(0,20)){
        if(typeof candidate?.sourceId!=='string'||typeof candidate.version!=='string')continue;
        const card=add(section,'article','');card.dataset.memoryReconciliationTarget=candidate.sourceId;
        add(card,'strong',candidate.subject+' · '+candidate.domain+' source needs checking');
        add(card,'p',candidate.reason);requirements(card,candidate.requirements);
        const proof=add(card,'details','');add(proof,'summary','Source evidence for this review');
        add(proof,'p',candidate.sourceRef);
        if(Number.isSafeInteger(candidate.sourceObservedAt))add(proof,'p','Source observed '+date.format(candidate.sourceObservedAt)+' UK');
        if(Number.isSafeInteger(candidate.expiresAt))add(proof,'p','Source freshness limit '+date.format(candidate.expiresAt)+' UK');
        evidence(card,candidate);
        if(candidate.proposalId)add(card,'p','An evidence review is already prepared for this source version.');
        else if(canWrite&&candidate.proposalId===null){
          const button=add(card,'button','Prepare evidence review');button.type='button';button.dataset.memoryPrepareReconciliation='';
          button.addEventListener('click',()=>submit('proposeReconciliation',{sourceId:candidate.sourceId,version:candidate.version}));
        }
      }
      for(const proposal of reconciliation.items.slice(0,20)){
        if(typeof proposal?.id!=='string'||typeof proposal.version!=='string')continue;
        const card=add(section,'article','');card.dataset.memoryReconciliationId=proposal.id;
        const labels={proposed:'Proposed evidence review',reviewed:'Review recorded; evidence still required',
          resolving:'Resolution receipt recorded; matching source snapshot still required',resolved:'Synthetic reconciliation applied; live authority remains unverified',
          superseded:'Historical proposal; source evidence changed'};
        add(card,'strong',proposal.subject+' · '+(labels[proposal.status]??'Proposal needs checking'));
        add(card,'p',proposal.reason);requirements(card,proposal.requirements);
        evidence(card,proposal);
        if(Number.isSafeInteger(proposal.createdAt))add(card,'p','Prepared '+date.format(proposal.createdAt)+' UK'+(proposal.audit?.actorUserId?' · Recorded by '+proposal.audit.actorUserId:''));
        if(Number.isSafeInteger(proposal.reviewedAt))add(card,'p','Reviewed '+date.format(proposal.reviewedAt)+' UK'+(proposal.reviewAudit?.actorUserId?' · Recorded by '+proposal.reviewAudit.actorUserId:''));
        if(Number.isSafeInteger(proposal.resolutionRecordedAt))add(card,'p','Resolution receipt recorded '+date.format(proposal.resolutionRecordedAt)+' UK'+
          (proposal.resolutionAudit?.actorUserId?' · Recorded by '+proposal.resolutionAudit.actorUserId:'')+' · Production binding remains unverified.');
        const stagingQualified=proposal.resolutionQualification==='synthetic_protected_staging'&&
          typeof proposal.resolutionReleaseCommit==='string'&&/^[a-f0-9]{40}$/.test(proposal.resolutionReleaseCommit);
        const qualification=add(card,'p',stagingQualified?
          'Recorded: Protected-staging metadata qualified · release '+proposal.resolutionReleaseCommit.slice(0,12)+' · synthetic, read-only evidence; not production authority.':
          proposal.resolutionQualification==='legacy_local_synthetic'?
            'Protected-staging qualification: unverified · legacy local-only synthetic resolution.':
            'Protected-staging qualification: unverified · no matching qualification and release recorded.');
        qualification.dataset.memoryStagingQualification='';
        if(Number.isSafeInteger(proposal.resolvedAt))add(card,'p','Synthetic reconciliation applied '+date.format(proposal.resolvedAt)+' UK · Production binding remains unverified.');
        if(canWrite&&proposal.canReview===true&&proposal.status==='proposed'){
          const button=add(card,'button','Mark proposal reviewed');button.type='button';button.dataset.memoryReviewReconciliation='';
          button.addEventListener('click',()=>submit('reviewReconciliation',{proposalId:proposal.id,version:proposal.version}));
        }
      }
      if(!reconciliation.candidates.length&&!reconciliation.items.length)add(section,'p','No evidence review proposals in this snapshot.');
      if(reconciliation.truncated||reconciliation.candidates.length>20||reconciliation.items.length>20)add(section,'p','This view shows a bounded set of evidence reviews. Older history is retained.');
    }
    if(controls&&feed.ownerControls.rules.length){
      const edits=add(target,'details','');add(edits,'summary','Correct an owner rule');
      add(edits,'p','Corrections keep the previous rule in history. They do not approve or execute any action. Dates below use UTC.');
      const codes={review_shipping:'Review shipping',review_pricing:'Review pricing',review_process:'Review process'};
      for(const rule of feed.ownerControls.rules.slice(0,20)){
        if(typeof rule?.id!=='string'||typeof rule.version!=='string'||!Object.hasOwn(codes,rule.value?.code))continue;
        const form=add(edits,'form','');form.dataset.memoryRuleId=rule.id;
        add(form,'h4',rule.subject);
        const codeLabel=add(form,'label','Review type '),code=add(codeLabel,'select','');code.name='code';
        for(const [value,label] of Object.entries(codes)){const option=add(code,'option',label);option.value=value;}
        code.value=rule.value.code;
        const ownerLabel=add(form,'label','Owner '),owner=add(ownerLabel,'input','');owner.name='owner';owner.type='text';owner.maxLength=120;owner.required=true;
        owner.pattern='[A-Za-z0-9][A-Za-z0-9:._\\-]{0,119}';owner.value=rule.value.owner??'';
        const dueLabel=add(form,'label','Due date and time (UTC) '),due=add(dueLabel,'input','');due.name='dueAt';due.type='datetime-local';due.required=true;due.step='0.001';due.min='1970-01-01T00:00';due.max='9999-12-31T23:59:59.998';
        const originalDate=Number.isSafeInteger(rule.value.dueAt)?new Date(rule.value.dueAt).toISOString().slice(0,-1):'';
        due.value=originalDate;const originalInput=due.value;
        const save=add(form,'button','Save correction');save.type='submit';save.dataset.memoryCorrectRule='';
        form.addEventListener('submit',event=>{
          event.preventDefault();if(!form.reportValidity())return;
          const dueAt=due.value===originalInput?rule.value.dueAt:due.value?Date.parse(due.value+'Z'):null;
          if(!Number.isSafeInteger(dueAt)||dueAt<0||dueAt>=253402300799999){status.textContent='Enter a valid due date in UTC.';return;}
          submit('correctRule',{ruleId:rule.id,version:rule.version,value:{code:code.value,owner:owner.value,dueAt}});
        });
      }
      if(feed.ownerControls.rules.length>20)add(edits,'p','Showing the first 20 correctable rules.');
    }
    const history=add(target,'details','');add(history,'summary','Decision and evidence history');
    for(const r of feed.history??[])add(history,'p',r.subject+' · '+r.kind+' · '+r.status+' · '+(r.summary??'')+' · '+r.source+' · '+date.format(r.observedAt)+' UK'+(r.audit?.actorUserId?' · Recorded by '+r.audit.actorUserId:''));
    if(feed.reviews?.length){
      const reviews=add(target,'details','');add(reviews,'summary','Owner review history');
      add(reviews,'p','These acknowledgements record review only. They do not complete work or grant approval.');
      for(const r of feed.reviews.slice(-20))add(reviews,'p',r.actionId+' · Reviewed '+date.format(r.observedAt)+' UK'+(r.audit?.actorUserId?' · Recorded by '+r.audit.actorUserId:''));
    }
  }
  function renderReasoning(target, feed, document, {savedWorkspace = false} = {}) {
    if (!target) return;
    target.hidden = true;
    target.replaceChildren();
    const priority = {blocked:['Blocked','bad'], review:['Needs review','warn'], info:['Information','neutral']};
    const text = value => typeof value === 'string' && value.trim().length > 0;
    if (feed?.schema !== 'owner-reasoning/v1' || feed.mode !== 'review_only' || feed.executionAllowed !== false || feed.externalWrites !== false ||
        !['available','partial','unavailable'].includes(feed.coverage) || !text(feed.headline) ||
        !Number.isSafeInteger(feed.asOf) || feed.asOf < 0 || feed.asOf > 8640000000000000 ||
        !Array.isArray(feed.checks) || !feed.checks.every(row => row && Object.hasOwn(priority, row.priority) &&
          [row.title, row.observation, row.reason, row.nextStep, row.route].every(text))) return;
    const add = (parent, tag, content, className) => {
      const element = document.createElement(tag);
      if (className) element.className = className;
      element.textContent = content;
      parent.append(element);
      return element;
    };
    const date = new Intl.DateTimeFormat('en-GB', {dateStyle:'medium', timeStyle:'short', timeZone:'Europe/London'});
    let sourceLabel = 'Synthetic business memory, dispatch, order and improvement records';
    if (savedWorkspace) {
      sourceLabel = 'Saved workspace records';
      if (feed.source !== undefined) {
        const {retained, dispatchJobs, lastReadAt} = feed.source ?? {};
        if (![retained,dispatchJobs].every(value => Number.isSafeInteger(value) && value >= 0)) return;
        if (lastReadAt !== null && (typeof lastReadAt !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}T/.test(lastReadAt) || !(Date.parse(lastReadAt) <= feed.asOf))) return;
        sourceLabel = 'Saved orders ' + retained + ' · Dispatch jobs ' + dispatchJobs +
          ' · Last successful Shopify order read ' + (lastReadAt === null ? 'unverified' : date.format(Date.parse(lastReadAt)) + ' UK');
      }
    }
    add(target, 'p', savedWorkspace ? 'Owner only · Read only' : 'Local rehearsal · Read only', 'eyebrow');
    add(target, savedWorkspace ? 'h2' : 'h3', 'Business review');
    const source = add(target, 'p', sourceLabel + ' · Calculated ', 'pulse-caption');
    add(source, 'time', date.format(feed.asOf) + ' UK').dateTime = new Date(feed.asOf).toISOString();
    add(target, 'p', 'No actions are taken or approved by this review.' +
      (savedWorkspace ? ' It stays visible for five minutes. Use Reload dashboard to update it.' : ''), 'pulse-footnote');
    target.hidden = false;
    if (feed.coverage === 'unavailable') {
      add(target, 'p', 'Evidence unavailable. Check the source records before deciding.', 'pulse-caveat');
      return;
    }
    if (feed.coverage === 'partial') add(target, 'p', 'Some records are missing from this review.', 'pulse-caveat');
    if (feed.headline !== feed.checks[0]?.title) add(target, 'h4', feed.headline);
    if (!feed.checks.length) return;
    const list = add(target, 'ul', '', 'review-checks');
    for (const check of feed.checks) {
      const item = add(list, 'li', '');
      const [label, tone] = priority[check.priority];
      add(item, 'span', label, 'tag ' + tone);
      add(item, 'h4', check.title);
      add(item, 'p', check.observation);
      add(item, 'p', check.reason, 'pulse-caption');
      add(add(item, 'p', ''), 'strong', check.nextStep);
      add(item, 'p', check.route, 'pulse-footnote');
    }
  }
  const ui = {render, renderStock, renderMemory, renderReasoning};
  if (typeof module !== 'undefined') module.exports = ui;
  else root.RunvaraDispatchMemoryUI = ui;
})(typeof window !== 'undefined' ? window : globalThis);
