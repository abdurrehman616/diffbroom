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
