import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const directoryPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "data", "mandi-locations.json")
const rawDirectory = JSON.parse(readFileSync(directoryPath, "utf8"))

// Coordinates are approximate city/market-area centers, not surveyed market-yard
// locations. Verify them with local market authorities before relying on them.
export const mandiDirectory = rawDirectory.map(([state, district, marketKey, mandi, latitude, longitude]) => ({
  state,
  district,
  marketKey,
  mandi,
  latitude,
  longitude,
}))

function normalize(value) {
  return String(value ?? "")
    .toLocaleLowerCase("en-IN")
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim()
}

function cutoffDate(today) {
  const cutoff = new Date(`${today}T00:00:00.000Z`)
  cutoff.setUTCDate(cutoff.getUTCDate() - 2)
  return cutoff.toISOString().slice(0, 10)
}

export function seedMandiDirectory(database, entries = mandiDirectory) {
  const insert = database.prepare(`
    INSERT OR IGNORE INTO mandi_locations
      (market_key, state, district, mandi, latitude, longitude)
    VALUES (@marketKey, @state, @district, @mandi, @latitude, @longitude)
  `)
  return database.transaction((rows) => rows.reduce(
    (count, row) => count + insert.run(row).changes,
    0,
  ))(entries)
}

export function mergeSyncedMandis(database) {
  const byMarketKey = new Map(mandiDirectory.map((entry) => [entry.marketKey, entry]))
  const byIdentity = new Map(mandiDirectory.map((entry) => [
    `${normalize(entry.state)}|${normalize(entry.mandi)}`,
    entry,
  ]))
  const synced = database.prepare(`
    SELECT market_key AS marketKey, state, district, market AS mandi
    FROM mandi_prices GROUP BY market_key
  `).all()
  const upsert = database.prepare(`
    INSERT INTO mandi_locations
      (market_key, state, district, mandi, latitude, longitude)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(market_key) DO UPDATE SET
      state = excluded.state,
      district = excluded.district,
      mandi = excluded.mandi,
      latitude = COALESCE(mandi_locations.latitude, excluded.latitude),
      longitude = COALESCE(mandi_locations.longitude, excluded.longitude)
  `)
  return database.transaction((rows) => rows.reduce((count, row) => {
    const known = byMarketKey.get(row.marketKey)
      ?? byIdentity.get(`${normalize(row.state)}|${normalize(row.mandi)}`)
    return count + upsert.run(
      row.marketKey,
      row.state,
      row.district,
      row.mandi,
      known?.latitude ?? null,
      known?.longitude ?? null,
    ).changes
  }, 0))(synced)
}

export function listMandiLocations(database, today) {
  const cutoff = cutoffDate(today)
  const rows = database.prepare(`
    SELECT
      location.market_key AS marketId,
      location.state,
      location.district,
      location.mandi,
      location.latitude,
      location.longitude,
      (SELECT price.date FROM mandi_prices price
        WHERE price.market_key = location.market_key
        ORDER BY price.date DESC LIMIT 1) AS date,
      (SELECT price.arrival_date FROM mandi_prices price
        WHERE price.market_key = location.market_key
        ORDER BY price.date DESC LIMIT 1) AS arrival_date,
      (SELECT price.source FROM mandi_prices price
        WHERE price.market_key = location.market_key
        ORDER BY price.date DESC LIMIT 1) AS source,
      EXISTS (SELECT 1 FROM mandi_prices price
        WHERE price.market_key = location.market_key AND price.date >= ?) AS hasRecentPrice
    FROM mandi_locations location
    ORDER BY location.state, location.district, location.mandi
  `).all(cutoff)
  return rows.map((row) => ({
    ...row,
    hasRecentPrice: Boolean(row.hasRecentPrice),
    isStale: row.date ? row.date < today : true,
  }))
}

export function listMandiStates(database) {
  return database.prepare("SELECT DISTINCT state FROM mandi_locations ORDER BY state")
    .all().map(({ state }) => state)
}

export function listMandiDistricts(database, state) {
  if (!state) return []
  return database.prepare(`
    SELECT DISTINCT district FROM mandi_locations WHERE state = ? ORDER BY district
  `).all(state).map(({ district }) => district)
}

export function listMandis(database, state, district, today) {
  if (!state || !district) return []
  return listMandiLocations(database, today)
    .filter((location) => location.state === state && location.district === district)
    .map((location) => ({
    ...location,
    priceStatus: location.hasRecentPrice ? "recent" : "no-price-today",
  }))
}

export function findDirectoryMandi(text) {
  const normalized = ` ${normalize(text)} `
  const aliases = [
    ["prayagraj", ["allahabad"]],
    ["ayodhya", ["faizabad"]],
    ["noida", ["gautam buddha nagar", "gautam buddh nagar"]],
    ["budaun", ["badaun"]],
  ]
  for (const entry of mandiDirectory) {
    const names = [entry.mandi, entry.marketKey]
    for (const [marketKey, values] of aliases) {
      if (marketKey === entry.marketKey) names.push(...values)
    }
    if (names.some((name) => {
      const key = normalize(name)
      return key.length > 2 && normalized.includes(` ${key} `)
    })) return entry
  }
  return null
}

export function matchDirectoryMandi(state, mandi) {
  const normalizedState = normalize(state)
  const normalizedMandi = normalize(mandi)
  return mandiDirectory.find((entry) => (
    normalize(entry.state) === normalizedState
    && [entry.mandi, entry.marketKey].some((name) => normalize(name) === normalizedMandi)
  )) ?? null
}

export function recentPriceCutoff(today) {
  return cutoffDate(today)
}
