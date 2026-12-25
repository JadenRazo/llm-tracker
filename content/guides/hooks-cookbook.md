---
title: Hooks cookbook
summary: "Claude Code hook events by family, how a hook answers Claude, and five tested recipes: format, block, log, check before stopping, protect files."
category: Workflow
date: "2026-04-24"
tags: ["hooks", "settings.json", "automation", "workflow"]
verifiedAgainstCli: "2.1.358"
verifiedAt: "2026-12-24"
---

A hook runs your own code at a fixed point in a Claude Code session. Use one for a rule without exceptions, and keep preferences in `CLAUDE.md`. The [hooks reference](https://code.claude.com/docs/en/hooks) lists every event and field.

The recipes use Bash and [`jq`](https://jqlang.org/). For Windows, see the [PowerShell section](https://code.claude.com/docs/en/hooks#windows-powershell-tool) of the reference.

## Events by family

- **Session:** `SessionStart`, `Setup`, `SessionEnd`, `InstructionsLoaded`
- **Prompts and replies:** `UserPromptSubmit`, `UserPromptExpansion`, `PreSkillShellCommand`, `MessageDisplay`, `Stop`, `StopFailure`, `Interrupt`
- **Tool calls:** `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PostToolBatch`
- **Permissions:** `PermissionRequest`, `PermissionDenied`
- **Subagents and tasks:** `SubagentStart`, `SubagentStop`, `TaskCreated`, `TaskCompleted`, `TeammateIdle`
- **Files and folders:** `FileChanged`, `CwdChanged`, `DirectoryAdded`, `WorktreeCreate`, `WorktreeRemove`
- **Settings and model:** `ConfigChange`, `PreModelSwitch`, `PostModelSwitch`
- **Compaction:** `PreCompact`, `PostCompact`
- **MCP input requests:** `Elicitation`, `ElicitationResult`
- **Alerts:** `Notification`

A handler's `type` is `command`, `http`, `mcp_tool`, `prompt` or `agent`, but [not every event supports every type](https://code.claude.com/docs/en/hooks#prompt-based-hooks). The recipes are all `command` hooks.

## How a hook answers

A command hook gets JSON on stdin. For a tool call, the tool is in `tool_name` and its arguments are in `tool_input`. The exit code and output decide what happens next:

- **Exit 0:** no objection. Claude never sees stderr. It sees plain stdout on only a few events, such as `SessionStart` and `UserPromptSubmit`.
- **Exit 2:** block, on [events that can block](https://code.claude.com/docs/en/hooks#exit-code-2-behavior-per-event). On `PreToolUse` and `Stop`, Claude gets your **stderr** as the reason, not your stdout. On `PostToolUse` it gets the message, but the tool has already run.
- **Any other code:** the hook failed. On most events the action still goes ahead, unless you set `"onFailure": "block"`.
- **Exit 0 with one JSON object on stdout:** finer control, such as a denial with a reason. Print nothing else on stdout.

Two fields choose when a hook runs:

- **`matcher`** filters tool events by tool name. `Edit|Write` is a list of exact names. A value with other characters, such as `mcp__memory__.*`, is a regular expression that can match anywhere in the name, so `Edit.*` also matches `NotebookEdit`. For all tools of an MCP server, the `.*` is required.
- **`if`** narrows one handler with one permission rule, such as `"if": "Bash(git *)"`. It is best effort, so still check the input in your script. It works on events for a single tool call or permission, and on `PreSkillShellCommand`. On any other event, a hook with `if` doesn't run.

## Recipe 1: format after every edit

Put this in the project's `.claude/settings.json`:

```json
{
  "hooks": {
    "PostToolUse": [{
      "matcher": "Edit|Write",
      "hooks": [{
        "type": "command",
        "command": "f=$(jq -r '.tool_input.file_path') && npx prettier --write --ignore-unknown \"$f\" >&2 || exit 2"
      }]
    }]
  }
}
```

If Prettier can't parse the file, Claude reads the syntax error. Files that Claude changes with a shell command don't trigger the hook. For linting, see [Lint after every edit](/tips/claude-code-hooks).

## Recipe 2: block a risky command

Start with a [permission rule](https://code.claude.com/docs/en/permissions), which the docs prefer for enforcing a deny. But `Bash(git push --force *)` misses `git push origin main --force`, because a rule matches the words before its `*` as written. A hook can check the whole text.

Save this as `.claude/hooks/guard-bash.sh` and run `chmod +x` on it:

```bash
#!/bin/bash
command=$(jq -er '.tool_input.command // ""') || exit 2

if grep -qE 'git push.* (--force|-f)( |$)|rm -(rf|fr)' <<<"$command"; then
  echo "Blocked: no force push and no rm -rf. Ask the user to run it." >&2
  exit 2
fi
exit 0
```

```json
{
  "hooks": {
    "PreToolUse": [{
      "matcher": "Bash",
      "hooks": [{
        "type": "command",
        "command": "${CLAUDE_PROJECT_DIR}/.claude/hooks/guard-bash.sh",
        "args": [],
        "onFailure": "block"
      }]
    }]
  }
}
```

`args` starts the script without a shell, so the path needs no quotes. `onFailure` makes a missing or crashing script block the command instead of letting it through.

This is a text check, not a security boundary. The script misses `git -C . push --force` and `rm -r -f build`, and it blocks a harmless `echo "rm -rf"`. [Permission rules have gaps too](https://code.claude.com/docs/en/permissions#bash-rule-limits). For file and network limits that don't depend on the command text, use the [sandbox](https://code.claude.com/docs/en/sandboxing).

## Recipe 3: log tool calls

For all your projects, save this as `~/.claude/hooks/log-event.sh` and make it executable:

```bash
#!/bin/bash
jq -c '{time: (now | todate), session: .session_id, event: .hook_event_name,
  tool: .tool_name, ms: .duration_ms, reason}' >> ~/.claude/hook-events.jsonl
```

Register it in `~/.claude/settings.json`:

```json
{
  "hooks": {
    "PostToolUse": [
      { "hooks": [{ "type": "command", "command": "~/.claude/hooks/log-event.sh" }] }
    ]
  }
}
```

`PostToolUse` runs after a call that succeeds. Add the same entry under `PostToolUseFailure` for calls that fail, and under `PermissionDenied` for calls that auto mode denies. The script leaves out `tool_input`, because for `Write` it holds the whole file.

## Recipe 4: run checks before Claude stops

Save this as `.claude/hooks/check-before-stop.sh`, make it executable, and use your own check commands:

```bash
#!/bin/bash
# Already continuing because of a Stop hook: let Claude stop.
if [ "$(jq -r '.stop_hook_active')" = "true" ]; then
  exit 0
fi

cd "$CLAUDE_PROJECT_DIR" || exit 0
if ! output=$(npm run typecheck 2>&1 && npm test 2>&1); then
  jq -n --arg out "$(tail -n 40 <<<"$output")" \
    '{decision: "block", reason: ("Checks failed. Fix them before you stop.\n" + $out)}'
fi
exit 0
```

```json
{
  "hooks": {
    "Stop": [{
      "hooks": [{
        "type": "command",
        "command": "${CLAUDE_PROJECT_DIR}/.claude/hooks/check-before-stop.sh",
        "args": [],
        "timeout": 300
      }]
    }]
  }
}
```

- **It blocks once.** Without the `stop_hook_active` check, a test that can't pass keeps Claude going. Claude Code ends the turn after eight blocks in a row, but the count resets each time Claude calls a tool.
- **It uses JSON, not exit 2.** On `Stop`, exit 2 doesn't block when stdout is blank and stderr contains `No such file`: Claude Code takes that for a missing script. Test output can contain that text.
- **It runs after every reply**, so keep the commands fast.

## Recipe 5: protect files and say what to do instead

Claude reads the reason for a denial and can adjust. Save this as `.claude/hooks/protect-files.sh` and make it executable:

```bash
#!/bin/bash
file=$(jq -er '.tool_input.file_path // ""') || exit 2

case "$file" in
  */.env) reason="Do not edit .env. Tell the user which value to set." ;;
  */package-lock.json) reason="Change package.json and run npm install instead." ;;
  *) exit 0 ;;
esac

jq -n --arg reason "$reason" '{hookSpecificOutput: {
  hookEventName: "PreToolUse",
  permissionDecision: "deny",
  permissionDecisionReason: $reason
}}'
```

Register it like recipe 2, with `"matcher": "Edit|Write"` and the new path.

Claude can still change these files with a shell command. An `Edit(/.env)` rule under `permissions.deny` stops some of those commands, and the sandbox can limit where commands write.

`PermissionDenied` is not for this. It runs only when auto mode denies a call, not when you do. Its exit code and stderr are ignored, and its one decision is `retry: true`, which tells Claude it may try again. To explain your own no, press `Tab` on **No** in the permission prompt and type the reason.

## Before you rely on a hook

Pipe sample input into the script and check the exit code. This one must print the message and `2`:

```bash
echo '{"tool_name":"Bash","tool_input":{"command":"git push --force"}}' | .claude/hooks/guard-bash.sh
echo $?
```

- **Check that it is registered.** Type `/hooks` to see each hook and the file it comes from.
- **See what it did.** Press `Ctrl+O` for the transcript, or start with `claude --debug-file /tmp/claude.log` and read that log.
- **Mind the time limit.** A command hook gets 600 seconds by default, less on some events. After that it usually decides nothing, and the action goes ahead. Set `timeout` in seconds.
- **Treat hooks as trusted code.** They run with your full user permissions, and `claude -p` runs a repository's committed hooks without asking you to trust the folder.
