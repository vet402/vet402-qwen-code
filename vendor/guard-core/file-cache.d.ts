import type { Vet402Record } from "./types.js";
export declare const CACHE_MS = 300000;
/** `at` is the time of the lookup, so a copy of the record never outlives the original. */
export type CacheEntry = {
    at: number;
    value: Vet402Record;
};
export declare function readDiskCache(dir: string, key: string, now: number): CacheEntry | null;
export declare function writeDiskCache(dir: string, key: string, entry: CacheEntry): void;
