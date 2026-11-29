import { db } from "./database.js"
import { config } from "./config.js"
import { fetchMandiPrices } from "./data-source.js"
import { mandiDirectory, mergeSyncedMandis, seedMandiDirectory } from "./mandi-directory.js"
import { triggerPriceAlerts } from "./market-services.js"
import { getSampleDataset } from "./data-source.js"
import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const samplePrices = JSON.parse(readFileSync(path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "data",
  "sample-prices.json",
), "utf8"))
const sampleDataset = getSampleDataset()
const sampleBasePrices = Object.fromEntries([
  ["wheat", 2550],
  ["mustard", 6000],
  ["potato", 1200],
  ["onion", 1700],
  ["rice", 2100],
  ["maize", 1900],
  ["gram", 5100],
  ["tomato", 2200],
  ["bajra", 2250],
  ["sugarcane", 340],
])
const sampleOverrides = new Map(samplePrices.map((row) => [`${row[0]}|${row[4]}`, row[6]]))
const allSamplePrices = mandiDirectory.flatMap((location, marketIndex) => sampleDataset.crops.map((crop) => {
  const override = sampleOverrides.get(`${location.marketKey}|${crop.id}`)
  const regionalOffset = (marketIndex % 9) * 10
  const price = override ?? sampleBasePrices[crop.id] + regionalOffset
  return [
    location.marketKey,
    location.mandi,
    location.state,
    location.district,
    crop.id,
    crop.name,
    price,
  ]
}))

function insertRows(database, rows) {
  const insertPrice = database.prepare(`
    INSERT OR IGNORE INTO mandi_prices (
      date, state, district, market, market_key, commodity, crop_id,
      min_price, max_price, modal_price, arrival_date, source
    ) VALUES (
      @date, @state, @district, @market, @marketKey, @commodity, @cropId,
      @minPrice, @maxPrice, @modalPrice, @arrivalDate, @source
    )
  `)
  return database.transaction((snapshotRows) => {
  let rowsAdded = 0
  for (const row of snapshotRows) rowsAdded += insertPrice.run(row).changes
  return rowsAdded
  })(rows)
}

export function indiaDate() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date())
  const part = (type) => parts.find((entry) => entry.type === type)?.value
  return `${part("year")}-${part("month")}-${part("day")}`
}

function redactedError(error) {
  const message = error instanceof Error ? error.message : String(error)
  return config.apiKey ? message.replaceAll(config.apiKey, "[redacted]") : message
}

export function insertSamplePrices(database = db, today = indiaDate()) {
  const insert = database.prepare(`
    INSERT OR IGNORE INTO mandi_prices (
      date, state, district, market, market_key, commodity, crop_id,
      min_price, max_price, modal_price, arrival_date, source
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Sample data')
  `)
  return database.transaction((rows) => {
    let rowsAdded = 0
    for (const [marketKey, market, state, district, cropId, commodity, basePrice] of rows) {
      for (let daysAgo = 0; daysAgo < 7; daysAgo += 1) {
        const arrival = new Date(`${today}T00:00:00.000Z`)
        arrival.setUTCDate(arrival.getUTCDate() - daysAgo)
        const date = arrival.toISOString().slice(0, 10)
        const offset = daysAgo === 0 ? 0 : daysAgo % 2 === 0 ? -10 : 10
        const modalPrice = basePrice + offset
        rowsAdded += insert.run(
          date,
          state,
          district,
          market,
          marketKey,
          commodity,
          cropId,
          Math.max(0, modalPrice - 20),
          modalPrice + 20,
          modalPrice,
          date,
        ).changes
      }
    }
    return rowsAdded
  })(allSamplePrices)
}

export async function syncMandiPrices({ database = db, fetchPrices = fetchMandiPrices } = {}) {
  const startedAt = new Date().toISOString()
  let rowsAdded = 0
  let sampleRowsAdded = 0
  let sampleFallbackUsed = false
  let triggeredAlerts = []
  const errors = []

  seedMandiDirectory(database)
  try {
    const rows = await fetchPrices({ apiKey: config.apiKey, resourceId: config.resourceId })
    if (rows.length) {
      const deleteSample = database.prepare(`
        DELETE FROM mandi_prices WHERE source = 'Sample data' AND market_key = ? AND crop_id = ?
      `)
      for (const row of rows) deleteSample.run(row.marketKey, row.cropId)
      rowsAdded = insertRows(database, rows)
    }
    mergeSyncedMandis(database)

    const cutoff = new Date(`${indiaDate()}T00:00:00.000Z`)
    cutoff.setUTCDate(cutoff.getUTCDate() - 90)
    database.prepare("DELETE FROM mandi_prices WHERE date < ?").run(cutoff.toISOString().slice(0, 10))
    if (!rows.length && database.prepare("SELECT COUNT(*) AS count FROM mandi_prices").get().count === 0) {
      errors.push("The data source returned no price rows.")
    }
  } catch (error) {
    errors.push(redactedError(error))
  }
  sampleRowsAdded = insertSamplePrices(database)
  sampleFallbackUsed = database.prepare(`
    SELECT COUNT(*) AS count FROM mandi_prices WHERE source = 'Sample data'
  `).get().count > 0
  mergeSyncedMandis(database)
  triggeredAlerts = triggerPriceAlerts(database)

  const completedAt = new Date().toISOString()
  const status = errors.length === 0 ? "success" : rowsAdded > 0 ? "partial" : "error"
  const result = {
    startedAt,
    completedAt,
    status,
    rowsAdded,
    sampleRowsAdded,
    sampleFallbackUsed,
    errors,
    triggeredAlerts: triggeredAlerts ?? [],
  }
  database.prepare(`
    INSERT INTO sync_log (started_at, completed_at, status, rows_added, errors)
    VALUES (?, ?, ?, ?, ?)
  `).run(startedAt, completedAt, status, rowsAdded, JSON.stringify(errors))
  console.log(`[mandi-sync] ${JSON.stringify(result)}`)
  return result
}
