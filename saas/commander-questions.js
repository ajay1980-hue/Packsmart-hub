(() => {
  'use strict';
  // No business data is passed here. Only the question typed in this panel
  // can enter a fresh device session. Never use an automatic remote fallback.
  const instructions = 'Answer the general question directly in plain English within 120 words. Explain the key reason or give one useful example. Say what you cannot verify or ask one clarifying question if needed. You have no business records, current sources or tools. Never invent sources, approvals or actions.';
  const needsSources = /\b(?:today|tonight|tomorrow|yesterday|right now|this (?:week|month|year)|current(?:ly)?|latest|live|news|weather|exchange rate|stock price|who (?:is|won) (?:the )?(?:president|prime minister)|medical|diagnos\w*|dosage|legal advice|investment advice)\b/i;
  const privateRequest = /\b(?:my|our|we|us)\b.*\b(?:orders?|customers?|stock|inventory|profit|revenue|sales|margin|spend|suppliers?|approvals?|payments?|invoices?|refunds?|shipments?|business|account|password)\b|\border\s*#?\s*\d+|\b(?:api key|password|access token|secret key)\b|\S+@\S+\.\S+/i;
  const actionRequest = /(?:^|\b(?:and|then|please|can you|could you|will you)\s+|[;.!?,]\s*)(?:buy|pay|spend|place an? order|send|delete|approve|refund|publish|deploy|change prices?)\b/i;
  const sensitive = /\b(?:api[_ -]?key|(?:access|refresh|auth|session)[_ -]?token|client[_ -]?secret|bearer\s+\S+|sk-[a-z0-9_-]{12,}|(?:customer|invoice|tracking|shipment|account|order|booking)\s*(?:(?:id|no\.?|number|ref(?:erence)?)\s*)?[:#=-]?\s*(?=[a-z0-9-]*\d)[a-z0-9-]{3,}|[a-z]{2}\d{9}gb)\b|#\d{3,}|\b(?:\d[ \-().]*){10,}\b|https?:\/\/\S+[?#]\S+/i;

  function mountLocal(panel, allowed) {
    return attach(panel, allowed, null);
  }

  function mount(panel, allowed, { request, questionScope } = {}) {
    return attach(panel, allowed, { request, questionScope });
  }

  function attach(panel, allowed, options) {
    // The restricted owner overview has no request helper or handoff controls.
    const localOnly = options === null;
    const unavailable = localOnly
      ? 'On-device AI is unavailable. You can still calculate amounts and convert units here.'
      : 'On-device AI is unavailable. Your prompt is ready to review.';
    const { request, questionScope } = options || {};
    const input = panel.querySelector(localOnly ? 'textarea' : '#general-question');
    const button = panel.querySelector('[data-ask]');
    const answer = panel.querySelector('output');
    const handoff = localOnly ? null : panel.querySelector('[data-handoff]');
    // An older cached page must never break login or the business console.
    if (!input || !button || !answer || typeof allowed !== 'function') return null;
    const preview = handoff?.querySelector('#question-copy');
    const share = handoff?.querySelector('[data-share]');
    const copy = handoff?.querySelector('[data-copy]');
    const feedback = handoff?.querySelector('[data-feedback]');
    const instructionsForDevice = handoff?.querySelector('[data-instructions]');
    const openChat = handoff?.querySelector('a');
    if (!localOnly && (!preview || !share || !copy || !feedback || !instructionsForDevice || !openChat)) return null;
    const cloud = localOnly ? null : panel.querySelector('[data-cloud]');
    const askCloud = cloud?.querySelector('[data-ask-cloud]');
    let active, reviewed, offered;
    const available = () => panel.open && !panel.hidden && allowed();

    function busy(value) {
      button.disabled = value;
      if (handoff) share.disabled = copy.disabled = value;
      if (askCloud) askCloud.disabled = value;
    }

    function clear() {
      active?.abort();
      active = null;
      answer.textContent = '';
      if (handoff) {
        handoff.hidden = true;
        preview.value = feedback.textContent = instructionsForDevice.textContent = '';
        share.hidden = true;
      }
      if (cloud) cloud.hidden = true;
      offered = null;
      reviewed = null;
      busy(false);
      panel.setAttribute('aria-busy', 'false');
    }
    function reset() {
      clear();
      input.value = '';
      panel.open = false;
    }
    function fallback(message, question, verify) {
      answer.textContent = message;
      if (localOnly) return;
      const text = (verify
        ? 'Check current primary sources, give dates and links, and flag uncertainty. '
        : 'Answer briefly with one example if helpful. Flag uncertainty. ') + question;
      reviewed = { question, text };
      preview.value = text;
      // Feature detection never opens a chooser or writes to the clipboard.
      try {
        share.hidden = !window.isSecureContext || typeof navigator.share !== 'function' ||
          (typeof navigator.canShare === 'function' && !navigator.canShare({ text }));
      } catch { share.hidden = true; }
      instructionsForDevice.textContent = share.hidden
        ? 'Copy the prompt, open ChatGPT and paste it into your chat.'
        : 'Tap Share prompt and choose ChatGPT if listed. Otherwise copy the prompt and paste it into ChatGPT.';
      handoff.hidden = false;
      if (!verify) offerCloud(question);
    }

    function offerCloud(question) {
      if (!askCloud || !available() || !window.isSecureContext || !crypto.subtle || !crypto.randomUUID ||
          typeof request !== 'function' || !window.RunvaraAllowQuestion?.(question)) return;
      const scope = questionScope?.();
      if (!scope) return;
      offered = { question, scope };
      askCloud.textContent = 'Ask Runvara';
      cloud.hidden = false;
    }

    // A timed-out POST can still incur a charge. Remember only a digest and
    // the job reference for this session. A second click may only read status.
    async function sendCloud() {
      if (active || askCloud.disabled || !offered || cloud.hidden) return;
      const draft = offered, { question, scope } = draft;
      const current = () => offered === draft && available() && !cloud.hidden &&
        input.value.trim() === question && scope === questionScope() && window.RunvaraAllowQuestion?.(question);
      if (!current()) return clear();
      const controller = new AbortController(), { signal } = controller;
      const isCurrent = () => active === controller && !signal.aborted && current();
      const deadline = setTimeout(() => controller.abort(), 30000);
      active = controller;
      busy(true);
      panel.setAttribute('aria-busy', 'true');
      answer.textContent = 'Checking your question…';
      let jobId, submitted = false;
      try {
        const bytes = new TextEncoder().encode(question);
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).join('.');
        if (!isCurrent()) return;
        if (scope.has(digest)) {
          submitted = true;
          jobId = scope.get(digest);
          if (!jobId) return;
        } else {
          const requestId = crypto.randomUUID();
          scope.set(digest, null);
          submitted = true;
          answer.textContent = 'Sending your question to Runvara…';
          const job = await request('/api/agents/questions', {
            method: 'POST', body: JSON.stringify({ question, requestId }), signal, isCurrent
          });
          if (!['queued', 'running', 'answered', 'unavailable'].includes(job?.status) || typeof job.jobId !== 'string' ||
              !/^job_[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(job.jobId)) return;
          jobId = job.jobId;
          scope.set(digest, jobId);
        }
        if (!isCurrent()) return;
        answer.textContent = 'Waiting for the answer…';
        for (let attempt = 0; attempt < 12 && isCurrent(); attempt++) {
          if (attempt) await new Promise(resolve => {
            const timer = setTimeout(done, 2000);
            function done() { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); }
            signal.addEventListener('abort', done, { once: true });
          });
          if (!isCurrent()) return;
          const result = await request('/api/agents/questions/' + jobId, { method: 'GET', signal, isCurrent });
          if (!isCurrent() || result?.jobId !== jobId) return;
          if (result.status === 'answered' && typeof result.answer === 'string' &&
              result.answer.trim() && result.answer.length <= 2500) {
            clear();
            answer.textContent = 'Runvara · OpenAI · Unverified answer\n' + result.answer.trim();
            return;
          }
          if (result.status === 'unavailable') {
            clear();
            answer.textContent = 'Runvara couldn’t provide an answer. No retry was sent.';
            return;
          }
          if (!['queued', 'running'].includes(result.status)) return;
        }
      } catch {
        // Never copy provider errors to the page or resubmit after a lost reply.
      } finally {
        clearTimeout(deadline);
        if (active === controller) {
          if (!current()) clear();
          else {
            active = null;
            busy(false);
            panel.setAttribute('aria-busy', 'false');
            cloud.hidden = !jobId;
            askCloud.textContent = 'Check answer';
            answer.textContent = jobId ? 'Answer pending. Check again without sending another question.'
              : submitted ? 'Submission unconfirmed. It may use credit. No retry was sent.' : 'Couldn’t prepare this question. Nothing was sent.';
          }
        }
      }
    }

    function matches(draft) {
      return draft && reviewed === draft && available() && !handoff.hidden &&
        input.value.trim() === draft.question && preview.value === draft.text;
    }

    // Invoke native APIs on the user's tap only. Never include an app URL,
    // tenant data or earlier messages. A cancelled share must not trigger copy.
    async function transfer(useShare) {
      const draft = reviewed;
      if (!matches(draft)) return clear();
      if (copy.disabled || (useShare && share.hidden)) return;
      feedback.textContent = '';
      busy(true);
      let message;
      try {
        if (useShare) {
          await navigator.share({ text: draft.text });
          message = 'Check the selected app to continue.';
        } else {
          if (!window.isSecureContext || typeof navigator.clipboard?.writeText !== 'function') throw new Error();
          await navigator.clipboard.writeText(draft.text);
          message = 'Copied. Open ChatGPT and paste the prompt into your chat.';
        }
      } catch (error) {
        if (useShare) {
          message = error?.name === 'AbortError'
            ? 'Sharing cancelled or no apps available. Your prompt is still here.'
            : 'Sharing is unavailable here. Try Copy prompt.';
        } else if (matches(draft)) {
          preview.focus();
          preview.select();
          message = 'Use your device’s Copy command on the selected text, then paste it into ChatGPT.';
        }
      } finally {
        if (reviewed === draft) {
          if (matches(draft)) {
            busy(false);
            feedback.textContent = message;
          } else clear();
        }
      }
    }
    async function ask() {
      if (active || button.disabled || !available()) return;
      clear();
      const question = input.value.trim();
      if (!question || question.length > 1000) {
        answer.textContent = 'Enter a question of up to 1,000 characters.';
        return;
      }
      if (typeof window.RunvaraCalculate !== 'function') {
        answer.textContent = 'The calculator has not loaded. Please refresh the page.';
        return;
      }
      const calculation = window.RunvaraCalculate(question);
      if (calculation) {
        answer.textContent = 'Calculated on this device · ' + calculation;
        return;
      }
      const normalized = question.normalize('NFKC').replace(/[\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, '').replace(/\s+/g, ' ');
      if (actionRequest.test(normalized)) {
        answer.textContent = localOnly ? 'No action was taken. This panel only answers general questions.'
          : 'No action was taken. Use the business command box for requests that need review.';
        return;
      }
      if (privateRequest.test(normalized) || sensitive.test(normalized)) {
        answer.textContent = localOnly ? 'Leave out private details. This panel can’t read workspace records.'
          : 'Keep private details out of general questions. Use the business command box for workspace records.';
        return;
      }
      if (needsSources.test(normalized)) {
        fallback(localOnly ? 'This needs a reliable source. On-device AI can’t check live information.'
          : 'This needs a reliable source. No live search has run.', question, true);
        return;
      }
      if (localOnly && (typeof window.RunvaraAllowQuestion !== 'function' || window.RunvaraAllowQuestion(question) !== true)) {
        answer.textContent = 'Ask a general question without private details. This panel can’t read workspace records, take actions or check live information.';
        return;
      }
      const model = window.LanguageModel;
      if (!window.isSecureContext || typeof model?.availability !== 'function' || typeof model.create !== 'function') {
        fallback(unavailable, question, false);
        return;
      }
      const controller = new AbortController();
      active = controller;
      const signal = controller.signal;
      const current = () => active === controller && available() && input.value.trim() === question;
      const options = { expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] };
      let session;
      button.disabled = true;
      panel.setAttribute('aria-busy', 'true');
      answer.textContent = 'Checking the model on this device…';
      const timer = setTimeout(() => {
        if (active !== controller) return;
        const show = current();
        clear();
        if (show) fallback('The device took too long. No retry was made.', question, false);
      }, 20000);
      signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
      try {
        const status = await model.availability(options);
        if (!current()) return;
        if (status !== 'available') return fallback(unavailable, question, false);
        session = await model.create({ ...options, signal, initialPrompts: [{ role: 'system', content: instructions }] });
        if (!current()) return;
        answer.textContent = 'Answering on this device…';
        const reply = await session.prompt(question, { signal });
        if (!current()) return;
        if (typeof reply !== 'string' || !reply.trim() || reply.length > 2500) {
          fallback('The model did not return a usable short answer.', question, false);
          return;
        }
        answer.textContent = 'Device AI · Unverified answer\n' + reply.trim();
        offerCloud(question);
      } catch {
        if (current()) fallback(unavailable, question, false);
      } finally {
        clearTimeout(timer);
        try { session?.destroy(); } catch { /* The abort may have already closed it. */ }
        if (active === controller && localOnly && !current()) reset();
        if (active === controller) {
          active = null;
          button.disabled = false;
          panel.setAttribute('aria-busy', 'false');
        }
      }
    }
    if (localOnly) button.addEventListener('click', event => event.preventDefault());
    button.addEventListener('click', ask);
    askCloud?.addEventListener('click', sendCloud);
    panel.addEventListener('toggle', () => { if (!panel.open) reset(); });
    input.addEventListener('input', clear);
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(); }
    });
    preview?.addEventListener('focus', () => preview.select());
    share?.addEventListener('click', () => transfer(true));
    copy?.addEventListener('click', () => transfer(false));
    openChat?.addEventListener('click', event => {
      if (!matches(reviewed)) { event.preventDefault(); clear(); }
    });
    window.addEventListener('pagehide', reset);
    return { reset };
  }
  window.RunvaraQuestions = Object.freeze({ mount, mountLocal });
})();
