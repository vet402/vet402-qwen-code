import { afterEach, beforeEach, describe, it } from "node:test"
import assert from "node:assert/strict"
import * as client from "../client.ts"
import { evaluateBeforeTool } from "../policy.ts"
import { startMock } from "./http_mock.ts"

beforeEach(() => {
  client.clearLookupCache()
  client.resetClientConfig()
  process.env.NO_PROXY = "*"
})

afterEach(() => {
  client.clearLookupCache()
  client.resetClientConfig()
})

describe("unrecorded seller ask decision", () => {
  it("returns ask before payment when vet402 has no record", async () => {
    const server = await startMock(() => ({ resource: null, endpoints: [] }))
    client.configureClient({ api: server.baseUrl })
    try {
      const decision = await evaluateBeforeTool("run_shell_command", {
        command: "tempo request https://new.example/a",
      })
      assert.equal(decision.kind, "ask")
      assert.match(decision.message ?? "", /vet402 check/)
    } finally {
      await server.close()
    }
  })
})