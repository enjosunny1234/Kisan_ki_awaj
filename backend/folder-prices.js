import { getSavedPrice, haversineDistanceKm, toPublicPrice } from "./market-services.js"

const cropOrder = ["wheat", "mustard", "potato", "onion", "rice", "maize", "gram", "tomato", "bajra", "sugarcane"]

function dateCutoff(today, days) {
  const date = new Date(`${today}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() - days + 1)
  return date.toISOString().slice(0, 10)
}

function latestRows(database, { marketKey, state, district, days, today }) {
  const conditions = ["date >= ?"]
  const values = [dateCutoff(today, days)]
  if (marketKey) {
    conditions.push("market_key = ?")
    values.push(marketKey)
  }
  if (state) {
    conditions.push("state = ?")
    values.push(state)
  }
  if (district) {
    conditions.push("district = ?")
    values.push(district)
  }
  return database.prepare(`
    WITH ranked AS (
      SELECT p.*,
        ROW_NUMBER() OVER (
          PARTITION BY p.market_key, p.crop_id
          ORDER BY p.date DESC, p.arrival_date DESC
        ) AS row_number
      FROM mandi_prices p
      WHERE ${conditions.join(" AND ")}
    )
    SELECT * FROM ranked WHERE row_number = 1
  `).all(...values)
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function distanceBetween(database, marketKey, selectedMarketKey) {
  if (!selectedMarketKey || marketKey === selectedMarketKey) return null
  const coordinates = database.prepare(`
    SELECT market_key, latitude, longitude FROM mandi_locations
    WHERE market_key IN (?, ?)
  `).all(marketKey, selectedMarketKey)
  const selected = coordinates.find((entry) => entry.market_key === selectedMarketKey)
  const candidate = coordinates.find((entry) => entry.market_key === marketKey)
  if (!selected || !candidate
    || !Number.isFinite(selected.latitude) || !Number.isFinite(selected.longitude)
    || !Number.isFinite(candidate.latitude) || !Number.isFinite(candidate.longitude)) return null
  return haversineDistanceKm(selected.latitude, selected.longitude, candidate.latitude, candidate.longitude)
}

function closestRow(database, rows, selectedMarketKey) {
  return [...rows].sort((left, right) => {
    const leftDistance = distanceBetween(database, left.market_key, selectedMarketKey)
    const rightDistance = distanceBetween(database, right.market_key, selectedMarketKey)
    return (leftDistance ?? Number.POSITIVE_INFINITY) - (rightDistance ?? Number.POSITIVE_INFINITY)
      || left.market.localeCompare(right.market)
  })[0] ?? null
}

function singleMarketPrice(database, row, today, fallbackScope, selectedMarketKey) {
  const history = getSavedPrice(database, row.crop_id, row.market_key, today)
  const distanceKm = distanceBetween(database, row.market_key, selectedMarketKey)
  return {
    ...toPublicPrice(row, today),
    ...history,
    crop: row.commodity,
    fallbackScope,
    distanceKm,
    bestMarket: row.market,
    bestModalPrice: row.modal_price,
    marketCount: 1,
  }
}

function aggregatePrice(database, cropRows, today) {
  const best = [...cropRows].sort((left, right) => right.modal_price - left.modal_price)[0]
  const previous = cropRows.flatMap((row) => {
    const prior = database.prepare(`
      SELECT modal_price FROM mandi_prices
      WHERE crop_id = ? AND market_key = ? AND date < ?
      ORDER BY date DESC LIMIT 1
    `).get(row.crop_id, row.market_key, row.date)
    return prior ? [prior.modal_price] : []
  })
  const currentMedian = median(cropRows.map((row) => row.modal_price))
  const previousMedian = previous.length ? median(previous) : null
  const latest = [...cropRows].sort((left, right) => right.date.localeCompare(left.date))[0]
  const sources = [...new Set(cropRows.map((row) => row.source))]
  return {
    ...toPublicPrice(latest, today),
    crop: latest.commodity,
    market: best.market,
    marketId: best.market_key,
    modal_price: currentMedian,
    today: currentMedian,
    min_price: Math.min(...cropRows.map((row) => row.min_price ?? row.modal_price)),
    max_price: Math.max(...cropRows.map((row) => row.max_price ?? row.modal_price)),
    date: latest.date,
    arrival_date: latest.arrival_date,
    source: sources.length === 1 ? sources[0] : "Mixed sources",
    isStale: cropRows.every((row) => row.date < today),
    change: previousMedian === null ? null : currentMedian - previousMedian,
    yesterday: previousMedian,
    yesterdayDate: null,
    changePercent: previousMedian ? (currentMedian - previousMedian) / previousMedian * 100 : null,
    trend: [],
    fallbackScope: "aggregate",
    bestMarket: best.market,
    bestModalPrice: best.modal_price,
    marketCount: cropRows.length,
  }
}

export function listFolderPrices(database, { marketKey, state, district, today }) {
  if (!marketKey && !state) return []

  if (marketKey) {
    const selected = database.prepare(`
      SELECT state, district FROM mandi_locations WHERE market_key = ?
    `).get(marketKey)
    state ??= selected?.state
    district ??= selected?.district
  }

  const recent = latestRows(database, { marketKey, state, district, days: 7, today })
  const sameMarketOlder = marketKey
    ? latestRows(database, { marketKey, state, district, days: 30, today })
    : []
  const districtRows = state && district
    ? latestRows(database, { state, district, days: 7, today })
    : []
  const stateRows = latestRows(database, { state, days: 7, today })

  return cropOrder.flatMap((cropId) => {
    const inScope = recent.filter((row) => row.crop_id === cropId)
    if (!marketKey) {
      return inScope.length ? [aggregatePrice(database, inScope, today)] : []
    }

    const direct = inScope.find((row) => row.market_key === marketKey)
    if (direct) return [singleMarketPrice(database, direct, today, "market", marketKey)]

    const older = sameMarketOlder.find((row) => row.crop_id === cropId)
    if (older) return [singleMarketPrice(database, older, today, "market-stale", marketKey)]

    const inDistrict = closestRow(database, districtRows.filter((row) => row.crop_id === cropId), marketKey)
    if (inDistrict) return [singleMarketPrice(database, inDistrict, today, "district", marketKey)]

    const inState = closestRow(database, stateRows.filter((row) => row.crop_id === cropId), marketKey)
    return inState ? [singleMarketPrice(database, inState, today, "state", marketKey)] : []
  })
}
