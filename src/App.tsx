import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, useTransform } from "framer-motion"
import { ArrowDown, ArrowUp, Bell, Cloud, Languages, Leaf, MapPin, Mic, RefreshCw, Send, Volume2, Wheat, X } from "lucide-react"
import { FrostedFolderLookbook, type FolderSheet } from "@/components/ui/frosted-folder-lookbook"
import InteractiveFarmBackground from "@/components/ui/interactive-farm-background"
import { languages, type LanguageKey } from "@/lib/languages"
import "./App.css"

type Price = {
  cropId: string
  crop: string
  emoji: string
  marketId: string
  market: string
  today: number
  yesterday: number | null
  yesterdayDate: string | null
  yesterdayIsStale: boolean | null
  change: number | null
  trend: number[]
  date: string | null
  source: string
  isStale: boolean
  min_price: number | null
  max_price: number | null
  modal_price: number
  arrival_date: string | null
}

type QueryReply = {
  intent: "today" | "yesterday" | "best" | "alert"
  threshold: number | null
  price: Price
  bestMarket: Price
  crop: { id: string; name: string; emoji: string }
  market: { id: string; name: string }
}
type ApiError = { error: string; code?: string }

type PriceAlert = { id: string; cropId: string; crop: string; market: string; threshold: number }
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
type MandiLocation = { id: string; name: string; latitude: number; longitude: number }
type ReverseGeocodeResponse = { address?: { state?: string } }

declare global {
  interface Window {
    SpeechRecognition?: new () => Recognition
    webkitSpeechRecognition?: new () => Recognition
  }
}

const languageKeys = Object.keys(languages) as LanguageKey[]
const mandiLocations: MandiLocation[] = [
  { id: "budaun", name: "Budaun", latitude: 28.0337, longitude: 79.1205 },
  { id: "bareilly", name: "Bareilly", latitude: 28.367, longitude: 79.4304 },
  { id: "agra", name: "Agra", latitude: 27.1767, longitude: 78.0081 },
  { id: "lucknow", name: "Lucknow", latitude: 26.8467, longitude: 80.9462 },
  { id: "kanpur", name: "Kanpur", latitude: 26.4499, longitude: 80.3319 },
  { id: "meerut", name: "Meerut", latitude: 28.9845, longitude: 77.7064 },
  { id: "aligarh", name: "Aligarh", latitude: 27.8974, longitude: 78.088 },
  { id: "moradabad", name: "Moradabad", latitude: 28.8386, longitude: 78.7733 },
]
const languageByState: Record<string, LanguageKey> = {
  "uttar pradesh": "hi",
  bihar: "hi",
  delhi: "hi",
  haryana: "hi",
  "himachal pradesh": "hi",
  jharkhand: "hi",
  "madhya pradesh": "hi",
  rajasthan: "hi",
  uttarakhand: "hi",
  punjab: "pa",
  maharashtra: "mr",
  "west bengal": "bn",
  "tamil nadu": "ta",
  telangana: "te",
  "andhra pradesh": "te",
}
const cropImages: Record<string, string> = {
  wheat: "https://images.unsplash.com/photo-1500382017468-9049fed747ef?auto=format&fit=crop&w=480&q=85",
  mustard: "https://images.unsplash.com/photo-1499529112087-3cb3b73cec95?auto=format&fit=crop&w=480&q=85",
  potato: "https://images.unsplash.com/photo-1518977676601-b53f82aba655?auto=format&fit=crop&w=480&q=85",
  onion: "https://images.unsplash.com/photo-1518843875459-f738682238a6?auto=format&fit=crop&w=480&q=85",
}
const appHour = new Date().getHours()

function distanceInKm(latitude: number, longitude: number, mandi: MandiLocation) {
  const radians = (degrees: number) => degrees * Math.PI / 180
  const latitudeDifference = radians(mandi.latitude - latitude)
  const longitudeDifference = radians(mandi.longitude - longitude)
  const haversine = Math.sin(latitudeDifference / 2) ** 2
    + Math.cos(radians(latitude)) * Math.cos(radians(mandi.latitude)) * Math.sin(longitudeDifference / 2) ** 2
  return 6371 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine))
}

function nearestMandi(latitude: number, longitude: number) {
  return mandiLocations
    .map((mandi) => ({ mandi, distance: distanceInKm(latitude, longitude, mandi) }))
    .sort((left, right) => left.distance - right.distance)[0]
}

function languageForState(state: string): LanguageKey {
  return languageByState[state.trim().toLocaleLowerCase("en-IN")] ?? "en"
}

function greetingFor(language: LanguageKey) {
  const greeting = languages[language]
  return appHour < 12 ? greeting.morning : appHour < 17 ? greeting.afternoon : greeting.evening
}

function formatPrice(value: number) {
  return new Intl.NumberFormat("en-IN").format(value)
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
  const [marketId, setMarketId] = useState("budaun")
  const [locationStatus, setLocationStatus] = useState<"idle" | "loading" | "done" | "error">("idle")
  const [locationMessage, setLocationMessage] = useState("")
  const [status, setStatus] = useState<"idle" | "listening" | "processing">("idle")
  const [liveText, setLiveText] = useState("")
  const [question, setQuestion] = useState("")
  const [result, setResult] = useState<QueryReply | null>(null)
  const [dailyPrices, setDailyPrices] = useState<Price[]>([])
  const [folderOpen, setFolderOpen] = useState(false)
  const [alerts, setAlerts] = useState<PriceAlert[]>([])
  const [error, setError] = useState("")
  const [alertOpen, setAlertOpen] = useState(false)
  const [alertDraft, setAlertDraft] = useState("")
  const [alertMessage, setAlertMessage] = useState("")
  const recognitionRef = useRef<Recognition | null>(null)
  const transcriptRef = useRef("")
  const recognitionErrorRef = useRef<string | null>(null)
  const lastReverseGeocodeRef = useRef(0)
  const prefersReducedMotion = useReducedMotion()
  const t = languages[language]
  const selectedMarket = mandiLocations.find((market) => market.id === marketId) ?? mandiLocations[0]
  const greeting = useMemo(() => greetingFor(language), [language])
  const dayPeriod = appHour < 12 ? "morning" : appHour < 17 ? "afternoon" : "evening"

  const speak = useCallback((text: string) => {
    if (!("speechSynthesis" in window)) return
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = languages[language].speech
    utterance.rate = 1
    utterance.pitch = 1
    window.speechSynthesis.speak(utterance)
  }, [language])

  const speakWithMetadata = useCallback((text: string, metadata: Pick<Price, "source" | "date" | "isStale">) => {
    const notice = metadata.source === "Sample data"
      ? t.sampleReply
      : metadata.isStale && metadata.date
        ? t.stale(formatSourceDate(metadata.date, language))
        : ""
    speak([text, notice].filter(Boolean).join(" "))
  }, [language, speak, t])

  const loadAlerts = useCallback(async () => {
    const response = await fetch("/api/alerts")
    if (!response.ok) throw new Error("Could not load your saved alerts.")
    setAlerts(await response.json() as PriceAlert[])
  }, [])
  const reportLoadError = useCallback((reason: unknown) => {
    setError(reason instanceof Error ? reason.message : "Could not load saved alerts.")
  }, [])
  const loadDailyPrices = useCallback(async () => {
    const response = await fetch(`/api/prices?market=${encodeURIComponent(marketId)}`)
    if (!response.ok) throw new Error("Could not load today's mandi prices.")
    setDailyPrices(await response.json() as Price[])
  }, [marketId])

  useEffect(() => {
    const timeout = window.setTimeout(() => speak(greeting), 850)
    return () => {
      window.clearTimeout(timeout)
      window.speechSynthesis?.cancel()
    }
  }, [greeting, speak])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Hydrate alert chips from the API on mount.
    void loadAlerts().catch(reportLoadError)
  }, [loadAlerts, reportLoadError])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Reload prices when the selected mandi changes.
    void loadDailyPrices().catch(reportLoadError)
  }, [loadDailyPrices, reportLoadError])

  async function requestLocation() {
    setLocationStatus("loading")
    setLocationMessage("")
    if (!navigator.geolocation) {
      setLocationStatus("error")
      setLocationMessage(t.locationFailed)
      return
    }

    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: false,
          maximumAge: 300_000,
          timeout: 15_000,
        })
      })
      const url = new URL("https://nominatim.openstreetmap.org/reverse")
      url.searchParams.set("format", "jsonv2")
      url.searchParams.set("addressdetails", "1")
      url.searchParams.set("zoom", "10")
      url.searchParams.set("lat", String(position.coords.latitude))
      url.searchParams.set("lon", String(position.coords.longitude))
      const requestDelay = 1_100 - (Date.now() - lastReverseGeocodeRef.current)
      if (requestDelay > 0) {
        await new Promise((resolve) => window.setTimeout(resolve, requestDelay))
      }
      lastReverseGeocodeRef.current = Date.now()
      const response = await fetch(url, { headers: { Accept: "application/json" } })
      if (!response.ok) throw new Error(t.locationFailed)
      const geocoded = await response.json() as ReverseGeocodeResponse
      const state = geocoded.address?.state?.trim()
      if (!state) throw new Error(t.locationFailed)

      const detectedLanguage = languageForState(state)
      setLanguage(detectedLanguage)
      setResult(null)
      if (state.toLocaleLowerCase("en-IN") === "uttar pradesh") {
        const nearest = nearestMandi(position.coords.latitude, position.coords.longitude)
        if (nearest.distance <= 100) {
          setMarketId(nearest.mandi.id)
          setLocationMessage(languages[detectedLanguage].locationDetected(nearest.mandi.name))
        } else {
          setLocationMessage(languages[detectedLanguage].locationOutsideCoverage(state, selectedMarket.name))
        }
      } else {
        setLocationMessage(languages[detectedLanguage].locationOutsideCoverage(state, selectedMarket.name))
      }
      setLocationStatus("done")
    } catch (reason) {
      setLocationStatus("error")
      if (typeof reason === "object" && reason !== null && "code" in reason) {
        const code = (reason as GeolocationPositionError).code
        setLocationMessage(code === 1 ? t.locationPermission : t.locationFailed)
      } else {
        setLocationMessage(reason instanceof Error ? reason.message : t.locationFailed)
      }
    }
  }

  const askQuestion = useCallback(async (text: string) => {
    const cleaned = text.trim()
    if (!cleaned) return
    if (/file kholo|फाइल खोल|फ़ाइल खोल|show prices|open (the )?file/i.test(cleaned)) {
      setFolderOpen(true)
      setQuestion(cleaned)
      setLiveText("")
      setStatus("idle")
      setError("")
      return
    }
    setQuestion(cleaned)
    setLiveText("")
    setStatus("processing")
    setError("")
    setAlertMessage("")
    try {
      const response = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: cleaned,
          contextCrop: result?.crop.id,
          contextMarket: result?.market.id ?? marketId,
        }),
      })
      const payload = await response.json() as QueryReply | ApiError
      if (!response.ok || "error" in payload) {
        if ("code" in payload && payload.code === "NO_YESTERDAY") {
          setError(t.noYesterday)
          return
        }
        throw new Error("error" in payload ? payload.error : "Could not find that price.")
      }
      setResult(payload)
      if (payload.intent === "alert") {
        if (!payload.threshold) {
          setAlertOpen(true)
          setAlertMessage(language === "hi" ? "कितने रुपये पर अलर्ट चाहिए? नीचे भाव लिखें।" : "What price should I watch for? Enter a target below.")
        } else {
          const alertResponse = await fetch("/api/alerts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ cropId: payload.crop.id, marketId: payload.market.id, threshold: payload.threshold }),
          })
          if (!alertResponse.ok) throw new Error("Could not save your price alert.")
          const saved = await alertResponse.json() as PriceAlert
          setAlerts((current) => [saved, ...current])
          const reply = t.alertReply(t.crops[payload.crop.id as keyof typeof t.crops], formatPrice(payload.threshold))
          setAlertMessage(t.alertSet)
          speak(reply)
        }
      } else {
        const cropName = t.crops[payload.crop.id as keyof typeof t.crops]
        let reply: string
        if (payload.intent === "yesterday") {
          if (payload.price.yesterday === null) {
            setError(t.noYesterday)
            return
          }
          reply = t.yesterdayReply(cropName, payload.price.market, formatPrice(payload.price.yesterday))
        } else if (payload.intent === "best") {
          reply = t.bestReply(cropName, payload.bestMarket.market, formatPrice(payload.bestMarket.today))
        } else {
          reply = t.todayReply(cropName, payload.price.market, formatPrice(payload.price.today))
        }
        const spokenPrice = payload.intent === "best" ? payload.bestMarket : payload.price
        const metadata = payload.intent === "yesterday"
          ? {
            source: payload.price.source,
            date: payload.price.yesterdayDate,
            isStale: false,
          }
          : spokenPrice
        speakWithMetadata(reply, metadata)
      }
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Something went wrong while finding prices."
      setError(message)
      speak(t.priceUnavailable)
    } finally {
      setStatus("idle")
    }
  }, [language, marketId, result, speak, speakWithMetadata, t])

  function startListening() {
    if (status === "listening") {
      recognitionRef.current?.stop()
      return
    }
    const RecognitionConstructor = window.SpeechRecognition ?? window.webkitSpeechRecognition
    if (!RecognitionConstructor) {
      setError(t.noSpeech)
      return
    }
    transcriptRef.current = ""
    recognitionErrorRef.current = null
    setLiveText("")
    setError("")
    window.speechSynthesis?.cancel()
    const recognition = new RecognitionConstructor()
    recognition.lang = t.speech
    recognition.continuous = false
    recognition.interimResults = true
    recognition.onresult = (event) => {
      const transcriptParts: string[] = []
      for (let index = 0; index < event.results.length; index += 1) {
        transcriptParts.push(event.results[index][0].transcript)
      }
      const transcript = transcriptParts.join(" ").trim()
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
      setStatus("idle")
      recognitionRef.current = null
      if (recognitionErrorRef.current) {
        transcriptRef.current = ""
        return
      }
      const transcript = transcriptRef.current.trim()
      if (transcript) {
        void askQuestion(transcript)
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

  function submitQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void askQuestion(question)
  }

  async function saveAlert(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!result || !alertDraft.trim()) return
    try {
      const response = await fetch("/api/alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cropId: result.crop.id, marketId: result.market.id, threshold: Number(alertDraft) }),
      })
      const payload = await response.json() as PriceAlert | { error: string }
      if (!response.ok || "error" in payload) {
        setError("error" in payload ? payload.error : "Could not save your price alert.")
        return
      }
      setAlerts((current) => [payload, ...current])
      setAlertMessage(t.alertSet)
      setAlertDraft("")
      setAlertOpen(false)
      const name = t.crops[payload.cropId as keyof typeof t.crops]
      speak(t.alertReply(name, formatPrice(payload.threshold)))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save your price alert.")
    }
  }

  const folderSheets: FolderSheet[] = ["wheat", "mustard", "potato", "onion"].map((id) => {
    const name = t.crops[id as keyof typeof t.crops]
    const pricesForCrop = id === result?.crop.id
      ? result.price
      : dailyPrices.find((entry) => entry.cropId === id)
    const change = pricesForCrop?.change
    const marketName = pricesForCrop?.market ?? selectedMarket.name
    const detail = pricesForCrop?.source === "Sample data"
      ? t.sampleLabel
      : pricesForCrop?.isStale && pricesForCrop.date
        ? t.stale(formatSourceDate(pricesForCrop.date, language))
        : change === null || change === undefined
          ? ""
          : `${change >= 0 ? "▲" : "▼"} ₹${formatPrice(Math.abs(change))} ${language === "hi" ? "कल से" : "since yesterday"}`
    return {
      title: name,
      code: pricesForCrop
        ? `${language === "hi" ? "आज" : "Today"} ₹${formatPrice(pricesForCrop.today)}`
        : language === "hi" ? "भाव लोड हो रहा है…" : "Loading prices…",
      detail: `${marketName} mandi${detail ? ` · ${detail}` : ""}`,
      emoji: ({ wheat: "🌾", mustard: "🌼", potato: "🥔", onion: "🧅" }[id] ?? "🌱"),
      image: cropImages[id],
    }
  })

  const visiblePrice = result?.intent === "best" ? result.bestMarket : result?.price
  const amount = result?.intent === "yesterday" ? result.price.yesterday : visiblePrice?.today
  const priceChange = visiblePrice?.change ?? null
  const spokenMetadata = result?.intent === "yesterday"
    ? {
      source: result.price.source,
      date: result.price.yesterdayDate,
      isStale: false,
    }
    : visiblePrice
  const sourceNotice = spokenMetadata
    ? spokenMetadata.source === "Sample data"
      ? t.sampleLabel
      : spokenMetadata.isStale && spokenMetadata.date
        ? t.stale(formatSourceDate(spokenMetadata.date, language))
        : spokenMetadata.date
          ? `${spokenMetadata.source} · ${formatSourceDate(spokenMetadata.date, language)}`
          : spokenMetadata.source
    : ""

  return (
    <main className={`app-shell period-${dayPeriod}`}>
      <InteractiveFarmBackground />
      <div className="field-scene" aria-hidden="true">
        <div className="horizon-glow" />
        <div className="sun-glow" />
        <div className="cloud cloud-one"><Cloud /></div>
        <div className="cloud cloud-two"><Cloud /></div>
        <div className="firefly firefly-one" /><div className="firefly firefly-two" /><div className="firefly firefly-three" />
        <div className="bird bird-one">⌁</div><div className="bird bird-two">⌁</div>
      </div>

      <div className="app-content">
        <header className="topbar">
          <a className="brand" href="#" aria-label="Kisan Awaaz home">
            <span className="brand-icon"><Wheat size={20} /></span>
            <span><strong>Kisan Awaaz</strong><small>आपकी मंडी, आपकी आवाज़</small></span>
          </a>
          <span className="live-pill"><span /> {language === "hi" ? "आज की मंडी" : "Mandi today"}</span>
        </header>

        <section className="language-section" aria-label="Choose language">
          <div className="section-eyebrow"><Languages size={14} /> {language === "hi" ? "अपनी भाषा चुनें" : "Choose your language"}</div>
          <div className="language-list">
            {languageKeys.map((key) => (
              <button
                type="button"
                key={key}
                className={`language-chip${language === key ? " selected" : ""}`}
                onClick={() => setLanguage(key)}
                aria-pressed={language === key}
              >
                {languages[key].native}
              </button>
            ))}
          </div>
        </section>

        <section className="location-section" aria-label={t.locationLabel}>
          <button
            type="button"
            className="location-button"
            onClick={() => void requestLocation()}
            disabled={locationStatus === "loading"}
            aria-busy={locationStatus === "loading"}
          >
            <MapPin size={16} />
            {locationStatus === "loading" ? t.locationLoading : t.useLocation}
          </button>
          <p className="location-privacy">
            {t.locationPrivacy}{" "}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>
          </p>
          {locationMessage && <p className="location-message" role="status">{locationMessage}</p>}
        </section>

        <motion.section
          className="greeting"
          key={language}
          initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: prefersReducedMotion ? 0 : 0.7 }}
        >
          <p>{greeting}</p>
        </motion.section>

        <section className="hero-folder">
          <FrostedFolderLookbook
            title="Kisan Awaaz"
            subtitle="Voice mandi assistant"
            line={`${selectedMarket.name} · Uttar Pradesh`}
            footer={language === "hi" ? "आज का भाव" : "Today's prices"}
            wordmark="Awaaz"
            tint="#9ccc65"
            paper="#fbf6e6"
            background="transparent"
            height="70svh"
            openLabel={t.open}
            closeLabel={t.close}
            sheets={folderSheets}
            open={folderOpen}
            onOpenChange={setFolderOpen}
          />
          <span className="folder-caption"><Leaf size={13} /> {language === "hi" ? "आज का ताज़ा मंडी भाव" : "Fresh mandi prices, every day"}</span>
        </section>

        <section className="voice-panel" aria-label={t.ask}>
          <div className={`mic-wrap ${status}`}>
            {status === "listening" && <div className="sound-bars" aria-hidden="true"><i /><i /><i /><i /><i /></div>}
            <button type="button" className="mic-button" onClick={startListening} aria-label={status === "listening" ? t.tryAgain : t.ask}>
              {status === "processing" ? <span className="seed-loader"><Leaf size={27} /></span> : status === "listening" ? <span className="mic-active"><Mic size={27} /></span> : <Mic size={27} />}
            </button>
          </div>
          <p className="voice-prompt">{status === "listening" ? t.listening : status === "processing" ? t.processing : t.ask}</p>
          {status === "listening" && <p className="voice-hint">{language === "hi" ? "फसल या मंडी का नाम बोलें" : "Say a crop or mandi name"}</p>}
          {liveText && <p className="live-transcript">“{liveText}”</p>}
          <form className="question-form" onSubmit={submitQuestion}>
            <input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder={t.placeholder} aria-label={t.placeholder} />
            <button type="submit" disabled={!question.trim() || status === "processing"} aria-label={t.ask}><Send size={17} /></button>
          </form>
          {error && <p className="error-message" role="alert">{error}</p>}
        </section>

        <AnimatePresence>
          {result && amount !== undefined && amount !== null && (
            <motion.section
              className="price-card"
              initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 35, scale: prefersReducedMotion ? 1 : 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ type: "spring", stiffness: 150, damping: 18 }}
              key={`${result.crop.id}-${result.intent}-${result.market.id}`}
            >
              <div className="price-card-top">
                <div className="crop-title">
                  <motion.span className="crop-emoji" initial={{ scale: 0.6, rotate: -10 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 240, damping: 10 }}>
                    {result.crop.emoji}
                  </motion.span>
                  <span><small>{visiblePrice?.market} · {t.market}</small><strong>{t.crops[result.crop.id as keyof typeof t.crops]}</strong></span>
                </div>
                <span className="today-tag">{result.intent === "yesterday" ? t.yesterday : result.intent === "best" ? t.best : t.today}</span>
              </div>
              <div className="price-number-row">
                <strong className="price-number" key={amount}>
                  ₹<PriceCounter value={amount} />
                </strong>
                <span className="price-unit">{t.perQuintal}</span>
              </div>
              {sourceNotice && <p className={`source-notice${visiblePrice?.isStale ? " stale" : ""}`}>{sourceNotice}</p>}
              {result.intent !== "yesterday" && priceChange !== null && (
                <div className={`change-pill ${priceChange >= 0 ? "up" : "down"}`}>
                  <motion.span
                    animate={prefersReducedMotion ? undefined : { y: priceChange >= 0 ? [0, -3, 0] : [0, 3, 0] }}
                    transition={prefersReducedMotion ? undefined : { duration: 1.1, repeat: Infinity }}
                  >
                    {priceChange >= 0 ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
                  </motion.span>
                  ₹{formatPrice(Math.abs(priceChange))} {t.change}
                </div>
              )}
              <div className="trend-row">
                <div><small>{t.trend}</small><strong>{t.crops[result.crop.id as keyof typeof t.crops]} · ₹{formatPrice(result.price.today)}</strong></div>
                <MiniTrend values={result.price.trend} />
              </div>
              <div className="best-market-row">
                <span className="best-market-icon">✦</span>
                <span><small>{t.best}</small><strong>{result.bestMarket.market} · ₹{formatPrice(result.bestMarket.today)} / qtl</strong></span>
                <button type="button" className="speak-answer" onClick={() => speakWithMetadata(t.todayReply(t.crops[result.crop.id as keyof typeof t.crops], result.price.market, formatPrice(result.price.today)), result.price)} aria-label={t.speak}><Volume2 size={17} /></button>
              </div>
              <div className="card-actions">
                <button type="button" className="alert-toggle" onClick={() => { setAlertOpen((value) => !value); setAlertMessage("") }}>
                  <Bell size={15} /> {t.alert}
                </button>
                <button type="button" className="refresh-button" onClick={() => void askQuestion(result.crop.name)}><RefreshCw size={14} /> {language === "hi" ? "ताज़ा करें" : "Refresh"}</button>
              </div>
              {alertOpen && (
                <form className="alert-form" onSubmit={(event) => void saveAlert(event)}>
                  <span>₹</span>
                  <input value={alertDraft} onChange={(event) => setAlertDraft(event.target.value)} inputMode="numeric" type="number" min="1" placeholder={language === "hi" ? "लक्ष्य भाव" : "Target price"} aria-label={language === "hi" ? "लक्ष्य भाव" : "Target price"} required />
                  <button type="submit">{language === "hi" ? "लगाएँ" : "Set alert"}</button>
                  <button type="button" className="close-alert" onClick={() => setAlertOpen(false)} aria-label="Close"><X size={15} /></button>
                </form>
              )}
              {alertMessage && <p className="alert-success"><Bell size={13} /> {alertMessage}</p>}
            </motion.section>
          )}
        </AnimatePresence>

        {alerts.length > 0 && (
          <section className="alerts-section">
            <div className="alerts-heading"><Bell size={14} /> {t.alert} <span>{alerts.length}</span></div>
            <div className="alert-chips">
              {alerts.slice(0, 4).map((alert) => <span className="alert-chip" key={alert.id}>{t.crops[alert.cropId as keyof typeof t.crops] ?? alert.crop} · ₹{formatPrice(alert.threshold)}</span>)}
            </div>
          </section>
        )}

        <footer className="app-footer">
          <span>🌱</span> {language === "hi" ? "सही भाव, बेहतर फैसला" : "Know your price. Grow with confidence."}
        </footer>
      </div>
    </main>
  )
}

export default App
