import type { Vet402Record } from "./types.js";
/**
 * Remember one-time approvals for the current conversation.
 * Call `syncRecord` with every fresh record before `isApproved`.
 */
export declare class ApprovalLedger {
    private approved;
    /**
     * Mark a seller as approved for this session (after the user allows once).
     * An unreadable URL is not remembered: the next one may be another seller.
     */
    remember(url: string, method: string): void;
    /** True when this seller was approved earlier in the session. */
    isApproved(url: string, method: string): boolean;
    /** Drop approval when vet402 later returns BLOCK for the same seller. */
    syncRecord(record: Vet402Record): void;
    clear(): void;
}
