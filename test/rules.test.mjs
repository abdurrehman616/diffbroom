import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyEdits, scanSource, strayFile } from '../skills/diffbroom/scripts/rules.mjs';

const scan = (src, path = 'src/a.js', extra = {}) => scanSource(src, { path, lines: null, ...extra });
const levels = (src, path, extra) => scan(src, path, extra).map((f) => `${f.rule}:${f.level}`);
const fix = (src, path = 'src/a.js') => applyEdits(src, path, scan(src, path).filter((f) => f.level === 'safe'));

test('removes comments that narrate the chat', () => {
  assert.equal(fix('// As you requested, use a map\nconst a = 1;\n'), 'const a = 1;\n');
  assert.equal(fix('const a = 1; // Changed from 2 to 1\n'), 'const a = 1;\n');
  assert.equal(fix('/* I added a retry */\nfoo();\n'), 'foo();\n');
  assert.equal(fix('x = 1  # now uses y\n', 'a.py'), 'x = 1\n');
});

test('keeps useful comments', () => {
  for (const c of ['Retry twice: the API drops the first call', 'Returns the user', 'Updated: 2024-01-01', 'eslint-disable-next-line', 'Converted to UTC', 'If the user requested a refund, stop']) {
    assert.deepEqual(levels(`// ${c}\nfoo();\n`), [], c);
  }
});

test('a comment with a reason is never removed by default', () => {
  assert.deepEqual(levels('// Changed from 5 to 10 because Safari times out\nfoo();\n'), ['chat-comment:review']);
});

test('one narrating line in a longer comment is left to a person', () => {
  assert.deepEqual(levels('// Holds the open sockets.\n// Now uses a Set\nfoo();\n'), ['chat-comment:manual']);
});

test('text inside strings, templates and regexes is not a comment', () => {
  for (const s of [
    'const a = "// as you requested";\n',
    'const a = `\n// as you requested\n${b ? `// now uses x` : "}"}\n// changed from a to b\n`;\n',
    'const a = /[/]\\/\\/ now uses x/;\n',
    'const a = "it\\"s // now uses x";\n',
  ]) assert.deepEqual(levels(s), [], s);
  assert.deepEqual(levels('a = """\n# as you requested\nprint("DEBUG")\n"""\n', 'a.py'), []);
  assert.deepEqual(levels('let a = r#"" // now uses x"#;\n', 'a.rs'), []);
  assert.deepEqual(levels('a := `// now uses x`\n', 'a.go'), []);
  assert.deepEqual(levels('auto a = R"x()" // now uses x)x";\n', 'a.cpp'), []);
  assert.deepEqual(levels('var a = @"c:\\"; // now uses x\n', 'a.cs'), ['chat-comment:safe']);
  assert.deepEqual(levels("fn f<'a>(x: &'a str) {} // now uses x\n", 'a.rs'), ['chat-comment:safe']);
});

test('JSX', () => {
  assert.equal(fix("<p>\n  {/* Now uses Card */}\n  don't\n</p>;\n", 'a.jsx'), "<p>\n  don't\n</p>;\n");
  assert.deepEqual(levels('function f()\n{/* Now uses Card */}\n', 'a.jsx'), ['chat-comment:manual']);
});

test('files that cannot be read reliably are only reported', () => {
  assert.deepEqual(levels('// now uses x\nconst a = `oops\n'), ['chat-comment:manual']);
});

test('removes marked debugging code', () => {
  assert.equal(fix('foo();\ndebugger;\nconsole.log("DEBUG", x);\nbar();\n'), 'foo();\nbar();\n');
  assert.equal(fix('def f():\n    a = 1\n    breakpoint()\n    return a\n', 'a.py'), 'def f():\n    a = 1\n    return a\n');
});

test('never empties a block or changes what an if controls', () => {
  assert.deepEqual(levels('if (a)\n  console.log("DEBUG");\nfoo();\n'), ['debug-code:manual']);
  assert.deepEqual(levels('if a:\n    print("DEBUG")\n    print("DEBUG 2")\nfoo()\n', 'a.py'), ['debug-code:manual', 'debug-code:manual']);
  assert.deepEqual(levels('try:\n    # note\n    breakpoint()\nexcept E:\n    pass\n', 'a.py'), ['debug-code:manual']);
});

test('debug calls with side effects or without a marker need review', () => {
  assert.deepEqual(levels('foo();\nconsole.log("DEBUG", next());\n'), ['debug-code:review']);
  assert.deepEqual(levels('foo();\nconsole.log("DEBUG", i++);\n'), ['debug-code:review']);
});

test('a print without a debug marker may be real output, so it is never removed', () => {
  for (const c of ['user', '"Debug mode is on"', '"Here is your receipt"', '"------"', '"Interrupted by user."']) {
    assert.deepEqual(levels(`foo();\nconsole.log(${c});\n`), ['debug-code:manual'], c);
  }
  assert.equal(fix('foo();\nconsole.log("here");\nconsole.log("here 2", x);\nconsole.log("debug:", x);\nconsole.log("===>", x);\n'), 'foo();\n');
});

test('ordinary printing is fine where the project already prints', () => {
  const src = 'console.log("Usage: x");\nconsole.log("done");\n';
  assert.deepEqual(levels(src, 'src/a.js', { lines: new Set([2]) }), []);
  assert.deepEqual(levels(src, 'bin/a.js'), []);
  assert.deepEqual(levels('foo();\nconsole.log(a);\n', 'evals/run.ts'), []);
});

test('a file that prints several results is printing on purpose', () => {
  const report = 'foo();\nconsole.log(`\\n> ${name}`);\nconsole.log(` ${row}`);\nconsole.log(total);\n';
  assert.deepEqual(levels(report), []);
  assert.deepEqual(levels(`${report}console.log("DEBUG", x);\n`), ['debug-code:safe']);
  assert.deepEqual(levels('foo();\nconsole.log(a);\nconsole.log(b);\n'), ['debug-code:manual', 'debug-code:manual']);
});

test('finds commented-out code but not prose', () => {
  assert.deepEqual(levels('// const a = old();\n// if (a) {\n//   go(a);\n// }\nfoo();\n'), ['dead-code:review']);
  assert.deepEqual(levels('# x = compute(1)\ny = 2\n', 'a.py'), ['dead-code:review']);
  assert.deepEqual(levels('// for each user in the list, send one mail;\nfoo();\n'), []);
  assert.deepEqual(levels('# return the value\ny = 2\n', 'a.py'), []);
});

test('warns about placeholders and never removes them', () => {
  assert.deepEqual(levels('// ... existing code ...\nfoo();\n'), ['placeholder:manual']);
  assert.deepEqual(levels('// rest of the code remains the same\nfoo();\n'), ['placeholder:manual']);
});

test('only added lines count', () => {
  const src = '// now uses a\nfoo();\n// now uses b\n';
  assert.deepEqual(scan(src, 'a.js', { lines: new Set([3]) }).map((f) => f.line), [3]);
  assert.deepEqual(levels('foo(2); // now uses a\n', 'a.js', { lines: new Set([1]), removed: 'foo(1); // now uses a' }), []);
});

test('diffbroom-ignore', () => {
  assert.deepEqual(levels('// diffbroom-ignore\ndebugger;\n'), []);
});

test('keeps Windows line endings', () => {
  assert.equal(fix('a();\r\n// now uses x\r\nb(); // now uses y\r\n'), 'a();\r\nb();\r\n');
});

test('stray files', () => {
  const f = (path, all = [], added = true) => strayFile({ path, added }, all)?.level;
  assert.equal(f('IMPLEMENTATION_SUMMARY.md'), 'review');
  assert.equal(f('src/app.js.bak'), 'review');
  assert.equal(f('README.md'), undefined);
  assert.equal(f('docs/SUMMARY.md'), undefined);
  assert.equal(f('SUMMARY.md', ['book.toml']), undefined);
  assert.equal(f('SUMMARY.md', [], false), undefined);
});

test('a label such as NEW: may describe a value, so it needs review', () => {
  for (const c of ['NEW: order was created and is not paid yet', 'MODIFIED: file differs from the index', 'REMOVED: member left']) {
    assert.deepEqual(levels(`const a = 1; // ${c}\n`), ['chat-comment:review'], c);
  }
  assert.deepEqual(levels('// Order states.\n// NEW: not paid yet\nfoo();\n'), ['chat-comment:manual']);
});

test('sees side effects inside Python f-strings', () => {
  for (const c of [
    'f"DEBUG {items.pop()}"',
    "f'DEBUG {next(it)}'",
    '"DEBUG", f"{items.pop()}"',
    '"DEBUG", rf"{items.pop()}"',
    'f"DEBUG {d["x"].pop()}"',
    'f"DEBUG {a:{width()}}"',
    'f"DEBUG {(n := 1)}"',
  ]) assert.deepEqual(levels(`a = 1\nprint(${c})\n`, 'a.py'), ['debug-code:review'], c);
  for (const c of ['f"DEBUG {x}"', 'f"DEBUG x={x} (y={y})"', '"DEBUG {f()}"']) {
    assert.deepEqual(levels(`a = 1\nprint(${c})\n`, 'a.py'), ['debug-code:safe'], c);
  }
});

test('never joins two statements that have no semicolon between them', () => {
  for (const next of ['[1].map(f)', '(function () {})()', '`a`.trim()', '/a/.test(b)', '+a', '-a']) {
    assert.deepEqual(levels(`const o = {}\nconsole.log("DEBUG");\n${next}\n`), ['debug-code:manual'], next);
  }
  // Both logs, or a comment, may sit between the two statements.
  assert.deepEqual(levels('const o = {}\nconsole.log("DEBUG");\n// note\ndebugger;\n[1].map(f)\n'), ['debug-code:manual', 'debug-code:manual']);
  // The line above is a finding too, but it stays.
  assert.deepEqual(levels('foo();\nconsole.log(a)\nconsole.log("DEBUG");\n[1].map(f)\n'), ['debug-code:manual', 'debug-code:manual']);
  // The call itself continues on the next line.
  assert.deepEqual(levels('foo();\nconsole.log("DEBUG")\n  || bar();\n'), ['debug-code:manual']);
  assert.deepEqual(levels('foo();\nconsole.log("DEBUG");\n[1].map(f);\n'), ['debug-code:safe']);
  assert.deepEqual(levels('const o = {}\nconsole.log("DEBUG")\nbar()\n'), ['debug-code:safe']);
});

test('text shown by JSX is not a comment or a statement', () => {
  for (const s of [
    '<pre>\n  // I added two numbers\n</pre>;\n',
    '<pre>\n  Example:\n  // I added two numbers\n  {code}\n</pre>;\n',
    '<pre>\n  {code}\n  // I added two numbers\n</pre>;\n',
    '<pre>\n  /* I added two numbers */\n</pre>;\n',
    '<p>// I added this</p>;\n',
    '<pre>\n  // const a = load();\n</pre>;\n',
    '<pre>\n  foo();\n  console.log("DEBUG");\n</pre>;\n',
  ]) {
    for (const path of ['a.jsx', 'a.tsx', 'a.js']) {
      const got = scan(s, path);
      assert.equal(got.length, 1, s);
      assert.equal(got[0].level, 'manual', `${path}: ${s}`);
    }
  }
});

test('comments near JSX are still removed', () => {
  for (const s of [
    'const f = () => {\n  // I added this\n  return <p>a</p>;\n};\n',
    'return (\n  // I added this\n  <p>a</p>\n);\n',
    'const a = <p>a</p>;\n// I added this\nconst b = <p>b</p>;\n',
    'const a = (\n  <p>a</p>\n);\n// I added this\nconst b = <p>b</p>;\n',
    'const [a] = useState<string>("");\n// I added this\nreturn <p>b</p>;\n',
    'function A() {\n  return <p>a</p>;\n}\n// I added this\nfunction B() {}\n',
    '<div\n  // I added this\n  id="a"\n/>;\n',
  ]) assert.deepEqual(levels(s, 'a.tsx'), ['chat-comment:safe'], s);
});

test('a comment that documents a name such as Now is not about an edit', () => {
  for (const [c, next, path] of [
    ['// Now returns the current local time.', 'func Now() Time {', 'a.go'],
    ['// Now returns the current local time.\n// It uses the system clock.', 'func Now() Time {', 'a.go'],
    ['// Now returns the time of c.', 'func (c *Clock) Now() Time {', 'a.go'],
    ['\t// Now returns the current time.', '\tNow() time.Time', 'a.go'],
    ['// Removed reports whether x was taken from y.', 'func Removed(x, y int) bool {', 'a.go'],
    ['// now returns the current time', 'export function now() {', 'a.js'],
    ['// now returns the current time', 'const now = () => Date.now();', 'a.ts'],
    ['# now returns the current time', 'def now():', 'a.py'],
  ]) assert.deepEqual(levels(`${c}\n${next}\n`, path), [], next);
  assert.deepEqual(levels('// Now returns a copy\nfunc Get() T {\n', 'a.go'), ['chat-comment:safe']);
  assert.deepEqual(levels('// Now returns a copy\nfunc Nowhere() T {\n', 'a.go'), ['chat-comment:safe']);
  assert.deepEqual(levels('// now returns a copy\nfoo(now);\n'), ['chat-comment:safe']);
  // The rest of the comment is still checked.
  assert.deepEqual(levels('// Now returns the time.\n// As you requested, in UTC.\nfunc Now() Time {\n', 'a.go'), ['chat-comment:manual']);
});

test('a setting named DEBUG is output, not a debug marker', () => {
  for (const c of ["'DEBUG=0 # Set to 1 for debug builds'", '"DEBUG = 1"', 'f"DEBUG={debug}"']) {
    assert.deepEqual(levels(`a = 1\nprint(${c})\n`, 'a.py'), ['debug-code:manual'], c);
  }
  assert.deepEqual(levels('a = 1\nprint("DEBUG x=", x)\n', 'a.py'), ['debug-code:safe']);
});

test('an arrow before a message is progress output, not a debug marker', () => {
  for (const c of ['f"=====> Handling {name}"', '"==> Done"', '">>> Building", name', '"=>"']) {
    assert.deepEqual(levels(`a = 1\nprint(${c})\n`, 'a.py'), ['debug-code:manual'], c);
  }
  for (const c of ['">>>>>>", a, b', "'=>', a"]) {
    assert.deepEqual(levels(`a = 1\nprint(${c})\n`, 'a.py'), ['debug-code:safe'], c);
  }
});

test('an emoji before a message is output, not a debug marker', () => {
  for (const c of ['"🔍 Searching for files"', '"👉 Open http://localhost:3000"', '"🐛 Report bugs at", url', 'f"🔍 {name}"', '"🔍 DEBUG=1"']) {
    assert.deepEqual(levels(`a = 1\nprint(${c})\n`, 'a.py'), ['debug-code:manual'], c);
  }
  for (const c of ['"🔍", a', '"👉 ", a', '"🐛 DEBUG", a', '"🔍 debug: a", a', '"🔍 [debug]: a", a']) {
    assert.deepEqual(levels(`a = 1\nprint(${c})\n`, 'a.py'), ['debug-code:safe'], c);
  }
});
