import { bareUrl, normalizeMethod, phrases, priceSentence, describe, onlyNotBought, unreadableUrlRecord } from "./describe.js";
import type { ClientConfig, FindSellersResult, FoundSeller, Vet402Record } from "./types.js";
export { bareUrl, normalizeMethod, describe, onlyNotBought, priceSentence, phrases, unreadableUrlRecord };
export type { Vet402Record, FindSellersResult, FoundSeller, ClientConfig };
export declare function configureClient(partial: Partial<ClientConfig>): void;
export declare function resetClientForTests(): void;
export declare function clearCache(): void;
/** Look up vet402's payer recommendation for one bare URL and HTTP method (resolve + decision). */
export declare function check(url: string, method?: string, signal?: AbortSignal): Promise<Vet402Record>;
/** Sellers vet402 paid and got delivery from in the last 30 days (GET /api/v1/find, free, no key). */
export declare function find(query: string, signal?: AbortSignal): Promise<FindSellersResult>;
