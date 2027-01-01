import fs from "node:fs"
import path from "node:path"
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
const hooks = JSON.parse(fs.readFileSync(path.join(root, "hooks/hooks.json"), "utf8"))
const group = hooks.hooks.PreToolUse[0]

describe("hook wiring cannot ship broken by accident", () => {
  it("onFailure is block so timeouts and crashes stop payment", () => {
    assert.equal(group.hooks[0].onFailure, "block")
  })

  it("matcher covers shell and MCP payment tools", () => {
    const matcher = new RegExp(group.matcher)
    assert.match(group.matcher, /run_shell_command/)
    assert.match(group.matcher, /mcp__/)
    assert.equal(matcher.test("run_shell_command"), true)
    assert.equal(matcher.test("mcp__pay__x402_pay"), true)
    assert.equal(matcher.test("monitor"), true)
    assert.equal(matcher.test("cron_create"), true)
    assert.equal(matcher.test("read_file"), false)
  })

  it("fails if matcher no longer matches the shell tool name", () => {
    const broken = group.matcher.replace("run_shell_command", "ShellOnly")
    assert.equal(new RegExp(broken).test("run_shell_command"), false)
  })
})