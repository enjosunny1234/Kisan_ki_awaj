import assert from "node:assert/strict"
import test from "node:test"
import Database from "better-sqlite3"
import {
  createPriceAlert,
  deletePriceAlert,
  findNearestMandis,
  getHistory,
  getSavedPrice,
  haversineDistanceKm,
  rankPrices,
} from "./market-services.js"
import { listFolderPrices } from "./folder-prices.js"
import { mandiDirectory, mergeSyncedMandis, seedMandiDirectory } from "./mandi-directory.js"
import { indiaDate, syncMandiPrices } from "./sync.js"
import { getSampleDataset } from "./data-source.js"

function makeDb() {
  const db = new Database(":memory:")
  db.exec(`
    CREATE TABLE mandi_prices (
      date TEXT, state TEXT, district TEXT, market TEXT, market_key TEXT,
      commodity TEXT, crop_id TEXT, min_price REAL, max_price REAL,
      modal_price REAL, arrival_date TEXT, source TEXT,
      PRIMARY KEY (date, state, market, commodity)
    );
    CREATE TABLE mandi_locations (
      market_key TEXT PRIMARY KEY, state TEXT, district TEXT, mandi TEXT,
      latitude REAL, longitude REAL
    );
    CREATE TABLE price_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, crop_id TEXT, crop TEXT, market_key TEXT, mandi TEXT,
      target_price REAL, direction TEXT, status TEXT, created_at TEXT, triggered_at TEXT,
      triggered_price REAL, triggered_date TEXT, triggered_arrival_date TEXT, triggered_source TEXT
    );
    CREATE TABLE sync_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, started_at TEXT, completed_at TEXT,
      status TEXT, rows_added INTEGER, errors TEXT
    );
  `)
  return db
}

function insertPrice(db, { date, marketKey = "bareilly", price, cropId = "wheat" }) {
  db.prepare(`
    INSERT INTO mandi_prices VALUES (?, 'Uttar Pradesh', 'Bareilly', ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(date, marketKey === "bareilly" ? "Bareilly" : "Agra", marketKey,
    "Wheat", cropId, price - 5, price + 5, price, date, "Agmarknet via data.gov.in")
}

function insertScopedPrice(db, { date, district, market, marketKey, cropId, commodity, price, source = "Agmarknet via data.gov.in" }) {
  db.prepare(`
    INSERT INTO mandi_prices VALUES (?, 'Uttar Pradesh', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(date, district, market, marketKey, commodity, cropId, price - 10, price + 10, price, date, source)
}

test("folder prices prefer fresh mandi data, then same-mandi history, district, and state fallbacks", () => {
  const db = makeDb()
  seedMandiDirectory(db)
  insertScopedPrice(db, { date: "2026-11-10", district: "Budaun", market: "Budaun", marketKey: "budaun", cropId: "wheat", commodity: "Wheat", price: 2500 })
  insertScopedPrice(db, { date: "2026-11-29", district: "Budaun", market: "Budaun East", marketKey: "budaun-east", cropId: "wheat", commodity: "Wheat", price: 2600 })
  insertScopedPrice(db, { date: "2026-10-25", district: "Budaun", market: "Budaun", marketKey: "budaun", cropId: "potato", commodity: "Potato", price: 1200 })
  insertScopedPrice(db, { date: "2026-11-29", district: "Budaun", market: "Budaun East", marketKey: "budaun-east", cropId: "potato", commodity: "Potato", price: 1250 })
  insertScopedPrice(db, { date: "2026-11-29", district: "Agra", market: "Agra", marketKey: "agra", cropId: "onion", commodity: "Onion", price: 1700 })
  insertScopedPrice(db, { date: "2026-10-25", district: "Budaun", market: "Budaun", marketKey: "budaun", cropId: "maize", commodity: "Maize", price: 1900 })

  const prices = listFolderPrices(db, {
    marketKey: "budaun",
    state: "Uttar Pradesh",
    district: "Budaun",
    today: "2026-11-30",
  })
  const byCrop = new Map(prices.map((price) => [price.cropId, price]))
  assert.equal(byCrop.get("wheat").fallbackScope, "market-stale")
  assert.equal(byCrop.get("wheat").modal_price, 2500)
  assert.equal(byCrop.get("potato").fallbackScope, "district")
  assert.equal(byCrop.get("potato").market, "Budaun East")
  assert.equal(byCrop.get("onion").fallbackScope, "state")
  assert.equal(byCrop.has("maize"), false)
  db.close()
})

test("district and state folder scopes return median prices and the best mandi", () => {
  const db = makeDb()
  insertScopedPrice(db, { date: "2026-11-29", district: "Bareilly", market: "Bareilly", marketKey: "bareilly", cropId: "wheat", commodity: "Wheat", price: 2400 })
  insertScopedPrice(db, { date: "2026-11-29", district: "Bareilly", market: "Aonla", marketKey: "aonla", cropId: "wheat", commodity: "Wheat", price: 2600 })
  insertScopedPrice(db, { date: "2026-11-29", district: "Agra", market: "Agra", marketKey: "agra", cropId: "wheat", commodity: "Wheat", price: 2800 })

  const districtPrice = listFolderPrices(db, {
    state: "Uttar Pradesh", district: "Bareilly", today: "2026-11-30",
  }).find((price) => price.cropId === "wheat")
  const statePrice = listFolderPrices(db, {
    state: "Uttar Pradesh", today: "2026-11-30",
  }).find((price) => price.cropId === "wheat")
  assert.equal(districtPrice.fallbackScope, "aggregate")
  assert.equal(districtPrice.modal_price, 2500)
  assert.equal(districtPrice.bestMarket, "Aonla")
  assert.equal(statePrice.modal_price, 2600)
  assert.equal(statePrice.bestMarket, "Agra")
  db.close()
})

test("calculates Haversine distance and returns nearest saved mandi prices", () => {
  const db = makeDb()
  seedMandiDirectory(db)
  insertPrice(db, { date: "2026-11-29", marketKey: "bareilly", price: 2500 })
  insertPrice(db, { date: "2026-11-29", marketKey: "agra", price: 2400 })
  mergeSyncedMandis(db)
  assert.ok(db.prepare("SELECT COUNT(*) AS count FROM mandi_locations").get().count >= 130)
  assert.ok(Math.abs(haversineDistanceKm(28.367, 79.4304, 28.367, 79.4304)) < 0.001)
  assert.ok(Math.abs(haversineDistanceKm(0, 0, 0, 1) - 111.195) < 0.1)
  const nearest = findNearestMandis(db, 28.37, 79.43, "wheat", "2026-11-29", null)
  assert.equal(nearest[0].marketId, "bareilly")
  assert.equal(nearest.filter((market) => market.hasRecentPrice).length, 2)
  db.close()
})

test("nearest-mandi results exist without prices and prefer the nearest mandi that has one", () => {
  const db = makeDb()
  seedMandiDirectory(db)
  insertPrice(db, { date: "2026-11-29", marketKey: "agra", price: 2400 })
  mergeSyncedMandis(db)
  const allNearby = findNearestMandis(db, 28.36, 79.43, null, "2026-11-29", null)
  const closest = allNearby[0]
  const closestWithPrice = allNearby.find((location) => location.hasRecentPrice)
  assert.equal(closest.marketId, "bareilly")
  assert.equal(closest.hasRecentPrice, false)
  assert.equal(closestWithPrice.marketId, "agra")
  assert.ok(allNearby.length >= 130)
  db.close()
})

test("unknown synchronized mandis get null coordinates and are skipped by distance search", () => {
  const db = makeDb()
  seedMandiDirectory(db)
  db.prepare(`
    INSERT INTO mandi_prices VALUES
      ('2026-11-29', 'Uttar Pradesh', 'Unknown District', 'Unlisted Yard', 'unlisted-yard',
       'Wheat', 'wheat', 2380, 2420, 2400, '2026-11-29', 'Agmarknet via data.gov.in')
  `).run()
  mergeSyncedMandis(db)
  const location = db.prepare("SELECT latitude, longitude FROM mandi_locations WHERE market_key = ?")
    .get("unlisted-yard")
  assert.deepEqual(location, { latitude: null, longitude: null })
  const nearest = findNearestMandis(db, 28.36, 79.43, "wheat", "2026-11-29", null)
  assert.equal(nearest.some((market) => market.marketId === "unlisted-yard"), false)
  db.close()
})

test("rankings exclude data older than three days and use quintal prices only", () => {
  const db = makeDb()
  insertPrice(db, { date: "2026-11-29", marketKey: "bareilly", price: 2520 })
  insertPrice(db, { date: "2026-11-26", marketKey: "agra", price: 3000 })
  const ranked = rankPrices(db, { cropId: "wheat", scope: "state", order: "highest", today: "2026-11-29" })
  assert.deepEqual(ranked.rows.map((row) => row.marketId), ["bareilly"])
  assert.equal(ranked.rows[0].unit, "rupees per quintal")
  assert.equal(ranked.rows[0].modal_price, 2520)
  db.close()
})

test("history reports honestly when fewer than two saved days exist", () => {
  const db = makeDb()
  insertPrice(db, { date: "2026-11-29", price: 2520 })
  const history = getHistory(db, "wheat", "bareilly", "2026-11-29")
  assert.equal(history.enoughHistory, false)
  assert.equal(history.yesterday, null)
  assert.deepEqual(history.trend, [2520])
  db.close()
})

test("no quote is returned when SQLite has no saved snapshot", () => {
  const db = makeDb()
  assert.equal(getSavedPrice(db, "wheat", "bareilly", "2026-11-29"), null)
  db.close()
})

test("saved alerts can be deleted and trigger when a sync inserts a crossing price", async () => {
  const db = makeDb()
  const above = createPriceAlert(db, {
    cropId: "wheat", crop: "Wheat", marketKey: "bareilly", mandi: "Bareilly",
    targetPrice: 2500, direction: "above",
  }, "2026-11-28T00:00:00.000Z")
  const below = createPriceAlert(db, {
    cropId: "wheat", crop: "Wheat", marketKey: "bareilly", mandi: "Bareilly",
    targetPrice: 2300, direction: "below",
  }, "2026-11-28T00:00:00.000Z")
  assert.equal(deletePriceAlert(db, below.id), true)
  const date = indiaDate()
  const result = await syncMandiPrices({
    database: db,
    fetchPrices: async () => [{
      date,
      state: "Uttar Pradesh",
      district: "Bareilly",
      market: "Bareilly",
      marketKey: "bareilly",
      commodity: "Wheat",
      cropId: "wheat",
      minPrice: 2515,
      maxPrice: 2525,
      modalPrice: 2520,
      arrivalDate: date,
      source: "Agmarknet via data.gov.in",
    }],
  })
  const triggered = result.triggeredAlerts
  assert.equal(result.status, "success")
  assert.deepEqual(triggered.map((alert) => alert.id), [above.id])
  assert.equal(triggered[0].status, "triggered")
  assert.equal(triggered[0].triggered_price, 2520)
  assert.equal(triggered[0].triggered_source, "Agmarknet via data.gov.in")
  assert.equal(db.prepare("SELECT status FROM price_alerts WHERE id = ?").get(above.id).status, "triggered")
  db.close()
})

test("a failed sync seeds only clearly labeled demo prices for the demo experience", async () => {
  const db = makeDb()
  const alert = createPriceAlert(db, {
    cropId: "wheat", crop: "Wheat", marketKey: "budaun", mandi: "Budaun",
    targetPrice: 1, direction: "above",
  })
  const result = await syncMandiPrices({
    database: db,
    fetchPrices: async () => {
      throw new Error("Missing API key")
    },
  })
  const rows = db.prepare("SELECT COUNT(*) AS count FROM mandi_prices WHERE source LIKE 'Demo sample%'").get().count
  const allRows = db.prepare("SELECT COUNT(*) AS count FROM mandi_prices").get().count
  assert.equal(result.status, "error")
  assert.equal(result.sampleFallbackUsed, true)
  assert.equal(rows, mandiDirectory.length * getSampleDataset().crops.length * 7)
  assert.equal(result.sampleRowsAdded, rows)
  assert.equal(allRows, rows)
  assert.equal(db.prepare("SELECT COUNT(DISTINCT date) AS count FROM mandi_prices").get().count, 7)
  assert.equal(db.prepare("SELECT COUNT(DISTINCT market_key) AS count FROM mandi_prices").get().count, mandiDirectory.length)
  assert.equal(db.prepare("SELECT status FROM price_alerts WHERE id = ?").get(alert.id).status, "active")
  db.close()
})
