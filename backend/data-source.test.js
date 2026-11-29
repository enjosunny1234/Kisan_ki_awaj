import assert from "node:assert/strict"
import test from "node:test"
import { fetchMandiPrices, normalizeApiRecord, resolveCrop } from "./data-source.js"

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
