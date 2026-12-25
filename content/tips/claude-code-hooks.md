---
title: "Lint after every edit with a Claude Code hook"
summary: "A PostToolUse hook that runs ESLint on each file Claude edits and hands the errors it can't fix back to Claude."
category: "Claude Code"
date: "2025-01-15"
tags: ["hooks", "lint", "settings.json"]
verifiedAgainstCli: "2.1.358"
verifiedAt: "2026-12-24"
---

A `PostToolUse` hook runs after a tool call succeeds, so it can lint a file right after Claude edits it. You need [`jq`](https://jqlang.org/) and ESLint in the project. Put this in `.claude/settings.json` at the project root:

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [
          {
            "type": "command",
            "command": "f=$(jq -r '.tool_input.file_path') && cd \"$CLAUDE_PROJECT_DIR\" && npx eslint --fix \"$f\" >&2 || exit 2"
          }
        ]
      }
    ]
  }
}
```

How it works:

- **The path comes from stdin.** Claude Code sends the hook a JSON object, and `jq` reads `tool_input.file_path` from it.
- **`--fix` repairs what it can.** ESLint prints only the problems that remain.
- **Exit 2 shows stderr to Claude.** ESLint itself prints to stdout and exits 1 on an error, so `>&2` and `exit 2` pass its findings on. The edit stays, because the tool has already run.

To test it, ask Claude to add an unused variable to a file, if your rules forbid that. Type `/hooks` to check that the hook is registered.

Two limits. The hook doesn't run when Claude changes a file with a shell command. And don't put it in `~/.claude/settings.json`: there it covers all your projects, also those without ESLint.

More recipes: [Hooks cookbook](/guides/hooks-cookbook).
