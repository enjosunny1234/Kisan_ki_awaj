import { db } from "./database.js"
import { getSampleDataset } from "./data-source.js"
import { indiaDate } from "./sync.js"

const dataset = getSampleDataset()
const knownMarkets = new Map(dataset.markets.map((market) => [market.id, market]))
const marketAdjustments = [0, 18, -22, 12, 8, 24, -10, 15]
const getLatestForMarket = db.prepare(`
  SELECT * FROM mandi_prices
  WHERE state = 'Uttar Pradesh' AND crop_id = ? AND market_key = ?
  ORDER BY date DESC LIMIT 1
`)
const getPriorPrice = db.prepare(`
  SELECT * FROM mandi_prices
  WHERE state = 'Uttar Pradesh' AND crop_id = ? AND market_key = ? AND date < ?
  ORDER BY date DESC LIMIT 1
`)
const getMarketHistory = db.prepare(`
  SELECT * FROM mandi_prices
  WHERE state = 'Uttar Pradesh' AND crop_id = ? AND market_key = ? AND date <= ?
  ORDER BY date DESC LIMIT 7
`)
const getAllCropMarkets = db.prepare(`
  SELECT * FROM mandi_prices
  WHERE state = 'Uttar Pradesh' AND crop_id = ?
  ORDER BY date DESC
`)
const getHistoryRange = db.prepare(`
  SELECT * FROM mandi_prices
  WHERE state = 'Uttar Pradesh' AND crop_id = ? AND market_key = ?
  ORDER BY date DESC LIMIT 7
`)

function isStale(date) {
  return date < indiaDate()
}

function publicSnapshot(row) {
  return {
    date: row.date,
    state: row.state,
    district: row.district,
    market: row.market,
    marketId: row.market_key,
    commodity: row.commodity,
    cropId: row.crop_id,
    min_price: row.min_price,
    max_price: row.max_price,
    modal_price: row.modal_price,
    arrival_date: row.arrival_date,
    source: row.source,
    isStale: isStale(row.date),
  }
}

function realPrice(row) {
  const previous = getPriorPrice.get(row.crop_id, row.market_key, row.date)
  const history = getMarketHistory.all(row.crop_id, row.market_key, row.date).reverse()
  const crop = dataset.crops.find((entry) => entry.id === row.crop_id)
  const snapshots = history.map(publicSnapshot)
  return {
    ...publicSnapshot(row),
    crop: crop.name,
    emoji: crop.emoji,
    today: row.modal_price,
    yesterday: previous?.modal_price ?? null,
    yesterdayDate: previous?.date ?? null,
    change: previous ? row.modal_price - previous.modal_price : null,
    trend: snapshots.map((snapshot) => snapshot.modal_price),
    history: snapshots,
  }
}

function samplePrice(crop, marketKey) {
  const marketIndex = dataset.markets.findIndex((market) => market.id === marketKey)
  if (marketIndex < 0) return null
  const market = dataset.markets[marketIndex]
  const adjustment = marketAdjustments[marketIndex] * Math.max(1, Math.round(crop.base / 2000))
  const today = crop.base + adjustment
  const change = crop.change + (marketIndex % 3) * 5
  const trend = Array.from({ length: 7 }, (_, index) => {
    const dailyDrift = Math.round((index - 6) * change / 5)
    const ripple = ((index + marketIndex + crop.base) % 4) * 7 - 10
    return Math.max(100, today - change + dailyDrift + ripple)
  })
  trend[6] = today
  return {
    date: null,
    state: "Uttar Pradesh",
    district: null,
    market: market.name,
    marketId: market.id,
    commodity: crop.name,
    cropId: crop.id,
    min_price: null,
    max_price: null,
    modal_price: today,
    arrival_date: null,
    source: "Sample data",
    isStale: true,
    crop: crop.name,
    emoji: crop.emoji,
    today,
    yesterday: today - change,
    yesterdayDate: null,
    change,
    trend,
    history: [],
  }
}

export function readPrice(crop, marketKey) {
  const row = getLatestForMarket.get(crop.id, marketKey)
  return row ? realPrice(row) : samplePrice(crop, marketKey)
}

export function readPriceHistory(crop, marketKey) {
  const price = readPrice(crop, marketKey)
  const rows = getHistoryRange.all(crop.id, marketKey).reverse()
  return {
    cropId: crop.id,
    crop: crop.name,
    market: price?.market ?? knownMarkets.get(marketKey)?.name ?? marketKey,
    history: rows.map(publicSnapshot),
    date: rows.at(-1)?.date ?? null,
    source: rows.length ? rows.at(-1).source : price?.source ?? "Sample data",
    isStale: rows.length ? isStale(rows.at(-1).date) : true,
    samplePrice: rows.length ? null : price,
  }
}

export function compareCropPrices(crop) {
  const latestByMarket = new Map()
  for (const row of getAllCropMarkets.all(crop.id)) {
    if (!latestByMarket.has(row.market_key)) latestByMarket.set(row.market_key, row)
  }

  let prices = [...latestByMarket.values()].map(realPrice)
  if (prices.length === 0) {
    prices = dataset.markets.map((market) => samplePrice(crop, market.id)).filter(Boolean)
  }
  prices.sort((left, right) => right.today - left.today)
  return {
    cropId: crop.id,
    crop: crop.name,
    bestMarket: prices[0] ?? null,
    prices,
    date: prices[0]?.date ?? null,
    source: prices[0]?.source ?? "Sample data",
    isStale: prices[0]?.isStale ?? true,
  }
}

export function listCropPrices(marketKey) {
  return dataset.crops
    .map((crop) => readPrice(crop, marketKey))
    .filter(Boolean)
}
