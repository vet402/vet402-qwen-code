import fs from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { runPreToolUse } from "../policy.ts"
import { startMock, resource, decision } from "./http_mock.ts"

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
const hooks = JSON.parse(fs.readFileSync(path.join(root, "hooks/hooks.json"), "utf8"))
const group = hooks.hooks.PreToolUse[0]

describe("shipping a broken guard must fail tests", () => {
  it("matcher removed: run_shell_command would not hit the hook", () => {
    const broken = group.matcher.replace("run_shell_command", "ShellNever")
    assert.equal(new RegExp(broken).test("run_shell_command"), false)
    assert.equal(new RegExp(group.matcher).test("run_shell_command"), true)
  })

  it("onFailure removed: wiring must keep block", () => {
    assert.equal(group.hooks[0].onFailure, "block")
  })

  it("BLOCK changed to allow would let a bad payment through policy", async () => {
    const server = await startMock((p) =>
      p.startsWith("/api/v1/resolve")
        ? resource("GET", "bb".repeat(32))
        : decision("BLOCK", ["l0_fail"]),
    )
    try {
      process.env.VET402_QWEN_API = server.baseUrl
      process.env.NO_PROXY = "*"
      const out = await runPreToolUse({
        hook_event_name: "PreToolUse",
        tool_name: "run_shell_command",
        tool_input: { command: "mppx https://bad.example/a" },
      })
      assert.equal(out.hookSpecificOutput?.permissionDecision, "deny")
    } finally {
      await server.close()
    }
  })
})