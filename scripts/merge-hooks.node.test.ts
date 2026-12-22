import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';

const hooks = resolve('.githooks');

/** A repo on `main` with an unmerged `feature` branch, and a settle script that records its arguments. */
function mergeRepo(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'merge-hooks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'repo');
  const scripts = join(root, 't3/tools/thread-lifecycle');
  mkdirSync(cwd);
  mkdirSync(scripts, { recursive: true });
  writeFileSync(
    join(scripts, 'settle-merged-threads.mjs'),
    "import { appendFileSync } from 'node:fs'; appendFileSync('hook-ran', process.argv.slice(2) + '\\n');",
  );
  const run = (hooksPath: string, args: string[]) =>
    execFileSync('git', ['-c', `core.hooksPath=${hooksPath}`, ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        T3CODE_HOME: join(root, 't3'),
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.com',
      },
    });
  const git = (...args: string[]) => run('/dev/null', args);
  const write = (content: string) => writeFileSync(join(cwd, 'file'), content);
  git('init', '-b', 'main');
  write('base');
  git('add', '.');
  git('commit', '-m', 'base');
  git('checkout', '-b', 'feature');
  write('feature');
  git('commit', '-am', 'feature');
  git('checkout', 'main');
  return {
    git,
    gitWithHooks: (...args: string[]) => run(hooks, args),
    write,
    settleRuns: () => readFileSync(join(cwd, 'hook-ran'), 'utf8'),
  };
}

test('a merge runs the settle script with the squash flag from Git', (t) => {
  const repo = mergeRepo(t);
  repo.gitWithHooks('merge', '--no-ff', 'feature', '-m', 'merge');
  assert.equal(repo.settleRuns(), '0\n');
});

test('a merge that ends after a conflict runs the settle script', (t) => {
  const repo = mergeRepo(t);
  repo.write('main');
  repo.git('commit', '-am', 'main');
  assert.throws(() => repo.git('merge', 'feature'));
  repo.write('resolved');
  // --no-verify skips lint-staged, which this repo does not have.
  repo.gitWithHooks('commit', '--no-verify', '-am', 'merge');
  assert.equal(repo.settleRuns(), '0\n');
});

test('the merge hook does nothing when the settle script is not installed', () => {
  const { status, stdout, stderr } = spawnSync(join(hooks, 'post-merge'), ['0'], {
    encoding: 'utf8',
    env: { ...process.env, T3CODE_HOME: '/missing' },
  });
  assert.deepEqual({ status, stdout, stderr }, { status: 0, stdout: '', stderr: '' });
});
