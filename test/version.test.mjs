import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const file = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const version = (path) => JSON.parse(readFileSync(file(path), 'utf8')).version;

test('the version is the same everywhere', () => {
  const cli = execFileSync(process.execPath, [file('skills/diffbroom/scripts/diffbroom.mjs'), '--version'], { encoding: 'utf8' }).trim();
  assert.equal(cli, version('package.json'));
  assert.equal(version('.claude-plugin/plugin.json'), version('package.json'));
});

test('the README examples use this version', () => {
  const readme = readFileSync(file('README.md'), 'utf8');
  const used = [...readme.matchAll(/(?:abdurrehman616\/diffbroom@|rev: )v([\d.]+)/g)].map((m) => m[1]);
  assert.deepEqual(used, [version('package.json'), version('package.json')]);
});
