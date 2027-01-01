import type { PaymentExtract } from "./types.js";
/** npm / skill payment CLI binaries (paying invocations only). */
export declare const DEFAULT_PAYMENT_CLIS: readonly ["x402-proxy", "awal", "tempo", "agentcash", "mppx", "link-cli"];
/**
 * Every payment that a shell command makes through a known payment CLI, without duplicates.
 * A payment whose URL cannot be read has `url: null`; it is never dropped. Text that cannot be
 * parsed, or that takes too long to evaluate, gives one `url: null` row for each payment CLI that it names, and
 * nothing otherwise. Throws a TypeError when `command` is not a string.
 */
export declare function extractPayments(command: string, clis?: readonly string[]): PaymentExtract[];
