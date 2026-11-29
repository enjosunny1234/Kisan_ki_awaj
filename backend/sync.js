import { db } from "./database.js"
import { config } from "./config.js"
import { fetchMandiPrices } from "./data-source.js"
import { mergeSyncedMandis, seedMandiDirectory } from "./mandi-directory.js"
import { triggerPriceAlerts } from "./market-services.js"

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
  const errors = []

  seedMandiDirectory(database)
  database.prepare("DELETE FROM mandi_prices WHERE source = 'Sample data'").run()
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
  mergeSyncedMandis(database)
  triggeredAlerts = triggerPriceAlerts(database)

  const completedAt = new Date().toISOString()
  const status = errors.length === 0 ? "success" : rowsAdded > 0 ? "partial" : "error"
  const result = {
    startedAt,
    completedAt,
    status,
    rowsAdded,
    sampleRowsAdded: 0,
    sampleFallbackUsed: false,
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
