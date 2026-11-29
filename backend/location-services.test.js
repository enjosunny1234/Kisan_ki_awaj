import assert from "node:assert/strict"
import test from "node:test"
import express from "express"
import Database from "better-sqlite3"
import { createLocationRouter } from "./location-api.js"
import { mergeSyncedMandis, seedMandiDirectory } from "./mandi-directory.js"
import { findNearestMandis } from "./market-services.js"
import { geolocationErrorKind } from "../src/lib/geolocation.ts"

function makeDb() {
  const db = new Database(":memory:")
  db.exec(`
    CREATE TABLE mandi_prices (
      date TEXT, state TEXT, district TEXT, market TEXT, market_key TEXT,
      commodity TEXT, crop_id TEXT, min_price REAL, max_price REAL,
      modal_price REAL, arrival_date TEXT, source TEXT
    );
    CREATE TABLE mandi_locations (
      market_key TEXT PRIMARY KEY, state TEXT, district TEXT, mandi TEXT,
      latitude REAL, longitude REAL
    );
  `)
  seedMandiDirectory(db)
  return db
}

test("location directory endpoints provide cascading options without price rows", async () => {
  const db = makeDb()
  const app = express()
  app.use("/api/locations", createLocationRouter(db, () => "2026-11-29"))
  const server = app.listen(0)
  await new Promise((resolve) => server.once("listening", resolve))
  const address = server.address()
  const base = `http://127.0.0.1:${address.port}/api/locations`
  try {
    const states = await (await fetch(`${base}/states`)).json()
    const districts = await (await fetch(`${base}/districts?state=Uttar%20Pradesh`)).json()
    const mandis = await (await fetch(`${base}/mandis?state=Uttar%20Pradesh&district=Budaun`)).json()
    const allLocations = await (await fetch(base)).json()
    assert.ok(states.includes("Uttar Pradesh"))
    assert.ok(districts.includes("Budaun"))
    assert.ok(mandis.some((mandi) => mandi.marketId === "budaun"))
    assert.equal(mandis.find((mandi) => mandi.marketId === "budaun").hasRecentPrice, false)
    assert.ok(allLocations.length >= 130)
    assert.equal(allLocations.find((mandi) => mandi.marketId === "budaun").date, null)
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    db.close()
  }
})

test("nearest-mandi selection handles no data and picks nearest price row", () => {
  const db = makeDb()
  const emptyNearest = findNearestMandis(db, 28.36, 79.43, null, "2026-11-29", null)
  assert.equal(emptyNearest[0].marketId, "bareilly")
  assert.equal(emptyNearest[0].hasRecentPrice, false)
  db.prepare(`
    INSERT INTO mandi_prices VALUES
      ('2026-11-29', 'Uttar Pradesh', 'Agra', 'Agra', 'agra', 'Wheat', 'wheat', 2380, 2420, 2400, '2026-11-29', 'Sample data')
  `).run()
  mergeSyncedMandis(db)
  const withData = findNearestMandis(db, 28.36, 79.43, null, "2026-11-29", null)
  assert.equal(withData.find((mandi) => mandi.hasRecentPrice).marketId, "agra")
  db.close()
})

test("geolocation errors map permission, timeout, unavailable, and unknown codes", () => {
  assert.equal(geolocationErrorKind(1), "permission-denied")
  assert.equal(geolocationErrorKind(2), "position-unavailable")
  assert.equal(geolocationErrorKind(3), "timeout")
  assert.equal(geolocationErrorKind(0), "unknown")
})
