---
title: "How to set up Claude Code well"
summary: "The files and settings worth adding first, what each one does, and what to leave for later. Commands and settings are checked against the official docs."
category: Setup
date: "2026-04-24"
tags: ["claude-code", "settings", "permissions", "skills", "mcp", "hooks"]
verifiedAgainstCli: "2.1.358"
verifiedAt: "2026-12-24"
---

Claude Code works without any setup. Add the steps below one at a time, when you need them. Not installed yet? Start with the [clean install and first run](/guides/claude-code-setup).

## 1. Write a short `CLAUDE.md`

Claude reads it at the start of every session. `~/.claude/CLAUDE.md` holds your preferences for every project. `CLAUDE.md` in a repository holds the team's instructions.

Run `/init` to get a first version, then cut it down to what Claude cannot find by reading the code:

```markdown
# Commands
- Run one test file: npm test -- path/to/file.test.ts
- Typecheck: npx tsc --noEmit

# Gotchas
- Integration tests need DATABASE_URL, see .env.example
```

Aim for under 200 lines. Longer files use more context, and Claude follows them less well. If the repository has an `AGENTS.md` and no `CLAUDE.md` or `CLAUDE.local.md`, Claude reads that. If it has both, put the line `@AGENTS.md` in `CLAUDE.md` to load both. More in [context engineering](/guides/context-engineering).

## 2. Create `~/.claude/settings.json`

This file holds your settings for every project:

```json
{
  "$schema": "https://json.schemastore.org/claude-code-settings.json",
  "permissions": {
    "ask": ["Bash(git push *)"],
    "deny": ["Read(.env)", "Read(.env.local)"]
  }
}
```

- The `$schema` line gives you autocomplete and checks in editors such as VS Code. The file must be strict JSON, without comments.
- The `ask` rule makes Claude Code confirm a `git push` with you, even in modes that would approve it.
- The `deny` rules block Claude's file tools and shell commands such as `cat .env`. They do not stop a script that opens the file itself. For that, also turn on the [sandbox](https://code.claude.com/docs/en/sandboxing).

Leave `model` out to use your account's default. If you set it, an alias such as `"opus"` moves to newer versions over time. Change effort with `/effort`, which saves a level for each model. Claude Code ignores a top-level `effortLevel` in your user settings for current models. The [settings reference](https://code.claude.com/docs/en/settings-reference) lists every key.

## 3. Choose a permission mode

The mode decides what runs without asking you. Press `Shift+Tab` in a session to switch.

- **`default`**, shown as Manual: asks before most edits and shell commands.
- **`acceptEdits`**: also runs file edits and common file commands in your working directory.
- **`plan`**: Claude explores and writes a plan before it edits.
- **`auto`**: a classifier model checks actions and blocks the ones it judges risky. New terminal sessions start here.
- **`dontAsk`**: refuses anything that would need a prompt. For locked-down CI and scripts.
- **`bypassPermissions`**: skips almost every check. Only for isolated containers and virtual machines.

To start in Manual mode instead, add `"defaultMode": "default"` inside `permissions` in your user settings. Deny rules hold in every mode. A line in `CLAUDE.md` is only guidance, so put hard limits in deny rules or hooks.

## 4. Lay out the project

```text
your-project/
├── CLAUDE.md                  # team instructions
├── CLAUDE.local.md            # your private notes, not committed
├── .mcp.json                  # MCP servers for the team
└── .claude/
    ├── settings.json          # team permissions, hooks and env
    ├── settings.local.json    # your own overrides, not committed
    ├── rules/                 # instructions split by topic or path
    ├── skills/<name>/SKILL.md # procedures you reuse
    └── agents/<name>.md       # custom subagents
```

`.mcp.json` belongs in the project root, not inside `.claude/`. Commit everything except the two personal files, and add those to `.gitignore`. When a key is set twice, local settings win over project settings, and project settings win over your user settings. Lists such as `permissions.allow` are combined.

## 5. Turn repeated instructions into skills

If you keep pasting the same steps into the chat, save them as a skill. Claude sees only the name and description until it uses the skill. Save this as `.claude/skills/release-notes/SKILL.md`:

```markdown
---
name: release-notes
description: Drafts release notes from the commits since the last tag. Use when the user asks for release notes.
---

1. Run `git describe --tags --abbrev=0` to find the last tag.
2. List the commits since that tag.
3. Write one line for each change a user would notice. Skip refactors and chores.
```

Type `/release-notes` to run it, or let Claude pick it. For anything with side effects, such as a deploy, add `disable-model-invocation: true`, so that it runs only when you ask. See [skills and commands](/tips/skills-vs-commands).

## 6. Add one or two hooks

Hooks run your own commands at fixed points. Use them for steps that must always happen. This one formats each file Claude edits, and runs the typecheck when Claude wants to finish:

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [
          {
            "type": "command",
            "command": "f=$(jq -r '.tool_input.file_path') && npx prettier --write --ignore-unknown \"$f\""
          }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "jq -e '.stop_hook_active' >/dev/null || npx tsc --noEmit 1>&2 || exit 2"
          }
        ]
      }
    ]
  }
}
```

Put it in `.claude/settings.json`. It needs `jq`, Prettier and TypeScript. Exit code 2 keeps Claude working and shows it the compiler errors. The `stop_hook_active` check lets Claude stop after one such round, so an error it cannot fix does not keep it going. More in the [hooks cookbook](/guides/hooks-cookbook).

## 7. Connect only the tools you use

If a service has a command line tool, such as `gh` for GitHub, start with that. For other systems, add an MCP server. Two from the official [MCP quickstart](https://code.claude.com/docs/en/mcp-quickstart):

```bash
# search the Claude Code docs, no sign-in needed
claude mcp add --transport http claude-code-docs https://code.claude.com/docs/mcp

# let Claude drive a browser, needs Node.js 18 or later
claude mcp add playwright -- npx -y @playwright/mcp@latest
```

A server is private to you and active only in the current project, unless you add `--scope user` or `--scope project`. Tool definitions load only when needed, but tool names load in every session, so turn off servers you do not use in the `/mcp` panel. Connect only servers you trust: outside content can carry prompt injection.

## 8. Add a status line

```text
/statusline show model name and context percentage with a progress bar
```

Claude Code writes the script and updates your settings. The status line runs on your machine and uses no API tokens.

## 9. What to leave for later

- **Custom subagents.** Define one when you keep starting the same kind of worker with the same instructions.
- **Hooks for preferences.** Preferences belong in `CLAUDE.md`.
- **`/code-review ultra`.** It runs in the cloud and needs usage credits after any free runs. `/code-review` checks your diff locally. See [when ultrareview is worth it](/tips/ultrareview).

## Verify

- `claude doctor` in your shell lists settings that Claude Code rejected.
- `/status` shows which settings files are active.
- `/context all` shows the loaded `CLAUDE.md` files under **Memory files**.
- `/hooks` and `/mcp` show your hooks and servers.
