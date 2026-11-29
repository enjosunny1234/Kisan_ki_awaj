import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { mandiDirectory, matchDirectoryMandi } from "./mandi-directory.js"

const directory = path.dirname(fileURLToPath(import.meta.url))
const dataset = JSON.parse(readFileSync(path.join(directory, "data", "prices.json"), "utf8"))
const supportedStates = [...new Set(mandiDirectory.map((entry) => entry.state))]
const aliases = new Map()
const queryWordsToIgnore = new Set([
  "price", "prices", "rate", "rates", "bhav", "bhaav", "bhao", "daam", "dam",
  "mandi", "market", "today", "yesterday", "kal", "aaj", "ka", "ki", "ke",
  "kya", "kitna", "kitne", "batao", "bataye", "batayiye", "please", "tell",
  "what", "is", "the", "of", "for", "me", "my", "how", "much", "and",
  "भाव", "कीमत", "आज", "कल", "बताओ", "बताइए", "कितना", "कितने", "का", "की", "के", "मंडी",
])

for (const crop of dataset.crops) {
  aliases.set(crop.id, crop)
  aliases.set(crop.name.toLocaleLowerCase("en-IN"), crop)
  for (const alias of crop.aliases) aliases.set(normalize(alias), crop)
}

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

function normalize(value) {
  return String(value ?? "")
    .toLocaleLowerCase("en-IN")
    .normalize("NFC")
    .trim()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
}

function editDistance(left, right) {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    let diagonal = previous[0]
    previous[0] = leftIndex
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      const above = previous[rightIndex]
      previous[rightIndex] = Math.min(
        previous[rightIndex] + 1,
        previous[rightIndex - 1] + 1,
        diagonal + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1),
      )
      diagonal = above
    }
  }
  return previous[right.length]
}

export function resolveCrop(value) {
  const key = normalize(value)
  if (aliases.has(key)) return aliases.get(key)
  const words = ` ${key} `
  const exactMatch = dataset.crops.find((crop) => crop.aliases.some((alias) => words.includes(` ${normalize(alias)} `)))
  if (exactMatch) return exactMatch

  const queryWords = key.split(" ").filter((word) => word.length >= 4 && !queryWordsToIgnore.has(word))
  let closestCrop = null
  let closestDistance = Infinity
  let tied = false
  for (const crop of dataset.crops) {
    for (const alias of crop.aliases) {
      for (const aliasWord of normalize(alias).split(" ")) {
        if (aliasWord.length < 4) continue
        const maxDistance = aliasWord.length > 7 ? 2 : 1
        for (const queryWord of queryWords) {
          if (Math.abs(queryWord.length - aliasWord.length) > maxDistance) continue
          const distance = editDistance(queryWord, aliasWord)
          if (distance > maxDistance) continue
          if (distance < closestDistance) {
            closestCrop = crop
            closestDistance = distance
            tied = false
          } else if (distance === closestDistance && closestCrop?.id !== crop.id) {
            tied = true
          }
        }
      }
    }
  }
  return tied ? null : closestCrop
}

export function normalizeMarket(value) {
  const display = String(value ?? "").trim().replace(/\s+/g, " ")
  const normalized = normalize(display).replace(/\s+(mandi|market)$/, "")
  for (const [id, names] of Object.entries(marketAliases)) {
    if (names.some((name) => normalized === normalize(name))) {
      return dataset.markets.find((market) => market.id === id)
    }
  }
  if (!display) return null
  return {
    id: normalized.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "unknown",
    name: display.replace(/\b\w/g, (letter) => letter.toLocaleUpperCase("en-IN")),
  }
}

export function marketFromId(value) {
  const id = normalize(value)
  return dataset.markets.find((market) => market.id === id)
    ?? normalizeMarket(value)
}

export function getSampleDataset() {
  return dataset
}

export function arrivalDateToIso(value) {
  const raw = String(value ?? "").trim()
  const dmy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/)
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  const year = Number(dmy?.[3] ?? iso?.[1])
  const month = Number(dmy?.[2] ?? iso?.[2])
  const day = Number(dmy?.[1] ?? iso?.[3])
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null
  return `${year.toString().padStart(4, "0")}-${month.toString().padStart(2, "0")}-${day.toString().padStart(2, "0")}`
}

function numericPrice(value) {
  const result = Number(String(value ?? "").replaceAll(",", "").trim())
  return Number.isFinite(result) && result >= 0 ? result : null
}

export function normalizeApiRecord(record) {
  const crop = resolveCrop(record?.commodity)
  const market = normalizeMarket(record?.market)
  const rawState = String(record?.state ?? "").trim()
  const state = supportedStates.find((name) => normalize(name) === normalize(rawState)) ?? rawState
  const date = arrivalDateToIso(record?.arrival_date)
  const modalPrice = numericPrice(record?.modal_price)
  if (
    !state
    || !crop
    || !market
    || !date
    || modalPrice === null
  ) return null

  const directoryMandi = matchDirectoryMandi(state, record.market)
  const stateKey = normalize(state).replace(/\s+/g, "-")
  return {
    date,
    state,
    district: String(record.district ?? "").trim(),
    market: directoryMandi?.mandi ?? market.name,
    marketKey: directoryMandi?.marketKey ?? `${stateKey}:${market.id}`,
    commodity: crop.name,
    cropId: crop.id,
    minPrice: numericPrice(record.min_price),
    maxPrice: numericPrice(record.max_price),
    modalPrice,
    arrivalDate: String(record.arrival_date).trim(),
    source: "Agmarknet via data.gov.in",
  }
}

async function fetchApiRecords({ apiKey, resourceId, filters, maxPages = 500 }) {
  if (!apiKey || !resourceId) throw new Error("Missing API_KEY or RESOURCE_ID in .env.")

  const pageSize = 1000
  const allRows = []
  let pageCount = 0

  let offset = 0
  let total = null
  while (total === null || offset < total) {
    pageCount += 1
    if (pageCount > maxPages) throw new Error(`Stopped after ${maxPages} pages; data.gov.in pagination did not finish.`)
    const url = new URL(`https://api.data.gov.in/resource/${encodeURIComponent(resourceId)}`)
    url.searchParams.set("api-key", apiKey)
    url.searchParams.set("format", "json")
    for (const [field, value] of Object.entries(filters)) {
      if (value) url.searchParams.set(`filters[${field}]`, value)
    }
    url.searchParams.set("limit", String(pageSize))
    url.searchParams.set("offset", String(offset))

    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) })
    if (!response.ok) throw new Error(`data.gov.in request failed with HTTP ${response.status}.`)
    const payload = await response.json()
    if (!Array.isArray(payload.records)) {
      const message = String(payload.message ?? payload.error ?? "data.gov.in response did not contain records.")
      throw new Error(message.replaceAll(apiKey, "[redacted]"))
    }

    const page = payload.records
    allRows.push(...page)
    const reportedTotal = Number(payload.total)
    if (Number.isFinite(reportedTotal) && reportedTotal >= 0) total = reportedTotal
    offset += page.length
    if (page.length < pageSize || page.length === 0) break
  }

  return allRows
}

export async function fetchMandiPrices({ apiKey, resourceId }) {
  const allRows = []
  for (const state of supportedStates) {
    const records = await fetchApiRecords({
      apiKey,
      resourceId,
      filters: { state },
    })
    allRows.push(...records.map(normalizeApiRecord).filter(Boolean))
  }
  return allRows
}

export async function fetchMandiPricesForQuery({
  apiKey,
  resourceId,
  crop,
  market,
  state,
  district,
}) {
  if (!crop || (!market && !state)) {
    throw new Error("A crop and either a mandi or state are required for a live market query.")
  }
  const records = await fetchApiRecords({
    apiKey,
    resourceId,
    filters: {
      commodity: crop.name,
      market,
      state,
      district,
    },
    maxPages: 5,
  })
  const normalizedMarket = market ? normalize(market) : null
  return records
    .map(normalizeApiRecord)
    .filter((record) => record
      && record.cropId === crop.id
      && (!normalizedMarket || normalize(record.market) === normalizedMarket)
      && (!state || normalize(record.state) === normalize(state))
      && (!district || normalize(record.district) === normalize(district)))
}
