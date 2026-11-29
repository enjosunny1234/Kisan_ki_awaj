import { resolveCrop } from "./data-source.js"
import { findDirectoryMandi } from "./mandi-directory.js"

const mandiAliases = {
  budaun: ["budaun", "badaun", "बदायूं", "बदायूँ"],
  bareilly: ["bareilly", "बरेली"],
  agra: ["agra", "आगरा"],
  lucknow: ["lucknow", "लखनऊ"],
  kanpur: ["kanpur", "कानपुर"],
  meerut: ["meerut", "मेरठ"],
  aligarh: ["aligarh", "अलीगढ़", "अलीगढ"],
  moradabad: ["moradabad", "मुरादाबाद"],
}

const numberWords = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  shunya: 0, ek: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, paanch: 5, panch: 5, cheh: 6, chhah: 6,
  saat: 7, sat: 7, aath: 8, aatth: 8, nau: 9, das: 10, bees: 20, tees: 30, chalis: 40, pachaas: 50,
  saath: 60, sattar: 70, assi: 80, nabbe: 90, sau: 100, hazaar: 1000, hajar: 1000,
  दस: 10, बीस: 20, तीस: 30, चालीस: 40, पचास: 50, साठ: 60, सत्तर: 70, अस्सी: 80, नब्बे: 90,
  एक: 1, दो: 2, तीन: 3, चार: 4, पांच: 5, पाँच: 5, छह: 6, सात: 7, आठ: 8, नौ: 9,
  सौ: 100, hundred: 100, हजार: 1000, हज़ार: 1000, thousand: 1000,
  "एक सौ": 100, "दो सौ": 200, "तीन सौ": 300, "चार सौ": 400, "पांच सौ": 500, "पाँच सौ": 500,
}

export function parseHindiNumber(text) {
  const normalized = String(text ?? "").toLocaleLowerCase("en-IN").normalize("NFC")
  const digits = normalized.match(/(?:₹\s*|rs\.?\s*)?([\d०-९][\d,०-९]*)/i)?.[1]
  if (digits) return Number(digits.replaceAll(",", "").replace(/[०-९]/g, (digit) => String("०१२३४५६७८९".indexOf(digit))))
  const tokens = normalized.replace(/[^\p{L}\p{M}\s]/gu, " ").split(/\s+/).filter(Boolean)
  let total = 0
  let group = 0
  for (const token of tokens) {
    if (numberWords[token] === undefined) continue
    const value = numberWords[token]
    if (value === 1000) {
      total += (group || 1) * value
      group = 0
    } else if (value === 100) {
      group = (group || 1) * value
    } else {
      group += value
    }
  }
  return total + group || null
}

export function findMandiId(text) {
  const normalized = String(text ?? "").toLocaleLowerCase("en-IN").normalize("NFC")
  for (const [id, aliases] of Object.entries(mandiAliases)) {
    if (aliases.some((alias) => normalized.includes(alias))) return id
  }
  return findDirectoryMandi(normalized, { allowFuzzy: false })?.marketKey ?? null
}

export function isLocalPriceQuery(text) {
  const normalized = String(text ?? "").toLocaleLowerCase("en-IN").normalize("NFC")
  return [
    "yahan", "yaha", "यहाँ", "यहां", "mere paas", "mere yahan", "मेरे पास", "मेरे पास की", "मेरे यहाँ", "मेरे यहां",
    "पास की", "आस पास", "nearby", "near me", "around me", "local price", "price here",
  ].some((phrase) => normalized.includes(phrase))
}

export function parseRequestedDate(text, today) {
  const normalized = String(text ?? "")
    .toLocaleLowerCase("en-IN")
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}/-]+/gu, " ")
    .trim()
  const iso = normalized.match(/(?:^|\s)(\d{4})-(\d{2})-(\d{2})(?:\s|$)/)
  const dmy = normalized.match(/(?:^|\s)(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s|$)/)
  const numeric = iso
    ? `${iso[1]}-${iso[2]}-${iso[3]}`
    : dmy
      ? `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`
      : null
  if (numeric) {
    const parsed = new Date(`${numeric}T00:00:00.000Z`)
    return Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== numeric
      ? null
      : numeric
  }

  const monthNames = {
    jan: 1, january: 1, जनवरी: 1,
    feb: 2, february: 2, फ़रवरी: 2, फरवरी: 2,
    mar: 3, march: 3, मार्च: 3,
    apr: 4, april: 4, अप्रैल: 4,
    may: 5, मई: 5,
    jun: 6, june: 6, जून: 6,
    jul: 7, july: 7, जुलाई: 7,
    aug: 8, august: 8, अगस्त: 8,
    sep: 9, sept: 9, september: 9, सितंबर: 9, सितम्बर: 9,
    oct: 10, october: 10, अक्टूबर: 10,
    nov: 11, november: 11, नवंबर: 11, नवम्बर: 11,
    dec: 12, december: 12, दिसंबर: 12, दिसम्बर: 12,
  }
  const named = normalized.match(/(?:^|\s)(\d{1,2})\s+([\p{L}\p{M}]+)(?:\s+(\d{4}))?(?:\s|$)/u)
  if (named && monthNames[named[2]] && today) {
    const year = Number(named[3] ?? today.slice(0, 4))
    const month = monthNames[named[2]]
    const day = Number(named[1])
    const candidate = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
    const parsed = new Date(`${candidate}T00:00:00.000Z`)
    if (!Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === candidate) return candidate
    return null
  }

  const padded = ` ${normalized} `
  const yesterdayPhrases = [
    "yesterday", "previous day", "last day", "kal", "कल",
    "ਕੱਲ੍ਹ", "ਕੱਲ", "काल", "গতকাল", "நேற்று", "నిన్న",
  ]
  if (yesterdayPhrases.some((phrase) => padded.includes(` ${phrase} `) || normalized === phrase)) {
    const date = new Date(`${today}T00:00:00.000Z`)
    date.setUTCDate(date.getUTCDate() - 1)
    return date.toISOString().slice(0, 10)
  }

  const todayPhrases = ["today", "आज", "ਅੱਜ", "आज", "আজ", "இன்று", "ఈరోజు"]
  if (todayPhrases.some((phrase) => padded.includes(` ${phrase} `) || normalized === phrase)) return today
  return null
}

export function parseIntent(text, context = {}) {
  const normalized = String(text ?? "").toLocaleLowerCase("en-IN").normalize("NFC")
  const marketId = findMandiId(normalized)
  const localQuery = isLocalPriceQuery(normalized)
  let intent = null
  if (/meri (location|jagah) kya hai|my location|where am i|मेरी (लोकेशन|जगह) क्या है|मैं कहाँ हूँ|मैं कहां हूँ/.test(normalized)) intent = "my_location"
  else if (/meri mandi badlo|meri location badlo|change (my )?(mandi|location)|मंडी बदल|मेरी मंडी बदल|मेरी लोकेशन बदल/.test(normalized)) intent = "change_location"
  else if (/\b(repeat|again|dobara|phir se|फिर से|दोबारा)\b/.test(normalized)) intent = "repeat"
  else if (/help|madad|मदद|सहायता/.test(normalized)) intent = "help"
  else if (/alerts? dikha|show (my )?alerts|mere alerts|मेरे अलर्ट|अलर्ट दिख/.test(normalized)) intent = "list_alerts"
  else if (/alert hata|delete (my )?alerts?|remove (my )?alert|अलर्ट हट|अलर्ट मिट/.test(normalized)) intent = "delete_alert"
  else if (/alert|notify|remind|अलर्ट|सूचना|बता देना/.test(normalized)) intent = "set_alert"
  else if (/meri mandi|my mandi|मेरी मंडी/.test(normalized)) intent = "change_location"
  else if (/sabse zyada kis mandi|highest.?priced mandi|highest[- ]priced.*(wheat|rice|mustard|potato|onion|crop)|which mandi.*highest|highest price.*mandi|सबसे ज़्यादा किस मंडी|सबसे ज्यादा किस मंडी|सबसे महंगा.*मंडी/.test(normalized)) intent = "highest_mandi"
  else if (/sabse sasta kahan|lowest.?priced mandi|lowest price.*mandi|सबसे सस्ता कहाँ|सबसे सस्ता कहां/.test(normalized)) intent = "lowest_mandi"
  else if (/sabse mehnga kaunsi|highest.?priced crop|सबसे महंगा कौन|सबसे महँगा कौन/.test(normalized)) intent = "highest_crop"
  else if (/sabse sasti fasal|lowest.?priced crop|सबसे सस्ती फसल/.test(normalized)) intent = "lowest_crop"
  else if (/best place to sell|best mandi to sell|best nearby|bechne ke liye|बेचने के लिए/.test(normalized)) intent = "best_nearby"
  else if (/pichle hafte|पिछले हफ्ते|पिछले सात दिन|last (7|seven) days|trend|बढ़ा या घटा|badha ya ghata/.test(normalized)) intent = "trend"
  else if (/yesterday|kal ka|kal ke|pichle din|कल का|कल के|बीते कल|कल(?=.*(?:भाव|दाम|कीमत|रेट))/.test(normalized)) intent = "yesterday_price"
  else if (/rate|price|bhav|bhaav|bhao|भाव|दाम|कीमत|mandi|मंडी/.test(normalized)) intent = "price_lookup"

  const crop = resolveCrop(normalized) ?? context.crop ?? null
  intent ??= resolveCrop(normalized) ? "price_lookup" : "help"
  return {
    intent,
    crop,
    marketId: marketId ?? context.marketId ?? null,
    localQuery,
    threshold: intent === "set_alert" ? parseHindiNumber(normalized) : null,
  }
}
