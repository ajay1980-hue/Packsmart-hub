import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import ui from '../../dispatch-memory-ui.js';

const release='a'.repeat(40);
function render(t,patch={}){
  const dom=new JSDOM('<main id="memory"></main>');t.after(()=>dom.window.close());
  const target=dom.window.document.getElementById('memory');
  const proposal={id:'proposal-one',version:'version-one',subject:'Evidence review',domain:'payment',reason:'Payment source needs checking.',requirements:[],
    status:'reviewed',canReview:false,createdAt:Date.UTC(2026,11,7,18),reviewedAt:null,audit:{actorUserId:'sample-owner'},...patch};
  const feed={schema:'business-memory-display/v1',mode:'local_synthetic',coverage:'recorded_evidence_only',actions:[],completed:[],history:[],
    ownerControls:{schema:'business-memory-owner-controls/v1',rules:[]},
    reconciliation:{schema:'business-memory-reconciliation/v1',candidates:[],items:[proposal],truncated:false}};
  ui.renderMemory(target,feed,dom.window.document);
  return {target,line:target.querySelector('[data-memory-staging-qualification]')};
}

test('qualified staging line requires exact synthetic qualification and full valid release',t=>{
  const {target,line}=render(t,{status:'resolving',resolutionQualification:'synthetic_protected_staging',resolutionReleaseCommit:release});
  assert.match(line.textContent,/Recorded: Protected-staging metadata qualified/);assert.match(line.textContent,/release aaaaaaaaaaaa/);
  assert.match(line.textContent,/synthetic, read-only evidence; not production authority/);
  assert.equal(line.querySelectorAll('button,input,select,a').length,0);assert.equal(target.querySelectorAll('button,input,select').length,0);
});
test('absent metadata remains unverified for reviewed and resolving proposals',t=>{
  for(const status of ['reviewed','resolving','resolved','proposed','superseded']){
    const {line}=render(t,{status});assert.match(line.textContent,/Protected-staging qualification: unverified/);
    assert.doesNotMatch(line.textContent,/metadata qualified|passed|ready/i);
  }
});
test('partial, unknown and malformed qualification fields cannot claim passed status',t=>{
  for(const patch of [
    {resolutionQualification:'synthetic_protected_staging'},
    {resolutionReleaseCommit:release},
    {resolutionQualification:'production',resolutionReleaseCommit:release},
    {resolutionQualification:'synthetic_protected_staging',resolutionReleaseCommit:'a'.repeat(12)},
    {resolutionQualification:'synthetic_protected_staging',resolutionReleaseCommit:'<img src=x onerror=alert(1)>'},
    {resolutionQualification:'synthetic_protected_staging',resolutionReleaseCommit:{value:release}}
  ]){
    const {target,line}=render(t,patch);assert.match(line.textContent,/qualification: unverified/);assert.equal(target.querySelector('img'),null);
    assert.doesNotMatch(line.textContent,/metadata qualified|onerror|production.*passed/i);
  }
});
test('legacy resolutions are explicitly local-only and cannot use an incidental release to imply staging qualification',t=>{
  const {line}=render(t,{status:'resolved',resolutionQualification:'legacy_local_synthetic',resolutionReleaseCommit:release});
  assert.match(line.textContent,/unverified · legacy local-only synthetic resolution/);assert.doesNotMatch(line.textContent,/release aaaa|metadata qualified/);
});
test('informational staging line does not expose private verifier or provider identifiers',t=>{
  const {target,line}=render(t,{resolutionQualification:'synthetic_protected_staging',resolutionReleaseCommit:release,
    verifierRef:'private-verifier',providerObjectId:'private-provider-object',serviceId:'private-service',account:'private-account',
    resolutionQualificationDigest:'private-digest',credentials:'private-secret',qualificationDetails:{raw:'private-payload'}});
  assert.match(line.textContent,/metadata qualified/);assert.doesNotMatch(target.textContent,/private-/);
  assert.equal(target.querySelectorAll('button,input,select,a').length,0);
});
