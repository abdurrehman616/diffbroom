<div align="center">

# 🧹 diffbroom

**AI writes the code and leaves a mess. diffbroom sweeps up the mess.**

[![Tests](https://github.com/abdurrehman616/diffbroom/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/abdurrehman616/diffbroom/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js 22+](https://img.shields.io/badge/node-22%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![Dependencies: 0](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](package.json)

[Quick start](#quick-start) • [What it finds](#what-it-finds) • [AI agents](#use-it-with-your-ai-agent) • [CI](#use-it-in-ci) • [Safety](#is-it-safe) • [FAQ](#faq)

<img src="assets/demo.svg" alt="diffbroom lists five leftovers in a branch and marks three of them safe to remove" width="760">

</div>

Claude Code, Cursor, Codex and other AI tools often leave things in your code that don't belong there: notes about your chat, debug lines, commented-out code and summary files. diffbroom finds them in the lines **your branch added** and removes the ones that are safe to remove, before anyone reviews your code.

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

## Quick start

You need [Node.js](https://nodejs.org) 22 or later and git. Run this inside your project:

```bash
npx github:abdurrehman616/diffbroom
```

This only shows what it found. It changes nothing.

To use it often, install it once:

```bash
npm install -g github:abdurrehman616/diffbroom
```

| Command | What it does |
|---|---|
| `diffbroom` | Show what it found |
| `diffbroom --fix` | Remove the `safe` findings |
| `diffbroom --fix --all` | Also remove the `review` findings |
| `diffbroom undo` | Put back what the last `--fix` removed |

<details>
<summary><b>All options</b></summary>

| Option | What it does |
|---|---|
| `diffbroom src/` | Check only these files or folders |
| `--base <ref>` | Compare with this branch or commit. The default is your main branch |
| `--skip <rule>` | Turn a rule off. Can be repeated |
| `--check` | Exit with code 1 if anything is found |
| `--json` | Print the findings as JSON |

</details>

## What it finds

| Rule | Example | Level |
|---|---|---|
| `chat-comment` | `// now uses the new API` | 🟢 `safe`, or 🟡 `review` if it gives a reason or starts with a label such as `NEW:` |
| `debug-code` | `debugger;` `breakpoint()` `print("DEBUG", x)` | 🟢 `safe` |
| `debug-code` | `console.log(user)` with no debug marker | 🔵 `manual` |
| `dead-code` | `// const old = load();` | 🟡 `review` |
| `stray-file` | `FIX_SUMMARY.md`, `app.js.bak` | 🟡 `review` |
| `placeholder` | `// ... existing code ...` | 🔵 `manual`: real code may be missing |

- 🟢 **safe**: removed by `--fix`
- 🟡 **review**: removed only by `--fix --all`
- 🔵 **manual**: shown to you, never removed

The table shows the usual level. If removing something could break your code, diffbroom picks a more careful one.

**Languages:** JavaScript, TypeScript, JSX, Python, Go, Rust, Java, Kotlin, C, C++, C# and Swift. Debug code is found in JavaScript, TypeScript, Python, Go and Rust.

## Use it with your AI agent

**Claude Code:** install the plugin.

```
/plugin marketplace add abdurrehman616/diffbroom
/plugin install diffbroom@diffbroom
```

Then ask: *"Clean up this branch with diffbroom."* The agent removes the safe findings with the tool, then checks the rest one by one.

**Other agents that support skills:** copy the [`skills/diffbroom`](skills/diffbroom) folder into your agent's skills folder.

## Use it in CI

This GitHub Actions workflow fails a pull request that still has leftovers. Save it as `.github/workflows/diffbroom.yml`:

```yaml
name: diffbroom
on: pull_request

permissions:
  contents: read

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npx --yes github:abdurrehman616/diffbroom --check --base "origin/$GITHUB_BASE_REF"
```

## Is it safe?

- **It checks only what you added.** Older code is left alone.
- **It checks its own work.** Before saving a file, it confirms that nothing changed except what it meant to remove. If it can't, it leaves the file as it was.
- **You can undo it.** Backups are kept inside your `.git` folder.
- **It works offline.** Once installed, it uses no network, no AI model and no tracking.

It was tried on about 18,000 files (3 million lines) of existing Python, JavaScript, TypeScript and C. It marked 13 things safe to remove, and 10 of them were real breakpoints. Every cleaned Python, JavaScript and TypeScript file that could be checked was still valid code.

## FAQ

<details>
<summary><b>Why not just tell the AI to stop?</b></summary>
<br>

It helps, but [many people report](https://github.com/anthropics/claude-code/issues/65961) that written instructions get ignored. diffbroom checks the result, so it doesn't depend on the AI following a rule.

</details>

<details>
<summary><b>Why doesn't it use AI?</b></summary>
<br>

Fixed rules are fast and free, and give the same answer every time. If you want judgement on the harder cases, use it through your AI agent.

</details>

<details>
<summary><b>How do I keep a line it wants to remove?</b></summary>
<br>

Put `diffbroom-ignore` in a comment on that line or just above it.

</details>

<details>
<summary><b>What does it miss?</b></summary>
<br>

It looks for known English phrases and patterns. It won't catch comments that are only too long, or notes in other languages, and it sometimes flags a good comment. Please [report wrong findings](https://github.com/abdurrehman616/diffbroom/issues/new/choose).

</details>

## Contributing

The most useful help is an example of something it got wrong: [open an issue](https://github.com/abdurrehman616/diffbroom/issues/new/choose). To change the code, read [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, read [SECURITY.md](SECURITY.md).

If diffbroom saved you some time, a ⭐ helps other people find it.

## License

[MIT](LICENSE)
