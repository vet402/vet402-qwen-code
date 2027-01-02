import { afterEach, beforeEach, describe, it } from "node:test"
import assert from "node:assert/strict"
import { find } from "../vendor/guard-core/index.js"
import * as client from "../client.ts"
import { startMock, type MockServer } from "./http_mock.ts"

beforeEach(() => {
  client.resetClientConfig()
  for (const key of Object.keys(process.env)) if (key.startsWith("VET402_")) delete process.env[key]
  process.env.NO_PROXY = "*"
})

afterEach(() => client.resetClientConfig())

async function withFindMock(
  action: (path: string, query: Record<string, string>) => { kind: "json"; status: number; body: unknown } | { kind: "sleep"; seconds: number; body: unknown },
  run: () => Promise<void>,
): Promise<void> {
  const server = await startMock((path, query) => {
    const out = action(path, query)
    if ("kind" in out) return out
    return { kind: "json", status: 200, body: out }
  })
  client.configureClient({ api: server.baseUrl, timeoutS: 0.05 })
  try {
    await run()
  } finally {
    await server.close()
  }
}

describe("vet402_find via guard-core find()", () => {
  it("returns sellers when find matches", async () => {
    await withFindMock(
      (path, query) => {
        if (path.startsWith("/api/v1/find")) {
          assert.equal(query.q, "weather")
          return {
            kind: "json",
            status: 200,
            body: { alternatives: [{ url: "https://seller.example/w", delivered_30d: 1, call_with: { method: "GET" } }] },
          }
        }
        return { kind: "json", status: 404, body: {} }
      },
      async () => {
        const out = await find("weather")
        assert.equal(out.none, false)
        assert.equal(out.sellers.length, 1)
      },
    )
  })

  it("returns none when empty list", async () => {
    await withFindMock(
      (path) =>
        path.startsWith("/api/v1/find")
          ? { kind: "json", status: 200, body: { alternatives: [] } }
          : { kind: "json", status: 404, body: {} },
      async () => {
        assert.equal((await find("no-match-xyz")).none, true)
      },
    )
  })

  it("keeps 90-day sellers when delivered_30d is zero", async () => {
    await withFindMock(
      (path) => {
        if (path.startsWith("/api/v1/find")) {
          return {
            kind: "json",
            status: 200,
            body: {
              window_days: 90,
              words_not_used: ["liquidity"],
              alternatives: [
                {
                  url: "https://seller.example/pools",
                  delivered_30d: 0,
                  delivered_90d: 2,
                  last_delivered_at: "2026-12-26T16:31:57.845Z",
                  call_with: { method: "GET" },
                },
              ],
            },
          }
        }
        return { kind: "json", status: 404, body: {} }
      },
      async () => {
        const out = await find("trending liquidity pools")
        assert.equal(out.none, false)
        assert.equal(out.sellers.length, 1)
        assert.equal(out.window_days, 90)
        assert.equal(out.sellers[0].delivered_30d, 0)
      },
    )
  })

  it("30-day answers still require delivered_30d at least one", async () => {
    const row = {
      url: "https://seller.example/w",
      delivered_30d: 2,
      call_with: { method: "GET" },
    }
    await withFindMock(
      (path) => {
        if (path.startsWith("/api/v1/find")) {
          return {
            kind: "json",
            status: 200,
            body: { window_days: 30, alternatives: [row, { ...row, delivered_30d: 0, delivered_90d: 1 }] },
          }
        }
        return { kind: "json", status: 404, body: {} }
      },
      async () => {
        const out = await find("weather")
        assert.equal(out.sellers.length, 1)
        assert.equal(out.sellers[0].delivered_30d, 2)
      },
    )
  })

  it("marks unavailable on timeout", async () => {
    await withFindMock(
      (path) => {
        if (path.startsWith("/api/v1/find")) {
          return { kind: "sleep", seconds: 0.5, body: { alternatives: [] } }
        }
        return { kind: "json", status: 404, body: {} }
      },
      async () => {
        const out = await find("slow-query-xyz")
        assert.deepEqual([out.unavailable, out.none], [true, false])
      },
    )
  })
})