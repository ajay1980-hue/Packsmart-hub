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
      const inputs=Array.from(target.querySelectorAll('[data-memory-acknowledge], [data-memory-rule-id] input, [data-memory-rule-id] select, [data-memory-correct-rule]'));
      inputs.forEach(input=>{input.disabled=true;});
      status.textContent='Saving the local owner record…';
      try {
        const result=await handlers[action](payload);
        if(current()) status.textContent=result?.changed===false?'No new record was saved. Refresh and check the current evidence.':action==='acknowledge'?'Marked as reviewed. The action remains open and needs separate approval.':'Correction saved. The previous rule remains in history.';
      } catch(error) {
        if(current()) status.textContent=error?.code==='MEMORY_CORRECTION_CONFLICT'?'The rule changed. Refresh and review its latest version before correcting it.':'Could not save this owner record. Refresh and check its status before trying again.';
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
      const proof=add(li,'details','');add(proof,'summary','Supporting evidence');
      add(proof,'small',(a.sources.join(', ')||'Needs verification')+(a.observedAt===null?'':' · observed '+date.format(a.observedAt)+' UK'));
      add(li,'p',a.approval+(a.promptDue?' · Review pending':' · No repeat prompt'));
      if(controls&&a.promptDue){
        const button=add(li,'button','Mark as reviewed');button.type='button';button.dataset.memoryAcknowledge='';
        button.addEventListener('click',()=>submit('acknowledge',{actionId:a.actionId,version:a.version,urgency:a.urgency}));
      }
    }
    if(feed.actions.length>20)add(target,'p',`Showing 20 of ${feed.actions.length} recorded actions.`);
    if(!feed.actions.length)add(target,'p','No next actions in the available records.');
    if(feed.completed.length){add(target,'h4','Completed on verified evidence');for(const c of feed.completed)add(target,'p',c.subject+' · '+c.reason);}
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
  if (typeof module !== 'undefined') module.exports = {render,renderStock,renderMemory};
  else root.RunvaraDispatchMemoryUI = {render,renderStock,renderMemory};
})(typeof window !== 'undefined' ? window : globalThis);
