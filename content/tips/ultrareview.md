---
title: "When to run /code-review ultra, the cloud review"
summary: "The cloud review takes about 5 to 15 minutes and typically costs $5 to $25 after any free runs. What it needs, and when to run it."
category: "Workflow"
date: "2026-04-24"
tags: ["code-review", "ultrareview", "cloud-agents"]
verifiedAgainstCli: "2.1.358"
verifiedAt: "2026-12-24"
---

`/code-review ultra` runs a fleet of reviewer agents in a cloud sandbox and reports the bugs they could reproduce and verify. `/ultrareview` still works as an alias. It is a [research preview](https://code.claude.com/docs/en/ultrareview), so prices and limits may change.

```text
/code-review ultra
/code-review ultra 1234
```

The first line reviews your branch against the default branch, including uncommitted changes, and uploads the repository state to the sandbox. The second reviews a pull request on `github.com` and uploads nothing from your machine.

**Price:** Pro, Max and Ultra plans get 3 free runs per account, once. Team and Enterprise plans get none. After that, a review typically costs $5 to $25 in usage credits, on top of your plan. The launch dialog shows your remaining free runs or the estimated cost first. A review you stop early still uses a free run.

**Needs:** a claude.ai login, and usage credits turned on for paid runs. On Amazon Bedrock, Google Cloud's Agent Platform and Microsoft Foundry, the command runs a local review instead. Organizations with zero data retention cannot use it.

**Run it** before you merge a substantial change, where a missed bug would cost more than the review. **Skip it** while you iterate. Plain `/code-review` runs locally, takes seconds to a few minutes and counts toward normal usage.

**In scripts,** use `claude ultrareview`, which waits and prints the findings. It exits with 0 when the review completes, even if it found bugs, so check the output and not only the exit code.

This tip used to suggest `/ultraplan`. That command was removed. Use [plan mode](https://code.claude.com/docs/en/permission-modes#analyze-before-you-edit-with-plan-mode) with `/plan` instead.
