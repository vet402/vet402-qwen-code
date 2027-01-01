import { createHash, randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
export const CACHE_MS = 300_000;
function cachePath(dir, key) {
    return join(dir, `${createHash("sha256").update(key).digest("hex")}.json`);
}
const strings = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");
/**
 * Only BLOCK is stored and only BLOCK is read back. Whoever can write to the directory can make the
 * guard stricter, never weaker: a forged ALLOW or WARN is dropped and the seller is looked up again.
 */
function validEntry(parsed, key, now) {
    if (typeof parsed !== "object" || parsed === null)
        return null;
    const { at, value } = parsed;
    if (typeof at !== "number" || !Number.isFinite(at) || at > now || now - at >= CACHE_MS)
        return null;
    if (typeof value !== "object" || value === null)
        return null;
    const r = value;
    const [method, bare] = key.split("\0");
    if (r.status !== "BLOCK" || r.url !== bare || r.method !== method)
        return null;
    if (typeof r.why !== "string" || typeof r.price !== "string")
        return null;
    if (!strings(r.reasons) || !strings(r.adverse))
        return null;
    const count = (n) => (typeof n === "number" && Number.isFinite(n) ? n : null);
    return {
        at,
        value: {
            status: "BLOCK",
            url: r.url,
            method: r.method,
            reasons: r.reasons,
            adverse: r.adverse,
            paid_attempts: count(r.paid_attempts),
            settled: count(r.settled),
            delivered: count(r.delivered),
            rules_version: typeof r.rules_version === "string" ? r.rules_version : undefined,
            page: typeof r.page === "string" ? r.page : null,
            price: r.price,
            why: r.why,
        },
    };
}
export function readDiskCache(dir, key, now) {
    const path = cachePath(dir, key);
    let text;
    try {
        text = readFileSync(path, "utf8");
    }
    catch {
        return null;
    }
    try {
        const entry = validEntry(JSON.parse(text), key, now);
        if (entry)
            return entry;
    }
    catch {
        /* not JSON */
    }
    try {
        unlinkSync(path);
    }
    catch {
        /* the lookup below replaces it */
    }
    return null;
}
export function writeDiskCache(dir, key, entry) {
    if (entry.value.status !== "BLOCK")
        return;
    const path = cachePath(dir, key);
    const temporary = `${path}.${randomBytes(8).toString("hex")}.tmp`;
    try {
        // Only a directory made here gets mode 700. One that already exists belongs to the host.
        const made = mkdirSync(dir, { recursive: true, mode: 0o700 });
        if (made !== undefined)
            chmodSync(dir, 0o700);
        writeFileSync(temporary, JSON.stringify(entry), { mode: 0o600, encoding: "utf8", flag: "wx" });
        renameSync(temporary, path);
    }
    catch {
        try {
            unlinkSync(temporary);
        }
        catch {
            /* the cache is best-effort */
        }
    }
}
