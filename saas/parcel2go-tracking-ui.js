// Protected finite owner review. Only an explicit execute action can request a
// tracking read. Page load, focus and reconciliation read saved Runvara state.
(() => {
  'use strict';
  const PATH = '/api/owner/parcel2go-tracking-review';
  const PAGE = '/parcel2go-owner-tracking.html';
  const SCHEMA = 'runvara-parcel2go-tracking-review/v1';
  const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
  const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  const bounded = (value, max = 160) => typeof value === 'string' && value.length > 0 && value.length <= max;
  const dated = value => typeof value === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
  const fail = () => { throw Error('Tracking review unavailable'); };

  window.RunvaraTrackingUI = Object.freeze({ create(options = {}) {
    if ((options.mode ?? 'disabled/v1') === 'disabled/v1') return {
      async mount(root) { root.textContent = 'Tracking review disabled.'; }, clear() {}
    };
    if (options.mode !== 'protected-owner-tracking-ui/v1' || location.protocol !== 'https:') fail();
    const fetcher = options.fetch ?? window.fetch.bind(window);
    let root, storage, requestId, csrf, identity, epoch = 0, closed = true, busy = '';
    let deadline = Infinity, timer, lastReview;
    const controllers = new Set();
    const el = (parent, tag, text) => {
      const node = document.createElement(tag);
      if (text !== undefined) node.textContent = text;
      parent.append(node); return node;
    };
    const alive = () => !closed && performance.now() < deadline;
    const status = text => {
      let node = root.querySelector('[role="status"]');
      if (!node) { node = el(root, 'p'); node.setAttribute('role', 'status'); }
      node.textContent = text;
    };
    const disable = (keepStop = false) => root?.querySelectorAll('input,button').forEach(node => {
      node.disabled = !(keepStop && node.dataset.stop === 'true');
    });
    const abortAll = () => { for (const active of controllers) active.abort(); controllers.clear(); };
    function unavailable(message) {
      epoch++; abortAll(); clearTimeout(timer); busy = ''; closed = true;
      csrf = undefined; identity = undefined; lastReview = undefined;
      root.replaceChildren(); el(root, 'h1', 'Parcel2Go tracking review'); status(message);
    }
    function expire() {
      if (closed) return;
      if (performance.now() < deadline) {
        timer = setTimeout(expire, Math.max(1, Math.ceil(deadline - performance.now()))); return;
      }
      unavailable('Review expired. Saved evidence can be reviewed in Business review. Do not repeat this request.');
    }
    function clear() {
      closed = true; epoch++; abortAll(); clearTimeout(timer); busy = '';
      csrf = undefined; identity = undefined; lastReview = undefined;
      root?.replaceChildren(); window.removeEventListener('pagehide', clear);
      window.removeEventListener('focus', onFocus);
    }
    function bound(remaining, began) {
      deadline = Math.min(deadline, began + remaining);
      clearTimeout(timer); timer = setTimeout(expire, Math.max(1, Math.ceil(deadline - performance.now())));
    }
    const markerKey = action => 'p2g-tracking-' + requestId + '-' + action;
    const attempted = action => storage.getItem(markerKey(action)) !== null;
    function mark(action) {
      if (attempted(action)) fail(); storage.setItem(markerKey(action), 'attempted');
      if (storage.getItem(markerKey(action)) !== 'attempted') fail();
    }
    async function request(path, body, gen) {
      const controller = new AbortController(); controllers.add(controller);
      const limit = body?.action === 'execute' ? 16000 : body ? 5000 : 3000;
      const end = Math.min(deadline, performance.now() + limit);
      const timeout = setTimeout(() => controller.abort(), Math.max(1, end - performance.now()));
      const current = () => gen === epoch && alive() && !controller.signal.aborted && performance.now() < end;
      try {
        const response = await fetcher(path, {
          method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
          headers: body ? { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf } : {},
          ...(body ? { body: JSON.stringify(body) } : {}), signal: controller.signal
        });
        if (!current()) fail();
        const text = await response.text();
        if (!current() || text.length > 65536) fail();
        const value = JSON.parse(text);
        if (!response.ok) {
          if (body?.action === 'revoke' && value?.localStopped === true && value?.durableStopped === false) {
            throw Object.assign(Error('Stop status unconfirmed'), { localStopped: true, durableStopped: false });
          }
          fail();
        }
        return value;
      } finally { clearTimeout(timeout); controllers.delete(controller); }
    }
    async function session(gen) {
      const began = performance.now(), value = await request('/api/auth/session', undefined, gen);
      if (value?.workspace?.id !== 'packsmart-solutions' || value?.user?.role !== 'owner' ||
          value.user.passwordChangeRequired !== false || !bounded(value.user.id) ||
          value.maintenance !== true || value.ownerWorkspace !== true || !dated(value.expiresAt) ||
          !bounded(value.csrf, 256) || value.csrf.length < 16) fail();
      const next = JSON.stringify([value.workspace.id, value.user.id, value.user.role, value.csrf, value.expiresAt]);
      if (identity && identity !== next) fail();
      identity = next; csrf = value.csrf;
      const remaining = Date.parse(value.expiresAt) - Date.now();
      if (remaining <= 0) fail(); bound(Math.min(remaining, 300000), began);
    }
    function validate(value) {
      if (value?.schema !== SCHEMA || !uuid(value.requestId) || requestId && value.requestId !== requestId ||
          !['input_required', 'pending', 'approved', 'reserved', 'completed', 'unavailable', 'indeterminate', 'revoked', 'expired'].includes(value.status) ||
          !Number.isFinite(value.remainingMs) || value.remainingMs < 0 || value.remainingMs > 300000 || !dated(value.expiresAt) ||
          value.automaticWorkPaused !== true || value.maxTokenRequests !== 1 || value.maxTrackingRequests !== 1 ||
          value.maxAiRequests !== 0 || value.maxSpendMinor !== 0) fail();
      for (const key of ['canPrepare', 'canApprove', 'canExecute', 'canRevoke']) if (typeof value[key] !== 'boolean') fail();
      const target = value.target;
      if (!target || !bounded(target.internalOrderId) || !bounded(target.provider) || !bounded(target.account) ||
          !bounded(target.externalId) || !/^\d{1,24}$/.test(target.orderLineId) || !bounded(target.parcelNumberMasked) ||
          target.parcelCount !== 1 || !digest(target.targetHash)) fail();
      if (value.status === 'input_required') {
        if (value.approvalId !== null || value.operationHash !== null || value.revision !== null ||
            value.canApprove || value.canExecute || value.canRevoke) fail();
      } else if (!/^approval_[a-f0-9-]{36}$/.test(value.approvalId ?? '') || !digest(value.operationHash) || value.revision !== 1) fail();
      if (value.canPrepare && value.status !== 'input_required' || value.canApprove && value.status !== 'pending' ||
          value.canExecute && value.status !== 'approved') fail();
      for (const key of ['binding', 'reusableBinding']) {
        const link = value[key];
        if (link !== null && (!link || !bounded(link.id) || !digest(link.version) || link.linkAssurance !== 'owner_reviewed' ||
            !bounded(link.evidenceRef, 120) || link.bookedAt !== null && !dated(link.bookedAt) ||
            link.generationStartedAt !== null && !dated(link.generationStartedAt))) fail();
      }
      if (value.result !== null && (!value.result || !bounded(value.result.status) ||
          !bounded(value.result.reason) || value.result.fetchedAt !== null && !dated(value.result.fetchedAt))) fail();
      if (value.result) {
        for (const key of ['reportedStage', 'interpretation']) if (value.result[key] !== null && !bounded(value.result[key], 240)) fail();
        for (const key of ['finishedAt', 'eventAt']) if (value.result[key] != null && !dated(value.result[key])) fail();
      }
      requestId = value.requestId; return structuredClone(value);
    }
    function checkbox(parent, name, text) {
      const label = el(parent, 'label'), check = el(label, 'input');
      check.type = 'checkbox'; check.name = name; label.append(document.createTextNode(' ' + text)); return check;
    }
    function details(value) {
      el(root, 'p', 'This reviews one owner-linked, single-parcel shipment. Automatic work remains paused. AI spending is £0.');
      const list = el(root, 'dl');
      for (const [label, text] of [
        ['Saved order', value.target.externalId], ['Order source', value.target.provider],
        ['Source account', value.target.account], ['Parcel2Go order line', value.target.orderLineId],
        ['Parcel number', value.target.parcelNumberMasked], ['Review expires', value.expiresAt]
      ]) { el(list, 'dt', label); el(list, 'dd', String(text)); }
      el(root, 'p', 'The order link is reviewed by the owner. A tracking response does not independently prove that link or account ownership.');
      if (value.binding) {
        el(root, 'p', 'Reviewed booking reference: ' + value.binding.evidenceRef);
        el(root, 'p', 'Booking time: ' + (value.binding.bookedAt ?? 'Unknown') +
          '. Current shipment generation starts: ' + (value.binding.generationStartedAt ?? 'Unknown') + '.');
      }
    }
    function render(value) {
      lastReview = value; root.replaceChildren(); el(root, 'h1', 'Parcel2Go tracking review'); details(value);
      if (!alive()) { expire(); return; }
      if (value.status === 'input_required' && value.canPrepare) {
        if (attempted('prepare')) { status('Preparation was attempted. Reconcile saved status; do not submit it again.'); return; }
        const form = el(root, 'form'); form.autocomplete = 'off';
        const reuse = value.reusableBinding ? checkbox(form, 'reuse', 'Reuse the exact existing reviewed shipment link shown below.') : null;
        if (reuse) el(form, 'p', 'Existing booking reference: ' + value.reusableBinding.evidenceRef);
        const fields = {};
        for (const [name, label, max] of [
          ['evidenceRef', 'Reference for the booking confirmation you reviewed', 120],
          ['bookedAt', 'Booking time with timezone, if known (for example 2026-12-15T11:42:00Z)', 40],
          ['generationStartedAt', 'Start of this shipment generation with timezone, if known', 40]
        ]) {
          const wrap = el(form, 'label', label + ' '), input = el(wrap, 'input');
          input.type = 'text'; input.name = name; input.maxLength = max; fields[name] = input;
        }
        el(form, 'p', 'Leave unknown dates blank. A missing timezone or shipment-generation date limits what the evidence can establish.');
        const check = checkbox(form, 'ownerReviewed', 'I reviewed the booking confirmation, selected P2G account and parcel number, and confirm this order has exactly one parcel.');
        const prepare = el(form, 'button', 'Prepare tracking review'); prepare.type = 'submit'; prepare.disabled = true;
        const ready = () => alive() && !busy && check.checked && (reuse?.checked ||
          /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(fields.evidenceRef.value.trim()) &&
          ['bookedAt', 'generationStartedAt'].every(key => !fields[key].value.trim() || dated(fields[key].value.trim())));
        form.oninput = form.onchange = () => {
          for (const input of Object.values(fields)) input.disabled = Boolean(reuse?.checked);
          prepare.disabled = !ready();
        };
        form.onsubmit = event => {
          event.preventDefault(); if (!ready()) return;
          const link = reuse?.checked ? value.reusableBinding : null;
          submit('prepare', { declaration: {
            targetHash: value.target.targetHash, parcelCount: 1,
            bookedAt: link ? link.bookedAt : fields.bookedAt.value.trim() || null,
            generationStartedAt: link ? link.generationStartedAt : fields.generationStartedAt.value.trim() || null,
            evidenceRef: link ? link.evidenceRef : fields.evidenceRef.value.trim(),
            acknowledgedOwnerReviewed: true, reuseBindingId: link?.id ?? null, reuseBindingVersion: link?.version ?? null
          } }, value);
        };
        status('Preparation saves the reviewed link and approval request in Runvara. It makes no carrier request.');
      } else if (value.status === 'pending' && value.canApprove && !attempted('approve')) {
        const check = checkbox(root, 'reviewed', 'I approve one tracking read for these exact saved details.');
        const approve = el(root, 'button', 'Approve exact tracking review'); approve.disabled = true;
        check.onchange = () => { approve.disabled = !alive() || Boolean(busy) || !check.checked; };
        approve.onclick = () => { if (check.checked) submit('approve', { approvalId: value.approvalId,
          confirmation: { revision: value.revision, operationHash: value.operationHash, confirmed: true } }, value); };
        status('Approval saves your decision. A separate confirmation is required to contact Parcel2Go.');
      } else if (value.status === 'approved' && value.canExecute && !attempted('execute')) {
        const check = checkbox(root, 'readConfirmed', 'Read this linked parcel once from Parcel2Go and retain the validated tracking evidence.');
        const execute = el(root, 'button', 'Read tracking once'); execute.disabled = true;
        check.onchange = () => { execute.disabled = !alive() || Boolean(busy) || !check.checked; };
        execute.onclick = () => { if (check.checked) submit('execute', { approvalId: value.approvalId,
          confirmation: { operationHash: value.operationHash, confirmed: true } }, value); };
        status('Approved. No tracking request has been made by this page.');
      } else {
        if (value.result) {
          el(root, 'h2', 'Saved tracking result');
          for (const [label, text] of [['Outcome', value.result.status], ['Reason', value.result.reason],
            ['Carrier stage', value.result.reportedStage], ['Interpretation', value.result.interpretation],
            ['Carrier event at', value.result.eventAt], ['Checked at', value.result.fetchedAt]]) if (text !== null && text !== undefined) el(root, 'p', label + ': ' + String(text));
        }
        status(['reserved', 'indeterminate'].includes(value.status) || attempted('execute') && value.status === 'approved'
          ? 'A tracking attempt is recorded or unconfirmed. Reconcile saved status; do not repeat it.'
          : 'Saved review status: ' + value.status + '. No request will be repeated.');
      }
      if (value.canRevoke && !attempted('revoke')) {
        const stop = el(root, 'button', 'Stop this permission'); stop.dataset.stop = 'true';
        stop.onclick = () => submit('revoke', { approvalId: value.approvalId,
          confirmation: { operationHash: value.operationHash, confirmed: true } }, value);
      }
      const refresh = el(root, 'button', 'Reconcile saved status'); refresh.onclick = () => refreshSaved();
    }
    async function submit(action, fields, previous) {
      if (!alive() || busy && action !== 'revoke' || attempted(action)) return;
      if (action === 'revoke') { epoch++; abortAll(); }
      const gen = epoch, began = performance.now(); busy = action; disable(action === 'execute');
      status(action === 'execute' ? 'Reading tracking once. You can stop this permission while the request is in progress.' : 'Saving your decision…');
      try {
        await session(gen); if (gen !== epoch || !alive()) return;
        mark(action);
        const value = validate(await request(PATH, { action, requestId, ...fields }, gen));
        if (gen !== epoch || !alive()) return;
        if (action !== 'prepare' && (value.approvalId !== previous.approvalId || value.operationHash !== previous.operationHash)) fail();
        if (action === 'prepare' && value.status !== 'pending' || action === 'approve' && value.status !== 'approved') fail();
        bound(value.remainingMs, began); busy = ''; render(value);
      } catch (error) {
        if (gen !== epoch || closed) return;
        unavailable(action === 'revoke' && error?.localStopped === true && error?.durableStopped === false
          ? 'Local stop confirmed. Durable closure is unconfirmed. Reopen the protected page to reconcile saved status; do not retry the read.'
          : 'Outcome unconfirmed or owner session changed. Reopen the protected page to reconcile saved status; do not retry the action.');
      }
    }
    async function refreshSaved() {
      if (closed || busy) return;
      const gen = ++epoch, began = performance.now(); abortAll(); busy = 'status';
      root.replaceChildren(); status('Checking saved owner review…');
      try {
        await session(gen);
        const value = validate(await request(PATH, undefined, gen));
        if (gen !== epoch || !alive()) return;
        bound(value.remainingMs, began); busy = ''; render(value);
      } catch { if (gen === epoch && !closed) unavailable('Review unavailable or owner session changed. Reopen the protected page to reconcile.'); }
    }
    function onFocus() { if (lastReview && !busy) refreshSaved(); }
    async function mount(target) {
      clear(); root = target; closed = false; deadline = Infinity;
      window.addEventListener('pagehide', clear, { once: true }); window.addEventListener('focus', onFocus);
      try {
        storage = options.storage ?? window.sessionStorage; storage.getItem('p2g-tracking-storage-check');
        await refreshSaved();
      } catch { unavailable('Tracking review unavailable. No tracking request has been made.'); }
    }
    return Object.freeze({ mount, clear });
  } });
  const target = document.querySelector('[data-p2g-owner-tracking]');
  if (target && location.pathname === PAGE && !location.search && !location.hash) {
    try { window.RunvaraTrackingUI.create({ mode: 'protected-owner-tracking-ui/v1' }).mount(target); }
    catch { target.textContent = 'Tracking review unavailable.'; }
  }
})();
