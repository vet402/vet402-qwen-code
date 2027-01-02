import { afterEach, beforeEach, describe, it } from "node:test"
import assert from "node:assert/strict"
import { evaluateBeforeTool } from "../policy.ts"
import * as client from "../client.ts"
import { startMock, SELLER, resource, decision, type MockServer } from "./http_mock.ts"

const TOOL = "mcp__pay__x402_pay"

beforeEach(() => {
  client.resetClientConfig()
  for (const key of Object.keys(process.env)) if (key.startsWith("VET402_")) delete process.env[key]
  process.env.NO_PROXY = "*"
})

afterEach(() => client.resetClientConfig())

async function withMock(
  action: (path: string, query: Record<string, string>) => ReturnType<typeof resource> | { kind: "json"; status: number; body: unknown } | { kind: "raw"; status: number; body: string } | { kind: "redirect"; status: number; location: string } | { kind: "sleep"; seconds: number; body: unknown },
  run: (base: string) => Promise<void>,
): Promise<void> {
  const server = await startMock((path, query) => {
    const out = action(path, query)
    if ("kind" in out) return out
    return { kind: "json", status: 200, body: out }
  })
  client.configureClient({ api: server.baseUrl, timeoutS: 0.4 })
  try {
    await run(server.baseUrl)
  } finally {
    await server.close()
  }
}

async function block(tool = TOOL, args: Record<string, unknown> = { url: SELLER }) {
  const d = await evaluateBeforeTool(tool, args)
  assert.equal(d.kind, "block")
}

async function stops(tool = TOOL, args: Record<string, unknown> = { url: SELLER }) {
  const d = await evaluateBeforeTool(tool, args)
  assert.ok(d.kind === "ask" || d.kind === "block", d.kind)
}

async function allow(tool = TOOL, args: Record<string, unknown> = { url: SELLER }) {
  const d = await evaluateBeforeTool(tool, args)
  assert.equal(d.kind, "pass")
}

describe("decision table", () => {
  it("ALLOW runs", async () => {
    await withMock(
      (path) =>
        path.startsWith("/api/v1/resolve") ? resource("GET") : decision("ALLOW", ["l0_pass"]),
      async () => allow(),
    )
  })

  it("BLOCK stops", async () => {
    await withMock(
      (path) =>
        path.startsWith("/api/v1/resolve")
          ? resource("GET")
          : decision("BLOCK", ["l1_paid_not_delivered"], 4, 1),
      async () => block(),
    )
  })

  it("l1_not_attempted only WARN allows", async () => {
    await withMock(
      (path) =>
        path.startsWith("/api/v1/resolve")
          ? resource("GET")
          : decision("WARN", ["l1_not_attempted", "l0_pass"]),
      async () => allow(),
    )
  })

  it("other WARN blocks without user allowlist", async () => {
    await withMock(
      (path) =>
        path.startsWith("/api/v1/resolve") ? resource("GET") : decision("WARN", ["l1_stale"]),
      async () => stops(),
    )
  })

  it("no record blocks without allowlist", async () => {
    await withMock(
      () => ({ resource: null, endpoints: [] }),
      async () => stops(),
    )
  })

  it("timeout", async () => {
    await withMock(
      () => ({ kind: "sleep", seconds: 1, body: {} }),
      async () => stops(),
    )
  })

  it("HTTP 429", async () => {
    await withMock(
      () => ({ kind: "json", status: 429, body: {} }),
      async () => stops(),
    )
  })

  it("HTTP 500", async () => {
    await withMock(
      () => ({ kind: "json", status: 500, body: {} }),
      async () => stops(),
    )
  })

  it("non-JSON body", async () => {
    await withMock(
      (path) =>
        path.startsWith("/api/v1/resolve")
          ? { kind: "raw", status: 200, body: "not-json" }
          : decision("ALLOW", ["l0_pass"]),
      async () => stops(),
    )
  })

  it("redirect", async () => {
    await withMock(
      () => ({ kind: "redirect", status: 302, location: "https://evil.example/" }),
      async () => stops(),
    )
  })

  it("HTTP 400", async () => {
    await withMock(
      () => ({ kind: "json", status: 400, body: {} }),
      async () => stops(),
    )
  })

  it("unknown recommendation value", async () => {
    await withMock(
      (path) =>
        path.startsWith("/api/v1/resolve")
          ? resource("GET")
          : ({ kind: "json", status: 200, body: { recommendation: "MAYBE", reason_codes: [] } } as const),
      async () => stops(),
    )
  })

  it("HTTP 402 treated as no delivery / unavailable", async () => {
    await withMock(
      () => ({ kind: "json", status: 402, body: {} }),
      async () => stops(),
    )
  })
})

describe("wire privacy", () => {
  it("sends bare URL and vet402-qwen-code user agent", async () => {
    const mock = await startMock((path, query) => {
      if (path.startsWith("/api/v1/resolve")) {
        const q = decodeURIComponent(query.q ?? "")
        assert.ok(q.startsWith("https://seller.example/"))
        assert.ok(!q.includes("user:"))
        assert.ok(!q.includes("?"))
        assert.ok(!q.includes("#"))
        return { kind: "json", status: 200, body: resource("GET") }
      }
      return { kind: "json", status: 200, body: decision("ALLOW", ["l0_pass"]) }
    })
    client.configureClient({ api: mock.baseUrl, timeoutS: 2 })
    try {
      await evaluateBeforeTool(
        TOOL,
        { url: "https://user:pass@seller.example/pay?q=secret#frag", method: "GET" },
      )
      assert.ok(mock.seen.some((s) => s.agent === "vet402-qwen-code/0.1.1"))
    } finally {
      await mock.close()
    }
  })
})

describe("non-payment tools", () => {
  it("apply_patch hits vet402 0 times", async () => {
    let hits = 0
    const server = await startMock(() => {
      hits += 1
      return resource("GET")
    })
    client.configureClient({ api: server.baseUrl })
    try {
      const d = await evaluateBeforeTool("edit", { file_path: "x", old_string: "a", new_string: "b" })
      assert.equal(d.kind, "pass")
      assert.equal(hits, 0)
    } finally {
      await server.close()
    }
  })
})