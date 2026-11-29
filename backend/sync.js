import { db } from "./database.js"
import { config } from "./config.js"
import { fetchMandiPrices } from "./data-source.js"
import { seedKnownMandiLocations, triggerPriceAlerts } from "./market-services.js"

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

export async function syncMandiPrices({ database = db, fetchPrices = fetchMandiPrices } = {}) {
  const startedAt = new Date().toISOString()
  let rowsAdded = 0
  let triggeredAlerts = []
  const errors = []

  try {
    const rows = await fetchPrices({ apiKey: config.apiKey, resourceId: config.resourceId })
    rowsAdded = insertRows(database, rows)
    seedKnownMandiLocations(database)

    const cutoff = new Date(`${indiaDate()}T00:00:00.000Z`)
    cutoff.setUTCDate(cutoff.getUTCDate() - 90)
    database.prepare("DELETE FROM mandi_prices WHERE date < ?").run(cutoff.toISOString().slice(0, 10))
  } catch (error) {
    errors.push(redactedError(error))
  }
  triggeredAlerts = triggerPriceAlerts(database)

  const completedAt = new Date().toISOString()
  const status = errors.length === 0 ? "success" : rowsAdded > 0 ? "partial" : "error"
  const result = { startedAt, completedAt, status, rowsAdded, errors, triggeredAlerts: triggeredAlerts ?? [] }
  database.prepare(`
    INSERT INTO sync_log (started_at, completed_at, status, rows_added, errors)
    VALUES (?, ?, ?, ?, ?)
  `).run(startedAt, completedAt, status, rowsAdded, JSON.stringify(errors))
  console.log(`[mandi-sync] ${JSON.stringify(result)}`)
  return result
}
