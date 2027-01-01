import type { ToolUrlMap } from "./types.js";
export type ToolExtract = {
    url: string;
    method: string;
} | null;
/**
 * Read URL and HTTP method from a tool argument object.
 *
 * `map` lists, per tool name (or "*" for the others), the argument keys that hold the paid URL, most
 * important first. The first key that has a value decides. When that value is not an http(s) URL the
 * answer is null: another URL in the arguments is not the one that gets paid. Without a map entry the
 * usual names (`url`, `uri`, ...) are tried the same way, then a URL that is alone in the arguments.
 *
 * For a tool that pays, null means "the seller could not be read": pass `unreadableUrlRecord()` to `decide`.
 */
export declare function extractFromTool(toolName: string, args: Record<string, unknown>, map: ToolUrlMap): ToolExtract;
