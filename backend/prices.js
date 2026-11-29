import { db } from "./database.js"
import { getSampleDataset } from "./data-source.js"
import { getHistory, getSavedPrice, toPublicPrice } from "./market-services.js"
import { indiaDate } from "./sync.js"

const dataset = getSampleDataset()

function withCrop(price, crop) {
  return price ? { ...price, crop: crop.name, emoji: crop.emoji } : null
}

export function readPrice(crop, marketKey) {
  return withCrop(getSavedPrice(db, crop.id, marketKey, indiaDate()), crop)
}

export function readPriceHistory(crop, marketKey) {
  const history = getHistory(db, crop.id, marketKey, indiaDate())
  return {
    cropId: crop.id,
    crop: crop.name,
    market: db.prepare("SELECT market FROM mandi_prices WHERE market_key = ? LIMIT 1").get(marketKey)?.market ?? marketKey,
    ...history,
  }
}

export function compareCropPrices(crop) {
  const cutoffDate = new Date(`${indiaDate()}T00:00:00.000Z`)
  cutoffDate.setUTCDate(cutoffDate.getUTCDate() - 2)
  const rows = db.prepare(`
    SELECT p.* FROM mandi_prices p
    JOIN (
      SELECT market_key, MAX(date) AS latest_date FROM mandi_prices
      WHERE crop_id = ? AND date >= ? GROUP BY market_key
    ) latest ON p.market_key = latest.market_key AND p.date = latest.latest_date
    WHERE p.crop_id = ? ORDER BY p.modal_price DESC
  `).all(crop.id, cutoffDate.toISOString().slice(0, 10), crop.id)
  const prices = rows.map((row) => withCrop({
    ...toPublicPrice(row, indiaDate()),
    change: getSavedPrice(db, crop.id, row.market_key, indiaDate())?.change ?? null,
    trend: getSavedPrice(db, crop.id, row.market_key, indiaDate())?.trend ?? [],
  }, crop))
  return {
    cropId: crop.id,
    crop: crop.name,
    bestMarket: prices[0] ?? null,
    prices,
    date: prices[0]?.date ?? null,
    arrival_date: prices[0]?.arrival_date ?? null,
    source: prices[0]?.source ?? null,
    isStale: prices[0]?.isStale ?? true,
  }
}

export function listCropPrices(marketKey) {
  const rows = db.prepare(`
    SELECT p.* FROM mandi_prices p
    JOIN (
      SELECT crop_id, MAX(date) AS latest_date FROM mandi_prices
      WHERE market_key = ? GROUP BY crop_id
    ) latest ON p.crop_id = latest.crop_id AND p.date = latest.latest_date
    WHERE p.market_key = ? ORDER BY p.commodity
  `).all(marketKey, marketKey)
  return rows.map((row) => withCrop({
    ...toPublicPrice(row, indiaDate()),
    ...getSavedPrice(db, row.crop_id, marketKey, indiaDate()),
  }, dataset.crops.find((crop) => crop.id === row.crop_id) ?? { name: row.commodity, emoji: "🌱" }))
}

export function listScopedPrices({ marketKey, state, district, cropId } = {}) {
  const filters = []
  const values = []
  if (marketKey) {
    filters.push("market_key = ?")
    values.push(marketKey)
  }
  if (state) {
    filters.push("state = ?")
    values.push(state)
  }
  if (district) {
    filters.push("district = ?")
    values.push(district)
  }
  if (cropId) {
    filters.push("crop_id = ?")
    values.push(cropId)
  }
  if (!filters.length) return []

  const rows = db.prepare(`
    WITH scoped AS (
      SELECT p.*,
        ROW_NUMBER() OVER (
          PARTITION BY p.market_key, p.crop_id
          ORDER BY p.date DESC, p.arrival_date DESC
        ) AS snapshot_rank
      FROM mandi_prices p
      WHERE ${filters.join(" AND ")}
    )
    SELECT * FROM scoped
    WHERE snapshot_rank = 1
    ORDER BY state, district, market, commodity
  `).all(...values)

  return rows.map((row) => withCrop({
    ...toPublicPrice(row, indiaDate()),
    ...getSavedPrice(db, row.crop_id, row.market_key, indiaDate()),
  }, dataset.crops.find((crop) => crop.id === row.crop_id) ?? { name: row.commodity, emoji: "🌱" }))
}
