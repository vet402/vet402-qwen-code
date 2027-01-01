# Payment tools checked by default

| Package | Tool as Qwen Code names it | URL argument | Read in |
| --- | --- | --- | --- |
| `@cryptoapis-io/mcp-x402-pay` 0.6.1 | `mcp__<server>__x402_pay` | `url` | package/dist/tools/x402-pay/schema.js:14 |
| `@cryptoapis-io/mcp-x402-pay` 0.6.1 | `mcp__<server>__x402_pay_tool` | none: it starts another MCP server | package/dist/tools/x402-pay-tool/index.js |
| `agent402-mcp` 0.23.10 | `mcp__<server>__pay_fetch` (`pay.fetch`), often `pay_fetch_<7 characters>` when Qwen shortens the name | `url` | package/index.d.ts, host chunk-YESPCEDP.js |
| Qwen Code 0.35.1 | `cron_create` | `gate` shell command (optional) | chunks/cron-create-FPRDCHTC.js |
| Qwen Code 0.35.1 | `run_shell_command` | read from `command` | packages/core/src/tools/tool-names.ts:28 |
| Qwen Code 0.35.1 | `monitor` | read from `command` | packages/core/src/tools/monitor.ts:410 |
| Qwen Code 0.35.1 | `Bash` | hook matcher alias only | packages/core/src/permissions/rule-parser.ts:85 |
| Qwen Code 0.35.1 | `tool_call` | defers to inner tool via scheduler | packages/core/src/tools/tool-call.ts:294 |

`x402_discover` from the first package only lists sellers, so it is not checked.

# Qwen Code behavior this plugin relies on

| Behavior | Read in |
| --- | --- |
| PreToolUse hooks receive `tool_name` and `tool_input` | packages/core/src/hooks/types.ts:1007 |
| Shell payments use `run_shell_command` with `{ command }` | packages/core/src/tools/shell.ts |
| `permissionDecision` `deny` or `ask` stops the tool, and `ask` becomes `deny` headless | docs/users/features/hooks.md |
| `onFailure: "block"` stops the call when the hook fails | docs/users/features/hooks.md |
| Hook commands in extensions must use `${CLAUDE_PLUGIN_ROOT}` | packages/core/src/extension/variables.ts:130 |
| `--bare` and `--safe-mode` load no hooks | packages/cli/src/config/hook-reload.ts:38 |
| Later PreToolUse hooks win on `updatedInput` | packages/core/src/hooks/hookAggregator.ts:486 |
| Code Mode `exec` dispatches inner tools through the scheduler (real tool names in hooks) | packages/core/src/tools/exec.ts:98, packages/core/src/code-mode/scheduler.test.ts:688 |

# vet402 API

`GET /api/v1/resolve`, `GET /api/v1/resources/<id>/decision`, `GET /api/v1/find`