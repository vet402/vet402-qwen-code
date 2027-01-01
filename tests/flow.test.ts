import { beforeEach, afterEach, describe, it } from "node:test"
import assert from "node:assert/strict"
import { evaluateBeforeTool } from "../policy.ts"
import * as client from "../client.ts"
import { startMock, SELLER, resource, decision } from "./http_mock.ts"

beforeEach(() => {
  client.clearLookupCache()
  client.resetClientConfig()
  process.env.NO_PROXY = "*"
})

afterEach(() => {
  client.clearLookupCache()
  client.resetClientConfig()
})

async function runHook(tool: string, args: Record<string, unknown>): Promise<"ran"> {
  const result = await evaluateBeforeTool(tool, args)
  if (result.kind !== "pass") {
    throw new Error(result.message ?? "stopped")
  }
  return "ran"
}

describe("payment tool invocation count", () => {
  it("BLOCK yields zero pay runs and ALLOW yields one", async () => {
    let payRuns = 0
    const pay = async () => {
      payRuns += 1
      return { content: "paid" }
    }

    const blockServer = await startMock((path) =>
      path.startsWith("/api/v1/resolve")
        ? { kind: "json", status: 200, body: resource("GET") }
        : { kind: "json", status: 200, body: decision("BLOCK", ["l0_fail"]) },
    )
    client.configureClient({ api: blockServer.baseUrl })
    try {
      try {
        await runHook("mcp__pay__x402_pay", { url: SELLER })
        await pay()
      } catch (e) {
        assert.ok(e instanceof Error)
      }
      assert.equal(payRuns, 0)
    } finally {
      await blockServer.close()
    }

    client.clearLookupCache()
    const allowServer = await startMock((path) =>
      path.startsWith("/api/v1/resolve")
        ? { kind: "json", status: 200, body: resource("GET") }
        : { kind: "json", status: 200, body: decision("ALLOW", ["l0_pass"]) },
    )
    client.configureClient({ api: allowServer.baseUrl })
    try {
      await runHook("mcp__pay__x402_pay", { url: SELLER })
      await pay()
      assert.equal(payRuns, 1)
    } finally {
      await allowServer.close()
    }
  })

  it("unknown record with unattended blocks before pay", async () => {
    let payRuns = 0
    const server = await startMock(() => ({ resource: null, endpoints: [] }))
    client.configureClient({ api: server.baseUrl })
    try {
      try {
        await runHook("mcp__pay__x402_pay", { url: SELLER })
        payRuns += 1
      } catch (e) {
        assert.ok(e instanceof Error)
      }
      assert.equal(payRuns, 0)
    } finally {
      await server.close()
    }
  })
})