import assert from "node:assert/strict"
import test from "node:test"
import {
  fetchMandiPrices,
  fetchMandiPricesForQuery,
  normalizeApiRecord,
  resolveCrop,
} from "./data-source.js"

test("resolves crop names from Hindi and English phrases", () => {
  assert.equal(resolveCrop("आज आलू का भाव बताओ")?.id, "potato")
  assert.equal(resolveCrop("What is the price of potato?")?.id, "potato")
})

test("resolves a close speech or typing misspelling", () => {
  assert.equal(resolveCrop("poteto ka bhav")?.id, "potato")
})

test("does not guess when no supported crop matches", () => {
  assert.equal(resolveCrop("dragon fruit price"), null)
  assert.equal(resolveCrop("price in the mandi today"), null)
})

test("resolves crop aliases across Hindi, English, Punjabi, Marathi, Bengali, Tamil, and Telugu", () => {
  const examples = [
    ["गेहूँ", "wheat"],
    ["potato", "potato"],
    ["ਕਣਕ", "wheat"],
    ["मोहरी", "mustard"],
    ["গম", "wheat"],
    ["அரிசி", "rice"],
    ["బంగాళాదుంప", "potato"],
  ]
  for (const [phrase, cropId] of examples) assert.equal(resolveCrop(phrase)?.id, cropId)
})

test("normalizes saved price rows for supported states beyond Uttar Pradesh", () => {
  const knownMarket = normalizeApiRecord({
    state: "Punjab",
    district: "Ludhiana",
    market: "Ludhiana",
    commodity: "Wheat",
    arrival_date: "29/11/2026",
    min_price: "2480",
    max_price: "2520",
    modal_price: "2500",
  })
  const unlistedMarket = normalizeApiRecord({
    state: "Punjab",
    district: "Ludhiana",
    market: "Unlisted Yard",
    commodity: "Wheat",
    arrival_date: "29/11/2026",
    modal_price: "2500",
  })
  assert.equal(knownMarket?.marketKey, "ludhiana")
  assert.equal(knownMarket?.state, "Punjab")
  assert.equal(unlistedMarket?.marketKey, "punjab:unlisted-yard")
})

test("sync requests price rows for every state in the mandi directory", async (t) => {
  const originalFetch = globalThis.fetch
  const requestedStates = []
  t.after(() => {
    globalThis.fetch = originalFetch
  })
  globalThis.fetch = async (input) => {
    requestedStates.push(new URL(input).searchParams.get("filters[state]"))
    return { ok: true, json: async () => ({ records: [] }) }
  }
  const rows = await fetchMandiPrices({ apiKey: "test-key", resourceId: "test-resource" })
  assert.deepEqual(rows, [])
  assert.deepEqual(requestedStates, [
    "Uttar Pradesh", "Punjab", "Haryana", "Rajasthan", "Madhya Pradesh", "Maharashtra",
    "Bihar", "West Bengal", "Gujarat", "Karnataka", "Tamil Nadu", "Telangana",
  ])
})

test("on-demand query supports a state and district without a named mandi", async (t) => {
  const originalFetch = globalThis.fetch
  let requestedUrl
  t.after(() => {
    globalThis.fetch = originalFetch
  })
  globalThis.fetch = async (input) => {
    requestedUrl = new URL(input)
    return {
      ok: true,
      json: async () => ({
        total: 1,
        records: [{
          state: "Punjab",
          district: "Ludhiana",
          market: "Ludhiana",
          commodity: "Wheat",
          arrival_date: "29/11/2026",
          modal_price: "2500",
        }],
      }),
    }
  }
  const rows = await fetchMandiPricesForQuery({
    apiKey: "test-key",
    resourceId: "test-resource",
    crop: { id: "wheat", name: "Wheat" },
    state: "Punjab",
    district: "Ludhiana",
  })
  assert.equal(requestedUrl.searchParams.get("filters[state]"), "Punjab")
  assert.equal(requestedUrl.searchParams.get("filters[district]"), "Ludhiana")
  assert.equal(rows[0].market, "Ludhiana")
  assert.equal(rows[0].modalPrice, 2500)
})
