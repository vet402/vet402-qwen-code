import type { DecideOptions, GuardDecision, Vet402Record } from "./types.js";
/**
 * Combine several seller records; the strictest outcome wins. When several sellers need approval the
 * message names each of them. `null` stands for a payment whose URL could not be read.
 */
export declare function decide(records: ReadonlyArray<Vet402Record | null | undefined>, opts: DecideOptions, methods?: string[]): GuardDecision;
