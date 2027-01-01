import fs from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { evaluateBeforeTool, MONITOR_TOOL, SHELL_TOOL } from "../policy.ts"
import * as client from "../client.ts"
import { startMock, SELLER, decision, resource } from "./http_mock.ts"

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
const hooks = JSON.parse(fs.readFileSync(path.join(root, "hooks/hooks.json"), "utf8"))
const matcher = new RegExp(hooks.hooks.PreToolUse[0].matcher)

const BAD_CMD = "tempo request https://bad.example/block"
const GOOD_CMD = "mppx https://good.example/a"

async function blocked(tool: string, args: Record<string, unknown>): Promise<boolean> {
  client.clearLookupCache()
  const server = await startMock((path) =>
    path.startsWith("/api/v1/resolve")
      ? { kind: "json", status: 200, body: resource("GET") }
      : { kind: "json", status: 200, body: decision("BLOCK", ["l0_fail"]) },
  )
  client.configureClient({ api: server.baseUrl })
  try {
    const result = await evaluateBeforeTool(tool, args)
    return result.kind !== "pass"
  } finally {
    await server.close()
  }
}

describe("fix1 regressions (monitor and matcher)", () => {
  it("matcher blocks monitor before fix would have skipped it", () => {
    const legacy = /^(run_shell_command|Bash|mcp__.+)$/
    assert.equal(legacy.test(MONITOR_TOOL), false, "old matcher let monitor through")
    assert.equal(matcher.test(MONITOR_TOOL), true, "current matcher covers monitor")
  })

  it("monitor BLOCK stops like run_shell_command", async () => {
    const shellStopped = await blocked(SHELL_TOOL, { command: BAD_CMD })
    const monitorStopped = await blocked(MONITOR_TOOL, { command: BAD_CMD })
    assert.equal(shellStopped, true)
    assert.equal(monitorStopped, true)
  })

  it("monitor ALLOW passes like run_shell_command", async () => {
    client.clearLookupCache()
    const server = await startMock((path) =>
      path.startsWith("/api/v1/resolve")
        ? { kind: "json", status: 200, body: resource("GET") }
        : { kind: "json", status: 200, body: decision("ALLOW", ["l0_pass"]) },
    )
    client.configureClient({ api: server.baseUrl })
    try {
      const shell = await evaluateBeforeTool(SHELL_TOOL, { command: GOOD_CMD })
      const monitor = await evaluateBeforeTool(MONITOR_TOOL, { command: GOOD_CMD })
      assert.equal(shell.kind, "pass")
      assert.equal(monitor.kind, "pass")
    } finally {
      await server.close()
    }
  })
})

describe("tool_call bridge (policy layer)", () => {
  it("guards the deferred target name, not the tool_call envelope", async () => {
    const payArgs = { url: SELLER }
    const blockedDirect = await blocked("mcp__pay__x402_pay", payArgs)
    const envelope = await evaluateBeforeTool("tool_call", { name: "mcp__pay__x402_pay", arguments: payArgs })
    assert.equal(blockedDirect, true)
    assert.equal(envelope.kind, "pass", "hooks fire on the inner tool via the scheduler, not on tool_call")
  })
})