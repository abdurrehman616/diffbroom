import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyEdits, scanSource, strayFile } from '../skills/diffbroom/scripts/rules.mjs';

const scan = (src, path = 'src/a.js', extra = {}) => scanSource(src, { path, lines: null, ...extra });
const levels = (src, path, extra) => scan(src, path, extra).map((f) => `${f.rule}:${f.level}`);
const fix = (src, path = 'src/a.js') => applyEdits(src, path, scan(src, path).filter((f) => f.level === 'safe'));

test('removes comments that narrate the chat', () => {
  assert.equal(fix('// As you requested, use a map\nconst a = 1;\n'), 'const a = 1;\n');
  assert.equal(fix('const a = 1; // Changed from 2 to 1\n'), 'const a = 1;\n');
  assert.equal(fix('/* NEW: retry */\nfoo();\n'), 'foo();\n');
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
  assert.equal(fix('foo();\nconsole.log("here");\nconsole.log("here 2", x);\nconsole.log("debug:", x);\nconsole.log("===> x");\n'), 'foo();\n');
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
