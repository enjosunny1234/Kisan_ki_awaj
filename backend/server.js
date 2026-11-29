import crypto from "node:crypto"
import express from "express"
import rateLimit from "express-rate-limit"
import cron from "node-cron"
import path from "node:path"
import { config } from "./config.js"
import { db } from "./database.js"
import { getSampleDataset, marketFromId, resolveCrop } from "./data-source.js"
import { compareCropPrices, listCropPrices, readPrice, readPriceHistory } from "./prices.js"
import { syncMandiPrices } from "./sync.js"

const app = express()
const dataset = getSampleDataset()
const alerts = []
const queryCache = new Map()
const cacheDurationMs = 5 * 60 * 1000
let activeSync = null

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
const followUpWords = new Set([
  "price", "prices", "rate", "rates", "bhav", "bhaav", "bhao", "daam", "dam",
  "today", "yesterday", "kal", "aaj", "ka", "ki", "ke", "kya", "kitna", "kitne",
  "batao", "bataye", "what", "is", "the", "of", "for", "me", "my", "how", "much",
  "and", "about", "it", "same", "tell", "भाव", "कीमत", "आज", "कल", "बताओ",
  "बताइए", "कितना", "कितने", "का", "की", "के", "मंडी",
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

function normalizeText(value) {
  return String(value ?? "").toLocaleLowerCase("en-IN").normalize("NFC").replace(/[।?!,]/g, " ")
}

function findCrop(text, contextCrop) {
  const matchedCrop = resolveCrop(text)
  if (matchedCrop) return matchedCrop
  const words = normalizeText(text).split(/\s+/).filter(Boolean)
  const isFollowUp = words.length > 0 && words.every((word) => followUpWords.has(word) || /^\d+$/.test(word))
  return isFollowUp ? dataset.crops.find((crop) => crop.id === contextCrop) ?? null : null
}

function findMarket(text, contextMarket) {
  const normalized = normalizeText(text)
  for (const [marketId, aliases] of Object.entries(marketAliases)) {
    if (aliases.some((alias) => normalized.includes(normalizeText(alias)))) return marketFromId(marketId)
  }
  return marketFromId(contextMarket ?? "budaun")
}

function findIntent(text) {
  const normalized = normalizeText(text)
  if (/alert|notify|remind|अलर्ट|सूचना|बता देना|2500|२\d{3}/i.test(normalized)) return "alert"
  if (/yesterday|kal|बीते|कल का|कल के|पिछले दिन/i.test(normalized)) return "yesterday"
  if (/best|highest|more|ज़्यादा|ज्यादा|अधिक|कहाँ|कहां|kaunsi mandi|किस मंडी/i.test(normalized)) return "best"
  return "today"
}

function resolveMarketParam(value) {
  return marketFromId(value)
}

function getPrice(crop, marketKey) {
  return cached(`price:${crop.id}:${marketKey}`, () => readPrice(crop, marketKey))
}

function getCompare(crop) {
  return cached(`compare:${crop.id}`, () => compareCropPrices(crop))
}

function getHistory(crop, marketKey) {
  return cached(`history:${crop.id}:${marketKey}`, () => readPriceHistory(crop, marketKey))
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
  if (!safeEqualSecret(request.get("x-admin-secret"))) {
    return response.status(401).json({ error: "Unauthorized." })
  }
  const result = await triggerSync()
  return response.status(result.errors.length ? 502 : 200).json(result)
})

app.use("/api", publicLimiter)

app.get("/api/health", (_request, response) => response.json({ status: "ok", storage: "sqlite" }))

app.get("/api/price", (request, response) => {
  const crop = resolveCrop(request.query.crop)
  const market = resolveMarketParam(request.query.market)
  if (!crop || !market) return response.status(400).json({ error: "A supported crop and market are required." })
  const price = getPrice(crop, market.id)
  if (!price) return response.status(404).json({ error: "No saved or sample price is available for that crop and market." })
  return response.json(price)
})

app.get("/api/compare", (request, response) => {
  const crop = resolveCrop(request.query.crop)
  if (!crop) return response.status(400).json({ error: "A supported crop is required." })
  return response.json(getCompare(crop))
})

app.get("/api/history", (request, response) => {
  const crop = resolveCrop(request.query.crop)
  const market = resolveMarketParam(request.query.market)
  if (!crop || !market) return response.status(400).json({ error: "A supported crop and market are required." })
  const history = getHistory(crop, market.id)
  if (!history.samplePrice && history.history.length === 0) {
    return response.status(404).json({ error: "No saved history is available for that crop and market." })
  }
  return response.json(history)
})

app.get("/api/prices", (request, response) => {
  const marketFilter = request.query.market ? resolveMarketParam(request.query.market) : null
  if (request.query.market && !marketFilter) return response.status(400).json({ error: "Unknown market." })
  const markets = marketFilter ? [marketFilter] : dataset.markets
  const cropId = request.query.crop ? resolveCrop(request.query.crop)?.id : null
  if (request.query.crop && !cropId) return response.status(400).json({ error: "Unknown crop." })
  const cacheKey = `prices:${marketFilter?.id ?? "all"}:${cropId ?? "all"}`
  const prices = cached(cacheKey, () => markets
    .flatMap((market) => listCropPrices(market.id))
    .filter((price) => !cropId || price.cropId === cropId))
  return response.json(prices)
})

app.post("/api/query", (request, response) => {
  const text = typeof request.body?.text === "string" ? request.body.text.trim().slice(0, 500) : ""
  if (!text) return response.status(400).json({ error: "Please include a question to look up." })
  const crop = findCrop(text, request.body?.contextCrop)
  if (!crop) return response.status(404).json({ error: "I couldn't find that crop. Try wheat, rice, mustard, or potato." })
  const market = findMarket(text, request.body?.contextMarket)
  const price = getPrice(crop, market.id)
  if (!price) return response.status(404).json({ error: "No saved or sample price is available for that crop and market." })

  const intent = findIntent(text)
  if (intent === "yesterday" && price.yesterday === null) {
    return response.status(404).json({ error: "No saved price is available for the previous market day yet.", code: "NO_YESTERDAY" })
  }
  const threshold = Number(text.match(/(?:₹|rs\.?\s*)?(\d{3,6})/i)?.[1] ?? 0)
  const comparison = getCompare(crop)
  return response.json({
    intent,
    threshold: intent === "alert" ? threshold : null,
    price,
    bestMarket: comparison.bestMarket ?? price,
    crop: { id: crop.id, name: crop.name, emoji: crop.emoji },
    market: { id: market.id, name: market.name },
  })
})

app.get("/api/alerts", (_request, response) => response.json(alerts))

app.post("/api/alerts", (request, response) => {
  const { cropId, marketId = "budaun", threshold } = request.body ?? {}
  const crop = dataset.crops.find((entry) => entry.id === cropId)
  const market = marketFromId(marketId)
  const target = Number(threshold)
  if (!crop || !market || !Number.isFinite(target) || target < 1 || target > 1_000_000) {
    return response.status(400).json({ error: "Choose a crop and a valid target price." })
  }
  const alert = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    cropId: crop.id,
    crop: crop.name,
    market: market.name,
    threshold: target,
  }
  alerts.unshift(alert)
  return response.status(201).json(alert)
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
    scheduleSync()
  })

  cron.schedule("0 9,15 * * *", () => {
    scheduleSync()
  }, { timezone: "Asia/Kolkata" })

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
