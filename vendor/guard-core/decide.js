import { describe, onlyNotBought, unreadableUrlRecord } from "./describe.js";
function whyNobody() {
    return "Nobody is here to approve a payment.";
}
function denyMessage(r, method, unattended) {
    let message = describe(r, method);
    if (unattended)
        message += ` ${whyNobody()}`;
    message += " The payment was not made.";
    return message;
}
function askMessage(r, method) {
    const message = `${describe(r, method)} Refusing pays nothing.`;
    // Without a URL the key would be the same for every unreadable seller.
    if (!r.url)
        return { message };
    const codes = [...(r.reasons?.length ? r.reasons : (r.adverse ?? []))].sort().join(",");
    return { message, ruleKey: `vet402:${r.status}:${codes}:${method} ${r.url}` };
}
const RECORDED = new Set(["ALLOW", "WARN", "BLOCK", "unknown"]);
function decideOne(record, method, opts) {
    const paying = (record.method || method || "GET").toUpperCase();
    const status = record.status;
    if (!RECORDED.has(status)) {
        if (opts.unknownPolicy === "allow" && status === "unavailable") {
            return { outcome: "allow", message: "" };
        }
        if (opts.canAsk) {
            const ask = askMessage(record, paying);
            return { outcome: "ask", ...ask };
        }
        return { outcome: "block", message: denyMessage(record, paying, true) };
    }
    if (status === "BLOCK") {
        return { outcome: "block", message: denyMessage(record, paying, false) };
    }
    if (status === "ALLOW") {
        return { outcome: "allow", message: "" };
    }
    if (status === "WARN" && onlyNotBought(record)) {
        return { outcome: "allow", message: "" };
    }
    if (opts.unknownPolicy === "allow" && status === "unknown") {
        return { outcome: "allow", message: "" };
    }
    if (opts.canAsk) {
        const ask = askMessage(record, paying);
        return { outcome: "ask", ...ask };
    }
    return { outcome: "block", message: denyMessage(record, paying, true) };
}
/**
 * Combine several seller records; the strictest outcome wins. When several sellers need approval the
 * message names each of them. `null` stands for a payment whose URL could not be read.
 */
export function decide(records, opts, methods) {
    const asks = [];
    for (let i = 0; i < records.length; i += 1) {
        const record = records[i] ?? unreadableUrlRecord(methods?.[i]);
        const one = decideOne(record, methods?.[i] ?? record.method, opts);
        if (one.outcome === "block")
            return one;
        if (one.outcome === "ask" && !asks.some((ask) => ask.message === one.message))
            asks.push(one);
    }
    if (!asks.length)
        return { outcome: "allow", message: "" };
    const keys = asks.map((ask) => ask.ruleKey);
    return {
        outcome: "ask",
        message: asks.map((ask) => ask.message).join("\n"),
        ruleKey: keys.every((key) => key !== undefined) ? keys.join("|") : undefined,
    };
}
