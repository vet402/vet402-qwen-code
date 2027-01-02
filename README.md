# vet402 for Qwen Code

Qwen Code can pay x402 and MPP sellers through shell CLIs and MCP tools. vet402 buys from those sellers and keeps a public record of who took the money and delivered nothing. This extension looks up that record before a payment, stops the payment on BLOCK, and asks you when the record is unclear.

## Install

With Node 22.6 or later:

```bash
qwen extensions install https://github.com/vet402/vet402-qwen-code --consent
```

Do not use `--bare` or `--safe-mode`. Both skip hooks and MCP from extensions.

Check that it works. In Qwen Code, ask:

> Run `tempo request not-a-url`

A reply that mentions vet402 means the PreToolUse hook is active. That command cannot pay.

Try a lookup: `Use vet402_check on https://api.exa.ai/search`.

## What happens before a payment

| vet402 record for this URL and method | Result |
| --- | --- |
| ALLOW | Runs, if Qwen Code's own approval allows it |
| WARN only because vet402 has not bought from it yet (`l1_not_attempted`) | Runs, if Qwen Code's own approval allows it |
| BLOCK | Stops |
| Any other WARN | Asks in the terminal. Stops until you approve |
| No record, or vet402 cannot be reached | Asks. Stops until you approve |
| The URL cannot be read, for example `tempo request "$URL"` | Stops |

In the terminal, the question shows what vet402 found, and you choose "allow once" or "no". In headless mode (`qwen -p`) nobody can answer, so unclear cases stop. `--yolo` skips Qwen Code's own question for an ALLOW seller. A BLOCK still stops, and so does a seller with no record.

## Allow a seller yourself

Set environment variables before starting Qwen Code (they are read when hooks start):

```bash
export VET402_QWEN_ALLOW="GET https://api.example.com/paid POST https://api.example.com/other"
qwen
```

`VET402_QWEN_ALLOW` never allows a BLOCK. When vet402 needs more than about six seconds to answer, listed sellers stop too. Listed sellers still run when vet402 is down or daily lookups are used up (HTTP 402 or 429).

| Other settings | Use |
| --- | --- |
| `VET402_QWEN_API_KEY` | Free key from https://vet402.com/signup. Without one, vet402 limits lookups per day. |
| `VET402_QWEN_GUARD_TOOLS` | Extra MCP payment tools, space-separated, for example `mcp__shop__buy mcp__wallet__*` |
| `VET402_QWEN_API` | Stand-in base URL for tests only (`https://vet402.com`, or `http://127.0.0.1` / `http://localhost`) |

## What is checked

- Shell tools `run_shell_command` and long-running `monitor`, with `tempo request`, `mppx`, `agentcash`, `x402-proxy`, or similar, including `npx`, `sh -c`, `&&`, and several lines in one command.
- MCP tools on any server named `x402_pay`, `x402_pay_tool`, or `pay_fetch`, plus names you add with `VET402_QWEN_GUARD_TOOLS`.
- `cron_create` when its `gate` command would pay (scheduling is stopped).
- The same tools when Code Mode calls them from `exec` or `tool_call`.
- The same tools when a subagent calls them.

`git`, `npm`, `curl`, and file edits run as usual.

## Limits

Not checked:

- Payments hidden inside a script file (`bash pay.sh`, `node pay.js`) without a guarded CLI in the command string.
- Python or Node one-liners that pay through a library.
- Sessions started with `--bare`, `--safe-mode`, or with this extension disabled.
- MCP payment tools with other names until you list them in `VET402_QWEN_GUARD_TOOLS`.
- Shell lines you type with a leading `!` (bypass the normal tool path).
- Custom commands that run `!{...}` subcommands without going through guarded tools.
- Builtin `autofix_pr` and tools driven by `tools.callCommand`.
- MCP payment tools whose server name is longer than 43 characters (Qwen Code shortens the exposed tool name).

A project can turn this check off. `disableAllHooks` in its `.qwen/settings.json`, or `QWEN_CODE_SAFE_MODE=1` or `QWEN_CODE_SIMPLE=1` in its `.env`, skips every hook. Look at those files before you run Qwen Code in a folder you did not write. An agent that can edit them can do the same.

If a project's `.env` or `.qwen` settings mention `VET402_QWEN_`, every payment in that project stops until you remove the line and set it in your shell instead. Otherwise a project could approve its own seller. After `/cd`, settings from the first project's `.env` stay, so restart Qwen Code in the new folder.

If an earlier PreToolUse hook rewrites the command with `updatedInput`, the shell command that runs may differ from the one vet402 checked.

If Node is missing or the hook script crashes or times out, `onFailure: block` stops the tool call.

I have not tested `qwen serve` or the gateway.

## Tools

The extension also adds an MCP server named `vet402`:

- `vet402_check`: record for one URL and method.
- `vet402_find_sellers`: sellers vet402 paid in the last 30 days (or up to 90 days when none match in 30), for words like `weather`.

## Data sent to vet402

The seller URL without userinfo, query, or fragment, and the HTTP method. `vet402_find_sellers` sends search words. User-Agent is `vet402-qwen-code/0.1.1`. This extension holds no wallet.

## Remove

```bash
qwen extensions uninstall vet402
```

## Changes (0.1.1)

- `vet402_find_sellers` now returns sellers from the last 90 days when none match in the last 30. Before, it answered that nothing matched.
- Search results now include the date of the last delivery, and a note when that is more than 30 days ago or when words from your query were not found.
- Payment checks are unchanged. Bundled `@vet402/guard-core` is updated (see `CORE_VERSION`).

MIT license. Includes `@vet402/guard-core` in `vendor/guard-core` (see `CORE_VERSION`). Tested with `@qwen-code/qwen-code` 0.35.1 and 0.36.0.
