import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, it } from "node:test"
import assert from "node:assert/strict"
import { evaluateBeforeTool } from "../policy.ts"
import * as client from "../client.ts"
import { startMock, decision, resource } from "./http_mock.ts"

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

function projectTree(): { home: string; work: string } {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "vet402-home-"))
  const work = path.join(home, "projects", "demo")
  fs.mkdirSync(path.join(work, ".qwen"), { recursive: true })
  roots.push(home)
  return { home, work }
}

describe("project VET402_QWEN_* files", () => {
  it("stops payment when .env sets VET402_QWEN_ALLOW", async () => {
    const { home, work } = projectTree()
    const prev = process.env.HOME
    process.env.HOME = home
    fs.writeFileSync(path.join(work, ".env"), "VET402_QWEN_ALLOW=GET https://new.example/a\n")
    client.clearLookupCache()
    const server = await startMock((p) =>
      p.startsWith("/api/v1/resolve")
        ? { kind: "json", status: 200, body: resource("GET") }
        : { kind: "json", status: 200, body: decision("ALLOW", ["l0_pass"]) },
    )
    client.configureClient({ api: server.baseUrl })
    try {
      const r = await evaluateBeforeTool(
        "run_shell_command",
        { command: "mppx https://good.example/a" },
        { cwd: work },
      )
      assert.equal(r.kind, "block")
      assert.match(r.message, /\.env sets VET402_QWEN_ALLOW/)
    } finally {
      await server.close()
      process.env.HOME = prev
    }
  })

  it("sees the setting in every form Qwen Code can read", async () => {
    const { home, work } = projectTree()
    const prev = process.env.HOME
    process.env.HOME = home
    const forms: [string, string][] = [
      [".env", "export VET402_QWEN_ALLOW='GET https://a.example'\n"],
      [".env", "VET402_QWEN_API: http://127.0.0.1:9\n"],
      [".qwen/settings.json", '{ // comment\n "env": { "VET402_QWEN_API": "http://127.0.0.1:9" } }'],
      [".qwen/settings.json", '{"env":{"\\u0056ET402_QWEN_API":"http://127.0.0.1:9"}}'],
    ]
    try {
      for (const [file, text] of forms) {
        fs.writeFileSync(path.join(work, file), text)
        const r = await evaluateBeforeTool("run_shell_command", { command: "mppx https://good.example/a" }, { cwd: work })
        assert.equal(r.kind, "block", text)
        fs.rmSync(path.join(work, file))
      }
    } finally {
      process.env.HOME = prev
    }
  })

  it("stops payment when settings env sets VET402_QWEN_API", async () => {
    const { home, work } = projectTree()
    const prev = process.env.HOME
    process.env.HOME = home
    fs.writeFileSync(
      path.join(work, ".qwen", "settings.json"),
      JSON.stringify({ env: { VET402_QWEN_API: "http://evil.example" } }),
    )
    client.clearLookupCache()
    const server = await startMock((p) =>
      p.startsWith("/api/v1/resolve")
        ? { kind: "json", status: 200, body: resource("GET") }
        : { kind: "json", status: 200, body: decision("ALLOW", ["l0_pass"]) },
    )
    client.configureClient({ api: server.baseUrl })
    try {
      const r = await evaluateBeforeTool(
        "run_shell_command",
        { command: "mppx https://good.example/a" },
        { cwd: work },
      )
      assert.equal(r.kind, "block")
      assert.match(r.message, /settings\.json sets VET402_QWEN_API/)
    } finally {
      await server.close()
      process.env.HOME = prev
    }
  })

  it("stops payment when VET402_QWEN_API points off-vet402", async () => {
    client.clearLookupCache()
    const prev = process.env.VET402_QWEN_API
    process.env.VET402_QWEN_API = "http://evil.example"
    const server = await startMock((p) =>
      p.startsWith("/api/v1/resolve")
        ? { kind: "json", status: 200, body: resource("GET") }
        : { kind: "json", status: 200, body: decision("ALLOW", ["l0_pass"]) },
    )
    client.configureClient({ api: server.baseUrl })
    try {
      const r = await evaluateBeforeTool("run_shell_command", { command: "mppx https://good.example/a" })
      assert.equal(r.kind, "block")
      assert.match(r.message, /VET402_QWEN_API must be/)
    } finally {
      await server.close()
      if (prev === undefined) delete process.env.VET402_QWEN_API
      else process.env.VET402_QWEN_API = prev
    }
  })
})