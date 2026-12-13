// Run from any directory with the candidate's existing Node and Playwright installation.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {candidateRoot as repo, cleanCandidateCommit as cleanCommit} from './business-memory-candidate-commit.mjs';

const harness = fileURLToPath(new URL('../tests/business-memory-browser-check.mjs', import.meta.url));
const privateStagingTests = ['entry', 'store', 'session', 'signed-sources', 'descriptors', 'command'].map(component =>
  fileURLToPath(new URL(`../tests/business-memory-private-staging-${component}.test.mjs`, import.meta.url)));
const carrierAcceptance = fileURLToPath(new URL('../tests/business-memory-staging-carrier-acceptance.test.mjs', import.meta.url));

function verify(label, args, commit) {
  const result = spawnSync(process.execPath, args, {
    cwd: repo,
    stdio: 'inherit',
    env: {...process.env, RUNVARA_EXPECTED_RELEASE_COMMIT: commit, RUNVARA_COMMAND_TEST_CURRENT_CHECKOUT: '1'}
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${label} exited with ${result.signal ?? result.status}.`);
  if (cleanCommit() !== commit) throw new Error('Checkout changed during candidate verification.');
}

try {
  const commit = cleanCommit();
  const expected = process.env.RUNVARA_EXPECTED_RELEASE_COMMIT;
  if (expected !== undefined && expected !== commit) {
    throw new Error('Checkout differs from RUNVARA_EXPECTED_RELEASE_COMMIT.');
  }

  console.log(`Verifying private staging and signed-in business memory on local candidate ${commit}`);
  verify('Private staging and carrier handover', ['--test', ...privateStagingTests, carrierAcceptance], commit);
  verify('Signed-in rehearsal', [harness], commit);
  console.log(`PASS ${commit} — private staging admission, local Command Centre, two synthetic workspaces, fixture metadata.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
