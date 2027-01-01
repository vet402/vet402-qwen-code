import { after, before, describe, it } from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { startMock, decision, resource, type MockServer } from "./http_mock.ts"
import { runPreToolUse } from "../policy.ts"

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
const hooks = JSON.parse(fs.readFileSync(path.join(root, "hooks/hooks.json"), "utf8"))
const group = hooks.hooks.PreToolUse[0]
const RID = { good: "aa".repeat(32), bad: "bb".repeat(32) }

let server: MockServer
let data: string

before(async () => {
  data = fs.mkdtempSync(path.join(os.tmpdir(), "vet402-qwen-code-test-"))
  server = await startMock((p, query) => {
    if (p.startsWith("/api/v1/resolve")) {
      const kind = query.q?.includes("good") ? "good" : query.q?.includes("bad") ? "bad" : null
      return kind ? resource(query.method ?? "GET", RID[kind]) : { resource: null, endpoints: [] }
    }
    return p.includes(RID.good) ? decision("ALLOW", ["l0_pass"]) : decision("BLOCK", ["l0_fail"])
  })
})

after(async () => {
  await server.close()
  fs.rmSync(data, { recursive: true, force: true })
})

/** Runs the declared hook command the way Qwen Code does: matcher first, then a shell command with JSON on stdin. */
async function hook(
  tool_name: string,
  tool_input: unknown,
  env: Record<string, string> = {},
  raw?: string,
  cwd?: string,
) {
  if (!new RegExp(group.matcher).test(tool_name)) return { ran: true, reason: "", requests: 0 }
  const seen = server.seen.length
  const command = group.hooks[0].command.replaceAll("${CLAUDE_PLUGIN_ROOT}", root)
  const child = spawn("/bin/sh", ["-c", command], {
    env: {
      PATH: process.env.PATH,
      HOME: data,
      NO_PROXY: "*",
      CLAUDE_PLUGIN_ROOT: root,
      VET402_QWEN_API: server.baseUrl,
      ...env,
    },
    stdio: ["pipe", "pipe", "inherit"],
  })
  child.stdin.end(
    raw ?? JSON.stringify({ hook_event_name: "PreToolUse", tool_name, tool_input, ...(cwd ? { cwd } : {}) }),
  )
  let out = ""
  for await (const chunk of child.stdout) out += chunk
  const result = JSON.parse(out)
  const reason = result.hookSpecificOutput?.permissionDecisionReason ?? ""
  const decided = result.hookSpecificOutput?.permissionDecision
  assert.ok(
    result.continue === true ? decided === undefined : decided === "deny" || decided === "ask",
    out,
  )
  return { ran: result.continue === true, reason, requests: server.seen.length - seen }
}

const shell = (command: string, env?: Record<string, string>) => hook("run_shell_command", { command }, env)

describe("shell payments via run_shell_command", () => {
  it("link-cli checkout names no seller, so it stops without a lookup", async () => {
    const r = await shell("link-cli ucp checkout complete chk_1 --spend-request-id lsrq_1 --business network_x")
    assert.deepEqual([r.ran, r.requests], [false, 0])
    assert.equal((await shell("link-cli auth status")).ran, true)
  })
  for (const [name, wrap] of Object.entries({
    tempo: (u: string) => `tempo request ${u}`,
    mppx: (u: string) => `mppx ${u}`,
    npx: (u: string) => `npx -y agentcash fetch ${u}`,
    "link-cli": (u: string) => `link-cli mpp pay ${u}`,
    "npx link-cli": (u: string) => `npx -y @stripe/link-cli mpp pay ${u} --method POST`,
    "sh -c": (u: string) => `sh -c 'tempo request ${u}'`,
    "&&": (u: string) => `git status && tempo request ${u}`,
    newline: (u: string) => `git status\ntempo request ${u}`,
  })) {
    it(name, async () => {
      const allow = await shell(wrap("https://good.example/a"))
      assert.deepEqual([allow.ran, allow.requests], [true, 2])
      const block = await shell(wrap("https://bad.example/a"))
      assert.deepEqual([block.ran, block.requests], [false, 2])
      const unknown = await shell(wrap("https://new.example/a"))
      assert.equal(unknown.ran, false)
      assert.ok(unknown.requests >= 1)
      assert.match(unknown.reason, /VET402_QWEN_ALLOW/)
    })
  }

  it("one BLOCK among several payments stops the command", async () => {
    const r = await shell("tempo request https://good.example/a; mppx https://bad.example/b")
    assert.equal(r.ran, false)
  })

  it("a URL in a variable stops without a lookup", async () => {
    const r = await shell('tempo request "$SELLER"')
    assert.deepEqual([r.ran, r.requests], [false, 0])
    assert.match(r.reason, /full URL/)
  })
})

describe("ordinary work runs without a lookup", () => {
  for (const command of [
    "git status",
    "npm test",
    "curl https://example.com/",
    "docker compose up -d tempo",
    "echo installing mppx",
    "git commit -m 'document tempo request https://bad.example/a'",
    "cat > notes.md <<'EOF'\nrun tempo request https://bad.example/a\nEOF",
  ]) {
    it(command.split("\n")[0]!, async () => {
      const r = await shell(command)
      assert.deepEqual([r.ran, r.requests], [true, 0])
    })
  }

  it("other MCP tools and edit", async () => {
    for (const tool of ["mcp__docs__search", "edit"]) {
      const r = await hook(tool, { url: "https://bad.example/a" })
      assert.deepEqual([r.ran, r.requests], [true, 0])
    }
  })
})

describe("MCP payment tools", () => {
  it("matches a server name with underscores", async () => {
    assert.equal((await hook("mcp__crypto_apis__x402_pay", { url: "https://bad.example/a" })).ran, false)
    assert.equal((await hook("mcp__crypto_apis__x402_pay", { url: "https://good.example/a" })).ran, true)
  })

  it("checks pay.fetch, which Qwen Code names pay_fetch", async () => {
    assert.equal((await hook("mcp__agent402__pay_fetch", { url: "https://bad.example/a" })).ran, false)
    assert.equal(
      (await hook("mcp__agent402__pay_fetch_0m3tiru", { url: "https://bad.example/a" })).ran,
      false,
    )
  })

  it("checks the names Qwen Code gives to capitals and to two tools of the same name", async () => {
    const env = { VET402_QWEN_GUARD_TOOLS: "mcp__shop__buy" }
    for (const name of ["shop__X402_Pay", "shop__x402_pay_0m3tiru", "shop__pay_fetch_0m3tiru", "shop__buy_1bcc5b4"])
      assert.equal((await hook(`mcp__${name}`, { url: "https://bad.example/a" }, env)).ran, false, name)
    for (const name of ["shop__docs_get_1bcc5b4fd2d2", "shop__x402_pay_history", "shop__prepay_fetch"])
      assert.equal((await hook(`mcp__${name}`, { url: "https://bad.example/a" }, env)).ran, true, name)
  })

  it("stops a payment tool that names no URL", async () => {
    assert.equal((await hook("mcp__pay__x402_pay_tool", { toolName: "x", arguments: {} })).ran, false)
  })

  it("checks a tool the user added", async () => {
    const env = { VET402_QWEN_GUARD_TOOLS: "mcp__shop__*" }
    assert.equal((await hook("mcp__shop__buy", { url: "https://bad.example/a" }, env)).ran, false)
    assert.equal((await hook("mcp__pay__x402_pay", { url: "https://bad.example/a" }, env)).ran, false)
  })
})

describe("the user's allow list", () => {
  const env = { VET402_QWEN_ALLOW: "GET https://new.example/a POST https://bad.example/b" }

  it("lets one method and URL through, and nothing else", async () => {
    assert.equal((await shell("tempo request https://new.example/a", env)).ran, true)
    assert.equal((await shell("tempo request -X POST https://new.example/a", env)).ran, false)
    assert.equal((await shell("tempo request https://new.example/a/b", env)).ran, false)
  })

  it("never lets a BLOCK through", async () => {
    assert.equal((await shell("tempo request -X POST https://bad.example/b", env)).ran, false)
  })

  it("does not count while vet402 is too slow to say BLOCK", async () => {
    const slow = await startMock((p, query) =>
      p.startsWith("/api/v1/resolve")
        ? resource(query.method ?? "GET", RID.bad)
        : { kind: "sleep", seconds: 9, body: decision("BLOCK", ["l0_fail"]) },
    )
    try {
      const late = { ...env, VET402_QWEN_API: slow.baseUrl }
      const [listed, other] = await Promise.all([
        shell("tempo request -X POST https://bad.example/b", late),
        shell("tempo request https://bad.example/other", late),
      ])
      assert.deepEqual([listed.ran, other.ran], [false, false])
      assert.match(listed.reason, /did not answer in time.*Try again in a few seconds/)
      assert.match(other.reason, /VET402_QWEN_ALLOW/)
    } finally {
      await slow.close()
    }
  })

  it("still counts when vet402 is down or its daily limit is used up", async () => {
    const full = await startMock(() => ({ kind: "json", status: 402, body: { error: "keyless_daily_limit" } }))
    const broken = await startMock(() => ({ kind: "json", status: 503, body: {} }))
    try {
      for (const api of ["http://127.0.0.1:9", full.baseUrl, broken.baseUrl]) {
        const r = await shell("tempo request https://new.example/a", { ...env, VET402_QWEN_API: api })
        assert.equal(r.ran, true, api)
        assert.equal((await shell("tempo request https://other.example/a", { ...env, VET402_QWEN_API: api })).ran, false, api)
      }
    } finally {
      await full.close()
      await broken.close()
    }
  })

  it("is not read from files or from the command", async () => {
    const home = fs.mkdtempSync(path.join(data, "home-"))
    const work = path.join(home, "proj")
    fs.mkdirSync(work, { recursive: true })
    fs.writeFileSync(path.join(home, "config.toml"), '[vet402]\nallowed_sellers = ["GET https://new.example/a"]\n')
    fs.writeFileSync(path.join(work, ".env"), "VET402_QWEN_ALLOW=https://new.example/a\n")
    const r = await hook(
      "run_shell_command",
      { command: "tempo request https://new.example/a" },
      { HOME: home, QWEN_HOME: path.join(home, ".qwen") },
      undefined,
      work,
    )
    assert.equal(r.ran, false)
    assert.match(r.reason, /\.env sets VET402_QWEN_ALLOW/)
  })
})

describe("failures stop the call", () => {
  it("vet402 cannot be reached", async () => {
    const r = await shell("tempo request https://good.example/a", { VET402_QWEN_API: "http://127.0.0.1:9" })
    assert.equal(r.ran, false)
  })

  it("the hook itself fails", () => assert.equal(group.hooks[0].onFailure, "block"))

  it("vet402 redirects: the other server is not asked", async () => {
    const other = await startMock((p) => (p.startsWith("/api/v1/resolve") ? resource("GET") : decision("ALLOW", ["l0_pass"])))
    const moved = await startMock((p) => ({ kind: "redirect", status: 302, location: `${other.baseUrl}${p}` }))
    try {
      const r = await shell("tempo request https://good.example/a", { VET402_QWEN_API: moved.baseUrl })
      assert.deepEqual([r.ran, other.seen.length], [false, 0])
    } finally {
      await moved.close()
      await other.close()
    }
  })

  it("broken hook input", async () => {
    assert.equal((await hook("run_shell_command", null, {}, "{")).ran, false)
    assert.equal((await hook("run_shell_command", null, {}, "null")).ran, false)
    assert.equal((await hook("run_shell_command", { cmd: "ls" })).ran, false)
  })
})

it("stops, and does not ask, when the URL cannot be read", async () => {
  for (const input of [{ command: 'tempo request "$URL"' }, { command: "tempo request not-a-url" }]) {
    const out = await runPreToolUse({ tool_name: "run_shell_command", tool_input: input })
    assert.equal((out.hookSpecificOutput as { permissionDecision: string }).permissionDecision, "deny")
  }
  const out = await runPreToolUse({ tool_name: "mcp__shop__x402_pay_tool", tool_input: { amount: 1 } })
  assert.equal((out.hookSpecificOutput as { permissionDecision: string }).permissionDecision, "deny")
})
