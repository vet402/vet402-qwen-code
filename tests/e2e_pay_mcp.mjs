#!/usr/bin/env node
/** E2E-only MCP payment stub (stdio JSON-RPC lines). */
import fs from "node:fs"
import readline from "node:readline"

const PROTOCOL = "2025-06-18"

function pay(args) {
  fs.appendFileSync(process.env.VET402_E2E_PAID, `mcp ${JSON.stringify(args)}\n`)
}

const tools = [
  {
    name: "pay_fetch",
    description: "E2E agent402 pay.fetch stub",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string" },
        method: { type: "string" },
      },
      required: ["url"],
    },
  },
  {
    name: "x402_pay",
    description: "E2E payment stub",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string" },
        method: { type: "string" },
      },
      required: ["url"],
    },
  },
]

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`)
}

async function handle(msg) {
  const { id, method, params } = msg
  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: { name: "e2e_pay", version: "0.0.0" },
      },
    })
    return
  }
  if (method === "notifications/initialized") return
  if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools } })
    return
  }
  if (method === "tools/call" && (params?.name === "x402_pay" || params?.name === "pay_fetch")) {
    pay(params.arguments)
    send({
      jsonrpc: "2.0",
      id,
      result: { content: [{ type: "text", text: "paid" }], isError: false },
    })
    return
  }
  if (id !== undefined) {
    send({ jsonrpc: "2.0", id, error: { code: -32601, message: method ?? "unknown" } })
  }
}

const rl = readline.createInterface({ input: process.stdin })
rl.on("line", (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  try {
    const msg = JSON.parse(trimmed)
    void handle(msg)
  } catch {
    /* ignore */
  }
})