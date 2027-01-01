import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { evaluateBeforeTool, isGuarded, stripToolSuffix } from "../policy.ts"
import * as client from "../client.ts"
import { startMock, decision, resource } from "./http_mock.ts"

const BAD = "https://bad.example/a"
const PAY_FETCH_SUFFIXED = "mcp__agent402__pay_fetch_0m3tiru"

describe("fix2: pay.fetch disambiguation", () => {
  it("strips Qwen suffix before matching pay_fetch", () => {
    assert.equal(stripToolSuffix(PAY_FETCH_SUFFIXED), "mcp__agent402__pay_fetch")
    assert.equal(isGuarded(PAY_FETCH_SUFFIXED), true)
    assert.equal(isGuarded("mcp__shop__x402_pay_history"), false)
  })

  it("BLOCK pay_fetch_0m3tiru stops before payment (requests still run)", async () => {
    client.clearLookupCache()
    const server = await startMock((path) =>
      path.startsWith("/api/v1/resolve")
        ? { kind: "json", status: 200, body: resource("GET") }
        : { kind: "json", status: 200, body: decision("BLOCK", ["l0_fail"]) },
    )
    client.configureClient({ api: server.baseUrl })
    try {
      assert.equal(isGuarded(PAY_FETCH_SUFFIXED), true)
      const blocked = await evaluateBeforeTool(PAY_FETCH_SUFFIXED, { url: BAD })
      assert.equal(blocked.kind, "block")
    } finally {
      await server.close()
    }
  })
})

describe("fix2: cron_create gate", () => {
  it("blocks scheduling when gate would pay, even for ALLOW sellers", async () => {
    client.clearLookupCache()
    const server = await startMock((path) =>
      path.startsWith("/api/v1/resolve")
        ? { kind: "json", status: 200, body: resource("GET") }
        : { kind: "json", status: 200, body: decision("ALLOW", ["l0_pass"]) },
    )
    client.configureClient({ api: server.baseUrl })
    try {
      const r = await evaluateBeforeTool("cron_create", {
        cron: "*/5 * * * *",
        prompt: "check",
        gate: "mppx https://good.example/a",
      })
      assert.equal(r.kind, "block")
      assert.match(r.message, /scheduled gate/)
    } finally {
      await server.close()
    }
  })

  it("allows cron_create without gate", async () => {
    const r = await evaluateBeforeTool("cron_create", { cron: "0 9 * * *", prompt: "remind me" })
    assert.equal(r.kind, "pass")
  })
})