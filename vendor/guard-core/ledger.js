import { bareUrl, normalizeMethod } from "./describe.js";
/** Null when the seller is not known. An approval must name one seller. */
function sellerKey(url, method) {
    const verb = normalizeMethod(method || "GET");
    if (verb === null)
        return null;
    try {
        const { protocol } = new URL(url.trim());
        return protocol === "http:" || protocol === "https:" ? `${verb}\0${bareUrl(url)}` : null;
    }
    catch {
        return null;
    }
}
/**
 * Remember one-time approvals for the current conversation.
 * Call `syncRecord` with every fresh record before `isApproved`.
 */
export class ApprovalLedger {
    approved = new Set();
    /**
     * Mark a seller as approved for this session (after the user allows once).
     * An unreadable URL is not remembered: the next one may be another seller.
     */
    remember(url, method) {
        const key = sellerKey(url, method);
        if (key !== null)
            this.approved.add(key);
    }
    /** True when this seller was approved earlier in the session. */
    isApproved(url, method) {
        const key = sellerKey(url, method);
        return key !== null && this.approved.has(key);
    }
    /** Drop approval when vet402 later returns BLOCK for the same seller. */
    syncRecord(record) {
        if (record.status !== "BLOCK")
            return;
        const key = sellerKey(record.url, record.method);
        if (key !== null)
            this.approved.delete(key);
    }
    clear() {
        this.approved.clear();
    }
}
