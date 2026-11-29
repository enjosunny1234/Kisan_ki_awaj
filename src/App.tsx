import { useCallback, useEffect, useRef, useState } from "react"
import { AnimatePresence, motion, useMotionValue, useReducedMotion, useTransform, animate } from "framer-motion"
import { ArrowDown, ArrowUp, Languages, Mic, Send, Volume2, Wheat } from "lucide-react"
import { languages, type LanguageKey } from "@/lib/languages"
import InteractiveFarmBackground from "@/components/ui/interactive-farm-background"
import "./App.css"

type Price = {
  cropId: string
  crop: string
  emoji: string
  marketId: string
  market: string
  state?: string
  district?: string
  today: number
  yesterday: number | null
  change: number | null
  changePercent?: number | null
  trend: number[]
  date: string | null
  arrival_date: string | null
  source: string
  isStale: boolean
  min_price: number | null
  max_price: number | null
}

type QueryReply = {
  intent: string
  price?: Price
  prices?: Price[]
  crop?: { id: string; name: string; emoji: string }
  market?: { id: string; name: string; state?: string; district?: string }
  requestedMarket?: { id: string; name: string }
  scopeLabel?: string
}

type ApiError = {
  error: string
  code?: string
  choices?: Array<{ name?: string; district?: string }>
  market?: { name: string }
  alternative?: { name: string; price: number; date: string; source: string } | null
}

type RecognitionResult = { isFinal: boolean; 0: { transcript: string } }
type RecognitionEvent = { resultIndex: number; results: ArrayLike<RecognitionResult> }
type Recognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: RecognitionEvent) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onstart: (() => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}

declare global {
  interface Window {
    SpeechRecognition?: new () => Recognition
    webkitSpeechRecognition?: new () => Recognition
  }
}

const languageKeys = Object.keys(languages) as LanguageKey[]

function formatPrice(value: number) {
  return new Intl.NumberFormat("en-IN").format(value)
}

function isDemoPrice(source: string) {
  return source === "Sample data" || source.startsWith("Demo sample")
}

const demoDataLabels: Record<LanguageKey, string> = {
  hi: "डेमो नमूना — असली मंडी भाव नहीं",
  en: "Demo sample — not a real mandi price",
  pa: "ਡੈਮੋ ਨਮੂਨਾ — ਅਸਲ ਮੰਡੀ ਭਾਅ ਨਹੀਂ",
  mr: "डेमो नमुना — प्रत्यक्ष बाजारभाव नाही",
  bn: "ডেমো নমুনা — আসল মাণ্ডির দাম নয়",
  ta: "செயல்விளக்க மாதிரி — உண்மையான சந்தை விலை அல்ல",
  te: "డెమో నమూనా — నిజమైన మార్కెట్ ధర కాదు",
}

function formatSourceDate(date: string, language: LanguageKey) {
  const [year, month, day] = date.split("-").map(Number)
  return new Intl.DateTimeFormat(languages[language].speech, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day)))
}

function MiniTrend({ values }: { values: number[] }) {
  const points = values.map((value, index) => {
    const min = Math.min(...values)
    const max = Math.max(...values)
    const y = max === min ? 20 : 38 - ((value - min) / (max - min)) * 30
    const x = values.length === 1 ? 50 : (index / (values.length - 1)) * 100
    return `${x},${y}`
  }).join(" ")

  return (
    <svg className="trend-chart" viewBox="0 0 100 44" role="img" aria-label="7-day price trend">
      <defs>
        <linearGradient id="trendFill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="#b8e986" stopOpacity=".28" />
          <stop offset="100%" stopColor="#b8e986" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,44 ${points} 100,44`} fill="url(#trendFill)" />
      <polyline points={points} fill="none" stroke="#c8f49a" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
    </svg>
  )
}

function PriceCounter({ value }: { value: number }) {
  const count = useMotionValue(0)
  const displayed = useTransform(count, (current) => formatPrice(Math.round(current)))
  const prefersReducedMotion = useReducedMotion()

  useEffect(() => {
    count.set(0)
    const control = animate(count, value, { duration: prefersReducedMotion ? 0 : 1.15, ease: "easeOut" })
    return control.stop
  }, [count, prefersReducedMotion, value])

  return <motion.span>{displayed}</motion.span>
}

function App() {
  const [language, setLanguage] = useState<LanguageKey>("hi")
  const [autoSpeech, setAutoSpeech] = useState(false)
  const [status, setStatus] = useState<"idle" | "listening" | "processing">("idle")
  const [question, setQuestion] = useState("")
  const [liveText, setLiveText] = useState("")
  const [error, setError] = useState("")
  const [result, setResult] = useState<QueryReply | null>(null)
  const [lastQuestion, setLastQuestion] = useState("")
  const recognitionRef = useRef<Recognition | null>(null)
  const transcriptRef = useRef("")
  const recognitionErrorRef = useRef<string | null>(null)
  const answerRef = useRef("")
  const answerTimerRef = useRef<number | null>(null)
  const t = languages[language]
  const prefersReducedMotion = useReducedMotion()

  const speak = useCallback((text: string) => {
    answerRef.current = text
    if (!("speechSynthesis" in window)) return
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = languages[language].speech
    utterance.rate = 1
    utterance.pitch = 1
    window.speechSynthesis.speak(utterance)
  }, [language])

  useEffect(() => {
    localStorage.removeItem("kisan-selected-location")
    localStorage.removeItem("kisan-mandi")
    localStorage.removeItem("kisan-location")
    return () => {
      if (answerTimerRef.current !== null) window.clearTimeout(answerTimerRef.current)
      recognitionRef.current?.stop()
      window.speechSynthesis?.cancel()
    }
  }, [])

  const localizedMessage = useCallback((payload: ApiError) => {
    if (payload.code === "AMBIGUOUS_PLACE") {
      const names = payload.choices?.map((choice) => choice.name ?? choice.district).filter(Boolean) ?? []
      return language === "hi"
        ? `कौन सी मंडी? ${names.join(" या ") || "मंडी का नाम साफ़ बताएं।"}`
        : `Which mandi do you mean? ${names.join(" or ") || "Please say the mandi name clearly."}`
    }
    if (payload.code === "UNKNOWN_CROP") {
      return language === "hi"
        ? "कौन सी फसल का भाव चाहिए? फसल और मंडी दोनों का नाम बताएं।"
        : "Which crop do you mean? Please include both the crop and mandi."
    }
    if (payload.code === "UNKNOWN_MANDI" || payload.code === "LOCATION_REQUIRED") {
      return language === "hi"
        ? "कृपया फसल और मंडी दोनों का नाम बताएं, जैसे बरेली मंडी में गेहूँ का भाव।"
        : "Please name both the crop and mandi, for example: wheat price in Bareilly mandi."
    }
    if (payload.code === "NO_YESTERDAY") return t.noYesterday
    if (payload.code === "LIVE_DATA_UNAVAILABLE") {
      const messages: Record<LanguageKey, string> = {
        hi: "लाइव मंडी डेटा अभी उपलब्ध नहीं है। कृपया थोड़ी देर बाद फिर कोशिश करें।",
        en: "Live mandi data is not configured or is temporarily unavailable. Please try again later.",
        pa: "ਲਾਈਵ ਮੰਡੀ ਡਾਟਾ ਇਸ ਵੇਲੇ ਉਪਲਬਧ ਨਹੀਂ ਹੈ। ਕਿਰਪਾ ਕਰਕੇ ਬਾਅਦ ਵਿੱਚ ਕੋਸ਼ਿਸ਼ ਕਰੋ।",
        mr: "थेट बाजारभाव सध्या उपलब्ध नाहीत. कृपया थोड्या वेळाने पुन्हा प्रयत्न करा.",
        bn: "লাইভ মাণ্ডির তথ্য এখন পাওয়া যাচ্ছে না। অনুগ্রহ করে পরে আবার চেষ্টা করুন।",
        ta: "நேரடி சந்தைத் தரவு இப்போது கிடைக்கவில்லை. சிறிது நேரம் கழித்து மீண்டும் முயற்சிக்கவும்.",
        te: "ప్రత్యక్ష మార్కెట్ సమాచారం ప్రస్తుతం అందుబాటులో లేదు. కొద్దిసేపటి తర్వాత మళ్లీ ప్రయత్నించండి.",
      }
      return messages[language]
    }
    if (payload.code === "NO_PRICE") {
      if (payload.alternative) {
        return language === "hi"
          ? `${payload.market?.name ?? "इस मंडी"} में भाव नहीं मिला। ${payload.alternative.name} में ₹${formatPrice(payload.alternative.price)} प्रति क्विंटल मिला। ${payload.alternative.date}, ${payload.alternative.source}.`
          : `No saved price was found in ${payload.market?.name ?? "that mandi"}. ${payload.alternative.name} has ₹${formatPrice(payload.alternative.price)} per quintal. ${payload.alternative.date}, ${payload.alternative.source}.`
      }
      const market = payload.market?.name
      return language === "hi"
        ? `${market ? `${market} मंडी में` : "इस मंडी में"} इस फसल की माँगी गई तारीख का भाव उपलब्ध नहीं है।`
        : `No price is available for this crop and requested date${market ? ` in ${market} mandi` : ""}.`
    }
    return language === "hi"
      ? "भाव नहीं मिल पाया। फसल और मंडी का नाम फिर से बताएं।"
      : "I couldn't find that price. Please say the crop and mandi again."
  }, [language, t])

  const askQuestion = useCallback(async (text: string) => {
    const cleaned = text.trim()
    if (!cleaned) return
    if (/^(repeat|again|dobara|phir se|फिर से|दोबारा)$/i.test(cleaned)) {
      speak(answerRef.current || t.ask)
      return
    }

    setLastQuestion(cleaned)
    setQuestion(cleaned)
    setLiveText("")
    setStatus("processing")
    setError("")
    setResult(null)
    try {
      const response = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: cleaned }),
      })
      const payload = await response.json() as QueryReply | ApiError
      if (!response.ok || "error" in payload) {
        const message = localizedMessage(payload as ApiError)
        setError(message)
        speak(message)
        return
      }
      if (payload.intent === "repeat") {
        speak(answerRef.current || t.ask)
        return
      }
      const prices = payload.prices ?? []
      const primaryPrice = payload.price ?? prices[0]
      const primaryMarket = payload.market ?? (primaryPrice
        ? {
            id: primaryPrice.marketId,
            name: primaryPrice.market,
            state: primaryPrice.state,
            district: primaryPrice.district,
          }
        : undefined)
      if (!primaryPrice || !payload.crop || !primaryMarket) {
        const message = language === "hi"
          ? "कृपया एक फसल और मंडी का नाम बताएं।"
          : "Please ask for one crop in a named mandi."
        setError(message)
        speak(message)
        return
      }

      const normalizedPayload: QueryReply = {
        ...payload,
        price: primaryPrice,
        prices: prices.length ? prices : [primaryPrice],
        market: primaryMarket,
      }
      setResult(normalizedPayload)
      const cropName = t.crops[payload.crop.id as keyof typeof t.crops] ?? payload.crop.name
      const spokenRows = (normalizedPayload.prices ?? [primaryPrice]).slice(0, 3)
      const reply = spokenRows.map((entry) => {
        const amount = formatPrice(entry.today)
        const sentence = payload.intent === "yesterday_price"
          ? t.yesterdayReply(cropName, entry.market, amount)
          : t.todayReply(cropName, entry.market, amount)
        const date = entry.arrival_date ?? entry.date
        const demo = isDemoPrice(entry.source)
        const metadata = [
          date
            ? `${formatSourceDate(date, language)}${demo ? `, ${language === "hi" ? "डेमो तारीख" : "demo date"}` : ""}`
            : "",
          demo ? demoDataLabels[language] : entry.source,
          entry.isStale && date ? t.stale(formatSourceDate(date, language)) : "",
        ].filter(Boolean).join(". ")
        return [sentence, metadata].filter(Boolean).join(" ")
      }).join(" ")
      speak(reply)
    } catch {
      const message = language === "hi"
        ? "भाव अभी नहीं मिल पाया। इंटरनेट जाँचकर फिर कोशिश करें।"
        : "I couldn't retrieve the price. Check your connection and try again."
      setError(message)
      speak(message)
    } finally {
      setStatus("idle")
    }
  }, [language, localizedMessage, speak, t])

  function startListening() {
    if (status === "listening") {
      recognitionRef.current?.stop()
      return
    }
    const RecognitionConstructor = window.SpeechRecognition ?? window.webkitSpeechRecognition
    if (!RecognitionConstructor) {
      setError(t.noSpeech)
      speak(t.noSpeech)
      return
    }
    transcriptRef.current = ""
    recognitionErrorRef.current = null
    setLiveText("")
    setError("")
    window.speechSynthesis?.cancel()
    const recognition = new RecognitionConstructor()
    recognition.lang = autoSpeech ? "hi-IN" : t.speech
    recognition.continuous = false
    recognition.interimResults = true
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results, (entry) => entry[0].transcript).join(" ").trim()
      transcriptRef.current = transcript
      setLiveText(transcript)
    }
    recognition.onerror = (event) => {
      recognitionErrorRef.current = event.error
      setStatus("idle")
      const message = event.error === "not-allowed" || event.error === "service-not-allowed"
        ? t.micPermission
        : event.error === "audio-capture"
          ? t.micUnavailable
          : event.error === "network"
            ? t.speechNetwork
            : event.error === "aborted"
              ? ""
              : t.speechNotHeard
      if (message) setError(message)
    }
    recognition.onstart = () => setStatus("listening")
    recognition.onend = () => {
      recognitionRef.current = null
      setStatus("idle")
      if (recognitionErrorRef.current) {
        transcriptRef.current = ""
        return
      }
      const transcript = transcriptRef.current.trim()
      if (transcript) {
        answerTimerRef.current = window.setTimeout(() => {
          answerTimerRef.current = null
          void askQuestion(transcript)
        }, 2_000)
      } else {
        setError(t.speechNotHeard)
      }
    }
    recognitionRef.current = recognition
    setStatus("listening")
    try {
      recognition.start()
    } catch {
      recognitionRef.current = null
      setStatus("idle")
      setError(t.speechNotHeard)
    }
  }

  function submitQuestion(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void askQuestion(question)
  }

  const placeholder = language === "hi"
    ? "जैसे: बरेली मंडी में गेहूँ का भाव बताओ"
    : `Example: wheat price in Bareilly mandi`
  const resultPrice = result?.price
  const resultCrop = result?.crop
  const resultMarket = result?.market
  const resultAmount = resultPrice?.today

  return (
    <main className="app-shell">
      <InteractiveFarmBackground />
      <div className="app-content query-app">
        <header className="topbar">
          <a className="brand" href="#" aria-label="Kisan Awaaz home">
            <span className="brand-icon"><Wheat size={20} /></span>
            <span><strong>Kisan Awaaz</strong><small>आपकी मंडी, आपकी आवाज़</small></span>
          </a>
        </header>

        <section className="language-section" aria-label="Choose language">
          <div className="section-eyebrow"><Languages size={14} /> {language === "hi" ? "अपनी भाषा चुनें" : "Choose your language"}</div>
          <div className="language-list">
            {languageKeys.map((key) => (
              <button
                type="button"
                key={key}
                className={`language-chip${language === key && !autoSpeech ? " selected" : ""}`}
                onClick={() => {
                  setLanguage(key)
                  setAutoSpeech(false)
                }}
                aria-pressed={language === key && !autoSpeech}
              >
                {languages[key].native}
              </button>
            ))}
            <button
              type="button"
              className={`language-chip${autoSpeech ? " selected" : ""}`}
              onClick={() => {
                setLanguage("hi")
                setAutoSpeech(true)
              }}
              aria-pressed={autoSpeech}
            >
              Auto Hindi + English
            </button>
          </div>
        </section>

        <motion.section
          className="query-intro"
          initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: prefersReducedMotion ? 0 : 0.6 }}
        >
          <h1>{language === "hi" ? "किस मंडी का कौन-सा भाव चाहिए?" : "Ask for a crop price in any mandi"}</h1>
          <p>
            {language === "hi"
              ? "फसल और मंडी का नाम बोलें या लिखें।"
                : "Say or type the crop and mandi name to find its latest verified price."}
          </p>
        </motion.section>

        <section className="voice-panel simple-voice-panel" aria-label={t.ask}>
          <div className={`mic-wrap ${status}`}>
            {status === "listening" && <div className="sound-bars" aria-hidden="true"><i /><i /><i /><i /><i /></div>}
            <button
              type="button"
              className="mic-button"
              onClick={startListening}
              aria-label={status === "listening" ? t.tryAgain : t.ask}
              disabled={status === "processing"}
            >
              {status === "processing"
                ? <span className="seed-loader"><Wheat size={25} /></span>
                : <Mic size={27} />}
            </button>
          </div>
          <p className="voice-prompt">
            {status === "listening" ? t.listening : status === "processing" ? t.processing : t.ask}
          </p>
          <p className="query-example">{placeholder}</p>
          {liveText && <p className="live-transcript">“{liveText}”</p>}
          <form className="question-form" onSubmit={submitQuestion}>
            <input
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder={placeholder}
              aria-label={placeholder}
            />
            <button type="submit" disabled={!question.trim() || status === "processing"} aria-label={t.ask}>
              <Send size={17} />
            </button>
          </form>
          {error && <p className="error-message" role="alert">{error}</p>}
        </section>

        <AnimatePresence mode="wait">
          {resultPrice && resultCrop && resultMarket && resultAmount !== undefined && resultAmount !== null && (
            <motion.section
              className="price-card"
              initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: prefersReducedMotion ? 0 : -12 }}
              transition={{ duration: prefersReducedMotion ? 0 : 0.35 }}
              key={`${resultCrop.id}-${resultMarket.id}-${result.intent}`}
            >
              <div className="price-card-top">
                <div className="crop-title">
                  <span className="crop-emoji">{resultCrop.emoji}</span>
                  <span>
                    <small>
                      {resultMarket.name} · {t.market}
                      {[resultMarket.district, resultMarket.state].filter(Boolean).length
                        ? ` · ${[resultMarket.district, resultMarket.state].filter(Boolean).join(", ")}`
                        : ""}
                    </small>
                    <strong>{t.crops[resultCrop.id as keyof typeof t.crops] ?? resultCrop.name}</strong>
                  </span>
                </div>
                <span className="today-tag">{result.intent === "yesterday_price" ? t.yesterday : t.today}</span>
              </div>
              {result.scopeLabel && <p className="source-notice">{result.scopeLabel}</p>}
              <div className="price-number-row">
                <strong className="price-number" key={resultAmount}>
                  ₹<PriceCounter value={resultAmount} />
                </strong>
                <span className="price-unit">{t.perQuintal}</span>
              </div>
              <div className="source-notice">
                {resultPrice.arrival_date
                  ? formatSourceDate(resultPrice.arrival_date, language)
                  : resultPrice.date
                    ? formatSourceDate(resultPrice.date, language)
                    : ""}
                {isDemoPrice(resultPrice.source) && (resultPrice.arrival_date || resultPrice.date)
                  ? ` · ${language === "hi" ? "डेमो तारीख" : "demo date"}`
                  : ""}
                {resultPrice.source
                  ? ` · ${isDemoPrice(resultPrice.source) ? demoDataLabels[language] : resultPrice.source}`
                  : ""}
                {resultPrice.isStale && resultPrice.date ? ` · ${t.stale(formatSourceDate(resultPrice.date, language))}` : ""}
              </div>
              {isDemoPrice(resultPrice.source) && (
                <span className="sample-badge">{demoDataLabels[language]}</span>
              )}
              {resultPrice.change !== null && (
                <div className={`change-pill ${resultPrice.change >= 0 ? "up" : "down"}`}>
                  {resultPrice.change >= 0 ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
                  ₹{formatPrice(Math.abs(resultPrice.change))} ({resultPrice.changePercent?.toFixed(1) ?? "0"}%) {t.change}
                </div>
              )}
              {resultPrice.min_price !== null && resultPrice.max_price !== null && (
                <p className="source-notice">
                  {language === "hi" ? "न्यूनतम–अधिकतम" : "Min–max"}: ₹{formatPrice(resultPrice.min_price)}–₹{formatPrice(resultPrice.max_price)} / qtl
                </p>
              )}
              <div className="trend-row">
                <div>
                  <small>{t.trend}</small>
                  <strong>{t.crops[resultCrop.id as keyof typeof t.crops] ?? resultCrop.name} · ₹{formatPrice(resultPrice.today)}</strong>
                </div>
                <MiniTrend values={resultPrice.trend ?? []} />
              </div>
              {result.requestedMarket && resultPrice.market !== result.requestedMarket.name && (
                <p className="source-notice">
                  {language === "hi"
                    ? `${result.requestedMarket.name} में भाव नहीं मिला; ${resultPrice.market} मंडी का सहेजा भाव दिखाया है।`
                    : `No price was saved for ${result.requestedMarket.name}; showing ${resultPrice.market} mandi instead.`}
                </p>
              )}
              <div className="card-actions">
                <button
                  type="button"
                  className="speak-answer"
                  onClick={() => speak(answerRef.current)}
                  aria-label={t.speak}
                >
                  <Volume2 size={17} /> {t.speak}
                </button>
                {lastQuestion && (
                  <button
                    type="button"
                    className="refresh-button"
                    onClick={() => void askQuestion(lastQuestion)}
                    disabled={status === "processing"}
                  >
                    {language === "hi" ? "ताज़ा करें" : "Refresh"}
                  </button>
                )}
              </div>
              {(result.prices?.length ?? 0) > 1 && (
                <div className="comparison-list" aria-label="Mandi price comparison">
                  <h3>{language === "hi" ? "अन्य मंडियों के भाव" : "Compare mandi prices"}</h3>
                  {result.prices?.map((entry) => (
                    <div className="comparison-row" key={`${entry.marketId}-${entry.date}`}>
                      <span>
                        <strong>{entry.market}</strong>
                        <small>
                          {[entry.district, entry.state].filter(Boolean).join(", ")}
                          {entry.arrival_date || entry.date
                            ? ` · ${formatSourceDate(entry.arrival_date ?? entry.date ?? "", language)}`
                            : ""}
                        </small>
                        <small>{isDemoPrice(entry.source) ? demoDataLabels[language] : entry.source}</small>
                      </span>
                      <strong>₹{formatPrice(entry.today)} <small>/ qtl</small></strong>
                    </div>
                  ))}
                </div>
              )}
            </motion.section>
          )}
        </AnimatePresence>

        <footer className="app-footer">
          <span>🌱</span> {language === "hi" ? "सही भाव, बेहतर फैसला" : "Know your price. Grow with confidence."}
        </footer>
      </div>
    </main>
  )
}

export default App
