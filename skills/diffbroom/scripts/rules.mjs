import { lex, languageOf, CODE, COMMENT } from './lexer.mjs';

// safe:   removed by --fix
// review: removed by --fix --all
// manual: only reported, because removing it blindly could lose meaning or break code
export const RULES = {
  'chat-comment': 'Comment talks about the chat or the edit, not the code',
  'debug-code': 'Debugging code left behind',
  'dead-code': 'Code that was commented out',
  placeholder: 'Placeholder where real code may be missing',
  'stray-file': 'File that looks like agent notes or a backup',
};

const CHAT_STRONG = [
  /\bas (?:you|the user) (?:requested|asked|instructed|suggested|wanted|specified)\b/i,
  /\bper your (?:request|instructions?|feedback|suggestion)\b/i,
  /\bper (?:the )?user(?:'s)? (?:request|instructions?|feedback)\b/i,
  /^as requested\b[.!]?$/i,
  /\byou (?:asked (?:me|for)|told me)\b/i,
  /^(?:i've|i have|i'll|i) (?:added|updated|changed|removed|fixed|refactored|moved|renamed|replaced)\b/i,
  /^(?:changed|switched|renamed|refactored|migrated) from\b.+\bto\b/i,
  /^(?:changed|updated|refactored|modified|switched) to (?:use|call|return|handle|support)\b/i,
  /^now (?:uses|calls|returns|handles|supports|accepts|includes)\b/i,
];
// "NEW: not paid yet" may describe a status value instead of an edit.
const CHAT_LABEL = /^(?:NEW|CHANGED|ADDED|MODIFIED|REMOVED|UPDATED|FIXED)\s*:(?!\s*\d)/;
const CHAT_WEAK = [
  /\bthe user (?:asked|requested|wants|wanted) (?:for|to|us|me|it|this|that)\b/i,
  /\b(?:previously|used to be|formerly)\b.+\b(?:now|but)\b/i,
  /^(?:removed|moved|replaced|added)\b(?! in v?\d| in node).+\b(?:to|from|because|since|as|for|with)\b/i,
];
// A comment that gives a reason may be worth keeping, so a person decides.
const HAS_REASON = /\b(?:because|since|otherwise|so that|to avoid|workaround|must|never|due to|in order to|bug|issue|deprecated|see)\b|https?:|#\d+/i;
const DIRECTIVE = /^(?:eslint|prettier|biome|oxlint|jshint|jslint|global |ts-|@ts-|@|#(?:region|endregion|!)|noqa|type:|pylint|mypy|pyright|ruff|fmt:|isort|pragma|nosec|nolint|go:|export |\+build|line |clang-|NOLINT|c8 |v8 |istanbul|webpack|vite|spdx|copyright|license|coverage|swiftlint|ktlint|resharper|region|endregion)/i;
const PLACEHOLDER = /^(?:\.{3}|…)?\s*(?:\(?(?:the )?(?:rest of|remaining|existing|other|previous) (?:the |your |of the )?(?:code|implementation|logic|methods|functions|file|imports|component)\b.*(?:\.{3}|…|unchanged|same|here|as before)\)?|(?:your|actual|real) (?:code|logic|implementation) (?:goes )?here)\s*(?:\.{3}|…)?$|^(?:\.{3}|…)\s*existing code\s*(?:\.{3}|…)$/i;
const IGNORE = 'diffbroom-ignore';

// Deliberately narrow: "Debug mode is on", "-----", "DEBUG=0" and "==> Building"
// are often real output. An arrow or emoji alone only counts when a value follows it.
const DEBUG_MARK = /^\s*(?:(?:[\u{1F50D}\u{1F41B}\u{1F449}]\s*)?(?:DEBUG\b(?!\s*=)|\[?debug\]?\s*(?::|["'`]))|here\W*\d*\W*["'`]|(?:xxx+|XXX+)\b|(?:=+>|>{3,}|[\u{1F50D}\u{1F41B}\u{1F449}])\s*["'`]\s*,)/u;
const SCRIPT_PATH = /(?:^|\/)(?:bin|cli|scripts?|tools?|examples?|benchmarks?|bench|evals?|e2e|perf|docs|tests?|__tests__)\/|\.(?:test|spec)\.|(?:^|\/)(?:cli|test_[^/]*|setup|conftest)\.[a-z]+$/i;
export const SKIP_PATH = /(?:^|\/)(?:node_modules|vendor|third_party|dist|build|\.git|testdata|__snapshots__)\/|\.min\.|\.d\.ts$|(?:_pb2|\.pb|\.generated|\.g)\.[a-z]+$/i;

const NOTES = /(?:^|\/)(?:(?:IMPLEMENTATION|REFACTOR(?:ING)?|FIX(?:ES)?|CHANGES?|TASK|SESSION|WORK|FINAL|COMPLETION|MIGRATION|BUGFIX|FEATURE)_(?:SUMMARY|REPORT|NOTES|COMPLETE|STATUS|PLAN)|SUMMARY)\.(?:md|txt)$/;
const BACKUP = /(?:\.(?:bak|orig|rej)|~|[._-](?:backup|old)\.[a-z]+)$/i;
const SCRATCH = /(?:^|\/)(?:scratch|tmp|temp|debug)(?:[_-][^/]*)?\.(?:js|mjs|ts|py|go|rs|sh)$/i;

export function strayFile(file, allPaths) {
  if (!file.added || SKIP_PATH.test(file.path)) return null;
  const p = file.path;
  // SUMMARY.md is the table of contents of an mdBook or GitBook.
  const book = /SUMMARY\.md$/.test(p) && (/(?:^|\/)(?:docs?|src|book)\//.test(p) || allPaths.some((x) => /book\.(?:toml|json)$|\.gitbook\.yaml$/.test(x)));
  if ((NOTES.test(p) && !book) || BACKUP.test(p) || SCRATCH.test(p)) {
    return { file: p, line: 1, endLine: 1, rule: 'stray-file', level: 'review', text: p, deleteFile: true };
  }
  return null;
}

function bodyOf(raw, block) {
  if (!block) return raw.replace(/^(?:\/\/+!?|#+)\s?/, '').trim();
  return raw.replace(/^\/\*+!?/, '').replace(/\*+\/$/, '').split('\n').map((l) => l.replace(/^\s*\*\s?/, '').trim()).filter(Boolean).join('\n');
}

const JS_CODE = /^(?:(?:const|let|var)\s+[\w${[].*=|import\s.+from\s+['"]|(?:if|for|while|switch)\s*\(.*\)\s*\{?$|return\b.*;$|\}|[\w$.[\]]+\s*(?:=|\+=|-=)\s*[^=].*;$|(?:await\s+)?[\w$.]+\(.*\);$)/;
const PY_CODE = /^(?:import\s+[\w.]+(?:\s+as\s+\w+)?$|from\s+[\w.]+\s+import\s+\w|def\s+\w+\(.*:$|class\s+\w+.*:$|for\s.+\sin\s.+:$|(?:if|while|elif)\s.+:$|with\s+[\w.]+\(.*:$|return\s+[\w.[\]()'"]+$|[\w.[\]'"]+\s*(?:=|\+=|-=)\s*[^=\s].*$|[\w.]+\(.*\)$)/;
const C_CODE = /^(?:(?:if|for|while|switch)\s*\(.*\)\s*\{?$|return\b.*;$|\}|[\w:<>*&,.[\] ]+(?:=|\+=|-=)\s*[^=].*;$|[\w.:>-]+\(.*\);$|let\s+(?:mut\s+)?\w+.*=.*;$)/;
const GO_CODE = /^(?:[\w, .[\]]+\s*:=\s*\S.*|(?:if|for|switch)\s.+\{$|\}|[\w.]+\(.*\)$)/;

function looksLikeCode(text, lang) {
  // Prose usually has several plain words in a row, and code does not.
  const bare = text.replace(/(["'`]).*?\1/g, '""');
  if (/^[\w']+(?:\s+[a-z']+){3,}/i.test(bare) && !/[;{}]$/.test(bare)) return false;
  if (lang === 'js') return JS_CODE.test(text);
  if (lang === 'py') return PY_CODE.test(text);
  if (lang === 'go') return GO_CODE.test(text);
  return C_CODE.test(text);
}

// Half a block, such as "// if (a) {" alone, is more often a note than dead code.
function bracesMatch(s) {
  return s.split('{').length === s.split('}').length;
}

const DEBUG_CALL = {
  js: /^console\.(?:log|debug|trace|dir)\((.*)\);?$/,
  py: /^print\((.*)\)$/,
  go: /^fmt\.Print(?:ln|f)?\((.*)\)$/,
  rust: /^dbg!\((.*)\);$/,
};
const DEBUG_ALWAYS = {
  js: /^debugger;?$/,
  py: /^(?:breakpoint\(\)|(?:import (?:pdb|ipdb);\s*)?i?pdb\.set_trace\(\))$/,
};

function balanced(s) {
  let d = 0;
  for (const c of s.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '')) {
    if (c === '(') d++;
    if (c === ')' && --d < 0) return false;
  }
  return d === 0;
}

// The parts of an f-string in braces are code, so they can have side effects.
function fStringEffects(arg) {
  if (!/(?:^|\W)(?:r?[ft]|[ft]r)["']/i.test(arg)) return false;
  let depth = 0;
  let inside = '';
  for (const c of arg) {
    if (c === '}' && depth) depth--;
    if (depth) inside += c;
    if (c === '{') depth++;
  }
  return /\(|:=|\bawait\b/.test(inside);
}

// A JavaScript line that starts like this can continue the statement above it.
const CONTINUES = /^(?:[[(`/+\-*.,?:|&<>=%^]|!=|in\b|instanceof\b)/;

// "Now returns the time" above "func Now()" describes a function called Now.
function documentsName(text, next) {
  const name = /^[A-Za-z_]\w*/.exec(text)?.[0];
  if (!name) return false;
  const declared = /^(?:(?:export|default|async|public|private|protected|static|pub|override)\s+)*(?:(?:func(?:\s*\([^)]*\))?|function\*?|def|fn|fun|class|type|struct|interface|enum|const|let|var|val)\s+)?([A-Za-z_]\w*)/.exec(next);
  // Without a keyword, only a method such as "Now() time.Time" counts.
  return declared?.[1] === name && (/^\w+\s+\S/.test(declared[0]) || /^\([^()]*\)\s*[\w*[{:]/.test(next.slice(declared[0].length)));
}

/**
 * @param {string} src
 * @param {{path:string, lines:Set<number>|null, removed:string}} info
 *   `lines` is null when the whole file is new.
 */
export function scanSource(src, { path, lines, removed = '' }) {
  const lang = languageOf(path);
  if (!lang || SKIP_PATH.test(path) || /^.*(?:@generated|DO NOT EDIT)/m.test(src.slice(0, 1000))) return [];
  const { mask, comments, clean } = lex(src, lang);
  const jsx = /\.[jt]sx$/i.test(path);

  const starts = [0];
  for (let i = src.indexOf('\n'); i >= 0; i = src.indexOf('\n', i + 1)) starts.push(i + 1);
  const lineAt = (pos) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const lineStart = (l) => starts[l - 1];
  const lineEnd = (l) => (l < starts.length ? starts[l] : src.length);
  const rawLine = (l) => src.slice(lineStart(l), lineEnd(l)).replace(/\r?\n$/, '');
  const isNew = (from, to) => {
    if (!lines) return true;
    for (let l = from; l <= to; l++) if (!lines.has(l)) return false;
    return true;
  };
  const codeOf = (l) => {
    let s = '';
    for (let i = lineStart(l); i < lineEnd(l); i++) if (mask[i] !== COMMENT) s += src[i];
    return s.trim();
  };
  const ignored = (l) => rawLine(l).includes(IGNORE) || (l > 1 && rawLine(l - 1).includes(IGNORE));

  const found = [];
  const add = (f) => {
    if (ignored(f.line)) return;
    if (!clean) f.level = 'manual';
    found.push({ file: path, ...f });
  };
  const wholeLines = (a, b) => ({ start: lineStart(a), end: lineEnd(b) });

  // Text between JSX tags is shown to users, even if it looks like a comment or
  // a statement. This is a guess without a parser, so it only ever makes a
  // finding more careful.
  const inJsxText = (pos) => {
    if (lang !== 'js' || /\.[mc]?ts$/i.test(path)) return false;
    // The text must end at a tag or at an expression in braces.
    if (!/^[^<>{}]*(?:<[/>A-Za-z]|\{)/.test(src.slice(pos))) return false;
    let depth = 0;
    for (let i = pos - 1; i >= 0; i--) {
      if (mask[i] !== CODE) continue;
      const c = src[i];
      if (c === '}') depth++;
      else if (c === '{' && depth-- === 0) return false;
      else if (depth) continue;
      else if (c === '<') return false;
      // Not the end of a tag that text can follow: "=>", "Map<string>(",
      // "<p />;" or "<p></p>\n)".
      else if (c === '>') return src[i - 1] !== '=' && !/^(?:\(|\s*[=;,)\]|&])/.test(src.slice(i + 1, pos));
    }
    return false;
  };

  // Consecutive comment lines are read as one comment.
  const groups = [];
  for (const c of comments) {
    const line = lineAt(c.start);
    const endLine = lineAt(c.end - 1);
    const before = src.slice(lineStart(line), c.start);
    const after = src.slice(c.end, lineEnd(endLine)).trim();
    const alone = !before.trim() && !after;
    const text = bodyOf(src.slice(c.start, c.end), c.block);
    const prev = groups.at(-1);
    if (!c.block && alone && prev && prev.alone && !prev.block && prev.endLine === line - 1 && prev.before === before) {
      prev.endLine = line;
      prev.end = c.end;
      prev.texts.push(text);
    } else {
      const doc = /^(?:\/\*\*|\/\/\/|\/\/!)/.test(src.slice(c.start, c.end));
      groups.push({ ...c, line, endLine, before, after, alone, doc, texts: c.block ? text.split('\n') : [text] });
    }
  }

  for (const g of groups) {
    if (!isNew(g.line, g.endLine)) continue;
    const raw = src.slice(g.start, g.end);
    if (removed && removed.includes(raw.split('\n')[0].trim())) continue;
    const full = g.texts.join(' ').trim();
    if (!full || DIRECTIVE.test(full)) continue;
    const base = { line: g.line, endLine: g.endLine, text: raw };

    const hole = g.texts.find((t) => PLACEHOLDER.test(t));
    if (hole) {
      add({ ...base, rule: 'placeholder', level: 'manual' });
      continue;
    }

    const named = g.alone && g.endLine < starts.length && documentsName(g.texts[0], codeOf(g.endLine + 1));
    const chat = named ? g.texts.slice(1) : g.texts;
    const strong = chat.some((t) => CHAT_STRONG.some((r) => r.test(t)));
    const weak = !strong && (chat.some((t) => CHAT_LABEL.test(t)) || (g.texts.length === 1 && chat.some((t) => CHAT_WEAK.some((r) => r.test(t)))));
    if (strong || weak) {
      let level = strong && !HAS_REASON.test(full) && !g.doc ? 'safe' : 'review';
      let edit;
      if (g.alone) edit = wholeLines(g.line, g.endLine);
      else if (!g.after) edit = { start: g.start - (/[ \t]*$/.exec(g.before)[0].length), end: g.end };
      const jsxComment = jsx && g.before.trim() === '{' && g.after === '}';
      if (jsxComment && g.line > 1 && /(?<!=)>$/.test(codeOf(g.line - 1))) edit = wholeLines(g.line, g.endLine);
      if (jsx && !g.alone && !jsxComment && level === 'safe') level = 'review';
      if (g.texts.length > 1 || !edit || inJsxText(g.start)) level = 'manual';
      add({ ...base, rule: 'chat-comment', level, edit });
      continue;
    }

    if (g.alone && !g.block && !g.doc) {
      const real = g.texts.filter((t) => t && !/^[\])},;]+$/.test(t));
      if (real.length && real.every((t) => looksLikeCode(t, lang)) && bracesMatch(g.texts.join('\n'))) {
        add({ ...base, rule: 'dead-code', level: inJsxText(g.start) ? 'manual' : 'review', edit: wholeLines(g.line, g.endLine) });
      }
    }
  }

  const call = DEBUG_CALL[lang];
  const always = DEBUG_ALWAYS[lang];
  if (call || always) {
    const hits = [];
    let printsAlready = SCRIPT_PATH.test(path) || src.startsWith('#!') || (lang === 'py' && /__name__\s*==/.test(src)) || (lang === 'go' && /^package main\b/m.test(src));
    for (let l = 1; l <= starts.length; l++) {
      let first = lineStart(l);
      while (first < lineEnd(l) && /\s/.test(src[first])) first++;
      if (first >= lineEnd(l) || mask[first] !== CODE) continue;
      const code = codeOf(l);
      const isAlways = always?.test(code);
      const m = !isAlways && call?.exec(code);
      if (!isAlways && !(m && balanced(m[1]))) continue;
      if (!isNew(l, l)) {
        // The project already prints from this file, so printing is normal here.
        printsAlready = true;
        continue;
      }
      if (removed && removed.includes(code)) continue;
      const arg = m ? m[1].trim() : '';
      if (/\bfile\s*=/.test(arg)) continue;
      const str = /^f?(["'`])(.*)$/s.exec(arg);
      const marked = isAlways || lang === 'rust' || Boolean(str && DEBUG_MARK.test(str[2]));
      const effects = !isAlways && (/\(|\+\+|--(?!-)|\bawait\b|(?<![=!<>])=(?![=>])/.test(arg.replace(/(["'])(?:\\.|(?!\1).)*\1/g, '')) || (lang === 'py' && fStringEffects(arg)));
      hits.push({ line: l, code, marked, effects, comment: comments.some((c) => c.start >= first && c.start < lineEnd(l)) });
    }
    // Several plain prints in one file are output the file is meant to show,
    // such as a report from a test runner, not forgotten debugging.
    if (hits.filter((h) => !h.marked).length >= 3) printsAlready = true;
    const flagged = hits.filter((h) => h.marked || !printsAlready);
    const flaggedLines = new Set(flagged.map((h) => h.line));
    const neighbour = (l, step) => {
      for (let k = l + step; k >= 1 && k <= starts.length; k += step) if (!flaggedLines.has(k) && codeOf(k)) return k;
      return 0;
    };
    // Without a semicolon, JavaScript would join the statement above to a next
    // line such as "[1].map(f)" once the call between them is gone.
    const joins = (h, p, q) => {
      if (lang !== 'js' || !q || !CONTINUES.test(codeOf(q))) return false;
      if (!/;$/.test(h.code)) return true;
      for (let k = h.line - 1; k >= p && k >= 1; k--) if (codeOf(k) && !/[;{]$/.test(codeOf(k))) return true;
      return false;
    };
    const indent = (l) => /^\s*/.exec(rawLine(l))[0].length;
    for (const h of flagged) {
      const p = neighbour(h.line, -1);
      const q = neighbour(h.line, 1);
      const prev = p ? codeOf(p) : ';';
      // Removing the only statement of a block, or the body of an if without
      // braces, would change or break the program.
      const breaks = lang === 'py'
        ? /[\\(,[{]$/.test(prev) || (/:$/.test(prev) && (!q || indent(q) < indent(h.line)))
        : !/[;{}]$/.test(prev) || joins(h, p, q) || inJsxText(lineStart(h.line));
      const level = breaks || !h.marked ? 'manual' : !h.effects && !h.comment && lang !== 'go' ? 'safe' : 'review';
      add({ line: h.line, endLine: h.line, rule: 'debug-code', level: lang === 'go' ? 'manual' : level, text: h.code, edit: wholeLines(h.line, h.line) });
    }
  }
  return found.sort((a, b) => a.line - b.line);
}

/**
 * Applies the edits. Returns null if anything other than the chosen lines and
 * comments would change, in which case the file must be left alone.
 */
export function applyEdits(src, path, findings) {
  const edits = findings.map((f) => f.edit).sort((a, b) => a.start - b.start);
  let out = '';
  let at = 0;
  for (const e of edits) {
    if (e.start < at) return null;
    out += src.slice(at, e.start);
    at = e.end;
  }
  out += src.slice(at);

  const lang = languageOf(path);
  const code = (text, skip = []) => {
    const { mask, clean } = lex(text, lang);
    if (!clean) return null;
    const drop = new Uint8Array(text.length);
    for (const e of skip) drop.fill(1, e.start, e.end);
    let s = '';
    for (let i = 0; i < text.length; i++) if (mask[i] !== COMMENT && !drop[i] && !/\s/.test(text[i])) s += text[i];
    return s;
  };
  const want = code(src, edits);
  return want !== null && want === code(out) ? out : null;
}
