#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { openRepo, UserError } from './git.mjs';
import { languageOf } from './lexer.mjs';
import { applyEdits, RULES, scanSource, SKIP_PATH, strayFile } from './rules.mjs';

const VERSION = '0.2.0';
const MAX_BYTES = 1024 * 1024;
const HELP = `diffbroom ${VERSION} - sweep up what AI coding agents leave in your branch

Usage
  diffbroom [paths...]     Preview. Changes nothing.
  diffbroom --fix          Remove the findings marked "safe"
  diffbroom --fix --all    Also remove the ones marked "review"
  diffbroom undo           Put back what the last --fix removed

Options
  --base <ref>    Compare with this branch or commit (default: your main branch)
  --skip <rule>   Turn a rule off. Can be repeated.
  --check         Exit with code 1 if anything is found (for CI)
  --json          Print the findings as JSON
  -h, --help      Show this help
  -v, --version   Show the version

Rules
${Object.entries(RULES).map(([k, v]) => `  ${k.padEnd(14)}${v}`).join('\n')}

Put "diffbroom-ignore" in a comment to keep that line and the next one.
`;

const colour = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, s) => (colour ? `\x1b[${code}m${s}\x1b[0m` : s);
const PAINT = { safe: 32, review: 33, manual: 36 };
// File names and source text are untrusted, so control characters, which could
// drive the terminal, are not printed.
const show = (s) => s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ');
const short = (s) => {
  const t = show(s.trim()).replace(/\s+/g, ' ');
  return t.length > 90 ? `${t.slice(0, 89)}…` : t;
};
const hash = (buf) => createHash('sha256').update(buf).digest('hex');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Resolves a path in the repository, refusing links and anything outside it. */
function safePath(root, path) {
  const full = resolve(root, path);
  if (!full.startsWith(root + sep)) return null;
  let dir = dirname(full);
  while (!existsSync(dir)) dir = dirname(dir);
  const realRoot = realpathSync(root);
  const realDir = realpathSync(dir);
  if (realDir !== resolve(realRoot, relative(root, dir))) return null;
  if (existsSync(full) && !lstatSync(full).isFile()) return null;
  return full;
}

function readSource(full) {
  if (lstatSync(full).size > MAX_BYTES) return null;
  const buf = readFileSync(full);
  const src = buf.toString('utf8');
  if (buf.includes(0) || !Buffer.from(src, 'utf8').equals(buf)) return null;
  if (/[^\n]{5000}/.test(src)) return null;
  return { buf, src };
}

function scan(repo, base, { paths, skip }) {
  const files = repo.changedFiles(base.sha);
  const names = files.map((f) => f.path);
  const wanted = (p) => !paths.length || paths.some((w) => w === '' || p === w || p.startsWith(`${w}/`));
  const findings = [];
  for (const file of files) {
    if (!wanted(file.path)) continue;
    const full = safePath(repo.root, file.path);
    if (!full || !existsSync(full)) continue;
    const stray = strayFile(file, names);
    if (stray) {
      if (!skip.has('stray-file')) findings.push(stray);
      continue;
    }
    if (!languageOf(file.path) || SKIP_PATH.test(file.path)) continue;
    const source = readSource(full);
    if (!source) continue;
    const { lines, removed } = repo.changes(base.sha, file);
    findings.push(...scanSource(source.src, { path: file.path, lines, removed }).filter((f) => !skip.has(f.rule)));
  }
  return findings;
}

const backupDir = (repo) => join(repo.gitDir, 'diffbroom');

function fix(repo, findings, all) {
  const chosen = findings.filter((f) => f.level === 'safe' || (all && f.level === 'review'));
  const byFile = Map.groupBy(chosen, (f) => f.file);
  const plan = [];
  const refused = [];
  for (const [path, list] of byFile) {
    const full = safePath(repo.root, path);
    const buf = full && readFileSync(full);
    const out = !full ? null : list[0].deleteFile ? '' : applyEdits(buf.toString('utf8'), path, list);
    if (out === null) {
      refused.push(path);
      continue;
    }
    plan.push({ path, full, before: buf, mode: lstatSync(full).mode & 0o777, after: list[0].deleteFile ? null : Buffer.from(out, 'utf8'), list });
  }
  if (plan.length) {
    // The backup is written first, so a crash part-way can still be undone.
    const dir = backupDir(repo);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const record = plan.map((p) => ({ path: p.path, mode: p.mode, before: p.before.toString('base64'), after: p.after && hash(p.after) }));
    writeFileSync(join(dir, `${String(Date.now()).padStart(15, '0')}.json`), JSON.stringify(record), { mode: 0o600, flag: 'wx' });
    for (const p of plan) {
      if (p.after) writeFileSync(p.full, p.after);
      else unlinkSync(p.full);
    }
  }
  return { fixed: plan.flatMap((p) => p.list), refused };
}

function undo(repo) {
  const dir = backupDir(repo);
  const last = existsSync(dir) && readdirSync(dir).filter((f) => /^\d+\.json$/.test(f)).sort().at(-1);
  if (!last) throw new UserError('Nothing to undo.');
  const record = JSON.parse(readFileSync(join(dir, last), 'utf8'));
  const todo = [];
  const changed = [];
  for (const r of record) {
    const full = safePath(repo.root, r.path);
    if (!full) throw new UserError(`Cannot restore ${show(r.path)}: it is now a link or outside the repository.`);
    const now = existsSync(full) ? hash(readFileSync(full)) : null;
    const before = Buffer.from(r.before, 'base64');
    if (now === hash(before)) continue;
    if (now !== r.after) changed.push(r.path);
    todo.push({ full, before, mode: r.mode });
  }
  if (changed.length) {
    throw new UserError(`Not undone, because you have changed these files since:\n${changed.map((p) => `  ${show(p)}`).join('\n')}\nThe originals are kept in ${join(dir, last)}`);
  }
  for (const t of todo) {
    mkdirSync(dirname(t.full), { recursive: true });
    writeFileSync(t.full, t.before);
    chmodSync(t.full, t.mode);
  }
  rmSync(join(dir, last));
  console.log(`Restored ${plural(todo.length, 'file')}.`);
}

function print(findings, base) {
  console.log(`Checked what you added since ${show(base.label)}.\n`);
  if (!findings.length) {
    console.log('Nothing to sweep up.');
    return;
  }
  for (const [file, list] of Map.groupBy(findings, (f) => f.file)) {
    console.log(paint(1, show(file)));
    for (const f of list) {
      console.log(`  ${String(f.line).padStart(5)}  ${paint(PAINT[f.level], f.level.padEnd(6))}  ${f.rule.padEnd(12)}  ${f.deleteFile ? 'delete this file?' : short(f.text)}`);
    }
    console.log('');
  }
}

function main() {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        base: { type: 'string' },
        skip: { type: 'string', multiple: true, default: [] },
        fix: { type: 'boolean' },
        all: { type: 'boolean' },
        check: { type: 'boolean' },
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (e) {
    throw new UserError(e.message);
  }
  const { values: o, positionals } = args;
  if (o.help) return process.stdout.write(HELP);
  if (o.version) return console.log(VERSION);
  if (o.all && !o.fix) throw new UserError('--all only works together with --fix.');
  for (const s of o.skip) if (!RULES[s]) throw new UserError(`Unknown rule "${s}". Rules: ${Object.keys(RULES).join(', ')}`);

  const repo = openRepo(process.cwd());
  // A pre-commit hook passes file names, and one of them may be "undo".
  if (positionals[0] === 'undo' && !o.check) {
    if (positionals.length > 1 || o.fix) throw new UserError('undo takes no other arguments.');
    return undo(repo);
  }
  // The native version also resolves short Windows names, such as RUNNER~1.
  const here = realpathSync.native(process.cwd());
  const top = realpathSync.native(repo.root);
  const paths = positionals.map((p) => {
    const rel = relative(top, resolve(here, p)).split(sep).join('/');
    if (rel === '..' || rel.startsWith('../')) throw new UserError(`"${p}" is outside this repository.`);
    if (!existsSync(resolve(here, p))) throw new UserError(`"${p}" does not exist.`);
    return rel;
  });

  const base = repo.resolveBase(o.base);
  const findings = scan(repo, base, { paths, skip: new Set(o.skip) });
  const result = o.fix ? fix(repo, findings, o.all) : { fixed: [], refused: [] };
  const left = findings.filter((f) => !result.fixed.includes(f));

  if (o.json) {
    const clean = (f) => ({ file: f.file, line: f.line, endLine: f.endLine, rule: f.rule, level: f.level, text: f.text });
    console.log(JSON.stringify({ base: base.label, fixed: result.fixed.map(clean), findings: left.map(clean), refused: result.refused }, null, 2));
  } else {
    print(o.fix ? left : findings, base);
    const count = (l) => left.filter((f) => f.level === l).length;
    for (const p of result.refused) console.log(`Left ${show(p)} alone: the edit could not be proven harmless.`);
    if (o.fix) {
      console.log(result.fixed.length
        ? `Removed ${plural(result.fixed.length, 'finding')}. To put everything back: diffbroom undo`
        : 'Nothing was removed.');
    } else if (findings.length) {
      console.log(`${plural(findings.length, 'finding')}: ${count('safe')} safe, ${count('review')} to review, ${count('manual')} to handle by hand.`);
      if (count('safe')) console.log('Remove the safe ones with: diffbroom --fix');
    }
  }
  if (o.check && left.length) process.exitCode = 1;
}

try {
  main();
} catch (e) {
  if (!(e instanceof UserError)) throw e;
  console.error(`diffbroom: ${show(e.message.replaceAll('\n', '\u2028')).replaceAll('\u2028', '\n')}`);
  process.exitCode = 2;
}
