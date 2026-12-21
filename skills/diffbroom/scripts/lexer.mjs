// Labels every character of a source file as code, comment or string, so that
// the rules never mistake text inside a string for a comment.

export const CODE = 0;
export const COMMENT = 1;
export const STRING = 2;

const LANGS = {
  js: { ext: ['js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx'], line: '//', block: true },
  py: { ext: ['py', 'pyi'], line: '#', block: false },
  go: { ext: ['go'], line: '//', block: true },
  rust: { ext: ['rs'], line: '//', block: true, nested: true },
  java: { ext: ['java'], line: '//', block: true },
  kotlin: { ext: ['kt', 'kts'], line: '//', block: true, nested: true },
  c: { ext: ['c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh'], line: '//', block: true },
  csharp: { ext: ['cs'], line: '//', block: true },
  swift: { ext: ['swift'], line: '//', block: true, nested: true },
};

const EXT_TO_LANG = new Map(
  Object.entries(LANGS).flatMap(([name, l]) => l.ext.map((e) => [e, name])),
);

export function languageOf(path) {
  const m = /\.([A-Za-z0-9]+)$/.exec(path);
  return m ? EXT_TO_LANG.get(m[1].toLowerCase()) ?? null : null;
}

const REGEX_BEFORE = new Set('(,=:[!&|?{;+-*%~^>'.split(''));
const REGEX_WORDS = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'else', 'do', 'await', 'yield']);
const TRIPLE = new Set(['py', 'java', 'kotlin', 'swift', 'csharp']);

/**
 * @returns {{mask: Uint8Array, comments: {start:number,end:number,block:boolean}[], clean: boolean}}
 * `clean` is false when something never closed. The labels may then be wrong,
 * so callers must not edit the file.
 */
export function lex(src, lang) {
  const cfg = LANGS[lang];
  const n = src.length;
  const mask = new Uint8Array(n);
  const comments = [];
  const templates = [];
  let clean = true;
  let i = 0;
  let lastCode = -1;

  const mark = (from, to, kind) => mask.fill(kind, from, to);
  const string = (from, to) => {
    mark(from, to, STRING);
    lastCode = to - 1;
    i = to;
  };

  // Finds the closing quote. Returns -1 if a newline or the end comes first.
  const closeQuote = (from, quote, { multiline = false, escapes = true } = {}) => {
    for (let j = from; j < n; j++) {
      const c = src[j];
      if (escapes && c === '\\') {
        if (src[j + 1] === '\r' && src[j + 2] === '\n') j++;
        j++;
      } else if (c === quote) return j;
      else if (c === '\n' && !multiline) return -1;
    }
    return -1;
  };

  const closeTriple = (from, quote, escapes) => {
    for (let j = from; j < n; j++) {
      if (escapes && src[j] === '\\') j++;
      else if (src.startsWith(quote, j)) return j + quote.length;
    }
    clean = false;
    return n;
  };

  const template = (from, bodyStart) => {
    for (let j = bodyStart; j < n; j++) {
      if (src[j] === '\\') j++;
      else if (src[j] === '`') return string(from, j + 1);
      else if (src[j] === '$' && src[j + 1] === '{') {
        templates.push(0);
        return string(from, j + 2);
      }
    }
    clean = false;
    return string(from, n);
  };

  const regexAllowed = () => {
    if (lastCode < 0) return true;
    if (mask[lastCode] === STRING) return false;
    const c = src[lastCode];
    if (REGEX_BEFORE.has(c)) return true;
    const word = /[A-Za-z_$][\w$]*$/.exec(src.slice(Math.max(0, lastCode - 12), lastCode + 1));
    return Boolean(word && REGEX_WORDS.has(word[0]));
  };

  const closeRegex = (from) => {
    let inClass = false;
    for (let j = from; j < n && src[j] !== '\n'; j++) {
      if (src[j] === '\\') j++;
      else if (src[j] === '[') inClass = true;
      else if (src[j] === ']') inClass = false;
      else if (src[j] === '/' && !inClass) return j;
    }
    return -1;
  };

  while (i < n) {
    const c = src[i];
    const next = src[i + 1];

    if (src.startsWith(cfg.line, i)) {
      let end = src.indexOf('\n', i);
      if (end < 0) end = n;
      if (src[end - 1] === '\r') end--;
      mark(i, end, COMMENT);
      comments.push({ start: i, end, block: false });
      i = end;
      continue;
    }

    if (cfg.block && c === '/' && next === '*') {
      let depth = 1;
      let j = i + 2;
      while (j < n && depth) {
        if (src[j] === '*' && src[j + 1] === '/') { depth--; j += 2; }
        else if (cfg.nested && src[j] === '/' && src[j + 1] === '*') { depth++; j += 2; }
        else j++;
      }
      if (depth) clean = false;
      mark(i, j, COMMENT);
      comments.push({ start: i, end: Math.min(j, n), block: true });
      i = j;
      continue;
    }

    if (lang === 'js') {
      if (c === '`') { template(i, i + 1); continue; }
      if (templates.length) {
        const top = templates.length - 1;
        if (c === '{') templates[top]++;
        else if (c === '}' && templates[top]-- === 0) {
          templates.pop();
          template(i, i + 1);
          continue;
        }
      }
      if (c === '/' && regexAllowed()) {
        const end = closeRegex(i + 1);
        if (end > 0) { string(i, end + 1); continue; }
      }
    }

    if (lang === 'go' && c === '`') {
      const end = src.indexOf('`', i + 1);
      if (end < 0) clean = false;
      string(i, end < 0 ? n : end + 1);
      continue;
    }

    if ((lang === 'rust' || lang === 'c') && (c === 'r' || c === 'R') && !/[A-Za-z0-9_]/.test(src[i - 1] ?? '') ||
        (lang === 'rust' && c === 'r' && src[i - 1] === 'b') || (lang === 'c' && c === 'R' && /[LuU8]/.test(src[i - 1] ?? ''))) {
      const open = lang === 'rust' ? /^r(#*)"/.exec(src.slice(i, i + 40)) : /^R"([^\s()\\]{0,16})\(/.exec(src.slice(i, i + 24));
      if (open) {
        const close = lang === 'rust' ? `"${open[1]}` : `)${open[1]}"`;
        const end = src.indexOf(close, i + open[0].length);
        if (end < 0) clean = false;
        string(i, end < 0 ? n : end + close.length);
        continue;
      }
    }

    if (lang === 'swift' && c === '#' && next === '"') {
      const end = src.indexOf('"#', i + 2);
      if (end < 0) clean = false;
      string(i, end < 0 ? n : end + 2);
      continue;
    }

    if (c === '"' || c === "'") {
      const triple = c.repeat(3);
      if (TRIPLE.has(lang) && (c === '"' || lang === 'py') && src.startsWith(triple, i)) {
        string(i, closeTriple(i + 3, triple, lang !== 'kotlin' && lang !== 'csharp'));
        continue;
      }
      if (lang === 'rust' && c === "'") {
        const ch = /^'(?:\\(?:u\{[^}]*\}|x..|.)|[^\\'])'/u.exec(src.slice(i, i + 14));
        if (ch) string(i, i + ch[0].length);
        else i++;
        continue;
      }
      // A quote between digits is a C++ digit separator, such as 1'000.
      if (lang === 'c' && c === "'" && /[0-9a-fA-F]/.test(src[i - 1] ?? '') && /[0-9a-fA-F]/.test(next ?? '')) {
        i++;
        continue;
      }
      if (lang === 'csharp' && c === '"' && /[@]\$?$/.test(src.slice(Math.max(0, i - 2), i))) {
        let j = i + 1;
        while (j < n && !(src[j] === '"' && src[j + 1] !== '"')) j += src[j] === '"' ? 2 : 1;
        if (j >= n) clean = false;
        string(i, Math.min(j + 1, n));
        continue;
      }
      const end = closeQuote(i + 1, c, { multiline: lang === 'rust' });
      if (end >= 0) { string(i, end + 1); continue; }
      // An apostrophe in JSX text or in a C #error line is not a string.
      i++;
      continue;
    }

    if (!/\s/.test(c)) lastCode = i;
    i++;
  }
  if (templates.length) clean = false;
  return { mask, comments, clean };
}
