import {isMemoryRehearsalStore} from './store.mjs';
import {localQueueOperations} from './improvement-transactions.mjs';

export function createImprovementQueue({store} = {}) {
  if (!isMemoryRehearsalStore(store)) throw Object.assign(new Error('IMPROVEMENT_LOCAL_ONLY'), {code:'IMPROVEMENT_LOCAL_ONLY',status:403});
  return localQueueOperations(store);
}
