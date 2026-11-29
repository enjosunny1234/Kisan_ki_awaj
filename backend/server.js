import crypto from "node:crypto"
import express from "express"
import rateLimit from "express-rate-limit"
import cron from "node-cron"
import path from "node:path"
import { config } from "./config.js"
import { db } from "./database.js"
import { getSampleDataset, resolveCrop } from "./data-source.js"
import { parseIntent } from "./intent-parser.js"
import { createLocationRouter } from "./location-api.js"
import {
  findDirectoryDistrictMatches,
  findDirectoryMandiMatches,
  listMandiDistricts,
  listMandiStates,
  mergeSyncedMandis,
  seedMandiDirectory,
} from "./mandi-directory.js"
import { listFolderPrices } from "./folder-prices.js"
import {
  createPriceAlert,
  deletePriceAlert,
  findNearestMandis,
  getHistory,
  listPriceAlerts,
  rankCrops,
  rankPrices,
  toPublicPrice,
} from "./market-services.js"
import { compareCropPrices, readPrice } from "./prices.js"
import { indiaDate, syncMandiPrices } from "./sync.js"

const app = express()
const dataset = getSampleDataset()
const queryCache = new Map()
const cacheDurationMs = 5 * 60 * 1000
let activeSync = null
seedMandiDirectory(db)
mergeSyncedMandis(db)
const marketAliases = {
  budaun: ["budaun", "badaun", "बदायूं", "बदायूँ"],
  bareilly: ["bareilly", "बरेली"],
  agra: ["agra", "आगरा"],
  lucknow: ["lucknow", "लखनऊ"],
  kanpur: ["kanpur", "कानपुर"],
  meerut: ["meerut", "मेरठ"],
  aligarh: ["aligarh", "अलीगढ़", "अलीगढ"],
  moradabad: ["moradabad", "मुरादाबाद"],
}
const genericMarketWords = new Set([
  "a", "an", "the", "my", "nearby", "local", "nearest", "mandi", "market", "price", "rate", "rates",
  "bhav", "bhaav", "mein", "में", "मंडी", "बाजार", "पास", "की", "ka", "ki",
  "up", "uttar", "pradesh", "उत्तर", "प्रदेश", "यूपी", "पूरे", "district", "state",
  "here", "there", "yahan", "yaha", "mere", "me", "paas", "pass", "aas", "कहाँ", "कहां",
])

app.use(express.json({ limit: "16kb" }))

const publicLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many requests. Please try again later." },
})
const adminLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many sync requests. Please try again later." },
})

function cached(key, load) {
  const entry = queryCache.get(key)
  if (entry && entry.expiresAt > Date.now()) return entry.value
  const value = load()
  queryCache.set(key, { value, expiresAt: Date.now() + cacheDurationMs })
  if (queryCache.size > 1000) queryCache.delete(queryCache.keys().next().value)
  return value
}

function clearCache() {
  queryCache.clear()
}

function knownMarketId(value) {
  const valueNormalized = String(value ?? "").toLocaleLowerCase("en-IN").normalize("NFC").trim()
  for (const [id, aliases] of Object.entries(marketAliases)) {
    if (id === valueNormalized || aliases.includes(valueNormalized)) return id
  }
  return null
}

function savedMarket(value) {
  if (!value) return null
  const knownId = knownMarketId(value)
  const query = db.prepare(`
    SELECT market_key AS id, market AS name, state, district
    FROM mandi_prices WHERE market_key = ? OR lower(market) = lower(?)
    ORDER BY date DESC LIMIT 1
  `)
  return query.get(knownId ?? String(value), String(value)) ?? null
}

function directoryMarket(value) {
  if (!value) return null
  return db.prepare(`
    SELECT market_key AS id, mandi AS name, state, district
    FROM mandi_locations
    WHERE market_key = ? OR lower(mandi) = lower(?)
    LIMIT 1
  `).get(String(value), String(value)) ?? null
}

function findStateInText(text) {
  const normalize = (value) => String(value ?? "")
    .toLocaleLowerCase("en-IN")
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim()
  const normalizedText = ` ${normalize(text)} `
  const aliases = {
    "Uttar Pradesh": ["uttar pradesh", "पूरे यूपी", "उत्तर प्रदेश", "यूपी", "poore up", "up state", "up mein"],
    Punjab: ["punjab", "पंजाब"],
    Haryana: ["haryana", "हरियाणा"],
    Rajasthan: ["rajasthan", "राजस्थान"],
    "Madhya Pradesh": ["madhya pradesh", "मध्य प्रदेश"],
    Maharashtra: ["maharashtra", "महाराष्ट्र"],
    Bihar: ["bihar", "बिहार"],
    "West Bengal": ["west bengal", "पश्चिम बंगाल"],
    Gujarat: ["gujarat", "गुजरात"],
    Karnataka: ["karnataka", "कर्नाटक"],
    "Tamil Nadu": ["tamil nadu", "तमिलनाडु"],
    Telangana: ["telangana", "तेलंगाना"],
  }
  return listMandiStates(db).find((state) => (aliases[state] ?? [state]).some((alias) => (
    normalizedText.includes(` ${normalize(alias)} `)
  ))) ?? (normalize(text) === "up" ? "Uttar Pradesh" : null)
}

function resolveMarket(text, preferredMarket) {
  if (/district|jila|zilla|जिला|ज़िला|जिले|ज़िले/i.test(text)) return null
  const matches = findDirectoryMandiMatches(text, { allowFuzzy: false })
  if (matches.length > 1) return { ambiguous: matches }
  if (matches.length === 1) return directoryMarket(matches[0].marketKey)
  const rows = db.prepare(`
    SELECT market_key AS id, mandi AS name, state, district
    FROM mandi_locations ORDER BY LENGTH(mandi) DESC
  `).all()
  const normalized = String(text).toLocaleLowerCase("en-IN").normalize("NFC")
  const named = rows.find((row) => normalized.includes(row.name.toLocaleLowerCase("en-IN")))
  if (named) return named
  const placeCandidates = [
    normalized.match(/\b(?:in|at|near)\s+([\p{L}\p{M}-]+)/u)?.[1],
    normalized.match(/([\p{L}\p{M}-]+)\s+(?:mandi|market)\b/u)?.[1],
    normalized.match(/([\p{L}\p{M}-]+)\s+(?:mein|me|में|मंडी)(?:\s|$)/u)?.[1],
  ].filter(Boolean)
  for (const candidate of placeCandidates) {
    if (genericMarketWords.has(candidate) || resolveCrop(candidate)) continue
    const fuzzyMatches = findDirectoryMandiMatches(candidate)
    if (fuzzyMatches.length > 1) return { ambiguous: fuzzyMatches }
    if (fuzzyMatches.length === 1) return directoryMarket(fuzzyMatches[0].marketKey)
    return null
  }
  return preferredMarket ? directoryMarket(String(preferredMarket)) : null
}

function includeAlertPriceMetadata(alert) {
  const latest = db.prepare(`
    SELECT date, arrival_date, source, modal_price FROM mandi_prices
    WHERE crop_id = ? AND market_key = ? ORDER BY date DESC LIMIT 1
  `).get(alert.crop_id, alert.market_key)
  const date = alert.triggered_date ?? latest?.date ?? null
  const arrivalDate = alert.triggered_arrival_date ?? latest?.arrival_date ?? null
  const source = alert.triggered_source ?? latest?.source ?? null
  return {
    ...alert,
    modal_price: alert.triggered_price ?? latest?.modal_price ?? null,
    date,
    arrival_date: arrivalDate,
    source,
    isStale: date ? date < indiaDate() : true,
  }
}

function getPrice(crop, marketKey) {
  return cached(`price:${crop.id}:${marketKey}`, () => readPrice(crop, marketKey))
}

function getCompare(crop) {
  return cached(`compare:${crop.id}`, () => compareCropPrices(crop))
}

function finiteCoordinate(value) {
  if (value === undefined || value === null || value === "") return null
  const coordinate = Number(value)
  return Number.isFinite(coordinate) ? coordinate : null
}

function validCoordinatePair(latitude, longitude) {
  return latitude !== null && longitude !== null
    && latitude >= -90 && latitude <= 90
    && longitude >= -180 && longitude <= 180
}

async function triggerSync() {
  if (activeSync) return activeSync
  activeSync = syncMandiPrices()
    .then((result) => {
      clearCache()
      return result
    })
    .finally(() => {
      activeSync = null
    })
  return activeSync
}

function safeEqualSecret(provided) {
  if (!config.adminSyncSecret || !provided) return false
  const expectedBuffer = Buffer.from(config.adminSyncSecret)
  const providedBuffer = Buffer.from(provided)
  return expectedBuffer.length === providedBuffer.length
    && crypto.timingSafeEqual(expectedBuffer, providedBuffer)
}

app.post("/api/admin/sync", adminLimiter, async (request, response) => {
  if (!config.adminSyncSecret) {
    return response.status(503).json({ error: "Admin sync is disabled. Set ADMIN_SYNC_SECRET in .env." })
  }
  if (!safeEqualSecret(request.get("x-admin-secret"))) return response.status(401).json({ error: "Unauthorized." })
  const result = await triggerSync()
  return response.status(result.errors.length ? 502 : 200).json(result)
})

app.use("/api", publicLimiter)

app.get("/api/health", (_request, response) => response.json({ status: "ok", storage: "sqlite" }))

app.use("/api/locations", createLocationRouter(db, indiaDate))

app.get("/api/status", (_request, response) => {
  const lastSync = db.prepare(`
    SELECT completed_at, status, rows_added, errors
    FROM sync_log ORDER BY id DESC LIMIT 1
  `).get()
  const samplePriceRows = db.prepare(`
    SELECT COUNT(*) AS count FROM mandi_prices WHERE source = 'Sample data'
  `).get().count
  const livePriceRows = db.prepare(`
    SELECT COUNT(*) AS count FROM mandi_prices WHERE source != 'Sample data'
  `).get().count
  return response.json({
    mandiCount: db.prepare("SELECT COUNT(*) AS count FROM mandi_locations").get().count,
    priceRowCount: db.prepare("SELECT COUNT(*) AS count FROM mandi_prices").get().count,
    samplePriceRows,
    latestPriceDate: db.prepare("SELECT MAX(date) AS date FROM mandi_prices").get().date ?? null,
    latestArrivalDate: db.prepare("SELECT MAX(arrival_date) AS date FROM mandi_prices").get().date ?? null,
    dataSource: livePriceRows > 0 && samplePriceRows > 0
      ? "mixed"
      : livePriceRows > 0
        ? "live"
        : samplePriceRows > 0 ? "sample" : "empty",
    lastSyncTime: lastSync?.completed_at ?? null,
    lastSyncResult: lastSync ? {
      status: lastSync.status,
      rowsAdded: lastSync.rows_added,
      sampleFallbackUsed: samplePriceRows > 0,
      errors: JSON.parse(lastSync.errors),
    } : null,
  })
})

app.get("/api/price", (request, response) => {
  const crop = resolveCrop(request.query.crop)
  const market = savedMarket(request.query.market)
  if (!crop || !market) return response.status(400).json({ error: "Choose a supported crop and a mandi with saved data." })
  const price = getPrice(crop, market.id)
  if (!price) return response.status(404).json({ error: "No saved price is available for that crop and mandi." })
  return response.json(price)
})

app.get("/api/compare", (request, response) => {
  const crop = resolveCrop(request.query.crop)
  if (!crop) return response.status(400).json({ error: "A supported crop is required." })
  const comparison = getCompare(crop)
  return response.json({
    ...comparison,
    arrival_date: comparison.arrival_date,
    source: comparison.source,
    isStale: comparison.isStale,
  })
})

app.get("/api/history", (request, response) => {
  const crop = resolveCrop(request.query.crop)
  const market = savedMarket(request.query.mandi ?? request.query.market)
  if (!crop || !market) return response.status(400).json({ error: "A supported crop and saved mandi are required." })
  const history = getHistory(db, crop.id, market.id, indiaDate())
  if (!history.history.length) return response.status(404).json({ error: "No saved history is available for that crop and mandi." })
  return response.json({ cropId: crop.id, market: market.name, ...history })
})

app.get("/api/nearby-mandis", (request, response) => {
  const lat = finiteCoordinate(request.query.lat)
  const lng = finiteCoordinate(request.query.lng)
  const crop = request.query.crop ? resolveCrop(request.query.crop) : null
  if (!validCoordinatePair(lat, lng) || (request.query.crop && !crop)) {
    return response.status(400).json({ error: "Valid coordinates and, if supplied, a supported crop are required." })
  }
  const allRows = findNearestMandis(db, lat, lng, crop?.id, indiaDate(), null)
  const rows = allRows.slice(0, 3)
  const nearestWithPrice = allRows.find((row) => row.hasRecentPrice) ?? null
  const first = nearestWithPrice ?? rows[0]
  return response.json({
    rows,
    nearestWithPrice,
    date: first?.date ?? null,
    arrival_date: first?.arrival_date ?? null,
    source: first?.source ?? null,
    isStale: first?.isStale ?? true,
  })
})

app.get("/api/rank", (request, response) => {
  const crop = resolveCrop(request.query.crop)
  if (!crop) return response.status(400).json({ error: "A supported crop is required." })
  const scope = String(request.query.scope ?? "nearby")
  const radius = request.query.radius === undefined ? 100 : finiteCoordinate(request.query.radius)
  const lat = finiteCoordinate(request.query.lat)
  const lng = finiteCoordinate(request.query.lng)
  if (!["nearby", "district", "state"].includes(scope)) {
    return response.status(400).json({ error: "Scope must be nearby, district, or state." })
  }
  if (radius === null || radius < 1 || radius > 1000) {
    return response.status(400).json({ error: "Radius must be between 1 and 1000 km." })
  }
  if (scope === "nearby" && !validCoordinatePair(lat, lng)) {
    return response.status(400).json({ error: "Location is required for nearby rankings.", code: "LOCATION_REQUIRED" })
  }
  const ranked = rankPrices(db, {
    cropId: crop.id,
    scope,
    order: request.query.order === "lowest" ? "lowest" : "highest",
    lat,
    lng,
    radius,
    state: request.query.state ? String(request.query.state) : undefined,
    district: request.query.district ? String(request.query.district) : undefined,
    today: indiaDate(),
  })
  return response.json({
    ...ranked,
    cropId: crop.id,
    unit: "rupees per quintal",
    date: ranked.top[0]?.date ?? null,
    arrival_date: ranked.top[0]?.arrival_date ?? null,
    source: ranked.top[0]?.source ?? null,
    isStale: ranked.top[0]?.isStale ?? true,
  })
})

app.get("/api/rank-crops", (request, response) => {
  const market = savedMarket(request.query.mandi ?? request.query.market)
  if (!market) return response.status(400).json({ error: "Choose a mandi with saved data." })
  const ranked = rankCrops(db, {
    marketKey: market.id,
    order: request.query.order === "lowest" ? "lowest" : "highest",
    today: indiaDate(),
  })
  const rows = ranked.rows.map((row) => toPublicPrice(row, indiaDate()))
  const top = rows.slice(0, 5)
  const bottom = rows.slice(-5).reverse()
  return response.json({
    rows,
    top,
    bottom,
    date: top[0]?.date ?? null,
    arrival_date: top[0]?.arrival_date ?? null,
    source: top[0]?.source ?? null,
    isStale: top[0]?.isStale ?? true,
    note: "Different crops are not comparable by quality; all prices are rupees per quintal.",
  })
})

app.get("/api/prices", (request, response) => {
  const market = request.query.market ? savedMarket(request.query.market) ?? directoryMarket(request.query.market) : null
  if (request.query.market && !market) return response.status(400).json({ error: "Choose a mandi with saved data." })
  const crop = request.query.crop ? resolveCrop(request.query.crop) : null
  if (request.query.crop && !crop) return response.status(400).json({ error: "Unknown crop." })
  const state = typeof request.query.state === "string" ? request.query.state.trim() : ""
  const district = typeof request.query.district === "string" ? request.query.district.trim() : ""
  if (!market && !state) return response.json([])
  if (state && !listMandiStates(db).includes(state)) return response.status(400).json({ error: "Choose a supported state." })
  if (state && district && !listMandiDistricts(db, state).includes(district)) {
    return response.status(400).json({ error: "Choose a district in the selected state." })
  }
  const prices = listFolderPrices(db, {
    marketKey: market?.id,
    state: market ? undefined : state,
    district: market ? undefined : district || undefined,
    today: indiaDate(),
  })
  return response.json(crop ? prices.filter((price) => price.cropId === crop.id) : prices)
})

app.post("/api/query", (request, response) => {
  const text = typeof request.body?.text === "string" ? request.body.text.trim().slice(0, 500) : ""
  if (!text) return response.status(400).json({ error: "Please include a question to look up." })
  const explicitState = findStateInText(text)
  const districtMatches = /district|jila|zilla|जिला|ज़िला|जिले|ज़िले/i.test(text)
    ? findDirectoryDistrictMatches(text)
    : []
  if (districtMatches.length > 1) {
    return response.status(400).json({
      error: "Please choose which district you mean.",
      code: "AMBIGUOUS_PLACE",
      choices: districtMatches.map(({ state, district }) => ({ state, district })),
    })
  }
  const explicitDistrict = districtMatches[0] ?? null
  const parsed = parseIntent(text, { crop: request.body?.contextCrop, marketId: request.body?.contextMarket })
  const crop = resolveCrop(text) ?? (explicitState ? null : dataset.crops.find((entry) => entry.id === parsed.crop)) ?? null
  const queryState = explicitState ?? explicitDistrict?.state ?? (request.body?.contextState || null)
  const queryDistrict = explicitDistrict?.district
    ?? (explicitState ? null : request.body?.contextDistrict || null)
  const resolvedMarket = resolveMarket(
    text,
    parsed.intent === "change_location" || explicitState || explicitDistrict
      ? null
      : request.body?.contextMarket,
  )
  if (resolvedMarket && "ambiguous" in resolvedMarket) {
    return response.status(400).json({
      error: "Please choose which mandi you mean.",
      code: "AMBIGUOUS_PLACE",
      choices: resolvedMarket.ambiguous.map(({ state, district, mandi, marketKey }) => ({
        id: marketKey,
        name: mandi,
        state,
        district,
      })),
    })
  }
  let market = resolvedMarket
  if (explicitState && market && !explicitDistrict) {
    const normalizedText = ` ${String(text).toLocaleLowerCase("en-IN").normalize("NFC")
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim()} `
    const namedMarket = findDirectoryMandiMatches(text, { allowFuzzy: false }).find((entry) => (
      entry.state === explicitState
      && [entry.mandi, entry.marketKey, entry.mandi.toLocaleLowerCase("en-IN")]
        .some((name) => normalizedText.includes(` ${String(name).toLocaleLowerCase("en-IN")
          .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim()} `))
    ))
    if (!namedMarket) market = null
  }
  if (!market && parsed.localQuery && !queryState) {
    const lat = finiteCoordinate(request.body?.lat)
    const lng = finiteCoordinate(request.body?.lng)
    if (validCoordinatePair(lat, lng)) {
      const nearest = findNearestMandis(db, lat, lng, crop?.id, indiaDate(), null)
      const selected = nearest.find((entry) => entry.hasRecentPrice) ?? nearest[0]
      if (selected) market = directoryMarket(selected.marketId)
    }
  }

  if (parsed.intent === "my_location") {
    return response.json({
      intent: parsed.intent,
      market: market ? { id: market.id, name: market.name, state: market.state, district: market.district } : null,
    })
  }
  if (parsed.intent === "list_alerts") {
    return response.json({ intent: parsed.intent, alerts: listPriceAlerts(db).map(includeAlertPriceMetadata) })
  }
  if (parsed.intent === "delete_alert") {
    const alert = listPriceAlerts(db)[0]
    if (!alert || !deletePriceAlert(db, alert.id)) return response.status(404).json({ error: "There are no active alerts to remove." })
    return response.json({ intent: parsed.intent, deleted: alert.id })
  }
  if (parsed.intent === "change_location") {
    return response.json({
      intent: parsed.intent,
      market: market ? { id: market.id, name: market.name, state: market.state, district: market.district } : null,
    })
  }
  if (parsed.intent === "repeat") return response.json({ intent: parsed.intent })
  if (parsed.intent === "help" && !market && !queryState) return response.json({ intent: parsed.intent })
  if (!market && queryState && ["highest_mandi", "lowest_mandi", "best_nearby"].includes(parsed.intent)) {
    if (!crop) return response.status(404).json({ error: "Name a crop to compare prices.", code: "UNKNOWN_CROP" })
    const ranking = rankPrices(db, {
      cropId: crop.id,
      order: parsed.intent === "lowest_mandi" ? "lowest" : "highest",
      scope: "state",
      state: queryState,
      today: indiaDate(),
    })
    return response.json({
      intent: parsed.intent,
      crop: { id: crop.id, name: crop.name, emoji: crop.emoji },
      ranking,
    })
  }
  if (!market && queryState) {
    const prices = listFolderPrices(db, {
      state: queryState,
      district: queryDistrict ?? undefined,
      today: indiaDate(),
    })
    const scopeLabel = queryDistrict ? `${queryDistrict} district` : `${queryState} (state-wide)`
    if (crop) {
      const price = prices.find((entry) => entry.cropId === crop.id)
      if (!price) {
        return response.status(404).json({
          error: "No saved price is available for that crop in the selected area.",
          code: "NO_PRICE",
        })
      }
      return response.json({
        intent: "price_lookup",
        scopeLabel,
        crop: { id: crop.id, name: crop.name, emoji: crop.emoji },
        market: { id: price.marketId, name: price.market, state: price.state, district: price.district },
        price,
      })
    }
    return response.json({
      intent: queryDistrict ? "district_prices" : "state_prices",
      state: queryState,
      district: queryDistrict,
      scopeLabel,
      crop: crop ? { id: crop.id, name: crop.name, emoji: crop.emoji } : null,
      prices,
    })
  }
  if (!market && parsed.localQuery) {
    return response.status(400).json({ error: "Tell me your mandi or use the location button first.", code: "LOCATION_REQUIRED" })
  }
  if (!market) return response.status(404).json({ error: "Choose your mandi or name one with saved data.", code: "UNKNOWN_MANDI" })
  if (!crop && ["help", "price_lookup"].includes(parsed.intent)) {
    return response.json({
      intent: "market_prices",
      market: { id: market.id, name: market.name, state: market.state, district: market.district },
      prices: listFolderPrices(db, {
        marketKey: market.id,
        state: market.state,
        district: market.district,
        today: indiaDate(),
      }),
    })
  }

  if (["highest_crop", "lowest_crop"].includes(parsed.intent)) {
    const result = rankCrops(db, {
      marketKey: market.id,
      order: parsed.intent === "lowest_crop" ? "lowest" : "highest",
      today: indiaDate(),
    })
    const publicRows = result.rows.map((row) => toPublicPrice(row, indiaDate()))
    return response.json({
      intent: parsed.intent,
      market: { id: market.id, name: market.name },
      ranking: {
        rows: publicRows,
        top: publicRows.slice(0, 5),
        bottom: publicRows.slice(-5).reverse(),
      },
    })
  }
  if (!crop) return response.status(404).json({ error: "I couldn't identify that crop. Please say a supported crop name.", code: "UNKNOWN_CROP" })

  if (["highest_mandi", "lowest_mandi", "best_nearby"].includes(parsed.intent)) {
    const stateScope = /poore up|पूरे यूपी|पूरे उत्तर प्रदेश|state.?wide|all of up/i.test(text)
    const districtScope = !stateScope && /district|जिले|जिला/i.test(text)
    const scope = stateScope ? "state" : districtScope ? "district" : "nearby"
    const lat = finiteCoordinate(request.body?.lat)
    const lng = finiteCoordinate(request.body?.lng)
    if (scope === "nearby" && !validCoordinatePair(lat, lng)) {
      return response.status(400).json({ error: "Use your location to compare nearby mandis.", code: "LOCATION_REQUIRED" })
    }
    const ranked = rankPrices(db, {
      cropId: crop.id,
      order: parsed.intent === "lowest_mandi" ? "lowest" : "highest",
      scope,
      lat,
      lng,
      radius: 100,
      state: scope === "state" ? "Uttar Pradesh" : districtScope ? market.state : undefined,
      district: districtScope ? market.district : undefined,
      today: indiaDate(),
    })
    return response.json({ intent: parsed.intent, crop: { id: crop.id, name: crop.name, emoji: crop.emoji }, ranking: ranked })
  }
  const price = listFolderPrices(db, {
    marketKey: market.id,
    state: market.state,
    district: market.district,
    today: indiaDate(),
  }).find((entry) => entry.cropId === crop.id)
  if (!price) {
    let alternative = null
    const location = db.prepare(`
      SELECT latitude, longitude FROM mandi_locations WHERE market_key = ?
    `).get(market.id)
    if (location && Number.isFinite(location.latitude) && Number.isFinite(location.longitude)) {
      const nearest = findNearestMandis(db, location.latitude, location.longitude, crop.id, indiaDate(), null)
      alternative = nearest.find((entry) => entry.hasRecentPrice) ?? null
    }
    return response.status(404).json({
      error: "No saved price is available for that crop in the selected area.",
      code: "NO_PRICE",
      market: { id: market.id, name: market.name },
      alternative: alternative ? {
        id: alternative.marketId,
        name: alternative.market,
        price: alternative.modal_price,
        date: alternative.arrival_date ?? alternative.date,
        source: alternative.source,
        distanceKm: alternative.distanceKm,
      } : null,
    })
  }
  if (parsed.intent === "yesterday_price" || parsed.intent === "trend") {
    if (price.history.length < 2) {
      return response.status(404).json({ error: "Yesterday's price is not saved yet.", code: "NO_YESTERDAY" })
    }
  }
  if (parsed.intent === "set_alert") {
    return response.json({
      intent: parsed.intent,
      threshold: parsed.threshold,
      price,
      crop: { id: crop.id, name: crop.name, emoji: crop.emoji },
      market: { id: market.id, name: market.name },
      direction: /below|under|से कम|नीचे|घटे/i.test(text) ? "below" : "above",
    })
  }
  if (parsed.intent === "trend") {
    return response.json({
      intent: parsed.intent,
      price,
      crop: { id: crop.id, name: crop.name, emoji: crop.emoji },
      market: { id: market.id, name: market.name },
      history: price.history,
    })
  }
  const comparison = getCompare(crop)
  return response.json({
    intent: price.fallbackScope && price.fallbackScope !== "market" && price.fallbackScope !== "market-stale"
      ? "price_fallback"
      : parsed.intent,
    threshold: null,
    price,
    bestMarket: comparison.bestMarket,
    crop: { id: crop.id, name: crop.name, emoji: crop.emoji },
    market: { id: price.marketId ?? market.id, name: price.market ?? market.name, state: price.state, district: price.district },
    requestedMarket: { id: market.id, name: market.name },
    scopeLabel: `${market.name} mandi`,
    localQuery: parsed.localQuery,
  })
})

app.get("/api/alerts", (request, response) => {
  const status = String(request.query.status ?? "active")
  return response.json(listPriceAlerts(db, status).map(includeAlertPriceMetadata))
})

app.post("/api/alerts", (request, response) => {
  const { cropId, marketId, threshold, direction = "above" } = request.body ?? {}
  const crop = dataset.crops.find((entry) => entry.id === cropId)
  const market = savedMarket(marketId)
  const target = Number(threshold)
  if (!crop || !market || !Number.isFinite(target) || target < 1 || target > 1_000_000
    || !["above", "below"].includes(direction)) {
    return response.status(400).json({ error: "Choose a crop, saved mandi, valid target price, and direction." })
  }
  const alert = createPriceAlert(db, {
    cropId: crop.id,
    crop: crop.name,
    marketKey: market.id,
    mandi: market.name,
    targetPrice: target,
    direction,
  })
  return response.status(201).json(includeAlertPriceMetadata(alert))
})

app.delete("/api/alerts/:id", (request, response) => {
  const alertId = Number(request.params.id)
  const alert = listPriceAlerts(db).find((entry) => entry.id === alertId)
  if (!alert || !deletePriceAlert(db, alertId)) return response.status(404).json({ error: "Active alert not found." })
  return response.json({
    deleted: alertId,
    date: null,
    arrival_date: null,
    source: null,
    isStale: true,
  })
})

if (process.env.NODE_ENV === "production" && !process.env.VERCEL) {
  const client = path.resolve(config.projectDirectory, "dist")
  app.use(express.static(client))
  app.get("/{*path}", (_request, response) => response.sendFile(path.join(client, "index.html")))
}

export { app }

if (!process.env.VERCEL) {
  const server = app.listen(config.port, "0.0.0.0", () => {
    console.log(`Kisan Awaaz API listening on ${config.port}; SQLite storage ready.`)
    const savedRows = db.prepare("SELECT COUNT(*) AS count FROM mandi_prices").get().count
    const savedPairs = db.prepare(`
      SELECT COUNT(DISTINCT state || ':' || market || ':' || crop_id) AS count FROM mandi_prices
    `).get().count
    const expectedPairs = db.prepare(`
      SELECT COUNT(DISTINCT state || ':' || mandi) AS count FROM mandi_locations
    `).get().count
      * dataset.crops.length
    if (savedRows === 0 || savedPairs < expectedPairs) scheduleSync()
  })

  cron.schedule("0 9,15 * * *", () => scheduleSync(), { timezone: "Asia/Kolkata" })

  function scheduleSync() {
    void triggerSync().catch((error) => console.error(`[mandi-sync] ${error instanceof Error ? error.message : String(error)}`))
  }

  function closeServer() {
    server.close(() => {
      db.close()
      process.exit(0)
    })
  }

  process.on("SIGINT", closeServer)
  process.on("SIGTERM", closeServer)
}
