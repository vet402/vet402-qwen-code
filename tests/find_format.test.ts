import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { findNotes, formatFindPayload } from "../find_format.ts"

describe("formatFindPayload notes for the agent", () => {
  it("adds 90-day and words_not_used notes", () => {
    const result = {
      query: "trending liquidity pools",
      none: false,
      unavailable: false,
      window_days: 90,
      words_not_used: ["liquidity"],
      sellers: [
        {
          url: "https://seller.example/pools",
          method: "GET",
          price_usd: null,
          network: null,
          delivered_30d: 0,
          delivered_90d: 2,
          paid_attempts_30d: null,
          last_paid_test_at: null,
          last_delivered_at: "2026-12-26T16:31:57.845Z",
          record_url: null,
          seller_description: "",
        },
      ],
    }
    const payload = formatFindPayload(result)
    const notes = payload.notes as string[]
    assert.ok(Array.isArray(notes))
    assert.match(notes.join(" "), /No paid purchase delivered in the last 30 days/)
    assert.match(notes.join(" "), /2026-12-26T16:31:57.845Z/)
    assert.match(notes.join(" "), /within the last 90 days/)
    assert.match(notes.join(" "), /liquidity/)
    assert.match(notes.join(" "), /top seller's description/)
  })

  it("uses the top seller date when a later row is newer", () => {
    const seller = {
      method: "GET",
      price_usd: null,
      network: null,
      paid_attempts_30d: null,
      last_paid_test_at: null,
      record_url: null,
      seller_description: "",
    }
    const result = {
      query: "pools trend",
      none: false,
      unavailable: false,
      window_days: 90,
      words_not_used: [],
      sellers: [
        {
          ...seller,
          url: "https://seller.example/a",
          delivered_30d: 0,
          delivered_90d: 1,
          last_delivered_at: "2026-10-28T00:00:00Z",
        },
        {
          ...seller,
          url: "https://seller.example/b",
          delivered_30d: 0,
          delivered_90d: 2,
          last_delivered_at: "2026-11-30T00:00:00Z",
        },
      ],
    }
    const notes = findNotes(result as never)
    assert.match(notes.join(" "), /The top seller's last delivery was 2026-10-28T00:00:00Z/)
    assert.doesNotMatch(notes.join(" "), /2026-11-30/)
  })

  it("omits notes for a normal 30-day hit", () => {
    const result = {
      query: "weather",
      none: false,
      unavailable: false,
      window_days: 30,
      words_not_used: [],
      sellers: [
        {
          url: "https://seller.example/w",
          method: "GET",
          price_usd: null,
          network: null,
          delivered_30d: 2,
          delivered_90d: null,
          paid_attempts_30d: null,
          last_paid_test_at: null,
          last_delivered_at: null,
          record_url: null,
          seller_description: "",
        },
      ],
    }
    const payload = formatFindPayload(result)
    assert.equal(payload.notes, undefined)
    assert.deepEqual(findNotes(result), [])
  })
})