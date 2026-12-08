// Run from any directory with the candidate's existing Node and Playwright installation.
import {execFileSync, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const harness = fileURLToPath(new URL('../tests/business-memory-browser-check.mjs', import.meta.url));
const privateStagingTests = ['entry', 'store', 'session', 'signed-sources'].map(component =>
  fileURLToPath(new URL(`../tests/business-memory-private-staging-${component}.test.mjs`, import.meta.url)));

function git(...args) {
  return execFileSync('git', ['--no-optional-locks', ...args], {cwd: repo, encoding: 'utf8'});
}

function cleanCommit() {
  if (git('status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none')) {
    throw new Error('Candidate verification requires a clean checkout, including untracked files.');
  }
  return git('rev-parse', '--verify', 'HEAD^{commit}').trim();
}

function verify(label, args, commit) {
  const result = spawnSync(process.execPath, args, {
    cwd: repo,
    stdio: 'inherit',
    env: {...process.env, RUNVARA_EXPECTED_RELEASE_COMMIT: commit}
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
  verify('Private staging admission', ['--test', ...privateStagingTests], commit);
  verify('Signed-in rehearsal', [harness], commit);
  console.log(`PASS ${commit} — private staging admission, local Command Centre, two synthetic workspaces, fixture metadata.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
