import assert from "node:assert/strict"
import { once } from "node:events"
import { mkdtempSync, rmdirSync, rmSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), "kisan-query-api-"))
process.env.DATABASE_PATH = path.join(temporaryDirectory, "prices.sqlite")
process.env.VERCEL = "1"

const [{ app }, { db }, { indiaDate }] = await Promise.all([
  import("./server.js"),
  import("./database.js"),
  import("./sync.js"),
])

test("market-only and state searches return saved prices from SQLite", async (t) => {
  db.prepare(`
    INSERT INTO mandi_prices (
      date, state, district, market, market_key, commodity, crop_id,
      min_price, max_price, modal_price, arrival_date, source
    ) VALUES (?, 'Uttar Pradesh', 'Budaun', 'Budaun', 'budaun', 'Wheat', 'wheat',
      2480, 2520, 2500, ?, 'Sample data')
  `).run(indiaDate(), indiaDate())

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
  assert.equal(marketResult.prices[0].source, "Sample data")

  const stateResponse = await fetch(`${base}/api/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "Uttar Pradesh gehu ka rate" }),
  })
  const stateResult = await stateResponse.json()
  assert.equal(stateResponse.status, 200)
  assert.equal(stateResult.intent, "price_lookup")
  assert.equal(stateResult.price.market, "Budaun")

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
  assert.equal(contextualEnglishResult.price.modal_price, 2500)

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
  assert.equal(emptyStateResponse.status, 200)
  assert.equal(emptyStateResult.intent, "state_prices")
  assert.deepEqual(emptyStateResult.prices, [])
})
