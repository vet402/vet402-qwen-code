import { bareUrl, unknown, normalizeMethod, phrases, priceSentence, describe, onlyNotBought, plainName, unreadableUrlRecord, } from "./describe.js";
import { CACHE_MS, readDiskCache, writeDiskCache } from "./file-cache.js";
export { bareUrl, normalizeMethod, describe, onlyNotBought, priceSentence, phrases, unreadableUrlRecord };
const DECISIONS = new Set(["ALLOW", "WARN", "BLOCK"]);
const MAX_BODY_BYTES = 1024 * 1024;
const MAX_REMEMBERED = 1000;
const MAX_FOUND = 10;
const SIGNUP_URL = "https://vet402.com/signup";
const HEX_ID = /^[0-9a-f]{64}$/;
/** One page of vet402 and nothing after it: text behind the URL would reach the agent. */
const RECORD_URL = /^https:\/\/vet402\.com\/[\w./?=&%-]{1,200}$/;
const OBS_ID = /^[A-Za-z0-9_-]{1,80}$/;
class HttpStatusError extends Error {
    status;
    body;
    constructor(status, body) {
        super(`HTTP ${status}`);
        this.name = "HttpStatusError";
        this.status = status;
        this.body = body;
    }
}
class NotJsonError extends Error {
    constructor() {
        super("not json");
        this.name = "NotJsonError";
    }
}
class TooLargeError extends Error {
    constructor() {
        super("too large");
        this.name = "TooLargeError";
    }
}
class CancelledError extends Error {
    constructor() {
        super("cancelled");
        this.name = "CancelledError";
    }
}
class NoDecisionError extends Error {
    why;
    constructor(why) {
        super(why);
        this.name = "NoDecisionError";
        this.why = why;
    }
}
class RejectedStatusError extends Error {
    status;
    why;
    constructor(status, why) {
        super(why);
        this.name = "RejectedStatusError";
        this.status = status;
        this.why = why;
    }
}
let cfg = {
    api: "https://vet402.com",
    timeoutMs: 6000,
    userAgent: "vet402-guard-core/0.1.2",
};
const memoryCache = new Map();
export function configureClient(partial) {
    const api = (partial.api ?? cfg.api).replace(/\/+$/, "");
    // Answers of another server say nothing about this one.
    if (api !== cfg.api)
        memoryCache.clear();
    cfg = { ...cfg, ...partial, api };
}
export function resetClientForTests() {
    cfg = {
        api: "https://vet402.com",
        timeoutMs: 6000,
        userAgent: "vet402-guard-core/0.1.2",
    };
    memoryCache.clear();
}
export function clearCache() {
    memoryCache.clear();
}
function whyForHttpStatus(code, bodyText) {
    if (code >= 301 && code <= 308) {
        return "vet402 redirected the lookup. Redirects are not followed, so there is no decision.";
    }
    if (code === 402) {
        if (bodyText) {
            try {
                const body = JSON.parse(bodyText);
                const err = typeof body.error === "string"
                    ? body.error
                    : typeof body.code === "string"
                        ? body.code
                        : "";
                if (err === "keyless_daily_limit") {
                    return `vet402 rate limited keyless lookups for today (HTTP 402). A free API key is available at ${SIGNUP_URL}.`;
                }
            }
            catch {
                /* ignore */
            }
        }
        return "vet402 requires payment for this paid lookup (HTTP 402).";
    }
    if (code === 429)
        return "vet402 rate limited the lookup (HTTP 429).";
    if (code === 400)
        return "vet402 rejected the lookup (HTTP 400).";
    if (code === 404)
        return "vet402 has no decision document for this record (HTTP 404).";
    return `vet402 returned HTTP ${code} for the lookup.`;
}
function whyForError(exc) {
    if (exc instanceof HttpStatusError)
        return whyForHttpStatus(exc.status, exc.body);
    if (exc instanceof NotJsonError)
        return "vet402 returned a body that is not JSON.";
    if (exc instanceof TooLargeError)
        return "vet402 returned a body larger than 1 MiB.";
    if (exc instanceof CancelledError)
        return "The vet402 lookup was cancelled.";
    if (exc instanceof Error) {
        const name = exc.name;
        if (name === "AbortError" || name === "TimeoutError") {
            return "vet402 did not answer before the timeout.";
        }
        const msg = exc.message.toLowerCase();
        if (msg.includes("timeout") || msg.includes("timed out")) {
            return "vet402 did not answer before the timeout.";
        }
        // Node's fetch throws "fetch failed" and keeps the reason in `cause`. Only its code is read.
        const code = exc.cause?.code;
        if (code === "ECONNREFUSED" || msg.includes("econnrefused") || msg.includes("connection refused")) {
            return "vet402 refused the connection.";
        }
        if (exc instanceof TypeError)
            return "vet402 could not be reached.";
    }
    return `vet402 gave no decision (${exc instanceof Error ? exc.name : "Error"}).`;
}
function hardRefusal(exc) {
    return exc instanceof HttpStatusError && ((exc.status >= 300 && exc.status < 400) || exc.status === 400);
}
/** Read at most 1 MiB. The rest of a larger body is never downloaded. */
async function readBody(response) {
    if (!response.body)
        return "";
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let text = "";
    for (;;) {
        const { done, value } = await reader.read();
        if (done)
            return text + decoder.decode();
        size += value.byteLength;
        if (size > MAX_BODY_BYTES) {
            await reader.cancel().catch(() => undefined);
            throw new TooLargeError();
        }
        text += decoder.decode(value, { stream: true });
    }
}
/** Shorten a long code, never drop it: a WARN with one reason less could be read as "not bought yet". */
function ownReasonCodes(raw) {
    if (!Array.isArray(raw))
        return [];
    return raw.filter((code) => typeof code === "string").map((code) => code.slice(0, 80));
}
function parseStatusAndBody(status, path, bodyText) {
    if (status >= 300 && status < 400) {
        throw new HttpStatusError(status);
    }
    if (status === 404 && path.startsWith("/api/v1/resolve")) {
        try {
            return parseJsonBody(bodyText);
        }
        catch (e) {
            if (e instanceof NotJsonError || e instanceof NoDecisionError)
                return {};
            throw e;
        }
    }
    if (status < 200 || status >= 300) {
        throw new HttpStatusError(status, bodyText);
    }
    return parseJsonBody(bodyText);
}
function parseJsonBody(bodyText) {
    let parsed;
    try {
        parsed = JSON.parse(bodyText);
    }
    catch {
        throw new NotJsonError();
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new NoDecisionError("vet402 gave no decision.");
    }
    return parsed;
}
async function httpGet(path, signal) {
    const uri = cfg.api + path;
    const headers = {
        Accept: "application/json",
        "User-Agent": cfg.userAgent,
    };
    if (cfg.apiKey)
        headers.Authorization = `Bearer ${cfg.apiKey}`;
    if (signal?.aborted)
        throw new CancelledError();
    const fetchFn = cfg.fetch ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
    const cancel = () => controller.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    try {
        const response = await fetchFn(uri, {
            method: "GET",
            redirect: "manual",
            headers,
            signal: controller.signal,
        });
        return parseStatusAndBody(response.status, path, await readBody(response));
    }
    catch (error) {
        throw signal?.aborted ? new CancelledError() : error;
    }
    finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
    }
}
function methodMatches(resource, method) {
    const raw = resource.method;
    if (raw === undefined || raw === null || (typeof raw === "string" && !raw.trim())) {
        return method === "GET";
    }
    if (typeof raw !== "string")
        return false;
    return raw.trim().toUpperCase() === method;
}
async function fetchDecision(url, method, signal) {
    const quoted = encodeURIComponent(url);
    const resolved = await httpGet(`/api/v1/resolve?q=${quoted}&method=${method}`, signal);
    const res = resolved.resource;
    if (typeof res !== "object" || res === null || Array.isArray(res)) {
        const hostEps = resolved.endpoints;
        const why = Array.isArray(hostEps) && hostEps.length > 0
            ? "vet402 knows other endpoints on this host, but not this path."
            : "vet402 has no record of this URL or its host.";
        return unknown(url, method, why);
    }
    const resource = res;
    if (resolved.network_unmatched === true ||
        resolved.network_unmatched === "true" ||
        resolved.network_unmatched === 1) {
        return unknown(url, method, "vet402's answer is for another chain than requested, so this URL has no record here.");
    }
    if (!methodMatches(resource, method)) {
        return unknown(url, method, `vet402 has no ${method} record for this URL.`);
    }
    const resourceId = resource.resource_id;
    if (typeof resourceId !== "string" || !HEX_ID.test(resourceId)) {
        return unknown(url, method, "vet402's record id was not usable, so this method has no record.");
    }
    const decision = await httpGet(`/api/v1/resources/${resourceId}/decision?role=payer&method=${method}`, signal);
    const rec = decision.recommendation;
    if (!DECISIONS.has(rec)) {
        const shown = typeof rec === "string" ? rec.trim() : "";
        if (!/^[\w-]{1,40}$/.test(shown))
            throw new NoDecisionError("vet402 gave no decision.");
        throw new RejectedStatusError(shown, `vet402 returned '${shown}', which is not ALLOW, WARN, or BLOCK.`);
    }
    const reasons = ownReasonCodes(Object.prototype.hasOwnProperty.call(decision, "reason_codes")
        ? decision.reason_codes
        : []);
    const facts = typeof decision.facts === "object" && decision.facts !== null
        ? decision.facts.l1
        : null;
    const l1 = typeof facts === "object" && facts !== null ? facts : {};
    const obs = resource.observatory_id;
    const page = typeof obs === "string" && OBS_ID.test(obs) ? `${cfg.api}/observatory/e/${obs}` : null;
    const priceTerms = typeof decision.verified_terms === "object" && decision.verified_terms !== null
        ? decision.verified_terms
        : null;
    return {
        status: rec,
        url,
        method,
        reasons,
        adverse: phrases(reasons),
        paid_attempts: count(l1.n_attempts) ?? undefined,
        settled: count(l1.n_settled) ?? undefined,
        delivered: count(l1.n_delivered) ?? undefined,
        rules_version: decision.rules_version,
        page,
        price: priceSentence(priceTerms),
        why: "",
    };
}
function cacheKey(method, bare) {
    return `${method}\0${bare}`;
}
/** Keep the newest answers only. The caller gets its own copy, so it cannot change the stored one. */
function remember(key, entry) {
    memoryCache.delete(key);
    memoryCache.set(key, { at: entry.at, value: structuredClone(entry.value) });
    if (memoryCache.size > MAX_REMEMBERED)
        memoryCache.delete(memoryCache.keys().next().value);
}
function readCaches(key, now) {
    const hit = memoryCache.get(key);
    if (hit && now >= hit.at && now - hit.at < CACHE_MS)
        return structuredClone(hit.value);
    if (hit)
        memoryCache.delete(key);
    const stored = cfg.cacheDir ? readDiskCache(cfg.cacheDir, key, now) : null;
    if (!stored)
        return null;
    remember(key, stored);
    return stored.value;
}
/** Every answer of vet402 is remembered in memory. Failed lookups are not: they throw before this. */
function writeCaches(key, value) {
    const entry = { at: Date.now(), value };
    remember(key, entry);
    if (cfg.cacheDir)
        writeDiskCache(cfg.cacheDir, key, entry);
}
/** Look up vet402's payer recommendation for one bare URL and HTTP method (resolve + decision). */
export async function check(url, method = "GET", signal) {
    let bare;
    try {
        const parsed = new URL(url.trim());
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            const normalized = normalizeMethod(method) ?? "GET";
            return { ...unknown("", normalized, "Only http(s) URLs can be checked."), status: "rejected" };
        }
        bare = bareUrl(url);
    }
    catch {
        const normalized = normalizeMethod(method) ?? "GET";
        return { ...unknown("", normalized, "The URL is not a valid http(s) endpoint."), status: "rejected" };
    }
    const normalized = normalizeMethod(method);
    if (normalized === null) {
        const shown = (method ?? "").trim().toUpperCase().slice(0, 20);
        return unknown(bare, shown, "The HTTP method is not a name vet402 can record.");
    }
    const key = cacheKey(normalized, bare);
    const cached = readCaches(key, Date.now());
    if (cached)
        return cached;
    try {
        const out = await fetchDecision(bare, normalized, signal);
        writeCaches(key, out);
        return out;
    }
    catch (exc) {
        if (exc instanceof RejectedStatusError) {
            return {
                status: exc.status,
                url: bare,
                method: normalized,
                reasons: [],
                adverse: [],
                why: exc.why,
                price: priceSentence(null),
            };
        }
        if (exc instanceof NoDecisionError) {
            return {
                status: "unavailable",
                url: bare,
                method: normalized,
                reasons: [],
                adverse: [],
                why: exc.why,
                price: priceSentence(null),
            };
        }
        const why = whyForError(exc);
        const status = hardRefusal(exc) ? "rejected" : "unavailable";
        return {
            status,
            url: bare,
            method: normalized,
            reasons: [],
            adverse: [],
            why,
            price: priceSentence(null),
        };
    }
}
const clip = (value, max) => typeof value === "string" ? [...value.replace(/[\p{C}\s]+/gu, " ").trim()].slice(0, max).join("") : "";
const count = (value) => typeof value === "number" && Number.isFinite(value) ? value : null;
const DELIVERED_AT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:Z|\+00:00)$/;
/** UTC instant only; returns the same string when it is a real calendar date and time. */
const deliveryAt = (value) => {
    if (typeof value !== "string")
        return null;
    const match = DELIVERED_AT.exec(value);
    if (!match)
        return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = Number(match[6]);
    const frac = match[7];
    const ms = frac === undefined ? 0 : Number(frac.slice(0, 3).padEnd(3, "0"));
    if (hour > 23 || minute > 59 || second > 59 || ms > 999)
        return null;
    if (month < 1 || month > 12 || day < 1)
        return null;
    const instant = Date.UTC(year, month - 1, day, hour, minute, second, ms);
    if (new Date(instant).getUTCFullYear() !== year ||
        new Date(instant).getUTCMonth() !== month - 1 ||
        new Date(instant).getUTCDate() !== day) {
        return null;
    }
    if (instant > Date.now())
        return null;
    return value;
};
const parseWindowDays = (value) => {
    const n = count(value);
    return n !== null && n > 0 ? n : 30;
};
const wordsNotUsed = (value) => {
    if (!Array.isArray(value))
        return [];
    const out = [];
    for (const item of value) {
        if (typeof item !== "string")
            continue;
        const word = [...item.replace(/[\p{C}]/gu, "")].slice(0, 60).join("");
        out.push(word);
        if (out.length >= 10)
            break;
    }
    return out;
};
/** One row of /api/v1/find, reduced to what a payer needs. The description is the seller's own text. */
function foundSeller(row, windowDays) {
    if (typeof row !== "object" || row === null || Array.isArray(row))
        return null;
    const r = row;
    // A shortened URL would be another endpoint, so an odd or very long one is left out.
    const url = typeof r.url === "string" ? r.url : "";
    const delivered30 = count(r.delivered_30d);
    const delivered90 = count(r.delivered_90d);
    if (delivered30 === null || delivered30 < 0)
        return null;
    const keep = delivered30 >= 1 || (windowDays > 30 && delivered90 !== null && delivered90 >= 1);
    if (!/^https?:\/\/[^\s\p{C}]+$/iu.test(url) || url.length > 2000 || !keep)
        return null;
    const callWith = r.call_with;
    const method = typeof callWith?.method === "string" ? normalizeMethod(callWith.method) : null;
    return {
        url,
        method,
        price_usd: count(r.price_usd),
        network: plainName(r.network) || null,
        delivered_30d: delivered30,
        delivered_90d: delivered90,
        paid_attempts_30d: count(r.paid_attempts_30d),
        last_paid_test_at: plainName(r.last_paid_test_at) || null,
        last_delivered_at: deliveryAt(r.last_delivered_at),
        record_url: typeof r.record_url === "string" && RECORD_URL.test(r.record_url) ? r.record_url : null,
        seller_description: clip(r.seller_description, 160),
    };
}
/** Sellers vet402 paid and delivered (GET /api/v1/find, free, no key). */
export async function find(query, signal) {
    const q = query.trim();
    if (!q) {
        return { query: q, sellers: [], none: true, unavailable: false };
    }
    try {
        const body = await httpGet(`/api/v1/find?q=${encodeURIComponent(q)}`, signal);
        if (!Array.isArray(body.alternatives)) {
            return { query: q, sellers: [], none: false, unavailable: true };
        }
        const windowDays = parseWindowDays(body.window_days);
        const sellers = body.alternatives
            .slice(0, MAX_FOUND)
            .map((row) => foundSeller(row, windowDays))
            .filter((r) => r !== null);
        return {
            query: q,
            sellers,
            none: sellers.length === 0,
            unavailable: false,
            window_days: windowDays,
            words_not_used: wordsNotUsed(body.words_not_used),
        };
    }
    catch {
        return { query: q, sellers: [], none: false, unavailable: true };
    }
}
