---
title: "Fork the conversation instead of briefing a new subagent"
summary: "A fork starts with your whole conversation. Use /subtask when you want the result back here, and /fork for a separate session."
category: "Workflow"
date: "2026-04-24"
tags: ["subagents", "fork", "prompt-cache"]
verifiedAgainstCli: "2.1.358"
verifiedAt: "2026-12-24"
---

A normal subagent starts with a fresh context. It does not see your conversation or the files Claude has already read. A [fork](https://code.claude.com/docs/en/sub-agents#fork-the-current-conversation) inherits the whole conversation so far, with the same system prompt, tools and model.

In the terminal, two commands do this:

- `/subtask <task>` starts a forked subagent in the background. Its tool calls stay out of your conversation, and only its final result comes back.
- `/fork [prompt]` copies the conversation into a new background session, listed in `claude agents`. Its work does not come back on its own.

```text
/subtask draft unit tests for the parser changes so far
```

Before 2.1.212, `/fork` did what `/subtask` does now. It still does if you turn agent view off.

**Fork when** a new subagent would need too much background, or when you want to try several approaches from the same starting point.

**Use a normal subagent when** the task needs a different model or tool set, or a view that your conversation has not shaped.

**Cost:** a fork's first request reads the prompt cache of your conversation, so it costs less than a fresh subagent that needs the same context. It is not free. Cached input is billed at a [lower rate](https://platform.claude.com/docs/en/about-claude/pricing), which depends on the model.

You no longer need `CLAUDE_CODE_FORK_SUBAGENT=1`. Forks are on by default, and Claude can start one on its own. To stop that, add a deny rule to your settings:

```json
{
  "permissions": {
    "deny": ["Agent(fork)"]
  }
}
```
