import {execFileSync} from 'node:child_process';
import {realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

export const candidateRoot = realpathSync(fileURLToPath(new URL('../../../', import.meta.url)));

export function cleanCandidateCommit() {
  function git(...args) {
    return execFileSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], {
      cwd: candidateRoot, encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'],
      env: {PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_NO_REPLACE_OBJECTS: '1', GIT_TERMINAL_PROMPT: '0'}
    });
  }
  const head = git('rev-parse', '--verify', 'HEAD^{commit}').trim();
  if (!/^[a-f0-9]{40}$/.test(head) || realpathSync(git('rev-parse', '--show-toplevel').trim()) !== candidateRoot ||
      git('ls-files', '-v', '-z').split('\0').some(entry => /^[a-zS] /.test(entry)) ||
      git('status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none') ||
      git('rev-parse', '--verify', 'HEAD^{commit}').trim() !== head) {
    throw new Error('Candidate verification requires the expected clean checkout.');
  }
  return head;
}
