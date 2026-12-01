# Hook facts (live test 2026-11-30, agy 1.5.20 desktop + CLI)

Plugin `agy-mascot` 0.1.0 (Task 1 bridge) installed with a temporary collector on 127.0.0.1:47900.

## Desktop conversation (`d6bb2367…`, prompt "请运行 dir 命令，列出当前目录")
Sequence: SessionStart → PreInvocation → PreToolUse(run_command "dir") → PostToolUse → PostInvocation → PreInvocation → PostInvocation → Stop.
- **Desktop fires `Stop`**: `terminationReason: "NO_TOOL_CALL"`, `fullyIdle: true`, no error. → The registry's `desktopStopFallbackMs` fallback is NOT needed (leave it off).
- **Desktop fires `PreToolUse`** with `toolCall` (label "运行 dir").
- `SessionStart` fires on desktop too.
- Bridge latency (hook → collector): 35–95 ms.

## CLI conversation (Orca Gemini worker `99b04918…`)
Same event shapes; `store: "cli"`; ends with `Stop` `NO_TOOL_CALL`, `fullyIdle: true`. Orca's own hooks kept working alongside ours (the worker reported normally).

## Approval waiting
The user runs Antigravity in turbo mode: commands auto-run, approvals almost never happen. In this test `run_command` took 6 s between PreToolUse and PostToolUse with no approval at all — so the 4 s "maybe-waiting" heuristic would be a false positive. Decision (Claude, 2026-11-30): `MAYBE_WAITING_MS` default raised to 30000 and the heuristic is configurable (`maybeWaiting: false` disables it).
