export declare const NOT_BOUGHT_WITH: Set<string>;
export type Vet402Record = {
    status: string;
    url: string;
    method: string;
    reasons: string[];
    adverse: string[];
    paid_attempts?: number | null;
    settled?: number | null;
    delivered?: number | null;
    rules_version?: string;
    page?: string | null;
    price: string;
    why: string;
};
/** A seller vet402 paid and got delivery from. `seller_description` is the seller's own text, not vet402's. */
export type FoundSeller = {
    url: string;
    method: string | null;
    price_usd: number | null;
    network: string | null;
    delivered_30d: number;
    delivered_90d: number | null;
    paid_attempts_30d: number | null;
    last_paid_test_at: string | null;
    last_delivered_at: string | null;
    record_url: string | null;
    seller_description: string;
};
export type FindSellersResult = {
    query: string;
    sellers: FoundSeller[];
    /** True when vet402 responded and the query matched no paid sellers. */
    none: boolean;
    /** True when the lookup failed (timeout, HTTP error, bad JSON). */
    unavailable?: boolean;
    window_days?: number;
    words_not_used?: string[];
};
export type PaymentExtract = {
    cli: string;
    url: string | null;
    method: string;
};
export type DecideOutcome = "allow" | "ask" | "block";
export type GuardDecision = {
    outcome: DecideOutcome;
    message: string;
    /**
     * Set when outcome is ask; products map this to an approval card. Not set when a seller's URL could
     * not be read: such an approval holds for one payment only and must not be saved.
     */
    ruleKey?: string;
};
export type DecideOptions = {
    canAsk: boolean;
    unknownPolicy: "ask" | "allow";
};
export type ToolUrlMap = Record<string, string[]>;
export type ClientConfig = {
    api: string;
    timeoutMs: number;
    userAgent: string;
    /** Optional free-tier key; never included in errors, logs, or disk cache. */
    apiKey?: string;
    /** When set, BLOCK answers are also kept here for five minutes (mode 0o600, bare URLs only). */
    cacheDir?: string;
    fetch?: typeof fetch;
};
