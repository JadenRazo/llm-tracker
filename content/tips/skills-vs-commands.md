---
title: "Custom commands are now skills: what to change"
summary: "Files in .claude/commands still work. Move one to .claude/skills when it needs more than one file, and check who may run it."
category: "Setup"
date: "2026-04-24"
tags: ["skills", "commands", "migration"]
verifiedAgainstCli: "2.1.358"
verifiedAt: "2026-12-24"
---

Custom commands have been merged into [skills](https://code.claude.com/docs/en/skills). A file such as `.claude/commands/deploy.md` keeps working, and Claude can run it without you typing `/deploy`, the same as a skill. Write new ones as skills, because a skill can do two more things:

- **Hold more files.** Scripts, examples and reference docs can sit next to `SKILL.md`.
- **Use two more fields.** `name` and `paths` work only in skills. Command files accept the other frontmatter fields.

If a skill and a command share a name, the skill runs.

## Move a command

```sh
mkdir -p .claude/skills/deploy
git mv .claude/commands/deploy.md .claude/skills/deploy/SKILL.md
```

The folder name becomes the command, so you still type `/deploy`. Then check the frontmatter:

```yaml
---
description: Deploy the application to production
disable-model-invocation: true
allowed-tools: Bash(git status *) Bash(git diff *)
---
```

- `description` helps Claude decide when to use the skill. Put the main use first, because long text is cut in the skill listing.
- `disable-model-invocation: true` stops Claude from running the skill on its own. Set it for anything with side effects, such as a deploy.
- `allowed-tools` is not a restriction. It lets Claude use the listed tools without asking you. To block tools, use `disallowed-tools`.

Spell the fields exactly. Claude Code ignores a field it does not recognize and reports no error.

Keep `SKILL.md` under 500 lines and move detailed reference material to separate files. The [frontmatter reference](https://code.claude.com/docs/en/skills#frontmatter-reference) lists every field.
