// Runs diffbroom in GitHub Actions and shows each finding on its line.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('./skills/diffbroom/scripts/diffbroom.mjs', import.meta.url));

const input = (name) => (process.env[`INPUT_${name}`] ?? '').trim();

// File names and source text are untrusted. A raw line could be read as a
// workflow command, so they are only ever printed encoded, inside one of ours.
const data = (s) => String(s).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
const property = (s) => data(s).replaceAll(':', '%3A').replaceAll(',', '%2C');
const say = (line) => process.stdout.write(`${line}\n`);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

const HINT = {
  safe: 'Remove it with: npx diffbroom --fix',
  review: 'Check it, then delete it if it is a leftover.',
  manual: 'Fix this one by hand.',
};

function main() {
  const failInput = input('FAIL').toLowerCase() || 'true';
  if (!['true', 'false'].includes(failInput)) throw new Error('The "fail" input must be true or false.');
  const fail = failInput === 'true';

  const target = process.env.GITHUB_BASE_REF;
  const base = input('BASE') || (target ? `origin/${target}` : '');
  const args = ['--json'];
  if (base) args.push(`--base=${base}`);
  for (const rule of input('SKIP').split(/[\s,]+/).filter(Boolean)) args.push(`--skip=${rule}`);

  const run = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (run.error) throw run.error;
  if (run.status !== 0) {
    const hint = /Cannot find the base/.test(run.stderr) ? '\nSet "fetch-depth: 0" on actions/checkout, so that the base branch is there to compare with.' : '';
    throw new Error(run.stderr.trim() + hint);
  }

  const { findings } = JSON.parse(run.stdout);
  const level = fail ? 'error' : 'warning';
  for (const f of findings) {
    const what = f.rule === 'stray-file' ? 'This file looks like agent notes or a backup.' : f.text;
    say(`::${level} file=${property(f.file)},line=${f.line},endLine=${f.endLine},title=${property(`diffbroom: ${f.rule} (${f.level})`)}::${data(`${what}\n${HINT[f.level]}`)}`);
  }
  say(findings.length ? `diffbroom found ${plural(findings.length, 'leftover')}.` : 'Nothing to sweep up.');
  if (fail && findings.length) process.exitCode = 1;
}

try {
  main();
} catch (e) {
  say(`::error title=diffbroom::${data(e.message)}`);
  process.exitCode = 1;
}
