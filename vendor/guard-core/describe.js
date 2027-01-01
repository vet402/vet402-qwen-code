import { NOT_BOUGHT_WITH } from "./types.js";
const DECISIONS = new Set(["ALLOW", "WARN", "BLOCK"]);
const ADVERSE = {
    l0_unverified_single_fail: "its 402 failed vet402's latest check",
    l1_paid_not_delivered: "vet402 paid and got nothing back",
    l1_never_delivered: "it has never delivered to vet402",
    l1_latest_failed: "vet402's latest purchase failed",
    l1_empty_2xx_settlement_unknown: "it answered with an empty success and the payment could not be confirmed",
    l2_mismatch_unexplained: "its answer did not match what it declares",
    l0_fail: "its 402 offer failed vet402's checks",
};
const ASK_ALSO = {
    l1_stale: "the purchase record is older than 30 days",
    l0_unverified: "vet402 has not verified a live 402 for this URL",
    l2_not_checked: "vet402 has not checked a delivery against the declared schema",
    l1_inconclusive: "paid attempts in the window did not produce a counted result",
    l2_mismatch: "the delivered body did not match the declared schema",
    offer_drifting: "the price, asset, or payee changed repeatedly in a day",
    dialect_mismatch: "the 402 version does not match the caller",
    data_thin: "little data is behind the answer",
};
export function phrases(reasons) {
    const found = [];
    for (const code of reasons) {
        if (typeof code !== "string")
            continue;
        if (Object.hasOwn(ADVERSE, code))
            found.push(ADVERSE[code]);
        else if (Object.hasOwn(ASK_ALSO, code))
            found.push(ASK_ALSO[code]);
        else if (code.startsWith("l0_unverified_"))
            found.push(ASK_ALSO.l0_unverified);
    }
    return found;
}
function formatAmount(amount, decimals) {
    // 78 digits hold the largest amount a token contract can name.
    if (!/^\d{1,78}$/.test(amount) || !Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
        return null;
    }
    if (decimals === 0)
        return amount.replace(/^0+/, "") || "0";
    const whole = amount.length <= decimals ? "0" : amount.slice(0, -decimals);
    let frac = amount.length <= decimals ? amount.padStart(decimals, "0") : amount.slice(-decimals);
    frac = frac.replace(/0+$/, "");
    const wholeNorm = whole.replace(/^0+/, "") || "0";
    return frac ? `${wholeNorm}.${frac}` : wholeNorm;
}
/** One name or address. The seller writes these fields, so text with spaces must never reach a sentence. */
const NAME = /^[\w:./₮-]{1,128}$/;
/** The value when it is one name, "" when there is none, null when it is anything else. */
export function plainName(value) {
    if (value === undefined || value === null)
        return "";
    if (typeof value !== "string")
        return null;
    const name = value.trim();
    return name === "" || NAME.test(name) ? name : null;
}
export function priceSentence(terms) {
    const missing = "No verified price is on record, so the amount would be whatever the seller asks.";
    if (!terms || typeof terms !== "object")
        return missing;
    const t = terms;
    if (typeof t.amount !== "string")
        return missing;
    const decimals = t.decimals;
    const shown = typeof decimals === "number" && !Object.is(decimals, NaN)
        ? formatAmount(t.amount, decimals)
        : null;
    const asset = plainName(t.asset);
    const network = plainName(t.network);
    if (shown === null || asset === null || network === null) {
        return "vet402 sent a price that could not be read, so the amount would be whatever the seller asks.";
    }
    const bits = [`The last price vet402 verified was ${shown}`];
    if (asset)
        bits.push(`of asset ${asset}`);
    if (network)
        bits.push(`on ${network}`);
    return `${bits.join(" ")}.`;
}
export function onlyNotBought(r) {
    const reasons = (r.reasons ?? []).filter((c) => typeof c === "string");
    return (reasons.length > 0 &&
        reasons.includes("l1_not_attempted") &&
        reasons.every((c) => NOT_BOUGHT_WITH.has(c)));
}
export function describe(r, method = "") {
    const status = r.status || "unavailable";
    const url = r.url || "";
    const named = (method || r.method || "").trim().toUpperCase();
    const verb = /^[\w-]*$/.test(named) ? named : "";
    const target = url ? `${verb} ${url}`.trim() : "a seller whose URL could not be read";
    const price = r.price ||
        "No verified price is on record, so the amount would be whatever the seller asks.";
    if (!DECISIONS.has(status)) {
        const why = r.why || "vet402 gave no decision.";
        return `About to pay ${target}. ${price} ${why}`;
    }
    const parts = [`vet402 says ${status} for ${target}.`, price];
    const n = r.paid_attempts;
    if (n) {
        const times = n === 1 ? "once" : `${n} times`;
        parts.push(`vet402 paid it ${times}: ${r.settled ?? 0} settled, ${r.delivered ?? 0} delivered.`);
    }
    else if (status === "WARN" && onlyNotBought(r)) {
        parts.push("vet402 has not bought from it yet.");
    }
    if (r.adverse?.length) {
        parts.push(`Why: ${r.adverse.join(", ")}.`);
    }
    else if (status === "WARN" && !onlyNotBought(r)) {
        if (r.reasons?.length)
            parts.push(`Why: ${r.reasons.map((code) => plainName(code) || "unreadable reason code").join(", ")}.`);
        else
            parts.push("Why: vet402 returned WARN without a reason code.");
    }
    else if (status !== "ALLOW" && r.why) {
        parts.push(r.why);
    }
    if (r.page)
        parts.push(`Evidence: ${r.page}`);
    return parts.join(" ");
}
export function bareUrl(url) {
    const parsed = new URL(url.trim());
    // `seller.example.` with the root dot is the same host.
    const name = parsed.hostname.replace(/([^.])\.$/, "$1");
    const host = parsed.port ? `${name}:${parsed.port}` : name;
    return `${parsed.protocol.toLowerCase()}//${host}${parsed.pathname || "/"}`;
}
const METHOD_RE = /^[A-Z]{1,10}$/;
export function normalizeMethod(method) {
    const cleaned = (method || "GET").trim().toUpperCase();
    return METHOD_RE.test(cleaned) ? cleaned : null;
}
export function unknown(url, method, why) {
    return { status: "unknown", url, method, reasons: [], adverse: [], why, price: priceSentence(null) };
}
/** The record for a payment whose URL could not be read. `decide` treats it like "no record". */
export function unreadableUrlRecord(method = "GET") {
    const normalized = normalizeMethod(method) ?? "GET";
    return unknown("", normalized, "The payment URL could not be read.");
}
