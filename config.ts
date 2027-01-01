import { bareUrl } from "./vendor/guard-core/index.js"
import { isAllowedApiBase } from "./api_allowlist.ts"

/**
 * Settings come from the environment Qwen Code was started with.
 * Qwen reads user settings once at startup; extension hooks run as child processes
 * and inherit that environment.
 */
const read = (name: string): string => (process.env[name] ?? "").trim()

export const apiBase = (): string => read("VET402_QWEN_API") || "https://vet402.com"

export const apiBaseIsAllowed = (): boolean => isAllowedApiBase(apiBase())
export const apiKey = (): string | undefined => read("VET402_QWEN_API_KEY") || undefined
export const extraGuardTools = (): string[] =>
  read("VET402_QWEN_GUARD_TOOLS").split(/[\s,]+/).filter(Boolean)

/** `GET https://a.example/x POST https://b.example/y`. A URL without a method means GET. */
export function allowedSellers(): Array<{ url: string; method: string }> {
  const rows: Array<{ url: string; method: string }> = []
  let method = "GET"
  for (const token of read("VET402_QWEN_ALLOW").split(/\s+/)) {
    if (/^[A-Za-z]{1,10}$/.test(token)) {
      method = token.toUpperCase()
      continue
    }
    if (/^https?:\/\//i.test(token) && URL.canParse(token)) rows.push({ url: bareUrl(token), method })
    method = "GET"
  }
  return rows
}