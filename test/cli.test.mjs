import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../skills/diffbroom/scripts/diffbroom.mjs', import.meta.url));

function repo(t) {
  const dir = mkdtempSync(join(tmpdir(), 'diffbroom-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a], { cwd: dir, stdio: 'pipe', encoding: 'utf8' });
  const write = (p, s) => { mkdirSync(join(dir, p, '..'), { recursive: true }); writeFileSync(join(dir, p), s); };
  const read = (p) => readFileSync(join(dir, p), 'utf8');
  const run = (...a) => spawnSync(process.execPath, [CLI, ...a], { cwd: dir, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  write('app.js', '// now uses the old thing\nfoo();\n');
  git('add', '.');
  git('commit', '-qm', 'first');
  git('switch', '-qc', 'feature');
  return { dir, git, write, read, run };
}

test('preview changes nothing; fix touches only added lines; undo restores', (t) => {
  const r = repo(t);
  const mine = '// now uses the old thing\nfoo();\n// As you requested\nbar();\n';
  r.write('app.js', mine);
  r.git('commit', '-qam', 'second');
  r.write('SUMMARY.md', 'notes\n');
  const preview = r.run();
  assert.equal(preview.status, 0);
  assert.match(preview.stdout, /1 safe, 1 to review/);
  assert.equal(r.read('app.js'), mine);
  assert.equal(r.run('--check').status, 1);

  assert.match(r.run('--fix').stdout, /Removed 1 finding/);
  assert.equal(r.read('app.js'), '// now uses the old thing\nfoo();\nbar();\n');
  assert.ok(existsSync(join(r.dir, 'SUMMARY.md')));
  r.run('--fix', '--all');
  assert.ok(!existsSync(join(r.dir, 'SUMMARY.md')));
  assert.equal(r.run('--check').status, 0);

  assert.equal(r.run('undo').status, 0);
  assert.equal(r.read('SUMMARY.md'), 'notes\n');
  assert.equal(r.run('undo').status, 0);
  assert.equal(r.read('app.js'), mine);
  assert.equal(r.run('undo').status, 2);
});

test('undo refuses to overwrite newer work', (t) => {
  const r = repo(t);
  r.write('b.js', '// now uses x\nb();\n');
  r.run('--fix');
  r.write('b.js', 'newer();\n');
  const u = r.run('undo');
  assert.equal(u.status, 2);
  assert.match(u.stderr, /changed these files/);
  assert.equal(r.read('b.js'), 'newer();\n');
});

test('odd file names, sub-folders, renames and file modes', { skip: process.platform === 'win32' }, (t) => {
  const r = repo(t);
  const odd = 'sub dir/--fix "é" *$(touch pwned).js';
  r.write(odd, '// now uses x\nb();\n');
  chmodSync(join(r.dir, odd), 0o755);
  r.git('mv', 'app.js', 'renamed.js');
  const out = JSON.parse(r.run('--json').stdout);
  assert.deepEqual(out.findings.map((f) => f.file), [odd]);
  r.run('--fix', 'sub dir');
  assert.equal(r.read(odd), 'b();\n');
  assert.equal(statSync(join(r.dir, odd)).mode & 0o777, 0o755);
  assert.ok(!existsSync(join(r.dir, 'pwned')));
});

test('never follows links out of the repository', { skip: process.platform === 'win32' }, (t) => {
  const r = repo(t);
  const outside = mkdtempSync(join(tmpdir(), 'diffbroom-out-'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  writeFileSync(join(outside, 'x.js'), '// now uses x\n');
  symlinkSync(join(outside, 'x.js'), join(r.dir, 'link.js'));
  r.run('--fix', '--all');
  assert.equal(readFileSync(join(outside, 'x.js'), 'utf8'), '// now uses x\n');
});

test('does not print control characters from the code it scans', (t) => {
  const r = repo(t);
  r.write('b.js', '// now uses \x1b[2Jx\nb();\n');
  assert.ok(!r.run().stdout.includes('\x1b'));
});

test('clear errors', (t) => {
  const r = repo(t);
  for (const a of [['--nope'], ['--base', 'missing'], ['--base', '--output=x'], ['--all'], ['--skip', 'x'], ['missing.js'], ['..']]) {
    const x = r.run(...a);
    assert.equal(x.status, 2, a.join(' '));
    assert.doesNotMatch(x.stderr, /at .*\.mjs/);
  }
});

test('works before the first commit', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'diffbroom-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  writeFileSync(join(dir, 'a.js'), '// now uses x\na();\n');
  const x = spawnSync(process.execPath, [CLI], { cwd: dir, encoding: 'utf8' });
  assert.match(x.stdout, /1 safe/);
});

test('--check never runs undo, even for a file with that name', (t) => {
  const r = repo(t);
  r.write('app.js', 'foo();\n// As you requested\nbar();\n');
  r.run('--fix');
  r.write('undo', 'text\n');
  const check = r.run('--check', 'undo');
  assert.equal(check.status, 0, check.stderr);
  assert.equal(r.read('app.js'), 'foo();\nbar();\n');
});

test('checks only the files it is given', (t) => {
  const r = repo(t);
  r.write('src/a.js', '// As you requested\n');
  r.write('src/b.js', '// As you requested\n');
  const check = r.run('--check', '--json', 'src/a.js');
  assert.equal(check.status, 1, check.stderr);
  assert.deepEqual(JSON.parse(check.stdout).findings.map((f) => f.file), ['src/a.js']);
});
