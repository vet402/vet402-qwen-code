import { afterEach, beforeEach, describe, it } from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"
import * as client from "../client.ts"
import { startMock, resource, decision } from "./http_mock.ts"

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
const serverPath = path.join(root, "mcp", "server.mjs")

function mcpCall(tool: string, args: Record<string, unknown>, env: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("node", ["--experimental-strip-types", serverPath], {
      env: {
        ...process.env,
        ...env,
      },
      stdio: ["pipe", "pipe", "inherit"],
    })
  const init = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } },
  }
  const call = {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: tool, arguments: args },
  }
  let buf = ""
  child.stdout.on("data", (chunk) => {
    buf += chunk.toString("utf8")
    let lineEnd = buf.indexOf("\n")
    while (lineEnd >= 0) {
      const line = buf.slice(0, lineEnd).trim()
      buf = buf.slice(lineEnd + 1)
      if (line) {
        try {
          const body = JSON.parse(line) as { id?: number; result?: { content?: Array<{ text?: string }> } }
          if (body.id === 2 && body.result?.content?.[0]?.text) {
            child.kill()
            resolve(body.result.content[0].text)
          }
        } catch {
          /* wait */
        }
      }
      lineEnd = buf.indexOf("\n")
    }
  })
  const write = (msg: unknown) => {
    child.stdin.write(`${JSON.stringify(msg)}\n`)
  }
  write(init)
  write({ jsonrpc: "2.0", method: "notifications/initialized" })
  write(call)
  child.on("error", reject)
  setTimeout(() => reject(new Error("timeout")), 5000).unref()
})
}

beforeEach(() => {
  client.clearLookupCache()
  client.resetClientConfig()
  process.env.NO_PROXY = "*"
})

afterEach(() => {
  client.clearLookupCache()
  client.resetClientConfig()
})

describe("mcp tools", () => {
  it("vet402_check returns ALLOW from mock", async () => {
    const server = await startMock((p) =>
      p.startsWith("/api/v1/resolve")
        ? resource("GET")
        : decision("ALLOW", ["l0_pass"]),
    )
    try {
      const text = await mcpCall(
        "vet402_check",
        { url: "https://seller.example/api" },
        { VET402_QWEN_API: server.baseUrl },
      )
      const json = JSON.parse(text)
      assert.equal(json.status, "ALLOW")
    } finally {
      await server.close()
    }
  })

  it("vet402_find_sellers returns none when empty", async () => {
    const server = await startMock((p) =>
      p.startsWith("/api/v1/find")
        ? { kind: "json", status: 200, body: { alternatives: [] } }
        : resource("GET"),
    )
    try {
      const text = await mcpCall(
        "vet402_find_sellers",
        { query: "weather" },
        { VET402_QWEN_API: server.baseUrl },
      )
      const json = JSON.parse(text)
      assert.equal(json.none, true)
    } finally {
      await server.close()
    }
  })

  it("vet402_find_sellers returns matches", async () => {
    const server = await startMock((p) =>
      p.startsWith("/api/v1/find")
        ? { kind: "json", status: 200, body: { alternatives: [{ url: "https://api.example/weather", delivered_30d: 2, paid_attempts_30d: 2, call_with: { method: "GET" } }] } }
        : resource("GET"),
    )
    try {
      const text = await mcpCall(
        "vet402_find_sellers",
        { query: "weather" },
        { VET402_QWEN_API: server.baseUrl },
      )
      const json = JSON.parse(text)
      assert.equal(json.none, false)
      assert.equal(json.sellers.length, 1)
    } finally {
      await server.close()
    }
  })

  it("vet402_find_sellers keeps 90-day sellers with notes", async () => {
    const server = await startMock((p) =>
      p.startsWith("/api/v1/find")
        ? {
            kind: "json",
            status: 200,
            body: {
              window_days: 90,
              words_not_used: ["liquidity"],
              alternatives: [
                {
                  url: "https://api.example/pools",
                  delivered_30d: 0,
                  delivered_90d: 2,
                  last_delivered_at: "2026-12-26T16:31:57.845Z",
                  call_with: { method: "GET" },
                },
              ],
            },
          }
        : resource("GET"),
    )
    try {
      const text = await mcpCall(
        "vet402_find_sellers",
        { query: "trending liquidity pools" },
        { VET402_QWEN_API: server.baseUrl },
      )
      const json = JSON.parse(text)
      const body = JSON.stringify(json)
      assert.match(body, /No paid purchase delivered in the last 30 days/)
      assert.match(body, /2026-12-26T16:31:57.845Z/)
    } finally {
      await server.close()
    }
  })
})