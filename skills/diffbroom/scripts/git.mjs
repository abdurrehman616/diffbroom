import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

export class UserError extends Error {}

export function openRepo(cwd) {
  // No shell is involved, and paths are always taken literally, so odd file
  // names cannot be read as options, patterns or commands.
  const git = (args, { cwd: dir = root ?? cwd, ok = false } = {}) => {
    try {
      return execFileSync('git', args, {
        cwd: dir,
        encoding: 'utf8',
        maxBuffer: 512 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, GIT_LITERAL_PATHSPECS: '1', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' },
      });
    } catch (e) {
      if (e.code === 'ENOENT') throw new UserError('git is not installed.');
      if (ok) return null;
      throw new UserError((e.stderr || e.message).trim());
    }
  };

  let root;
  const top = git(['rev-parse', '--show-toplevel'], { ok: true });
  if (top === null) throw new UserError('This is not a git repository.');
  root = resolve(top.replace(/\r?\n$/, ''));
  const gitDir = git(['rev-parse', '--absolute-git-dir']).replace(/\r?\n$/, '');

  const commit = (ref) => git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], { ok: true })?.trim() || null;

  function resolveBase(wanted) {
    const head = commit('HEAD');
    if (wanted) {
      const sha = commit(wanted);
      if (!sha) throw new UserError(`Cannot find the base "${wanted}".`);
      const merge = head && git(['merge-base', sha, head], { ok: true })?.trim();
      return { sha: merge || sha, label: wanted };
    }
    if (!head) return { sha: EMPTY_TREE, label: 'an empty repository' };
    const remoteHead = git(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], { ok: true })?.trim();
    for (const ref of [remoteHead, 'origin/main', 'origin/master', 'main', 'master']) {
      const sha = ref && commit(ref);
      const merge = sha && git(['merge-base', sha, head], { ok: true })?.trim();
      if (merge) return { sha: merge, label: merge === head ? 'your last commit' : ref };
    }
    return { sha: head, label: 'your last commit' };
  }

  /** Lists files changed since the base, including ones git does not track yet. */
  function changedFiles(base) {
    const out = [];
    const f = git(['diff', '--no-ext-diff', '--name-status', '-z', '-M', '--diff-filter=AMR', base, '--']).split('\0');
    for (let i = 0; i < f.length - 1;) {
      const status = f[i++][0];
      const from = f[i++];
      const path = status === 'R' ? f[i++] : from;
      out.push({ path, from, added: status === 'A' });
    }
    for (const path of git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0')) {
      if (path && !out.some((x) => x.path === path)) out.push({ path, from: path, added: true, untracked: true });
    }
    return out.filter((x) => existsSync(join(root, x.path)));
  }

  /** Returns the line numbers the branch added, and the text of lines it removed. */
  function changes(base, file) {
    if (file.added) return { lines: null, removed: '' };
    const paths = [...new Set([file.from, file.path])];
    const diff = git(['diff', '--no-ext-diff', '--no-textconv', '--no-color', '-U0', '-M', base, '--', ...paths]);
    const lines = new Set();
    const removed = [];
    let inHunk = false;
    for (const l of diff.split('\n')) {
      const h = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(l);
      if (h) {
        inHunk = true;
        const count = h[2] === undefined ? 1 : Number(h[2]);
        for (let k = 0; k < count; k++) lines.add(Number(h[1]) + k);
      } else if (l.startsWith('diff --git')) inHunk = false;
      else if (inHunk && l[0] === '-') removed.push(l.slice(1));
    }
    return { lines, removed: removed.join('\n') };
  }

  return { root, gitDir, resolveBase, changedFiles, changes };
}
