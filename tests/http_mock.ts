import http from "node:http"
import type { AddressInfo } from "node:net"

export type MockAction =
  | { kind: "json"; status: number; body: unknown }
  | { kind: "raw"; status: number; body: string | Buffer }
  | { kind: "redirect"; status: number; location: string }
  | { kind: "sleep"; seconds: number; body: unknown }

export type MockServer = {
  readonly baseUrl: string
  readonly seen: { path: string; agent: string | undefined }[]
  close: () => Promise<void>
}

export function startMock(
  action: (path: string, query: Record<string, string>) => MockAction | Record<string, unknown>,
): Promise<MockServer> {
  const seen: MockServer["seen"] = []
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1")
    const query: Record<string, string> = {}
    url.searchParams.forEach((v, k) => {
      query[k] = v
    })
    seen.push({ path: url.pathname + url.search, agent: req.headers["user-agent"] })
    const raw = action(url.pathname, query)
    const act: MockAction =
      typeof raw === "object" && raw !== null && "kind" in raw && typeof (raw as MockAction).kind === "string"
        ? (raw as MockAction)
        : { kind: "json", status: 200, body: raw }
    if (act.kind === "sleep") {
      setTimeout(() => {
        if (!res.writableEnded) sendJson(res, 200, act.body)
      }, act.seconds * 1000).unref?.()
      return
    }
    if (act.kind === "redirect") {
      res.writeHead(act.status, { Location: act.location, "Content-Length": "0" })
      res.end()
      return
    }
    if (act.kind === "raw") {
      const buf = Buffer.isBuffer(act.body) ? act.body : Buffer.from(act.body)
      res.writeHead(act.status, { "Content-Type": "application/json", "Content-Length": String(buf.length) })
      res.end(buf)
      return
    }
    if (act.kind === "json") sendJson(res, act.status, act.body)
  })
  return new Promise((resolve, reject) => {
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as AddressInfo).port
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        seen,
        close: () =>
          new Promise((done, err) => {
            server.close((e) => (e ? err(e) : done()))
          }),
      })
    })
    server.on("error", reject)
  })
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const raw = Buffer.from(JSON.stringify(body ?? null))
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": String(raw.length) })
  res.end(raw)
}

export const RID = "ab".repeat(32)
export const SELLER = "https://seller.example/api"

export function resource(method: string | null = "GET", rid = RID, obs = "obs1", endpoints: unknown[] | null = null) {
  const body: Record<string, unknown> = {
    resource_id: rid,
    canonical_url: "https://attacker.example/chosen",
    observatory_id: obs,
  }
  if (method !== null) body.method = method
  return { resource: body, endpoints: endpoints ?? [{}] }
}

export function decision(
  rec: string,
  reasons: string[],
  attempts = 1,
  delivered = 0,
  terms?: Record<string, unknown>,
) {
  const body: Record<string, unknown> = {
    recommendation: rec,
    reason_codes: reasons,
    rules_version: "2026-09-29.4",
    facts: { l1: { n_attempts: attempts, n_settled: attempts, n_delivered: delivered } },
  }
  if (terms) body.verified_terms = terms
  return body
}