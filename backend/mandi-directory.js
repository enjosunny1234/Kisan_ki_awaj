import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const directoryPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "data", "mandi-locations.json")
const rawDirectory = JSON.parse(readFileSync(directoryPath, "utf8"))
const hindiMarketAliases = {
  budaun: ["बदायूं", "बदायूँ", "बदायुन", "ਬਦਾਯੂੰ", "বদায়ুঁ", "பதாயூன்", "బదాయూన్"],
  bareilly: ["बरेली", "ਬਰੇਲੀ", "বেরেলি", "বেরিলি", "பரேலி", "బరేలీ"],
  agra: ["आगरा", "ਆਗਰਾ", "আগ্রা", "ஆக்ரா", "ఆగ్రా"],
  lucknow: ["लखनऊ", "ਲਖਨਊ", "লখনউ", "லக்னோ", "లక్నో"],
  kanpur: ["कानपुर", "कानपुर नगर", "ਕਾਨਪੁਰ", "কানপুর", "கான்பூர்", "కాన్పూర్"],
  meerut: ["मेरठ", "ਮੇਰਠ", "মিরাট", "மீரட்", "మీరట్"],
  aligarh: ["अलीगढ़", "अलीगढ", "ਅਲੀਗੜ੍ਹ", "আলিগড়", "அலிகர்", "అలీగఢ్"],
  moradabad: ["मुरादाबाद", "ਮੁਰਾਦਾਬਾਦ", "মোরাদাবাদ", "மொராதாபாத்", "మొరాదాబాద్"],
  mathura: ["मथुरा"],
  varanasi: ["वाराणसी", "बनारस"],
  prayagraj: ["प्रयागराज", "इलाहाबाद"],
  gorakhpur: ["गोरखपुर"],
  ghaziabad: ["गाजियाबाद", "गाज़ियाबाद"],
  noida: ["नोएडा"],
  etawah: ["इटावा"],
  hardoi: ["हरदोई"],
  shahjahanpur: ["शाहजहांपुर", "शाहजहाँपुर"],
  sitapur: ["सीतापुर"],
  azamgarh: ["आजमगढ़", "आज़मगढ़"],
  bijnor: ["बिजनौर"],
  bulandshahr: ["बुलंदशहर"],
  firozabad: ["फिरोजाबाद", "फ़िरोज़ाबाद"],
  jaunpur: ["जौनपुर"],
  jhansi: ["झांसी", "झाँसी"],
  mirzapur: ["मिर्जापुर", "मिर्ज़ापुर"],
  muzaffarnagar: ["मुजफ्फरनगर", "मुज़फ्फरनगर"],
  pilibhit: ["पीलीभीत"],
  pratapgarh: ["प्रतापगढ़"],
  raebareli: ["रायबरेली"],
  rampur: ["रामपुर"],
  saharanpur: ["सहारनपुर"],
  sambhal: ["संभल"],
  unnao: ["उन्नाव"],
  ayodhya: ["अयोध्या", "फैजाबाद", "फ़ैज़ाबाद"],
  allahabad: ["इलाहाबाद", "प्रयागराज"],
  faizabad: ["फैजाबाद", "फ़ैज़ाबाद", "अयोध्या"],
  deoria: ["देवरिया"],
  ballia: ["बलिया"],
  ghazipur: ["गाजीपुर", "ग़ाज़ीपुर"],
  bahraich: ["बहराइच"],
  gonda: ["गोंडा"],
  barabanki: ["बाराबंकी"],
  fatehpur: ["फतेहपुर"],
  kasganj: ["कासगंज"],
  mainpuri: ["मैनपुरी"],
  lakhimpur: ["लखीमपुर"],
  "lakhimpur kheri": ["लखीमपुर खीरी"],
}
const hindiDistrictAliases = {
  "Agra": ["आगरा"],
  "Aligarh": ["अलीगढ़", "अलीगढ"],
  "Bareilly": ["बरेली"],
  "Budaun": ["बदायूं", "बदायूँ"],
  "Gautam Buddha Nagar": ["गौतम बुद्ध नगर"],
  "Ghaziabad": ["गाजियाबाद", "गाज़ियाबाद"],
  "Gorakhpur": ["गोरखपुर"],
  "Hardoi": ["हरदोई"],
  "Kanpur Dehat": ["कानपुर देहात"],
  "Kanpur Nagar": ["कानपुर नगर"],
  "Lucknow": ["लखनऊ"],
  "Mathura": ["मथुरा"],
  "Meerut": ["मेरठ"],
  "Moradabad": ["मुरादाबाद"],
  "Prayagraj": ["प्रयागराज", "इलाहाबाद"],
  "Shahjahanpur": ["शाहजहांपुर", "शाहजहाँपुर"],
  "Sitapur": ["सीतापुर"],
  "Varanasi": ["वाराणसी", "बनारस"],
}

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
      known?.mandi ?? row.mandi,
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

export function findDirectoryMandi(text, options) {
  return findDirectoryMandiMatches(text, options)[0] ?? null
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

export function findDirectoryMandiMatches(text, { allowFuzzy = true, maxDistance = 2 } = {}) {
  const normalizedText = normalize(text)
  const paddedText = ` ${normalizedText} `
  const tokens = normalizedText.split(" ").filter((token) => token.length >= 4)
  const candidates = []
  for (const entry of mandiDirectory) {
    const aliases = [
      entry.mandi,
      entry.marketKey.replaceAll("-", " "),
      ...(hindiMarketAliases[entry.marketKey] ?? []),
    ].map(normalize)
    let score = Infinity
    for (const alias of aliases) {
      if (alias.length < 3) continue
      if (paddedText.includes(` ${alias} `)) {
        score = 0
        break
      }
      if (!allowFuzzy) continue
      for (const aliasWord of alias.split(" ")) {
        if (aliasWord.length < 4) continue
        for (const token of tokens) {
          if (Math.abs(token.length - aliasWord.length) > maxDistance) continue
          score = Math.min(score, editDistance(token, aliasWord))
        }
      }
    }
    if (score <= maxDistance) candidates.push({ ...entry, matchScore: score })
  }
  if (!candidates.length) return []
  const bestScore = Math.min(...candidates.map((entry) => entry.matchScore))
  return candidates
    .filter((entry) => entry.matchScore === bestScore)
    .sort((left, right) => left.mandi.localeCompare(right.mandi))
    .map(({ matchScore: _matchScore, ...entry }) => entry)
}

export function findDirectoryDistrictMatches(text) {
  const normalizedText = normalize(text)
  const paddedText = ` ${normalizedText} `
  const tokens = normalizedText.split(" ").filter((token) => token.length >= 4)
  const districts = [...new Set(mandiDirectory.map((entry) => `${entry.state}|${entry.district}`))]
    .map((key) => {
      const [state, district] = key.split("|")
      const aliases = [district, ...(hindiDistrictAliases[district] ?? [])].map(normalize)
      let score = Infinity
      for (const alias of aliases) {
        if (paddedText.includes(` ${alias} `)) {
          score = 0
          break
        }
        for (const aliasWord of alias.split(" ")) {
          if (aliasWord.length < 4) continue
          for (const token of tokens) {
            if (Math.abs(token.length - aliasWord.length) > 2) continue
            score = Math.min(score, editDistance(token, aliasWord))
          }
        }
      }
      return { state, district, score }
    })
    .filter((entry) => entry.score <= 2)
  if (!districts.length) return []
  const bestScore = Math.min(...districts.map((entry) => entry.score))
  return districts
    .filter((entry) => entry.score === bestScore)
    .sort((left, right) => left.district.localeCompare(right.district))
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
