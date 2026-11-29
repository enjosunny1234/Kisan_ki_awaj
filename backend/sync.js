import { db } from "./database.js"
import { config } from "./config.js"
import { fetchMandiPrices, getSampleDataset } from "./data-source.js"
import { mandiDirectory, mergeSyncedMandis, seedMandiDirectory } from "./mandi-directory.js"
import { triggerPriceAlerts } from "./market-services.js"

const demoSource = "Demo sample only (not real market data)"
const demoBasePrices = {
  wheat: 2500,
  rice: 2300,
  mustard: 5800,
  sugarcane: 350,
  potato: 1400,
  onion: 1800,
  tomato: 2200,
  maize: 2100,
  gram: 5600,
  bajra: 2400,
}

export function saveMandiPriceRows(database, rows) {
  const insertPrice = database.prepare(`
    INSERT INTO mandi_prices (
      date, state, district, market, market_key, commodity, crop_id,
      min_price, max_price, modal_price, arrival_date, source
    ) VALUES (
      @date, @state, @district, @market, @marketKey, @commodity, @cropId,
      @minPrice, @maxPrice, @modalPrice, @arrivalDate, @source
    )
    ON CONFLICT(date, state, market, commodity) DO UPDATE SET
      district = excluded.district,
      market_key = excluded.market_key,
      crop_id = excluded.crop_id,
      min_price = excluded.min_price,
      max_price = excluded.max_price,
      modal_price = excluded.modal_price,
      arrival_date = excluded.arrival_date,
      source = excluded.source
  `)
  return database.transaction((snapshotRows) => {
  let rowsAdded = 0
  for (const row of snapshotRows) rowsAdded += insertPrice.run(row).changes
  return rowsAdded
  })(rows)
}

export function seedDemoPrices(database = db, today = indiaDate()) {
  const insertPrice = database.prepare(`
    INSERT OR IGNORE INTO mandi_prices (
      date, state, district, market, market_key, commodity, crop_id,
      min_price, max_price, modal_price, arrival_date, source
    ) VALUES (
      @date, @state, @district, @market, @marketKey, @commodity, @cropId,
      @minPrice, @maxPrice, @modalPrice, @arrivalDate, @source
    )
  `)
  const crops = getSampleDataset().crops
  const marketNameCounts = new Map()
  for (const market of mandiDirectory) {
    const key = `${market.state}|${market.mandi}`
    marketNameCounts.set(key, (marketNameCounts.get(key) ?? 0) + 1)
  }
  const rows = mandiDirectory.flatMap((market, marketIndex) => crops.flatMap((crop, cropIndex) => (
    Array.from({ length: 7 }, (_, daysAgo) => {
      const date = new Date(`${today}T00:00:00.000Z`)
      date.setUTCDate(date.getUTCDate() - daysAgo)
      const isoDate = date.toISOString().slice(0, 10)
      const marketOffset = (marketIndex % 9 - 4) * 10
      const trendOffset = (6 - daysAgo) * 3
      const modalPrice = demoBasePrices[crop.id] + marketOffset + trendOffset + cropIndex * 2
      return {
        date: isoDate,
        state: market.state,
        district: market.district,
        market: marketNameCounts.get(`${market.state}|${market.mandi}`) > 1
          ? `${market.mandi} (${market.district})`
          : market.mandi,
        marketKey: market.marketKey,
        commodity: crop.name,
        cropId: crop.id,
        minPrice: modalPrice - 20,
        maxPrice: modalPrice + 20,
        modalPrice,
        arrivalDate: isoDate,
        source: demoSource,
      }
    })
  )))
  return database.transaction((priceRows) => priceRows.reduce(
    (count, row) => count + insertPrice.run(row).changes,
    0,
  ))(rows)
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

export async function syncMandiPrices({ database = db, fetchPrices = fetchMandiPrices } = {}) {
  const startedAt = new Date().toISOString()
  let rowsAdded = 0
  let triggeredAlerts = []
  let sampleRowsAdded = 0
  const errors = []

  seedMandiDirectory(database)
  database.prepare(`
    DELETE FROM mandi_prices
    WHERE source = 'Sample data' OR source LIKE 'Demo sample%'
  `).run()
  try {
    const rows = await fetchPrices({ apiKey: config.apiKey, resourceId: config.resourceId })
    if (rows.length) rowsAdded = saveMandiPriceRows(database, rows)
    mergeSyncedMandis(database)

    const cutoff = new Date(`${indiaDate()}T00:00:00.000Z`)
    cutoff.setUTCDate(cutoff.getUTCDate() - 90)
    database.prepare("DELETE FROM mandi_prices WHERE date < ?").run(cutoff.toISOString().slice(0, 10))
    if (!rows.length) {
      errors.push("The data source returned no price rows.")
    }
  } catch (error) {
    errors.push(redactedError(error))
  }
  const liveRows = database.prepare(`
    SELECT COUNT(*) AS count FROM mandi_prices
    WHERE source != 'Sample data' AND source NOT LIKE 'Demo sample%'
  `).get().count
  if (liveRows === 0) sampleRowsAdded = seedDemoPrices(database, indiaDate())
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
    sampleFallbackUsed: sampleRowsAdded > 0,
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
