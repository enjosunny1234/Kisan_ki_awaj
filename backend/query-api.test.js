import assert from "node:assert/strict"
import { once } from "node:events"
import { mkdtempSync, rmdirSync, rmSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), "kisan-query-api-"))
process.env.DATABASE_PATH = path.join(temporaryDirectory, "prices.sqlite")
process.env.VERCEL = "1"
process.env.API_KEY = "test-key"
process.env.RESOURCE_ID = "test-resource"

const [{ app }, { db }, { indiaDate }, { config }] = await Promise.all([
  import("./server.js"),
  import("./database.js"),
  import("./sync.js"),
  import("./config.js"),
])

test("price queries use saved live snapshots, location context, and state comparisons", async (t) => {
  db.prepare(`
    INSERT INTO mandi_prices (
      date, state, district, market, market_key, commodity, crop_id,
      min_price, max_price, modal_price, arrival_date, source
    ) VALUES (?, 'Uttar Pradesh', ?, ?, ?, 'Wheat', 'wheat',
      2480, 2520, 2500, ?, 'Agmarknet via data.gov.in')
  `).run(indiaDate(), "Budaun", "Budaun", "budaun", indiaDate())
  db.prepare(`
    INSERT INTO mandi_prices (
      date, state, district, market, market_key, commodity, crop_id,
      min_price, max_price, modal_price, arrival_date, source
    ) VALUES (?, 'Uttar Pradesh', 'Bareilly', 'Bareilly', 'bareilly', 'Wheat', 'wheat',
      2490, 2530, 2510, ?, 'Agmarknet via data.gov.in')
  `).run(indiaDate(), indiaDate())

  const server = app.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  })

  const base = `http://127.0.0.1:${server.address().port}`
  const marketResponse = await fetch(`${base}/api/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "Budaun mandi ka bhav" }),
  })
  const marketResult = await marketResponse.json()
  assert.equal(marketResponse.status, 200)
  assert.equal(marketResult.intent, "market_prices")
  assert.equal(marketResult.prices[0].market, "Budaun")
  assert.equal(marketResult.prices[0].modal_price, 2500)
  assert.equal(marketResult.prices[0].source, "Agmarknet via data.gov.in")

  const stateResponse = await fetch(`${base}/api/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "Uttar Pradesh gehu ka rate" }),
  })
  const stateResult = await stateResponse.json()
  assert.equal(stateResponse.status, 200)
  assert.equal(stateResult.intent, "price_comparison")
  assert.equal(stateResult.prices.length, 2)
  assert.ok(stateResult.prices.some((price) => price.market === "Budaun"))

  const comparisonResponse = await fetch(`${base}/api/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "Compare wheat prices in Budaun and Bareilly" }),
  })
  const comparisonResult = await comparisonResponse.json()
  assert.equal(comparisonResponse.status, 200)
  assert.equal(comparisonResult.intent, "price_comparison")
  assert.deepEqual(comparisonResult.prices.map((price) => price.market).sort(), ["Bareilly", "Budaun"])

  const contextualEnglishResponse = await fetch(`${base}/api/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      text: "What is the price of wheat?",
      contextMarket: "budaun",
    }),
  })
  const contextualEnglishResult = await contextualEnglishResponse.json()
  assert.equal(contextualEnglishResponse.status, 200)
  assert.equal(contextualEnglishResult.intent, "price_lookup")
  assert.equal(contextualEnglishResult.market.name, "Budaun")
  assert.equal(contextualEnglishResult.price.today, 2500)

  const contextualHindiResponse = await fetch(`${base}/api/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      text: "गेहूँ का भाव बताओ",
      contextMarket: "budaun",
    }),
  })
  const contextualHindiResult = await contextualHindiResponse.json()
  assert.equal(contextualHindiResponse.status, 200)
  assert.equal(contextualHindiResult.market.name, "Budaun")

  const nearbyEnglishResponse = await fetch(`${base}/api/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      text: "wheat price near me",
      contextMarket: "budaun",
    }),
  })
  const nearbyEnglishResult = await nearbyEnglishResponse.json()
  assert.equal(nearbyEnglishResponse.status, 200)
  assert.equal(nearbyEnglishResult.market.name, "Budaun")

  const fuzzyMandiResponse = await fetch(`${base}/api/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      text: "Bareily mandi mein gehu ka rate",
      contextMarket: "budaun",
    }),
  })
  const fuzzyMandiResult = await fuzzyMandiResponse.json()
  assert.equal(fuzzyMandiResponse.status, 200)
  assert.equal(fuzzyMandiResult.requestedMarket.name, "Bareilly")

  const emptyStateResponse = await fetch(`${base}/api/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "Bihar" }),
  })
  const emptyStateResult = await emptyStateResponse.json()
  assert.equal(emptyStateResponse.status, 400)
  assert.equal(emptyStateResult.code, "UNKNOWN_CROP")

  const originalApiKey = config.apiKey
  const originalResourceId = config.resourceId
  config.apiKey = ""
  config.resourceId = ""
  const unavailableResponse = await fetch(`${base}/api/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "tomato price in Agra mandi" }),
  })
  const unavailableResult = await unavailableResponse.json()
  config.apiKey = originalApiKey
  config.resourceId = originalResourceId
  assert.equal(unavailableResponse.status, 200)
  assert.equal(unavailableResult.price.source, "Demo sample only (not real market data)")
  assert.ok(unavailableResult.price.today > 0)

  const cropOnlyResponse = await fetch(`${base}/api/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "wheat price" }),
  })
  const cropOnlyResult = await cropOnlyResponse.json()
  assert.equal(cropOnlyResponse.status, 200)
  assert.equal(cropOnlyResult.intent, "price_comparison")
  assert.ok(cropOnlyResult.prices.length > 1)
  assert.ok(cropOnlyResult.prices.some((price) => price.source.startsWith("Demo sample")))
})

test("query API fetches and persists a live provider result when SQLite has no matching row", async (t) => {
  const originalFetch = globalThis.fetch
  const providerCalls = []
  globalThis.fetch = async (input, options) => {
    const url = new URL(input)
    if (url.hostname === "api.data.gov.in") {
      providerCalls.push(url)
      const commodity = url.searchParams.get("filters[commodity]")
      const records = commodity === "Onion"
        ? [{
            state: "Uttar Pradesh",
            district: "Budaun",
            market: "Budaun",
            commodity: "Onion",
            arrival_date: indiaDate().split("-").reverse().join("/"),
            min_price: "1200",
            max_price: "1500",
            modal_price: "1350",
          }]
        : [
            {
              state: "Uttar Pradesh",
              district: "Budaun",
              market: "Budaun",
              commodity: "Wheat",
              arrival_date: indiaDate().split("-").reverse().join("/"),
              modal_price: "2520",
            },
            {
              state: "Uttar Pradesh",
              district: "Bareilly",
              market: "Bareilly",
              commodity: "Wheat",
              arrival_date: indiaDate().split("-").reverse().join("/"),
              modal_price: "2560",
            },
          ]
      return {
        ok: true,
        json: async () => ({
          records,
          total: records.length,
        }),
      }
    }
    return originalFetch(input, options)
  }
  t.after(() => {
    globalThis.fetch = originalFetch
  })

  const server = app.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    db.close()
    rmSync(path.join(temporaryDirectory, "prices.sqlite"), { force: true })
    rmSync(path.join(temporaryDirectory, "prices.sqlite-wal"), { force: true })
    rmSync(path.join(temporaryDirectory, "prices.sqlite-shm"), { force: true })
    rmdirSync(temporaryDirectory)
  })

  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "Budaun mandi mein onion ka rate" }),
  })
  const payload = await response.json()
  assert.equal(response.status, 200)
  assert.equal(payload.price.today, 1350)
  assert.equal(payload.price.source, "Agmarknet via data.gov.in")
  assert.equal(providerCalls.length, 1)
  assert.equal(providerCalls[0].searchParams.get("filters[commodity]"), "Onion")
  assert.equal(providerCalls[0].searchParams.get("filters[market]"), "Budaun")
  assert.equal(db.prepare(`
    SELECT COUNT(*) AS count FROM mandi_prices
    WHERE crop_id = 'onion' AND source = 'Agmarknet via data.gov.in'
  `).get().count, 1)

  const cropOnlyResponse = await fetch(`http://127.0.0.1:${server.address().port}/api/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "wheat price" }),
  })
  const cropOnlyResult = await cropOnlyResponse.json()
  assert.equal(cropOnlyResponse.status, 200)
  assert.equal(cropOnlyResult.intent, "price_comparison")
  assert.ok(cropOnlyResult.prices.length > 1)
})
