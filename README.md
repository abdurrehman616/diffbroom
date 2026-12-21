# diffbroom

**Sweep up what AI coding agents leave in your branch, before anyone reviews it.**

![diffbroom finds five leftovers in a branch and marks three of them safe to remove](assets/demo.svg)

Coding agents leave notes to you in your code: `// As you requested…`, `// Changed from X to Y`, a forgotten `console.log("DEBUG")`, an `IMPLEMENTATION_SUMMARY.md`. Telling them to stop often doesn't work. diffbroom finds those leftovers in the lines **your branch added** and removes the ones that are safe to remove.

## Try it

In any git repository, with [Node.js](https://nodejs.org) 22 or later:

```bash
npx github:abdurrehman616/diffbroom
```

This is a preview and changes nothing. Then:

| Command | What it does |
|---|---|
| `diffbroom` | Preview |
| `diffbroom --fix` | Remove the `safe` findings |
| `diffbroom --fix --all` | Also remove the `review` findings |
| `diffbroom undo` | Put back what the last `--fix` removed |
| `diffbroom --check` | Exit with code 1 if anything is found, for CI |

Install it for good with `npm install -g github:abdurrehman616/diffbroom`. See `diffbroom --help` for the other options.

## Before and after

```diff
-// As you requested, totals now include tax
 export function total(items, taxRate = 0) {
-  const net = items.reduce((sum, i) => sum + i.price * i.qty, 0); // Changed from i.price to i.price * i.qty
-  console.log("DEBUG net", net);
+  const net = items.reduce((sum, i) => sum + i.price * i.qty, 0);
   // Round once at the end, because rounding each item loses cents
   return Math.round(net * (1 + taxRate) * 100) / 100;
 }
```

The comment that explains *why* stays.

## Use it with your agent

In Claude Code:

```
/plugin marketplace add abdurrehman616/diffbroom
/plugin install diffbroom@diffbroom
```

Then ask it to "clean up this branch with diffbroom". For other agents that support skills, copy the `skills/diffbroom` folder into their skills folder. The agent removes the safe findings with the tool and then judges the rest.

## What it finds

| Rule | Example | Level |
|---|---|---|
| `chat-comment` | `// now uses the new API` | `safe`, or `review` if it gives a reason |
| `debug-code` | `debugger;` `breakpoint()` `print("DEBUG", x)` | `safe` |
| | `console.log(user)` with no debug marker | `manual` |
| `dead-code` | `// const old = load();` | `review` |
| `placeholder` | `// ... existing code ...` | `manual`: real code may be missing |
| `stray-file` | `FIX_SUMMARY.md`, `app.js.bak` | `review` |

`manual` findings are only reported, never removed.

It reads JavaScript, TypeScript, JSX, Python, Go, Rust, Java, Kotlin, C, C++, C# and Swift. Debug code is found in JavaScript, TypeScript, Python, Go and Rust. The phrases it looks for are English.

To keep a line, put `diffbroom-ignore` in a comment on it or just above it.

## Can I trust it with my code?

- **It only touches lines you added.** Older code is left alone.
- **It proves each edit.** After editing, it reads the file again. If any code changed other than what it meant to remove, it leaves the file as it was.
- **It has an undo**, kept inside your `.git` folder.
- **It works offline.** No AI model, no network, no tracking and no dependencies.

It was run on about 18,000 files (3 million lines) of existing Python, JavaScript, TypeScript and C. It marked 13 things safe to remove, 10 of them real breakpoints. Every Python file it cleaned, and every JavaScript and TypeScript file that could be checked, was still valid code.

It uses patterns, so it will miss some leftovers and sometimes flag a good comment. Please [report wrong findings](../../issues/new/choose).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, see [SECURITY.md](SECURITY.md).

[MIT license](LICENSE)
