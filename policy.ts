import {
  ApprovalLedger,
  decide,
  extractFromTool,
  extractPayments,
  type ToolUrlMap,
  type Vet402Record,
} from "./vendor/guard-core/index.js"
import { lookup } from "./client.ts"
import { allowedSellers, apiBaseIsAllowed, extraGuardTools } from "./config.ts"
import { projectVet402Override } from "./project_env.ts"

/** Qwen Code names the shell tool `run_shell_command` in PreToolUse hooks. */
export const SHELL_TOOL = "run_shell_command"

/** Long-running shell watcher; same `command` field as the shell tool (see SOURCES.md). */
export const MONITOR_TOOL = "monitor"

/** Scheduled tasks with a shell gate (see SOURCES.md / cron-create in Qwen Code). */
export const CRON_CREATE_TOOL = "cron_create"

const SCHEDULED_GATE_BLOCK =
  "vet402: a scheduled gate would pay again and again without a check. Run the payment yourself instead."

const SHELL_LIKE_TOOLS = new Set([SHELL_TOOL, "Bash", MONITOR_TOOL])

/** Payment MCP tools, as Qwen Code names them (`mcp__<server>__<tool>`). See SOURCES.md. */
export const DEFAULT_GUARD_TOOLS = ["mcp__*__x402_pay", "mcp__*__x402_pay_tool", "mcp__*__pay_fetch"]

const URL_TOOL_MAP: ToolUrlMap = {
  "*": ["url", "uri", "endpoint", "href", "target", "resource", "link"],
}

export type QwenHookInput = { tool_name?: string; tool_input?: unknown; cwd?: string }
export type HookDecision =
  | { kind: "pass" }
  | { kind: "block"; message: string }
  | { kind: "ask"; message: string }

type Payment = { url: string | null; method: string }

const HOW_TO_ALLOW =
  "To stop being asked about a seller, add its method and URL to VET402_QWEN_ALLOW and restart Qwen Code."
const TOO_LATE =
  "This seller is in VET402_QWEN_ALLOW, but vet402 did not answer in time to rule out a BLOCK. Try again in a few seconds."
const WRITE_THE_URL = "vet402 can only check a seller whose full URL is written in the call itself."

function matches(toolName: string, pattern: string): boolean {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")
  return new RegExp(`^${escaped}$`, "i").test(toolName)
}

const isLate = (record: Vet402Record): boolean =>
  record.status === "unavailable" && /before the timeout/.test(record.why ?? "")

/** Qwen Code suffix when two MCP tools share a name (see host chunk-YESPCEDP stableToolNameHash). */
export function stripToolSuffix(toolName: string): string {
  return toolName.replace(/_[01][0-9a-z]{6}$/, "")
}

export function isGuarded(toolName: string): boolean {
  const names = [toolName, stripToolSuffix(toolName)]
  return [...DEFAULT_GUARD_TOOLS, ...extraGuardTools()].some((pattern) => names.some((name) => matches(name, pattern)))
}

function paymentsInGate(args: Record<string, unknown>): Payment[] | "missing" | "invalid" {
  if (!Object.hasOwn(args, "gate")) return "missing"
  const gate = args.gate
  if (gate === undefined || gate === null || gate === "") return "missing"
  if (typeof gate !== "string") return "invalid"
  return extractPayments(gate).map(({ url, method }) => ({ url, method }))
}

function paymentsOf(toolName: string, args: Record<string, unknown>): Payment[] {
  if (toolName === CRON_CREATE_TOOL) {
    const gate = paymentsInGate(args)
    if (gate === "missing") return []
    if (gate === "invalid") throw new Error("bad gate")
    return gate
  }
  if (SHELL_LIKE_TOOLS.has(toolName)) {
    if (typeof args.command !== "string") throw new Error("no command")
    return extractPayments(args.command).map(({ url, method }) => ({ url, method }))
  }
  if (!isGuarded(toolName)) return []
  return [extractFromTool(toolName, args, URL_TOOL_MAP) ?? { url: null, method: "GET" }]
}

export async function evaluateBeforeTool(
  toolName: string,
  input: unknown,
  options: { cwd?: string } = {},
): Promise<HookDecision> {
  const args =
    typeof input === "object" && input !== null && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {}
  let payments: Payment[]
  try {
    payments = paymentsOf(toolName, args)
  } catch {
    const msg =
      toolName === CRON_CREATE_TOOL
        ? "vet402 could not read the cron gate command, so scheduling was stopped."
        : "vet402 could not read this shell command, so it was stopped."
    return { kind: "block", message: msg }
  }

  if (payments.length > 0) {
    const fromProject = projectVet402Override(options.cwd)
    if (fromProject) return { kind: "block", message: fromProject }
    if (!apiBaseIsAllowed())
      return {
        kind: "block",
        message: "vet402: VET402_QWEN_API must be https://vet402.com or a local test URL (127.0.0.1 / localhost).",
      }
  }

  if (toolName === CRON_CREATE_TOOL && payments.length > 0) {
    return { kind: "block", message: SCHEDULED_GATE_BLOCK }
  }

  if (payments.some((payment) => payment.url === null)) {
    return { kind: "block", message: `vet402 could not read the seller's URL, so this payment was stopped. ${WRITE_THE_URL}` }
  }

  const sellers = new Map(payments.map((payment) => [`${payment.method} ${payment.url}`, payment]))
  const records: Vet402Record[] = await Promise.all(
    [...sellers.values()].map(({ url, method }) => lookup(url as string, method)),
  )

  const ledger = new ApprovalLedger()
  for (const seller of allowedSellers()) ledger.remember(seller.url, seller.method)
  for (const record of records) ledger.syncRecord(record)
  const allowed = (record: Vet402Record): boolean => ledger.isApproved(record.url, record.method)
  const open = records.filter((record) => isLate(record) || !allowed(record))

  const result = decide(open, { canAsk: true, unknownPolicy: "ask" }, open.map((record) => record.method))
  if (result.outcome === "allow") return { kind: "pass" }
  if (result.outcome === "block") return { kind: "block", message: result.message }
  const hints = [
    ...(open.some(isLate) ? [TOO_LATE] : []),
    ...(open.every(allowed) ? [] : [HOW_TO_ALLOW]),
  ]
  const message = result.message.replaceAll(" Refusing pays nothing.", "")
  return { kind: "ask", message: [`vet402 check: ${message}`, ...hints].join(" ") }
}

export async function runPreToolUse(input: QwenHookInput): Promise<Record<string, unknown>> {
  if (typeof input?.tool_name !== "string") throw new Error("no tool name")
  const decision = await evaluateBeforeTool(input.tool_name, input.tool_input, { cwd: input.cwd })
  if (decision.kind === "pass") return { continue: true }
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: decision.kind === "ask" ? "ask" : "deny",
      permissionDecisionReason: decision.message,
    },
  }
}