import { type Vet402Record } from "./types.js";
export declare function phrases(reasons: unknown[]): string[];
/** The value when it is one name, "" when there is none, null when it is anything else. */
export declare function plainName(value: unknown): string | null;
export declare function priceSentence(terms: unknown): string;
export declare function onlyNotBought(r: Vet402Record): boolean;
export declare function describe(r: Vet402Record, method?: string): string;
export declare function bareUrl(url: string): string;
export declare function normalizeMethod(method: string | undefined | null): string | null;
export declare function unknown(url: string, method: string, why: string): Vet402Record;
/** The record for a payment whose URL could not be read. `decide` treats it like "no record". */
export declare function unreadableUrlRecord(method?: string): Vet402Record;
