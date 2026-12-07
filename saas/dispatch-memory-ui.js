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
  function renderMemory(target,feed,document) {
    if(!target)return;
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
    }
    if(feed.actions.length>20)add(target,'p',`Showing 20 of ${feed.actions.length} recorded actions.`);
    if(!feed.actions.length)add(target,'p','No next actions in the available records.');
    if(feed.completed.length){add(target,'h4','Completed on verified evidence');for(const c of feed.completed)add(target,'p',c.subject+' · '+c.reason);}
    const history=add(target,'details','');add(history,'summary','Decision and evidence history');
    for(const r of feed.history??[])add(history,'p',r.subject+' · '+r.kind+' · '+r.status+' · '+(r.summary??'')+' · '+r.source+' · '+date.format(r.observedAt)+' UK');
  }
  if (typeof module !== 'undefined') module.exports = {render,renderStock,renderMemory};
  else root.RunvaraDispatchMemoryUI = {render,renderStock,renderMemory};
})(typeof window !== 'undefined' ? window : globalThis);
