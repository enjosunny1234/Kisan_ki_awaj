import { approximateMandiCoordinates } from "./database.js"

const EARTH_RADIUS_KM = 6371

export function haversineDistanceKm(latitude, longitude, targetLatitude, targetLongitude) {
  const radians = (degrees) => degrees * Math.PI / 180
  const latitudeDifference = radians(targetLatitude - latitude)
  const longitudeDifference = radians(targetLongitude - longitude)
  const value = Math.sin(latitudeDifference / 2) ** 2
    + Math.cos(radians(latitude)) * Math.cos(radians(targetLatitude)) * Math.sin(longitudeDifference / 2) ** 2
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value))
}

export function toPublicPrice(row, today) {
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
    today: row.modal_price,
    arrival_date: row.arrival_date,
    source: row.source,
    isStale: row.date < today,
    unit: "rupees per quintal",
  }
}

function latestRows(db, whereSql = "", values = []) {
  return db.prepare(`
    SELECT p.* FROM mandi_prices p
    JOIN (
      SELECT state, market_key, crop_id, MAX(date) AS latest_date
      FROM mandi_prices
      ${whereSql ? `WHERE ${whereSql}` : ""}
      GROUP BY state, market_key, crop_id
    ) latest
      ON p.state = latest.state AND p.market_key = latest.market_key
      AND p.crop_id = latest.crop_id AND p.date = latest.latest_date
    ORDER BY p.date DESC, p.market
  `).all(...values)
}

export function getSavedPrice(db, cropId, marketKey, today) {
  const rows = db.prepare(`
    SELECT * FROM mandi_prices WHERE crop_id = ? AND market_key = ?
    ORDER BY date DESC LIMIT 7
  `).all(cropId, marketKey)
  if (!rows.length) return null
  const newest = rows[0]
  const previous = rows[1] ?? null
  const snapshots = rows.slice().reverse()
  return {
    ...toPublicPrice(newest, today),
    emoji: null,
    yesterday: previous?.modal_price ?? null,
    yesterdayDate: previous?.date ?? null,
    yesterdayIsStale: previous ? previous.date < today : null,
    change: previous ? newest.modal_price - previous.modal_price : null,
    changePercent: previous ? (newest.modal_price - previous.modal_price) / previous.modal_price * 100 : null,
    trend: snapshots.map((row) => row.modal_price),
    history: snapshots.map((row) => toPublicPrice(row, today)),
  }
}

export function getHistory(db, cropId, marketKey, today) {
  const rows = db.prepare(`
    SELECT * FROM mandi_prices WHERE crop_id = ? AND market_key = ?
    ORDER BY date DESC LIMIT 7
  `).all(cropId, marketKey).reverse()
  return {
    history: rows.map((row) => toPublicPrice(row, today)),
    enoughHistory: rows.length >= 2,
    yesterday: rows.length >= 2 ? toPublicPrice(rows.at(-2), today) : null,
    change: rows.length >= 2 ? rows.at(-1).modal_price - rows.at(-2).modal_price : null,
    changePercent: rows.length >= 2
      ? (rows.at(-1).modal_price - rows.at(-2).modal_price) / rows.at(-2).modal_price * 100
      : null,
    trend: rows.map((row) => row.modal_price),
    date: rows.at(-1)?.date ?? null,
    arrival_date: rows.at(-1)?.arrival_date ?? null,
    source: rows.at(-1)?.source ?? null,
    isStale: rows.length ? rows.at(-1).date < today : true,
  }
}

export function listSavedLocations(db) {
  return db.prepare(`
    SELECT DISTINCT state, district, market AS mandi, market_key AS marketId
    FROM mandi_prices ORDER BY state, district, market
  `).all()
}

export function findNearestMandis(db, latitude, longitude, cropId, today, limit = 3) {
  const cutoffDate = new Date(`${today}T00:00:00.000Z`)
  cutoffDate.setUTCDate(cutoffDate.getUTCDate() - 2)
  const rows = latestRows(db, `date >= ?${cropId ? " AND crop_id = ?" : ""}`, [
    cutoffDate.toISOString().slice(0, 10),
    ...(cropId ? [cropId] : []),
  ])
  const oneRowPerMarket = cropId ? rows : [...new Map(rows.map((row) => [row.market_key, row])).values()]
  return oneRowPerMarket.flatMap((row) => {
    const location = db.prepare("SELECT latitude, longitude FROM mandi_locations WHERE market_key = ?").get(row.market_key)
    if (!location) return []
    return [{
      ...toPublicPrice(row, today),
      distanceKm: haversineDistanceKm(latitude, longitude, location.latitude, location.longitude),
    }]
  }).sort((left, right) => left.distanceKm - right.distanceKm).slice(0, limit)
}

export function rankPrices(db, { cropId, order = "highest", scope = "nearby", lat, lng, radius = 100, district, state, today }) {
  const cutoffDate = new Date(`${today}T00:00:00.000Z`)
  cutoffDate.setUTCDate(cutoffDate.getUTCDate() - 2)
  const cutoff = cutoffDate.toISOString().slice(0, 10)
  const clauses = ["date >= ?"]
  const values = [cutoff]
  if (cropId) {
    clauses.push("crop_id = ?")
    values.push(cropId)
  }
  if (state) {
    clauses.push("p.state = ?")
    values.push(state)
  }
  if (district) {
    clauses.push("p.district = ?")
    values.push(district)
  }
  const rows = db.prepare(`
    SELECT p.* FROM mandi_prices p
    JOIN (
      SELECT state, market_key, crop_id, MAX(date) AS latest_date
      FROM mandi_prices WHERE ${clauses.join(" AND ")}
      GROUP BY state, market_key, crop_id
    ) latest ON p.state = latest.state AND p.market_key = latest.market_key
      AND p.crop_id = latest.crop_id AND p.date = latest.latest_date
    ORDER BY p.date DESC
  `).all(...values)
  let ranked = rows.map((row) => {
    const coordinates = db.prepare("SELECT latitude, longitude FROM mandi_locations WHERE market_key = ?").get(row.market_key)
    const distanceKm = coordinates && Number.isFinite(lat) && Number.isFinite(lng)
      ? haversineDistanceKm(lat, lng, coordinates.latitude, coordinates.longitude)
      : null
    return { ...toPublicPrice(row, today), distanceKm }
  })
  if (scope === "nearby") {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) ranked = []
    else ranked = ranked.filter((row) => row.distanceKm !== null && row.distanceKm <= radius)
  }
  ranked.sort((left, right) => order === "lowest"
    ? left.modal_price - right.modal_price
    : right.modal_price - left.modal_price)
  return { rows: ranked, top: ranked.slice(0, 5), bottom: ranked.slice(-5).reverse(), dateCutoff: cutoff }
}

export function rankCrops(db, { marketKey, order = "highest", today }) {
  const cutoffDate = new Date(`${today}T00:00:00.000Z`)
  cutoffDate.setUTCDate(cutoffDate.getUTCDate() - 2)
  const rows = db.prepare(`
    SELECT p.* FROM mandi_prices p
    JOIN (
      SELECT crop_id, MAX(date) AS latest_date FROM mandi_prices
      WHERE market_key = ? AND date >= ? GROUP BY crop_id
    ) latest ON p.crop_id = latest.crop_id AND p.date = latest.latest_date
    WHERE p.market_key = ? ORDER BY p.modal_price
  `).all(marketKey, cutoffDate.toISOString().slice(0, 10), marketKey)
  rows.sort((left, right) => order === "lowest"
    ? left.modal_price - right.modal_price
    : right.modal_price - left.modal_price)
  return { rows, top: rows.slice(0, 5), bottom: rows.slice(-5).reverse() }
}

export function createPriceAlert(db, { cropId, crop, marketKey, mandi, targetPrice, direction = "above" }, createdAt = new Date().toISOString()) {
  const result = db.prepare(`
    INSERT INTO price_alerts (crop_id, crop, market_key, mandi, target_price, direction, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'active', ?)
  `).run(cropId, crop, marketKey, mandi, targetPrice, direction, createdAt)
  return db.prepare("SELECT * FROM price_alerts WHERE id = ?").get(result.lastInsertRowid)
}

export function listPriceAlerts(db, status = "active") {
  const validStatus = ["active", "triggered", "deleted"].includes(status) ? status : "active"
  return db.prepare("SELECT * FROM price_alerts WHERE status = ? ORDER BY created_at DESC").all(validStatus)
}

export function deletePriceAlert(db, id) {
  return db.prepare("UPDATE price_alerts SET status = 'deleted' WHERE id = ? AND status = 'active'").run(id).changes > 0
}

export function triggerPriceAlerts(db, triggeredAt = new Date().toISOString()) {
  const cutoffDate = new Date(`${triggeredAt.slice(0, 10)}T00:00:00.000Z`)
  cutoffDate.setUTCDate(cutoffDate.getUTCDate() - 2)
  const active = db.prepare("SELECT * FROM price_alerts WHERE status = 'active'").all()
  const latest = db.prepare(`
    SELECT modal_price, date, arrival_date, source FROM mandi_prices
    WHERE crop_id = ? AND market_key = ? AND date >= ? ORDER BY date DESC LIMIT 1
  `)
  const trigger = db.prepare(`
    UPDATE price_alerts
    SET status = 'triggered', triggered_at = ?, triggered_price = ?, triggered_date = ?,
      triggered_arrival_date = ?, triggered_source = ?
    WHERE id = ? AND status = 'active'
  `)
  const triggered = []
  for (const alert of active) {
    const snapshot = latest.get(alert.crop_id, alert.market_key, cutoffDate.toISOString().slice(0, 10))
    const reached = snapshot && (alert.direction === "above"
      ? snapshot.modal_price >= alert.target_price
      : snapshot.modal_price <= alert.target_price)
    if (reached && trigger.run(
      triggeredAt,
      snapshot.modal_price,
      snapshot.date,
      snapshot.arrival_date,
      snapshot.source,
      alert.id,
    ).changes) {
      triggered.push({
        ...alert,
        status: "triggered",
        triggered_at: triggeredAt,
        triggered_price: snapshot.modal_price,
        triggered_date: snapshot.date,
        triggered_arrival_date: snapshot.arrival_date,
        triggered_source: snapshot.source,
      })
    }
  }
  return triggered
}

export function seedKnownMandiLocations(db) {
  const insert = db.prepare(`
    INSERT INTO mandi_locations (market_key, state, district, mandi, latitude, longitude)
    SELECT market_key, state, district, market, ?, ?
    FROM mandi_prices WHERE market_key = ? ORDER BY date DESC LIMIT 1
    ON CONFLICT(market_key) DO UPDATE SET
      state = excluded.state, district = excluded.district, mandi = excluded.mandi
  `)
  const seed = db.transaction(() => {
    for (const [marketKey, coordinates] of Object.entries(approximateMandiCoordinates)) {
      insert.run(coordinates[0], coordinates[1], marketKey)
    }
  })
  seed()
}
