import {detectReopens} from '../lib/improvement-detection.mjs';
import {buildEvidence} from '../lib/improvement-evidence.mjs';

export function dispatchFixture(workspaceId = 'sample-packsmart', count = 2) {
  const history = [];
  for (let i = 0; i < count; i++) {
    const closedAt = Date.UTC(2026,11,7,12) + i * 60000;
    history.push({status:'COMPLETED', at:new Date(closedAt).toISOString()},
      {status:'IN PROGRESS', at:new Date(closedAt + 1000).toISOString()});
  }
  return {workspace:{id:workspaceId}, workRecords:[{id:'dispatch-fixture-42',
    source:'dispatch', status:'IN PROGRESS', workspaceId, history}]};
}

export function evidenceFixture(workspaceId = 'sample-packsmart', count = 2) {
  const state = dispatchFixture(workspaceId, count);
  return buildEvidence(detectReopens(state,workspaceId)[0], workspaceId);
}
