import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate as turn } from 'node:timers/promises';
import { JSDOM, VirtualConsole } from 'jsdom';
import { maintenanceFixture, ownerState, SECRET } from './maintenance-login-fixture.mjs';
import { createSessionToken } from '../lib/security.mjs';

const id = 'packsmart-solutions';
async function fixture(t, change = () => {}) {
  const state = ownerState(id);
  const f = await maintenanceFixture({states:[state], env:{RUNVARA_QUIET_OWNER_WORKSPACE:'enabled/v1'}});
  const cookie = '__Host-packsmart_session=' + createSessionToken({workspaceId:id, userId:state.users[0].id,
    email:state.users[0].email, role:'owner', sessionVersion:1}, SECRET);
  const session = (await f.request('/api/auth/session', {cookie})).payload;
  const data = (await f.request('/api/bootstrap', {cookie})).payload;
  await f.close();
  assert.ok(f.calls.every(call => call.method === 'GET'));
  const now = Date.now();
  const brief = {schema:'owner-reasoning/v1', mode:'review_only', executionAllowed:false, externalWrites:false,
    coverage:'partial', asOf:now, headline:'Check recorded dispatches',
    checks:[{title:'Check recorded dispatches', observation:'Sample <img src=x>', reason:'No confirmed scan.',
      nextStep:'Verify carrier evidence.', route:'Operations', priority:'review'}],
    source:{retained:12, dispatchJobs:3, lastReadAt:new Date(now - 90000).toISOString()}};
  data.dashboard.reasoningBrief = brief;
  change({data, session, brief, now});

  const asset = name => readFile(new URL('../../'+name, import.meta.url),'utf8');
  const errors = [], calls = [], console = new VirtualConsole();
  console.on('jsdomError',error=>errors.push(error.message));
  const dom = new JSDOM(await asset('index.html'), {url:'https://app.example.test/',runScripts:'outside-only',
    pretendToBeVisual:true, virtualConsole:console});
  const {window} = dom, {document} = window;
  t.after(() => {window.close(); assert.deepEqual(errors,[]);});
  const panel = document.querySelector('#owner-business-review'), reload = document.querySelector('#refresh-all');
  Object.assign(window, {Headers, AbortController, TextEncoder, scrollTo:()=>{}});
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.Date.now = () => now;
  const originalTimeout = window.setTimeout.bind(window);
  let expire;
  window.setTimeout = (fn, ms, ...args) => {
    if (ms === 300000) expire = fn;
    return originalTimeout(fn, ms, ...args);
  };
  let read = async () => structuredClone(data);
  window.fetch = async (path,options) => {
    calls.push([options.method ?? 'GET',path]);
    assert.ok(['/api/auth/session','/api/bootstrap'].includes(path));
    return {ok:true,status:200,json:path === '/api/auth/session' ? async()=>session : read};
  };
  for (const file of ['presentation','commander-questions','connections-ui','control-ui','approval-request-ui',
    'dispatch-memory-ui','improvement-queue-ui','app']) window.eval(await asset(file+'.js'));
  await turn();
  assert.deepEqual(calls,[['GET','/api/auth/session'],['GET','/api/bootstrap']]);
  assert.equal(document.querySelector('#app-shell').classList.contains('hidden'),false,
    document.querySelector('#startup-error').textContent);
  return {document, window, panel, reload, brief, data, session, calls, expire, setRead:fn=>{read=fn;}};
}
function cleared(panel) {
  assert.equal(panel.hidden,true);
  assert.equal(panel.childElementCount,0);
}

test('quiet owner sees saved evidence next to Brain without enabling any rehearsal or new requests', async t => {
  const {panel,document,window,expire,calls} = await fixture(t);
  assert.equal(panel.previousElementSibling.id,'owner-brain');
  assert.equal(panel.hidden,false);
  assert.match(panel.textContent,/Business review.*Saved orders 12.*Dispatch jobs 3.*Last successful Shopify order read/);
  assert.match(panel.textContent,/No actions.*five minutes.*Some records.*Sample <img src=x>.*Verify carrier evidence/);
  assert.doesNotMatch(panel.textContent,/synthetic|rehearsal|@example|packsmart-solutions/i);
  assert.equal(panel.querySelector('a,button,input,textarea,form,script,img,select'),null);
  for (const id of ['pulse-owner-reasoning','pulse-business-memory','improvement-queue']) cleared(document.getElementById(id));
  assert.equal(window.localStorage.length + window.sessionStorage.length,0);
  expire();
  cleared(panel);
  assert.equal(calls.length,2);
});

test('a dashboard reload clears the old review before waiting, then admits only safe current projections', async t => {
  const {panel,window,reload,data,brief,calls,setRead} = await fixture(t);
  let resolve;
  setRead(()=>new Promise(done=>{resolve=done;}));
  reload.click();
  cleared(panel);
  await turn();
  brief.source.lastReadAt = null;
  resolve(structuredClone(data));
  await turn();
  assert.match(panel.textContent,/Last successful Shopify order read unverified/);
  for (const patch of [{asOf:brief.asOf-300000},{asOf:brief.asOf+1},{mode:'live'}, {source:{retained:-1}},
    {externalWrites:true},{executionAllowed:true},{checks:42}]) {
    const next=structuredClone(data);
    Object.assign(next.dashboard.reasoningBrief,patch);
    setRead(async()=>next);
    reload.click();
    await turn();
    cleared(panel);
  }
  delete brief.source;
  setRead(async()=>structuredClone(data));
  reload.click();
  await turn();
  assert.match(panel.textContent,/Saved workspace records/);
  assert.ok(calls.slice(2).every(([method,path])=>method==='GET' && path==='/api/bootstrap'));
  window.dispatchEvent(new window.Event('pagehide'));
  cleared(panel);
});

test('changed snapshot, user, session and tenant cannot retain a quiet review', async t => {
  const {panel,session,window,reload,data,setRead} = await fixture(t);
  for (const patch of [{automaticWorkPaused:false}, {csrf:'wrong'},
    {user:{...data.user,passwordChangeRequired:true}}]) {
    setRead(async()=>({...structuredClone(data),...patch}));
    reload.click();
    await turn();
    cleared(panel);
  }
  setRead(async()=>structuredClone(data));
  reload.click();
  await turn();
  assert.equal(panel.hidden,false);
  session.user.role='admin';
  window.dispatchEvent(new window.Event('focus'));
  cleared(panel);
  session.user.role='owner';
  setRead(async()=>({...structuredClone(data),user:{...data.user,id:'someone-else'}}));
  reload.click();
  await turn();
  cleared(panel);
  assert.equal(window.document.querySelector('#app-shell').classList.contains('hidden'),true);
  const foreign = await fixture(t,({session,data})=>{session.workspace.id=data.workspace.id='other';});
  cleared(foreign.panel);
});
