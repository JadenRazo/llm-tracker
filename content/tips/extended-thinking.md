---
title: "Get deeper thinking for hard debugging"
summary: "Current Claude models decide how much to think. You steer the depth with an effort level, not a token budget, in the API and in Claude Code."
category: "Models"
date: "2025-02-03"
tags: ["thinking", "effort", "api"]
verifiedAgainstCli: "2.1.358"
verifiedAt: "2026-12-24"
---

On the current Opus and Sonnet models, thinking is always on and [adaptive](https://platform.claude.com/docs/en/build-with-claude/thinking/adaptive). The model decides for each request whether to think and for how long, and it can think again after each tool result. You steer the depth with the [effort level](https://platform.claude.com/docs/en/build-with-claude/effort). Both models default to `medium`.

The old fixed budget (`"type": "enabled"` with `budget_tokens`) returns a 400 error on Claude 4.7 and later models.

## In the API

Raise the effort for a hard bug:

```python
import anthropic

client = anthropic.Anthropic()

response = client.messages.create(
    model="claude-opus-5-6",
    max_tokens=16000,
    thinking={"type": "adaptive"},
    output_config={"effort": "high"},
    messages=[
        {
            "role": "user",
            "content": "Our nightly job fails on the last day of some months. "
            "It adds one month to the current date. What is the likely bug?",
        }
    ],
)

for block in response.content:
    if block.type == "text":
        print(block.text)
```

The [models overview](https://platform.claude.com/docs/en/models/overview) lists the current model ids. Thinking is billed as output tokens and counts toward `max_tokens`, so leave room for both.

## In Claude Code

- `/effort high` sets the level and saves it as your default for that model. To change only this session, run `/effort` and press `s` in the slider.
- `claude --effort high` sets it for one session.
- The word `ultrathink` in a prompt asks for deeper reasoning on that turn. Phrases such as "think hard" are read as ordinary text.

`high` fits work where edge cases are likely, such as fixing a bug in an existing codebase. Try it before `xhigh` or `max`. Those spend more tokens, and `max` is prone to overthinking.

To read summaries of the thinking, set `"showThinkingSummaries": true` in your settings and press `Ctrl+O`. The [model configuration page](https://code.claude.com/docs/en/model-config) has the details.
