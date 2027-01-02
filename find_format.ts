import type { FindSellersResult } from "./vendor/guard-core/index.js";

/** English notes for the agent when find used a wider window or partial query match. */
export function findNotes(result: FindSellersResult): string[] {
  const notes: string[] = [];
  const windowDays = result.window_days ?? 30;
  if (windowDays > 30 && result.sellers.length > 0) {
    const top = result.sellers[0];
    if (top.delivered_30d === 0) {
      const date = top.last_delivered_at;
      if (date) {
        notes.push(
          `No paid purchase delivered in the last 30 days. The top seller's last delivery was ${date} (within the last 90 days).`,
        );
      } else {
        notes.push("No paid purchase delivered in the last 30 days. These sellers are from the last 90 days.");
      }
    }
  }
  const words = result.words_not_used ?? [];
  if (words.length > 0) {
    const quoted = words.map((w) => JSON.stringify(w)).join(", ");
    notes.push(`These words from your query do not appear in the top seller's description: ${quoted}.`);
  }
  return notes;
}

export function formatFindPayload(result: FindSellersResult): Record<string, unknown> {
  if (result.unavailable) {
    return { query: result.query, unavailable: true, sellers: [], none: false };
  }
  if (result.none) {
    return { query: result.query, none: true, sellers: [] };
  }
  const payload: Record<string, unknown> = {
    query: result.query,
    none: false,
    sellers: result.sellers,
  };
  if (result.window_days !== undefined) payload.window_days = result.window_days;
  const notes = findNotes(result);
  if (notes.length > 0) payload.notes = notes;
  return payload;
}