/** vet402 HTTP client for Qwen Code: thin wrapper around the bundled guard-core. */
import {
  check,
  clearCache,
  configureClient as configureCore,
  find,
  resetClientForTests,
  type FindSellersResult,
  type Vet402Record,
} from "./vendor/guard-core/index.js"
import { apiBase, apiKey } from "./config.ts"

export const VERSION = "0.1.0"

let configured = false

export function configureClient(options: { api?: string; timeoutS?: number } = {}): void {
  configureCore({
    api: options.api ?? apiBase(),
    apiKey: apiKey(),
    timeoutMs: (options.timeoutS ?? 6) * 1000,
    userAgent: `vet402-qwen-code/${VERSION}`,
  })
  configured = true
}

export function resetClientConfig(): void {
  resetClientForTests()
  configured = false
}

export function clearLookupCache(): void {
  clearCache()
}

export async function lookup(url: string, method = "GET"): Promise<Vet402Record> {
  if (!configured) configureClient()
  return check(url, method)
}

export async function findSellers(query: string): Promise<FindSellersResult> {
  if (!configured) configureClient()
  return find(query)
}