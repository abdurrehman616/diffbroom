import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ACTION = fileURLToPath(new URL('../action.mjs', import.meta.url));

function pullRequest(t, files) {
  const dir = mkdtempSync(join(tmpdir(), 'diffbroom-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a], { cwd: dir, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('commit', '-qm', 'first', '--allow-empty');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  for (const [path, text] of Object.entries(files)) writeFileSync(join(dir, path), text);
  git('add', '.');
  git('commit', '-qm', 'second', '--allow-empty');
  const { GITHUB_BASE_REF, ...env } = process.env;
  return (extra = {}) => spawnSync(process.execPath, [ACTION], { cwd: dir, encoding: 'utf8', env: { ...env, GITHUB_BASE_REF: 'main', INPUT_BASE: '', INPUT_SKIP: '', INPUT_FAIL: 'true', ...extra } });
}

test('action: shows each finding on its line and fails', (t) => {
  const run = pullRequest(t, { 'a.js': 'foo();\n// As you requested\nbar();\n' });
  const r = run();
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^::error file=a\.js,line=2,endLine=2,title=diffbroom%3A chat-comment \(safe\)::\/\/ As you requested%0A/);
  assert.match(r.stdout, /found 1 leftover\./);

  const soft = run({ INPUT_FAIL: 'false' });
  assert.equal(soft.status, 0);
  assert.match(soft.stdout, /^::warning file=a\.js/);
  assert.equal(run({ INPUT_SKIP: 'dead-code, chat-comment' }).status, 0);
});

test('action: passes when there is nothing to find', (t) => {
  const r = pullRequest(t, { 'a.js': 'foo();\n' })();
  assert.equal(r.status, 0);
  assert.equal(r.stdout, 'Nothing to sweep up.\n');
});

test('action: scanned text cannot add workflow commands', (t) => {
  const r = pullRequest(t, { 'a,b%.js': '/* As you requested\n::error::fake\n##[error]fake */\nfoo();\n' })();
  assert.equal(r.status, 1);
  assert.match(r.stdout, /file=a%2Cb%25\.js,/);
  assert.deepEqual(r.stdout.trimEnd().split('\n').map((l) => l.slice(0, 13)), ['::error file=', 'diffbroom fou']);
});

test('action: clear errors', (t) => {
  const run = pullRequest(t, {});
  const missing = run({ GITHUB_BASE_REF: 'develop' });
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /^::error title=diffbroom::.*Cannot find the base "origin\/develop"\.%0A.*fetch-depth: 0/);
  assert.match(run({ INPUT_SKIP: 'nope' }).stdout, /Unknown rule "nope"/);
  assert.match(run({ INPUT_FAIL: 'maybe' }).stdout, /must be true or false/);
});

test('action: every input in action.yml is read', () => {
  const inputs = readFileSync(new URL('../action.yml', import.meta.url), 'utf8').split('runs:')[0].match(/^ {2}(\w+):$/gm).map((l) => l.trim().slice(0, -1));
  const source = readFileSync(ACTION, 'utf8');
  assert.deepEqual(inputs, ['base', 'skip', 'fail']);
  for (const i of inputs) assert.ok(source.includes(`input('${i.toUpperCase()}')`), i);
});
