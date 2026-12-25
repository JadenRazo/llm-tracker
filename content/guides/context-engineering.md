---
title: "Context engineering for long Claude Code sessions"
summary: "What fills the context window, what survives compaction, and when to compact, clear, rewind, plan or hand work to a subagent."
category: Workflow
date: "2026-04-24"
tags: ["context", "memory", "compaction", "claude-md", "plan-mode", "subagents"]
verifiedAgainstCli: "2.1.358"
verifiedAt: "2026-12-24"
---

The context window holds your messages, Claude's answers, the files it read, command output and your instructions. Every request sends the whole conversation again, so a focused context costs less.

Current models have a window of 1 million tokens in Claude Code. The conversation is compacted before that, near 400,000 tokens by default or later in some cases. `/autocompact 500k` sets another point for the current model, and `/autocompact auto` goes back to the default. See the [model configuration page](https://code.claude.com/docs/en/model-config).

## `CLAUDE.md` levels and load order

Files load from the broadest to the most specific:

1. **Managed:** a file your organization installs.
2. **User:** `~/.claude/CLAUDE.md`, for all your projects.
3. **Project:** `CLAUDE.md` or `.claude/CLAUDE.md`, shared with the team.
4. **Local:** `CLAUDE.local.md`, your private notes for this project.

Claude Code also reads the folders above the one you start in, from the top down. A `CLAUDE.md` in a subfolder loads later, when Claude first works with a file there.

All these files are added together. A later one does not replace an earlier one, and if two disagree, Claude may follow either. Aim for under 200 lines each. Splitting a file with `@path` imports saves no context, because imported files load too.

To load instructions only where they apply, put them in `.claude/rules/` with `paths`:

```markdown
---
paths:
  - "src/api/**/*.ts"
---

- Validate every request body.
- Use the standard error format.
```

A rule without `paths` loads at launch. Rules for all your projects go in `~/.claude/rules/`.

## Auto memory

Auto memory is what Claude writes down for itself. It is on by default in local sessions and lives in `~/.claude/projects/<project>/memory/`, one folder per repository, shared by all its worktrees.

- `MEMORY.md` is the index. Its first 200 lines or 25 KB load at the start, whichever comes first. Claude opens the other files when it needs them.
- That limit is for `MEMORY.md` only. It does not cut off your `CLAUDE.md`.
- To save something, say so: "remember that the API tests need a local Redis". For a rule the whole team needs, ask Claude to add it to `CLAUDE.md`.

Run `/memory` to read, edit or delete what was saved. Check it now and then, because an old note comes back in later sessions.

## What survives compaction

Compaction replaces the conversation with a summary.

- **Loaded again from disk:** the `CLAUDE.md` in your project root, rules without `paths`, auto memory, and the plan from plan mode.
- **Loaded again when needed:** rules with `paths`, and `CLAUDE.md` files in subfolders.
- **Can get lost:** detailed instructions you only typed in the chat.

If a rule must last, put it in `CLAUDE.md`. To steer the summary, run `/compact` yourself before a long new piece of work and say what to keep:

```text
/compact keep the API changes and the test commands
```

## Compact, clear, rewind or branch

- **Same task, long history:** `/compact`.
- **New, unrelated task:** `/clear`. With `/clear auth-fix` you name the old conversation, so you can find it in `/resume`.
- **Claude went the wrong way:** `/rewind`, or `Esc` twice with an empty prompt. Restore the code, the conversation or both.
- **Another approach:** `/branch` copies the conversation and keeps the original.
- **A quick side question:** `/btw`. The answer does not enter the conversation.

After two failed corrections, run `/clear` and write one better prompt with what you learned. The failed attempts are otherwise still in the context.

`/rewind` does not restore files that only a shell command changed, so keep using git.

## Plan before large changes

In plan mode Claude explores and writes a plan. Its file tools usually cannot edit until you approve, but a shell command it runs can still change files. Press `Shift+Tab` to reach plan mode, or start in it:

```bash
claude --permission-mode plan
```

`Ctrl+G` opens the plan in your editor. After you approve it, Claude goes on in the same conversation. To get an option that clears the planning context first, add this to `~/.claude/settings.json`:

```json
{
  "showClearContextOnPlanAccept": true
}
```

## Hand noisy work to a subagent

A subagent works in its own context window and returns only its result. Its requests still count toward your usage. Use one when the output is long and you will not need it again:

```text
Use a subagent to run the test suite and report only the failing tests with their error messages
```

A normal subagent does not see your conversation, so put what it needs in the request. When the side task needs everything you already discussed, use a fork:

```text
/subtask draft unit tests for the parser changes so far
```

A fork starts with the whole conversation and sends back only its final result. `/fork` is different: it copies the conversation into a separate background session. See [forks and subagents](/tips/fork-subagent).

## When a session feels off

1. `/context` shows what fills the window and suggests what to trim. `/context all` lists every item.
2. `/memory` shows notes that may be old or wrong.
3. `/doctor prompt-audit` checks your instruction files for problems.

## What to leave out

- **Long logs.** Let a subagent read the file and report the errors.
- **Facts Claude can read from the code**, such as the folder layout.
- **Secrets.** A project `CLAUDE.md` is shared through git and loads into every session.
- **Rules without exceptions.** `CLAUDE.md` is guidance. Use a [hook](/guides/hooks-cookbook) or a deny rule.

For the files themselves, see [how to set up Claude Code well](/guides/claude-code-best-setup).
