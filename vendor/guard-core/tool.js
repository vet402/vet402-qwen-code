import { bareUrl, normalizeMethod } from "./describe.js";
const URL_KEYS = ["url", "uri", "endpoint", "href", "target", "resource", "link"];
const METHOD_KEYS = ["method", "http_method", "httpMethod", "requestMethod", "request_method", "verb"];
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined;
const present = (value) => value !== undefined && value !== null && value !== "";
function httpUrl(value) {
    if (typeof value !== "string")
        return null;
    try {
        const { protocol, hostname } = new URL(value.trim());
        return (protocol === "http:" || protocol === "https:") && hostname ? bareUrl(value) : null;
    }
    catch {
        return null;
    }
}
function readMethod(args) {
    for (const key of METHOD_KEYS) {
        const value = own(args, key);
        if (present(value))
            return typeof value === "string" ? normalizeMethod(value) : null;
    }
    return "GET";
}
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
export function extractFromTool(toolName, args, map) {
    // Tool arguments come from a model, so they may be anything. What is not an object names no seller.
    if (typeof args !== "object" || args === null || Array.isArray(args))
        return null;
    const method = readMethod(args);
    if (method === null)
        return null;
    const mapped = map ? (own(map, toolName) ?? own(map, "*")) : undefined;
    for (const key of mapped ?? URL_KEYS) {
        const value = own(args, key);
        if (!present(value))
            continue;
        const url = httpUrl(value);
        return url === null ? null : { url, method };
    }
    if (mapped)
        return null;
    const urls = new Set(Object.values(args).map(httpUrl).filter((url) => url !== null));
    const [only] = urls;
    return urls.size === 1 && only ? { url: only, method } : null;
}
