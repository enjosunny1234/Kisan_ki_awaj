import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, useTransform } from "framer-motion"
import { ArrowDown, ArrowUp, Bell, Cloud, Languages, Leaf, MapPin, Mic, RefreshCw, Send, Trash2, Volume2, Wheat, X } from "lucide-react"
import { FrostedFolderLookbook, type FolderSheet } from "@/components/ui/frosted-folder-lookbook"
import GlyphSwell from "@/components/ui/glyph-swell"
import InteractiveFarmBackground from "@/components/ui/interactive-farm-background"
import { geolocationErrorKind } from "@/lib/geolocation"
import { languages, type LanguageKey } from "@/lib/languages"
import "./App.css"

type Price = {
  cropId: string
  crop: string
  commodity?: string
  emoji: string
  marketId: string
  market: string
  today: number
  yesterday: number | null
  yesterdayDate: string | null
  yesterdayIsStale: boolean | null
  change: number | null
  changePercent?: number | null
  trend: number[]
  history?: Array<{ date: string; arrival_date: string; modal_price: number; source: string }>
  date: string | null
  source: string
  isStale: boolean
  min_price: number | null
  max_price: number | null
  modal_price: number
  arrival_date: string | null
  unit?: string
  distanceKm?: number | null
  bestMarket?: string
  bestModalPrice?: number
  marketCount?: number
  fallbackScope?: "market" | "market-stale" | "district" | "state" | "aggregate"
}

type QueryReply = {
  intent: string
  threshold: number | null
  scopeLabel?: string
  localQuery?: boolean
  price?: Price
  prices?: Price[]
  bestMarket?: Price | null
  crop?: { id: string; name: string; emoji: string }
  market?: { id: string; name: string; state?: string; district?: string }
  requestedMarket?: { id: string; name: string }
  state?: string
  direction?: "above" | "below"
  alerts?: PriceAlert[]
  ranking?: { rows: Price[]; top: Price[]; bottom: Price[] }
}
type ApiError = {
  error: string
  code?: string
  market?: { id: string; name: string }
  alternative?: {
    id: string
    name: string
    price: number
    date: string
    source: string
    distanceKm: number
  } | null
  choices?: Array<{ id?: string; name?: string; district?: string; state?: string }>
}

type PriceAlert = {
  id: number
  crop_id: string
  crop: string
  market_key: string
  mandi: string
  target_price: number
  direction: "above" | "below"
  status: "active" | "triggered" | "deleted"
  created_at: string
  triggered_at: string | null
  modal_price?: number | null
  date?: string | null
  arrival_date?: string | null
  source?: string | null
  isStale?: boolean
  triggered_price?: number | null
  triggered_date?: string | null
  triggered_arrival_date?: string | null
  triggered_source?: string | null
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
type MandiLocation = {
  marketId: string
  mandi: string
  state: string
  district: string
  latitude: number | null
  longitude: number | null
  date: string | null
  arrival_date: string | null
  source: string | null
  hasRecentPrice: boolean
  priceStatus?: "recent" | "no-price-today"
  isStale: boolean
}
type NearbyMandi = MandiLocation & {
  market: string
  distanceKm: number
  modal_price: number | null
}
type SelectedLocation = {
  state: string
  district: string
  mandi: string
}

declare global {
  interface Window {
    SpeechRecognition?: new () => Recognition
    webkitSpeechRecognition?: new () => Recognition
  }
}

const languageKeys = Object.keys(languages) as LanguageKey[]
type FeatureText = {
  confirm: (crop: string, price: string, direction: "above" | "below") => string
  yes: string
  no: string
  directionAbove: string
  directionBelow: string
  noAlerts: string
  locationSecure: string
  locationTimeout: string
  locationPermissionDenied: string
  locationPositionUnavailable: string
  locationUnavailable: string
  locationPrompt: string
  locationPrivacy: string
  retry: string
  directoryLoadError: string
  noPriceToday: string
  showNearbyPrice: string
  locationAnswer: (market: string) => string
  nearestSelected: (market: string, distance: string) => string
  nearestFallback: (nearest: string, nearestDistance: string, selected: string, selectedDistance: string) => string
  selectState: string
  selectDistrict: string
  selectMarket: string
  changeMarket: string
  currentMarket: string
  triggered: (crop: string, market: string, price: string) => string
  noNearby: string
}
const featureCopy: Partial<Record<LanguageKey, FeatureText>> = {
  hi: {
    confirm: (crop: string, price: string, direction: "above" | "below") => `${crop} का अलर्ट ${price} रुपये ${direction === "above" ? "या उससे ऊपर" : "से नीचे"} पर लगाऊँ? हाँ या ना।`,
    yes: "हाँ, अलर्ट लगाएँ", no: "नहीं", directionAbove: "से ऊपर", directionBelow: "से नीचे",
    noAlerts: "कोई सक्रिय अलर्ट नहीं है।", locationSecure: "लोकेशन के लिए HTTPS या localhost खोलें।",
    locationTimeout: "लोकेशन मिलने में समय लगा। GPS जाँचकर फिर कोशिश करें।",
    locationPermissionDenied: "लोकेशन की अनुमति नहीं मिली। ब्राउज़र की साइट सेटिंग में Location को Allow करें, फिर प्रयास करें।",
    locationPositionUnavailable: "डिवाइस की लोकेशन नहीं मिल सकी। GPS और लोकेशन सेवाएँ चालू करके फिर प्रयास करें।",
    locationUnavailable: "आज का सहेजा हुआ भाव उपलब्ध नहीं है।",
    locationPrompt: "राज्य, ज़िला और मंडी चुनें या अपनी लोकेशन इस्तेमाल करें।",
    locationPrivacy: "लोकेशन केवल इस डिवाइस पर रहती है और पास के सहेजे भाव खोजने में काम आती है।",
    retry: "फिर प्रयास करें", directoryLoadError: "मंडी की सूची अभी लोड नहीं हुई। फिर कोशिश करें।",
    noPriceToday: "आज का भाव उपलब्ध नहीं",
    showNearbyPrice: "पास की मंडी का भाव दिखाएँ",
    locationAnswer: (market) => `आपकी नज़दीकी मंडी ${market} है। वहाँ`,
    nearestSelected: (market, distance) => `${market} मंडी ${distance} किमी दूर है; उसका सहेजा भाव दिखा रहे हैं।`,
    nearestFallback: (nearest, nearestDistance, selected, selectedDistance) => `सबसे पास ${nearest} मंडी ${nearestDistance} किमी दूर है, पर आज भाव नहीं है। ${selected} मंडी (${selectedDistance} किमी) का भाव दिखा रहे हैं।`,
    selectState: "राज्य चुनें", selectDistrict: "ज़िला चुनें", selectMarket: "मंडी चुनें",
    changeMarket: "मंडी बदलें", currentMarket: "आपकी मंडी",
    triggered: (crop: string, market: string, price: string) => `${market} में ${crop} का भाव ${price} रुपये हो गया है।`,
    noNearby: "पास की मंडियों के ताज़ा सहेजे भाव नहीं मिले।",
  },
  en: {
    confirm: (crop: string, price: string, direction: "above" | "below") => `Set an alert for ${crop} at ${price} rupees ${direction === "above" ? "or above" : "or below"}? Yes or no.`,
    yes: "Yes, set alert", no: "No", directionAbove: "or above", directionBelow: "or below",
    noAlerts: "There are no active alerts.", locationSecure: "Location needs HTTPS or localhost.",
    locationTimeout: "Location timed out. Check GPS and try again.",
    locationPermissionDenied: "Location permission was denied. Allow Location in your browser's site settings, then retry.",
    locationPositionUnavailable: "Your device could not determine a position. Turn on GPS/location services and retry.",
    locationUnavailable: "No saved price is available today.",
    locationPrompt: "Choose a state, district and mandi, or use your location.",
    locationPrivacy: "Your location stays on this device and is used to find nearby saved prices.",
    retry: "Try again", directoryLoadError: "The mandi list could not be loaded. Please retry.",
    noPriceToday: "No price today",
    showNearbyPrice: "Show nearby mandi price",
    locationAnswer: (market) => `Your nearby mandi is ${market}. There,`,
    nearestSelected: (market, distance) => `${market} mandi is ${distance} km away; showing its saved price.`,
    nearestFallback: (nearest, nearestDistance, selected, selectedDistance) => `Nearest mandi ${nearest} is ${nearestDistance} km away but has no price today. Showing ${selected} at ${selectedDistance} km.`,
    selectState: "Select state", selectDistrict: "Select district", selectMarket: "Select mandi",
    changeMarket: "Change mandi", currentMarket: "Your mandi",
    triggered: (crop: string, market: string, price: string) => `${crop} in ${market} has reached ${price} rupees.`,
    noNearby: "No recent saved prices were found for nearby mandis.",
  },
  pa: {
    confirm: (crop, price, direction) => `${crop} ਲਈ ${price} ਰੁਪਏ ${direction === "above" ? "ਜਾਂ ਵੱਧ" : "ਜਾਂ ਘੱਟ"} ਦਾ ਅਲਰਟ ਲਗਾਵਾਂ? ਹਾਂ ਜਾਂ ਨਾ।`,
    yes: "ਹਾਂ, ਅਲਰਟ ਲਗਾਓ", no: "ਨਹੀਂ", directionAbove: "ਜਾਂ ਵੱਧ", directionBelow: "ਜਾਂ ਘੱਟ",
    noAlerts: "ਕੋਈ ਸਰਗਰਮ ਅਲਰਟ ਨਹੀਂ ਹੈ।", locationSecure: "ਥਾਂ ਲਈ HTTPS ਜਾਂ localhost ਖੋਲ੍ਹੋ।",
    locationTimeout: "ਥਾਂ ਲੱਭਣ ਦਾ ਸਮਾਂ ਮੁੱਕ ਗਿਆ। GPS ਜਾਂਚ ਕੇ ਮੁੜ ਕੋਸ਼ਿਸ਼ ਕਰੋ।",
    locationPermissionDenied: "ਥਾਂ ਦੀ ਇਜਾਜ਼ਤ ਨਹੀਂ ਮਿਲੀ। ਬ੍ਰਾਊਜ਼ਰ ਦੀਆਂ ਸਾਈਟ ਸੈਟਿੰਗਾਂ ਵਿੱਚ Location ਦੀ ਇਜਾਜ਼ਤ ਦਿਓ।",
    locationPositionUnavailable: "ਡਿਵਾਈਸ ਦੀ ਥਾਂ ਨਹੀਂ ਮਿਲੀ। GPS ਚਾਲੂ ਕਰਕੇ ਮੁੜ ਕੋਸ਼ਿਸ਼ ਕਰੋ।",
    locationUnavailable: "ਅੱਜ ਲਈ ਕੋਈ ਸਾਂਭਿਆ ਭਾਅ ਨਹੀਂ ਹੈ।", locationPrompt: "ਰਾਜ, ਜ਼ਿਲ੍ਹਾ ਅਤੇ ਮੰਡੀ ਚੁਣੋ ਜਾਂ ਆਪਣੀ ਥਾਂ ਵਰਤੋ।",
    retry: "ਮੁੜ ਕੋਸ਼ਿਸ਼ ਕਰੋ", directoryLoadError: "ਮੰਡੀ ਸੂਚੀ ਨਹੀਂ ਖੁੱਲ੍ਹੀ। ਮੁੜ ਕੋਸ਼ਿਸ਼ ਕਰੋ।",
    noPriceToday: "ਅੱਜ ਦਾ ਭਾਅ ਨਹੀਂ", showNearbyPrice: "ਨੇੜਲੀ ਮੰਡੀ ਦਾ ਭਾਅ ਦਿਖਾਓ",
    locationAnswer: (market) => `ਤੁਹਾਡੀ ਨੇੜਲੀ ਮੰਡੀ ${market} ਹੈ। ਉੱਥੇ`,
    nearestSelected: (market, distance) => `${market} ਮੰਡੀ ${distance} ਕਿਮੀ ਦੂਰ ਹੈ; ਇਸਦਾ ਸਾਂਭਿਆ ਭਾਅ ਦਿਖਾ ਰਹੇ ਹਾਂ।`,
    nearestFallback: (nearest, distance, selected, selectedDistance) => `ਸਭ ਤੋਂ ਨੇੜਲੀ ${nearest} ਮੰਡੀ ${distance} ਕਿਮੀ ਦੂਰ ਹੈ ਪਰ ਅੱਜ ਭਾਅ ਨਹੀਂ। ${selected} ਮੰਡੀ (${selectedDistance} ਕਿਮੀ) ਦਾ ਭਾਅ ਦਿਖਾ ਰਹੇ ਹਾਂ।`,
    locationPrivacy: "ਤੁਹਾਡੀ ਥਾਂ ਇਸ ਡਿਵਾਈਸ 'ਤੇ ਰਹਿੰਦੀ ਹੈ ਅਤੇ ਨੇੜਲੇ ਸਾਂਭੇ ਭਾਅ ਲੱਭਣ ਲਈ ਵਰਤੀ ਜਾਂਦੀ ਹੈ।",
    selectState: "ਰਾਜ ਚੁਣੋ", selectDistrict: "ਜ਼ਿਲ੍ਹਾ ਚੁਣੋ", selectMarket: "ਮੰਡੀ ਚੁਣੋ",
    changeMarket: "ਮੰਡੀ ਬਦਲੋ", currentMarket: "ਤੁਹਾਡੀ ਮੰਡੀ",
    triggered: (crop, market, price) => `${market} ਵਿੱਚ ${crop} ਦਾ ਭਾਅ ${price} ਰੁਪਏ ਹੋ ਗਿਆ ਹੈ।`,
    noNearby: "ਨੇੜਲੀਆਂ ਮੰਡੀਆਂ ਦੇ ਨਵੇਂ ਸਾਂਭੇ ਭਾਅ ਨਹੀਂ ਮਿਲੇ।",
  },
  mr: {
    confirm: (crop, price, direction) => `${crop} साठी ${price} रुपयांचा ${direction === "above" ? "किंवा जास्त" : "किंवा कमी"} अलर्ट लावू? हो किंवा नाही.`,
    yes: "हो, अलर्ट लावा", no: "नाही", directionAbove: "किंवा जास्त", directionBelow: "किंवा कमी",
    noAlerts: "कोणताही सक्रिय अलर्ट नाही.", locationSecure: "स्थानासाठी HTTPS किंवा localhost उघडा.",
    locationTimeout: "स्थान शोधण्याची वेळ संपली. GPS तपासून पुन्हा प्रयत्न करा.",
    locationPermissionDenied: "स्थानाची परवानगी मिळाली नाही. ब्राउझरच्या साइट सेटिंग्जमध्ये Location ला परवानगी द्या.",
    locationPositionUnavailable: "डिव्हाइसचे स्थान मिळाले नाही. GPS सुरू करून पुन्हा प्रयत्न करा.",
    locationUnavailable: "आजचा जतन केलेला भाव उपलब्ध नाही.", locationPrompt: "राज्य, जिल्हा आणि बाजार निवडा किंवा स्थान वापरा.",
    retry: "पुन्हा प्रयत्न करा", directoryLoadError: "बाजार यादी लोड झाली नाही. पुन्हा प्रयत्न करा.",
    noPriceToday: "आजचा भाव नाही", showNearbyPrice: "जवळच्या बाजाराचा भाव दाखवा",
    locationAnswer: (market) => `तुमचा जवळचा बाजार ${market} आहे. तेथे`,
    nearestSelected: (market, distance) => `${market} बाजार ${distance} किमी दूर आहे; त्याचा जतन केलेला भाव दाखवत आहे.`,
    nearestFallback: (nearest, distance, selected, selectedDistance) => `जवळचा ${nearest} बाजार ${distance} किमी दूर आहे, पण आज भाव नाही. ${selected} बाजाराचा (${selectedDistance} किमी) भाव दाखवत आहे.`,
    locationPrivacy: "तुमचे स्थान या डिव्हाइसवरच राहते आणि जवळचे जतन केलेले भाव शोधण्यासाठी वापरले जाते.",
    selectState: "राज्य निवडा", selectDistrict: "जिल्हा निवडा", selectMarket: "बाजार निवडा",
    changeMarket: "बाजार बदला", currentMarket: "तुमचा बाजार",
    triggered: (crop, market, price) => `${market} येथे ${crop} चा भाव ${price} रुपये झाला आहे.`,
    noNearby: "जवळच्या बाजारांचे अलीकडील जतन केलेले भाव सापडले नाहीत.",
  },
  bn: {
    confirm: (crop, price, direction) => `${crop}-এর জন্য ${price} টাকায় ${direction === "above" ? "বা তার বেশি" : "বা তার কম"} সতর্কতা সেট করব? হ্যাঁ বা না।`,
    yes: "হ্যাঁ, সতর্কতা সেট করুন", no: "না", directionAbove: "বা তার বেশি", directionBelow: "বা তার কম",
    noAlerts: "কোনও সক্রিয় সতর্কতা নেই।", locationSecure: "অবস্থানের জন্য HTTPS বা localhost খুলুন।",
    locationTimeout: "অবস্থান খুঁজতে সময় শেষ হয়েছে। GPS পরীক্ষা করে আবার চেষ্টা করুন।",
    locationPermissionDenied: "অবস্থানের অনুমতি মেলেনি। ব্রাউজারের সাইট সেটিংসে Location অনুমতি দিন।",
    locationPositionUnavailable: "ডিভাইসের অবস্থান পাওয়া যায়নি। GPS চালু করে আবার চেষ্টা করুন।",
    locationUnavailable: "আজকের সংরক্ষিত দাম নেই।", locationPrompt: "রাজ্য, জেলা ও মাণ্ডি বাছুন অথবা অবস্থান ব্যবহার করুন।",
    retry: "আবার চেষ্টা করুন", directoryLoadError: "মাণ্ডির তালিকা লোড হয়নি। আবার চেষ্টা করুন।",
    noPriceToday: "আজ দাম নেই", showNearbyPrice: "কাছের মাণ্ডির দাম দেখান",
    locationAnswer: (market) => `আপনার কাছের মাণ্ডি ${market}। সেখানে`,
    nearestSelected: (market, distance) => `${market} মাণ্ডি ${distance} কিমি দূরে; তার সংরক্ষিত দাম দেখাচ্ছি।`,
    nearestFallback: (nearest, distance, selected, selectedDistance) => `কাছের ${nearest} মাণ্ডি ${distance} কিমি দূরে, কিন্তু আজ দাম নেই। ${selected} মাণ্ডির (${selectedDistance} কিমি) দাম দেখাচ্ছি।`,
    locationPrivacy: "আপনার অবস্থান এই ডিভাইসেই থাকে এবং কাছের সংরক্ষিত দাম খুঁজতে ব্যবহৃত হয়।",
    selectState: "রাজ্য বাছুন", selectDistrict: "জেলা বাছুন", selectMarket: "মাণ্ডি বাছুন",
    changeMarket: "মাণ্ডি বদলান", currentMarket: "আপনার মাণ্ডি",
    triggered: (crop, market, price) => `${market}-এ ${crop}-এর দাম ${price} টাকা হয়েছে।`,
    noNearby: "কাছের মাণ্ডির সাম্প্রতিক সংরক্ষিত দাম পাওয়া যায়নি।",
  },
  ta: {
    confirm: (crop, price, direction) => `${crop}-க்கு ${price} ரூபாயில் ${direction === "above" ? "அல்லது அதிகமாக" : "அல்லது குறைவாக"} எச்சரிக்கை அமைக்கவா? ஆம் அல்லது இல்லை.`,
    yes: "ஆம், எச்சரிக்கை அமை", no: "இல்லை", directionAbove: "அல்லது அதிகம்", directionBelow: "அல்லது குறைவு",
    noAlerts: "செயலில் உள்ள எச்சரிக்கைகள் இல்லை.", locationSecure: "இருப்பிடத்திற்கு HTTPS அல்லது localhost தேவை.",
    locationTimeout: "இருப்பிட நேரம் முடிந்தது. GPS-ஐ சரிபார்த்து மீண்டும் முயற்சிக்கவும்.",
    locationPermissionDenied: "இருப்பிட அனுமதி மறுக்கப்பட்டது. உலாவி தள அமைப்புகளில் இருப்பிட அனுமதியை வழங்கவும்.",
    locationPositionUnavailable: "சாதனத்தின் இருப்பிடத்தைக் கண்டறிய முடியவில்லை. GPS-ஐ இயக்கி மீண்டும் முயற்சிக்கவும்.",
    locationUnavailable: "இன்றைய சேமித்த விலை இல்லை.", locationPrompt: "மாநிலம், மாவட்டம், மண்டியைத் தேர்ந்தெடுக்கவும் அல்லது இருப்பிடத்தைப் பயன்படுத்தவும்.",
    retry: "மீண்டும் முயற்சி", directoryLoadError: "மண்டி பட்டியலை ஏற்ற முடியவில்லை. மீண்டும் முயற்சிக்கவும்.",
    noPriceToday: "இன்று விலை இல்லை", showNearbyPrice: "அருகிலுள்ள மண்டி விலையைக் காட்டு",
    locationAnswer: (market) => `உங்கள் அருகிலுள்ள மண்டி ${market}. அங்கே`,
    nearestSelected: (market, distance) => `${market} மண்டி ${distance} கிமீ தொலைவில் உள்ளது; அதன் சேமித்த விலையைக் காட்டுகிறோம்.`,
    nearestFallback: (nearest, distance, selected, selectedDistance) => `அருகிலுள்ள ${nearest} மண்டி ${distance} கிமீ தொலைவில் உள்ளது; இன்று விலை இல்லை. ${selected} மண்டியின் (${selectedDistance} கிமீ) விலையைக் காட்டுகிறோம்.`,
    locationPrivacy: "உங்கள் இருப்பிடம் இந்த சாதனத்தில் மட்டுமே இருக்கும்; அருகிலுள்ள சேமித்த விலைகளைத் தேடப் பயன்படும்.",
    selectState: "மாநிலத்தைத் தேர்ந்தெடு", selectDistrict: "மாவட்டத்தைத் தேர்ந்தெடு", selectMarket: "மண்டியைத் தேர்ந்தெடு",
    changeMarket: "மண்டியை மாற்று", currentMarket: "உங்கள் மண்டி",
    triggered: (crop, market, price) => `${market}-இல் ${crop} விலை ${price} ரூபாயை எட்டியுள்ளது.`,
    noNearby: "அருகிலுள்ள மண்டிகளின் சமீபத்திய சேமித்த விலைகள் இல்லை.",
  },
  te: {
    confirm: (crop, price, direction) => `${crop}కు ${price} రూపాయల వద్ద ${direction === "above" ? "లేదా ఎక్కువ" : "లేదా తక్కువ"} అలర్ట్ పెట్టనా? అవునా లేదా.`,
    yes: "అవును, అలర్ట్ పెట్టండి", no: "వద్దు", directionAbove: "లేదా ఎక్కువ", directionBelow: "లేదా తక్కువ",
    noAlerts: "క్రియాశీల అలర్ట్‌లు లేవు.", locationSecure: "స్థానం కోసం HTTPS లేదా localhost అవసరం.",
    locationTimeout: "స్థానం కనుగొనే సమయం ముగిసింది. GPS తనిఖీ చేసి మళ్లీ ప్రయత్నించండి.",
    locationPermissionDenied: "స్థాన అనుమతి నిరాకరించబడింది. బ్రౌజర్ సైట్ సెట్టింగ్‌లలో Location అనుమతించండి.",
    locationPositionUnavailable: "పరికరం స్థానం కనుగొనలేకపోయింది. GPS ఆన్ చేసి మళ్లీ ప్రయత్నించండి.",
    locationUnavailable: "ఈరోజు సేవ్ చేసిన ధర లేదు.", locationPrompt: "రాష్ట్రం, జిల్లా, మండిని ఎంచుకోండి లేదా మీ స్థానాన్ని ఉపయోగించండి.",
    retry: "మళ్లీ ప్రయత్నించండి", directoryLoadError: "మండి జాబితా లోడ్ కాలేదు. మళ్లీ ప్రయత్నించండి.",
    noPriceToday: "ఈరోజు ధర లేదు", showNearbyPrice: "దగ్గరి మండి ధర చూపించండి",
    locationAnswer: (market) => `మీ దగ్గరి మండి ${market}. అక్కడ`,
    nearestSelected: (market, distance) => `${market} మండి ${distance} కి.మీ దూరంలో ఉంది; దాని సేవ్ చేసిన ధరను చూపిస్తున్నాం.`,
    nearestFallback: (nearest, distance, selected, selectedDistance) => `దగ్గరలోని ${nearest} మండి ${distance} కి.మీ దూరంలో ఉంది, కానీ ఈరోజు ధర లేదు. ${selected} మండి (${selectedDistance} కి.మీ) ధర చూపిస్తున్నాం.`,
    locationPrivacy: "మీ స్థానం ఈ పరికరంలోనే ఉంటుంది; దగ్గరలోని సేవ్ చేసిన ధరలను కనుగొనడానికి ఉపయోగిస్తాం.",
    selectState: "రాష్ట్రాన్ని ఎంచుకోండి", selectDistrict: "జిల్లాను ఎంచుకోండి", selectMarket: "మండిని ఎంచుకోండి",
    changeMarket: "మండిని మార్చండి", currentMarket: "మీ మండి",
    triggered: (crop, market, price) => `${market}లో ${crop} ధర ${price} రూపాయలకు చేరింది.`,
    noNearby: "దగ్గరలోని మండీలకు ఇటీవలి సేవ్ చేసిన ధరలు లేవు.",
  },
}

function feature(language: LanguageKey) {
  return featureCopy[language] ?? featureCopy.en!
}
const cropImages: Record<string, string> = {
  wheat: "https://images.unsplash.com/photo-1500382017468-9049fed747ef?auto=format&fit=crop&w=480&q=85",
  mustard: "https://images.unsplash.com/photo-1499529112087-3cb3b73cec95?auto=format&fit=crop&w=480&q=85",
  potato: "https://images.unsplash.com/photo-1518977676601-b53f82aba655?auto=format&fit=crop&w=480&q=85",
  onion: "https://images.unsplash.com/photo-1518843875459-f738682238a6?auto=format&fit=crop&w=480&q=85",
}
const glyphSwellColors: [string, string, string] = [
  "transparent",
  "rgba(190, 225, 148, 0.62)",
  "rgba(240, 248, 204, 0.92)",
]
const appHour = new Date().getHours()

function greetingFor(language: LanguageKey) {
  const greeting = languages[language]
  return appHour < 12 ? greeting.morning : appHour < 17 ? greeting.afternoon : greeting.evening
}

function formatPrice(value: number) {
  return new Intl.NumberFormat("en-IN").format(value)
}

function readSavedLocation(): SelectedLocation {
  try {
    const saved = localStorage.getItem("kisan-selected-location")
    if (saved) {
      const parsed = JSON.parse(saved) as Partial<SelectedLocation>
      return {
        state: typeof parsed.state === "string" ? parsed.state : "",
        district: typeof parsed.district === "string" ? parsed.district : "",
        mandi: typeof parsed.mandi === "string" ? parsed.mandi : "",
      }
    }
  } catch {
    localStorage.removeItem("kisan-selected-location")
  }
  return { state: "", district: "", mandi: localStorage.getItem("kisan-mandi") ?? "" }
}

function cropPromptFor(language: LanguageKey, market: string) {
  return language === "hi"
    ? `${market} मंडी में किस फसल का भाव चाहिए? फसल का नाम बोलें।`
    : `Which crop's price do you want in ${market} mandi? Say the crop name.`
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
  const [selectedLocation, setSelectedLocation] = useState<SelectedLocation>(readSavedLocation)
  const [autoSpeech, setAutoSpeech] = useState(false)
  const [locations, setLocations] = useState<MandiLocation[]>([])
  const [locationListLoading, setLocationListLoading] = useState(true)
  const [locationListError, setLocationListError] = useState("")
  const [coordinates, setCoordinates] = useState<{ lat: number; lng: number } | null>(() => {
    try {
      const saved = localStorage.getItem("kisan-location")
      return saved ? JSON.parse(saved) as { lat: number; lng: number } : null
    } catch {
      return null
    }
  })
  const [nearestMandis, setNearestMandis] = useState<NearbyMandi[]>([])
  const [nearestPricedMandi, setNearestPricedMandi] = useState<NearbyMandi | null>(null)
  const [showNearbyHint, setShowNearbyHint] = useState(false)
  const [locationStatus, setLocationStatus] = useState<"idle" | "loading" | "done" | "error">("idle")
  const [locationMessage, setLocationMessage] = useState("")
  const [status, setStatus] = useState<"idle" | "listening" | "processing">("idle")
  const [liveText, setLiveText] = useState("")
  const [question, setQuestion] = useState("")
  const [result, setResult] = useState<QueryReply | null>(null)
  const [dailyPrices, setDailyPrices] = useState<Price[]>([])
  const [dailyPricesLoading, setDailyPricesLoading] = useState(false)
  const [dailyPricesError, setDailyPricesError] = useState("")
  const [alternativeMarketId, setAlternativeMarketId] = useState("")
  const [folderOpen, setFolderOpen] = useState(false)
  const [alerts, setAlerts] = useState<PriceAlert[]>([])
  const [error, setError] = useState("")
  const [alertOpen, setAlertOpen] = useState(false)
  const [alertDraft, setAlertDraft] = useState("")
  const [alertDirection, setAlertDirection] = useState<"above" | "below">("above")
  const [alertMessage, setAlertMessage] = useState("")
  const [pendingAlert, setPendingAlert] = useState<{ cropId: string; marketId: string; threshold: number; direction: "above" | "below" } | null>(null)
  const [triggeredAlerts, setTriggeredAlerts] = useState<PriceAlert[]>([])
  const recognitionRef = useRef<Recognition | null>(null)
  const transcriptRef = useRef("")
  const recognitionErrorRef = useRef<string | null>(null)
  const lastAnswerRef = useRef("")
  const priceRequestRef = useRef(0)
  const manualLocationRef = useRef(Boolean(selectedLocation.state || selectedLocation.district || selectedLocation.mandi))
  const prefersReducedMotion = useReducedMotion()
  const t = languages[language]
  const featureText = feature(language)
  const marketId = selectedLocation.mandi
  const stateFilter = selectedLocation.state
  const districtFilter = selectedLocation.district
  const selectedMarket = locations.find((market) => market.marketId === marketId) ?? null
  const scopeLabel = selectedMarket
    ? `${selectedMarket.mandi} mandi`
    : districtFilter
      ? `${districtFilter} district`
      : stateFilter
        ? `${stateFilter} (state-wide)`
        : featureText.locationPrompt
  const showingLabel = language === "hi" ? `दिखाया जा रहा है: ${scopeLabel}` : `Showing: ${scopeLabel}`
  const availableStates = [...new Set(locations.map((location) => location.state))]
  const districts = stateFilter
    ? [...new Set(locations.filter((location) => location.state === stateFilter).map((location) => location.district))]
    : []
  const availableMandis = locations.filter((location) =>
    stateFilter && districtFilter && location.state === stateFilter && location.district === districtFilter)
  const greeting = useMemo(() => greetingFor(language), [language])
  const dayPeriod = appHour < 12 ? "morning" : appHour < 17 ? "afternoon" : "evening"

  const speak = useCallback((text: string) => {
    lastAnswerRef.current = text
    if (!("speechSynthesis" in window)) return
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = languages[language].speech
    utterance.rate = 1
    utterance.pitch = 1
    window.speechSynthesis.speak(utterance)
  }, [language])

  const speakWithMetadata = useCallback((text: string, metadata: Pick<Price, "source" | "date" | "isStale">) => {
    const date = metadata.date ? formatSourceDate(metadata.date, language) : ""
    const notice = [
      metadata.source,
      date,
      metadata.isStale && date ? t.stale(date) : "",
    ].filter(Boolean).join(" · ")
    speak([text, notice].filter(Boolean).join(" "))
  }, [language, speak, t])

  const loadAlerts = useCallback(async () => {
    const response = await fetch("/api/alerts")
    if (!response.ok) throw new Error("Could not load your saved alerts.")
    setAlerts(await response.json() as PriceAlert[])
  }, [])
  const loadTriggeredAlerts = useCallback(async () => {
    const response = await fetch("/api/alerts?status=triggered")
    if (!response.ok) throw new Error("Could not load triggered alerts.")
    const triggered = await response.json() as PriceAlert[]
    const seen = new Set(JSON.parse(localStorage.getItem("kisan-seen-alerts") ?? "[]") as number[])
    const unseen = triggered.filter((alert) => !seen.has(alert.id))
    if (!unseen.length) return
    setTriggeredAlerts(unseen)
    const messages = unseen.map((alert) => {
      const crop = t.crops[alert.crop_id as keyof typeof t.crops] ?? alert.crop
      const currentPrice = alert.triggered_price ?? alert.modal_price ?? alert.target_price
      const date = alert.triggered_date ?? alert.date
      const source = alert.triggered_source ?? alert.source
      const metadata = date ? `${formatSourceDate(date, language)}${source ? `, ${source}` : ""}` : ""
      return [feature(language).triggered(crop, alert.mandi, formatPrice(currentPrice)), metadata].filter(Boolean).join(" ")
    })
    speak(messages.join(" "))
    if ("Notification" in window && Notification.permission === "granted") {
      for (const message of messages) new Notification("Kisan Awaaz", { body: message })
    }
    localStorage.setItem("kisan-seen-alerts", JSON.stringify([...seen, ...unseen.map((entry) => entry.id)]))
  }, [language, speak, t])
  const reportLoadError = useCallback((reason: unknown) => {
    void reason
    setError(language === "hi" ? "सहेजी जानकारी अभी लोड नहीं हुई। फिर कोशिश करें।" : "Saved information could not be loaded. Please retry.")
  }, [language])
  const loadLocations = useCallback(async () => {
    setLocationListLoading(true)
    setLocationListError("")
    try {
      const response = await fetch("/api/locations")
      if (!response.ok) throw new Error(feature(language).directoryLoadError)
      const directory = await response.json() as MandiLocation[]
      if (!directory.length) throw new Error(feature(language).directoryLoadError)
      setLocations(directory)
      const savedLocation = readSavedLocation()
      const savedMandi = directory.find((location) => location.marketId === savedLocation.mandi)
      if (savedMandi) {
        setSelectedLocation({
          state: savedMandi.state,
          district: savedMandi.district,
          mandi: savedMandi.marketId,
        })
      } else {
        const validState = directory.some((location) => location.state === savedLocation.state)
          ? savedLocation.state
          : ""
        const validDistrict = directory.some((location) => (
          location.state === validState && location.district === savedLocation.district
        )) ? savedLocation.district : ""
        setSelectedLocation({ state: validState, district: validDistrict, mandi: "" })
      }
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : feature(language).directoryLoadError
      setLocationListError(message)
      throw reason
    } finally {
      setLocationListLoading(false)
    }
  }, [language])
  const loadDailyPrices = useCallback(async () => {
    const requestId = ++priceRequestRef.current
    if (!marketId && !stateFilter) {
      setDailyPrices([])
      setDailyPricesError("")
      setDailyPricesLoading(false)
      return
    }
    setDailyPricesLoading(true)
    setDailyPricesError("")
    try {
      const params = new URLSearchParams()
      if (marketId) params.set("market", marketId)
      if (stateFilter) params.set("state", stateFilter)
      if (districtFilter) params.set("district", districtFilter)
      const response = await fetch(`/api/prices?${params}`)
      if (!response.ok) throw new Error("price-load")
      const prices = await response.json() as Price[]
      if (requestId === priceRequestRef.current) setDailyPrices(prices)
    } catch {
      if (requestId === priceRequestRef.current) {
        setDailyPricesError(language === "hi"
          ? "मंडी के भाव अभी लोड नहीं हुए। फिर कोशिश करें।"
          : "Mandi prices could not be loaded. Please try again.")
      }
    } finally {
      if (requestId === priceRequestRef.current) setDailyPricesLoading(false)
    }
  }, [districtFilter, language, marketId, stateFilter])

  useEffect(() => {
    if (locationListLoading) return
    localStorage.setItem("kisan-selected-location", JSON.stringify(selectedLocation))
    localStorage.removeItem("kisan-mandi")
  }, [locationListLoading, selectedLocation])

  useEffect(() => {
    const timeout = window.setTimeout(() => speak(greeting), 850)
    return () => {
      window.clearTimeout(timeout)
      window.speechSynthesis?.cancel()
    }
  }, [greeting, speak])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Hydrate alert chips from the API on mount.
    void Promise.all([loadAlerts(), loadTriggeredAlerts(), loadLocations()]).catch(reportLoadError)
  }, [loadAlerts, loadLocations, loadTriggeredAlerts, reportLoadError])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Reload prices when the selected mandi changes.
    void loadDailyPrices()
  }, [loadDailyPrices])

  const focusLocationSelectors = useCallback(() => {
    document.getElementById("state-select")?.focus()
  }, [])

  const getNearbyMandis = useCallback(async (point: { lat: number; lng: number }) => {
    const response = await fetch(`/api/nearby-mandis?lat=${point.lat}&lng=${point.lng}`)
    if (!response.ok) throw new Error(feature(language).noNearby)
    return await response.json() as {
      rows: NearbyMandi[]
      nearestWithPrice: NearbyMandi | null
    }
  }, [language])

  async function requestLocation() {
    setLocationStatus("loading")
    setLocationMessage("")
    const isLocalhost = ["localhost", "127.0.0.1", "::1"].includes(window.location.hostname)
    if (!window.isSecureContext && !isLocalhost) {
      setLocationStatus("error")
      setLocationMessage(featureText.locationSecure)
      focusLocationSelectors()
      return
    }
    if (!navigator.geolocation) {
      setLocationStatus("error")
      setLocationMessage(featureText.locationPositionUnavailable)
      focusLocationSelectors()
      return
    }

    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: false,
          maximumAge: 300_000,
          timeout: 10_000,
        })
      })
      const point = { lat: position.coords.latitude, lng: position.coords.longitude }
      setCoordinates(point)
      localStorage.setItem("kisan-location", JSON.stringify(point))
      const nearbyResponse = await getNearbyMandis(point)
      const nearby = nearbyResponse.rows
      const nearest = nearby[0]
      const selected = nearbyResponse.nearestWithPrice ?? nearest
      setNearestMandis(nearby)
      setNearestPricedMandi(nearbyResponse.nearestWithPrice)
      setShowNearbyHint(false)
      setResult(null)
      if (selected) {
        chooseMarket(selected.marketId)
        if (nearbyResponse.nearestWithPrice && nearest && !nearest.hasRecentPrice && nearest.marketId !== selected.marketId) {
          setLocationMessage(featureText.nearestFallback(
            nearest.market,
            nearest.distanceKm.toFixed(1),
            selected.market,
            selected.distanceKm.toFixed(1),
          ))
        } else if (selected.hasRecentPrice) {
          setLocationMessage(featureText.nearestSelected(selected.market, selected.distanceKm.toFixed(1)))
        } else {
          setLocationMessage(featureText.noNearby)
        }
      } else {
        setLocationMessage(featureText.noNearby)
      }
      setLocationStatus("done")
    } catch (reason) {
      setLocationStatus("error")
      if (typeof reason === "object" && reason !== null && "code" in reason) {
        const kind = geolocationErrorKind((reason as GeolocationPositionError).code)
        const message = {
          "permission-denied": featureText.locationPermissionDenied,
          timeout: featureText.locationTimeout,
          "position-unavailable": featureText.locationPositionUnavailable,
          unknown: featureText.locationPositionUnavailable,
        }[kind]
        setLocationMessage(message)
      } else {
        setLocationMessage(featureText.noNearby)
      }
      focusLocationSelectors()
    }
  }

  const chooseMarket = useCallback((nextMarketId: string) => {
    const location = locations.find((entry) => entry.marketId === nextMarketId)
    if (!location) return
    manualLocationRef.current = true
    setSelectedLocation({
      state: location.state,
      district: location.district,
      mandi: location.marketId,
    })
    setShowNearbyHint(false)
    setResult(null)
  }, [locations])

  useEffect(() => {
    if (!locations.length || !coordinates || marketId || manualLocationRef.current) return
    let active = true
    void getNearbyMandis(coordinates).then((nearby) => {
      if (!active) return
      setNearestMandis(nearby.rows)
      setNearestPricedMandi(nearby.nearestWithPrice)
      const selected = nearby.nearestWithPrice ?? nearby.rows[0]
      if (selected) chooseMarket(selected.marketId)
    }).catch((_reason: unknown) => {
      if (active) setLocationMessage(featureText.noNearby)
    })
    return () => {
      active = false
    }
  }, [chooseMarket, coordinates, featureText.noNearby, getNearbyMandis, locations.length, marketId])

  useEffect(() => {
    if (
      !selectedMarket
      || selectedMarket.hasRecentPrice
      || coordinates
      || nearestPricedMandi
      || selectedMarket.latitude === null
      || selectedMarket.longitude === null
    ) return
    let active = true
    void getNearbyMandis({ lat: selectedMarket.latitude, lng: selectedMarket.longitude }).then((nearby) => {
      if (!active) return
      setNearestMandis(nearby.rows)
      setNearestPricedMandi(nearby.nearestWithPrice)
    }).catch((reason: unknown) => {
      if (active) setLocationMessage(reason instanceof Error ? reason.message : featureText.noNearby)
    })
    return () => {
      active = false
    }
  }, [coordinates, featureText.noNearby, getNearbyMandis, nearestPricedMandi, selectedMarket])

  const showNearbyPrice = useCallback(async () => {
    const point = coordinates ?? (selectedMarket?.latitude !== null && selectedMarket?.latitude !== undefined
      && selectedMarket.longitude !== null && selectedMarket.longitude !== undefined
      ? { lat: selectedMarket.latitude, lng: selectedMarket.longitude }
      : null)
    if (!point) {
      setLocationMessage(featureText.locationPrompt)
      focusLocationSelectors()
      return
    }
    try {
      const nearby = await getNearbyMandis(point)
      setNearestMandis(nearby.rows)
      setNearestPricedMandi(nearby.nearestWithPrice)
      if (nearby.nearestWithPrice) {
        chooseMarket(nearby.nearestWithPrice.marketId)
        setLocationMessage(featureText.nearestSelected(
          nearby.nearestWithPrice.market,
          nearby.nearestWithPrice.distanceKm.toFixed(1),
        ))
      } else {
        setLocationMessage(featureText.noNearby)
      }
    } catch (reason) {
      setLocationMessage(reason instanceof Error ? reason.message : featureText.noNearby)
    }
  }, [chooseMarket, coordinates, featureText, focusLocationSelectors, getNearbyMandis, selectedMarket])

  const confirmAlert = useCallback(async () => {
    if (!pendingAlert) return
    try {
      const response = await fetch("/api/alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cropId: pendingAlert.cropId,
          marketId: pendingAlert.marketId,
          threshold: pendingAlert.threshold,
          direction: pendingAlert.direction,
        }),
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
      setPendingAlert(null)
      const name = t.crops[payload.crop_id as keyof typeof t.crops]
      speak(t.alertReply(name, formatPrice(payload.target_price)))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save your price alert.")
    }
  }, [pendingAlert, speak, t])

  const askQuestion = useCallback(async (text: string) => {
    const cleaned = text.trim()
    if (!cleaned) return
    if (pendingAlert) {
      if (/^(yes|yeah|haan|han|जी|हाँ|हां|ठीक है|confirm|हां लगाओ|हाँ लगाओ)(?:\s|$|,)/i.test(cleaned)) {
        await confirmAlert()
        return
      }
      if (/^(no|nope|nahin|nahi|नहीं|ना|मत लगाओ)(?:\s|$|,)/i.test(cleaned)) {
        setPendingAlert(null)
        speak(language === "hi" ? "ठीक है, अलर्ट नहीं लगाया।" : "Okay, no alert was saved.")
        return
      }
      speak(featureText.confirm(t.crops[pendingAlert.cropId as keyof typeof t.crops], formatPrice(pendingAlert.threshold), pendingAlert.direction))
      return
    }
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
          contextCrop: result?.crop?.id,
          contextMarket: marketId || undefined,
          contextState: stateFilter || undefined,
          contextDistrict: districtFilter || undefined,
          lat: coordinates?.lat,
          lng: coordinates?.lng,
        }),
      })
      const payload = await response.json() as QueryReply | ApiError
      if (!response.ok || "error" in payload) {
        const code = "code" in payload ? payload.code : undefined
        if ("code" in payload && payload.code === "NO_YESTERDAY") {
          setError(t.noYesterday)
          speak(t.noYesterday)
          return
        }
        if ("code" in payload && payload.code === "UNKNOWN_CROP") {
          const message = language === "hi" ? "कौन सी फसल? कृपया फसल का नाम बताएं।" : "Which crop do you mean? Please say its name."
          setError(message)
          speak(message)
          return
        }
        if ("code" in payload && payload.code === "UNKNOWN_MANDI") {
          const message = language === "hi" ? "कृपया मंडी का नाम बताएं या नीचे से चुनें।" : "Which mandi do you mean? Say its name or choose one below."
          setError(message)
          speak(message)
          return
        }
        if ("code" in payload && payload.code === "LOCATION_REQUIRED") {
          const message = featureText.locationPrompt
          setError(message)
          setLocationMessage(message)
          focusLocationSelectors()
          speak(message)
          return
        }
        if ("code" in payload && payload.code === "NO_PRICE") {
          const alternative = payload.alternative
          setAlternativeMarketId(alternative?.id ?? "")
          const message = alternative
            ? language === "hi"
              ? `${payload.market?.name ?? selectedMarket?.mandi ?? "यहां"} में इस फसल का भाव नहीं मिला। सबसे नज़दीकी उपलब्ध मंडी ${alternative.name} में ${formatPrice(alternative.price)} रुपये प्रति क्विंटल है।`
              : `No saved price was found here. The nearest available mandi is ${alternative.name} at ${formatPrice(alternative.price)} rupees per quintal.`
            : language === "hi"
              ? "इस फसल का सहेजा भाव इस इलाके में नहीं मिला। दूसरी फसल या नज़दीकी मंडी चुनकर देखें।"
              : "No saved price was found for this crop in the selected area. Try another crop or nearby mandi."
          setError(message)
          setLocationMessage(message)
          setShowNearbyHint(true)
          speak(message)
          return
        }
        if (code === "AMBIGUOUS_PLACE") {
          const choices = "choices" in payload ? payload.choices ?? [] : []
          const names = choices.map((choice) => "name" in choice ? choice.name : choice.district).filter(Boolean)
          const message = language === "hi"
            ? `कौन सी जगह? ${names.join(" या ") || "कृपया मंडी या ज़िले का नाम साफ़ बोलें।"}`
            : `Which place do you mean? ${names.join(" or ") || "Please say the mandi or district name."}`
          setError(message)
          speak(message)
          return
        }
        const message = code === "LOCATION_REQUIRED"
          ? featureText.locationPrompt
          : code === "UNKNOWN_CROP"
            ? language === "hi" ? "कौन सी फसल? कृपया उसका नाम बताएं।" : "Which crop do you mean? Please say its name."
            : code === "UNKNOWN_MANDI"
              ? language === "hi" ? "कृपया मंडी या ज़िले का नाम बताएं।" : "Please name a mandi or district."
              : language === "hi" ? "भाव नहीं मिल पाया। कृपया फिर कोशिश करें।" : "I couldn't retrieve that price. Please try again."
        setError(message)
        speak(message)
        if (code === "LOCATION_REQUIRED") focusLocationSelectors()
        return
      }
      if (payload.intent === "my_location") {
        if (payload.market) {
          const message = t.locationDetected(payload.market.name)
          setLocationMessage(message)
          speak(message)
        } else {
          const message = featureText.locationPrompt
          setLocationMessage(message)
          focusLocationSelectors()
          speak(message)
        }
        return
      }
      if (payload.intent === "change_location") {
        if (payload.market) {
          chooseMarket(payload.market.id)
          setLocationMessage(t.locationDetected(payload.market.name))
          speak(t.locationDetected(payload.market.name))
        } else {
          const message = featureText.locationPrompt
          setLocationMessage(message)
          focusLocationSelectors()
          speak(message)
        }
        return
      }
      if (payload.intent === "list_alerts") {
        const activeAlerts = payload.alerts ?? []
        setAlerts(activeAlerts)
        const spokenAlerts = activeAlerts.map((alert) => {
          const crop = t.crops[alert.crop_id as keyof typeof t.crops] ?? alert.crop
          return `${crop} ${formatPrice(alert.target_price)} ${alert.direction === "above" ? featureText.directionAbove : featureText.directionBelow}`
        })
        speak(activeAlerts.length
          ? `${activeAlerts.length} ${language === "hi" ? "सक्रिय अलर्ट:" : "active alerts:"} ${spokenAlerts.join(". ")}`
          : featureText.noAlerts)
        return
      }
      if (payload.intent === "delete_alert") {
        await loadAlerts()
        speak(language === "hi" ? "अलर्ट हटा दिया।" : "The alert has been removed.")
        return
      }
      if (payload.intent === "repeat") {
        speak(lastAnswerRef.current || t.ask)
        return
      }
      if (payload.intent === "help") {
        speak(language === "hi"
          ? "आज का भाव, कल का भाव, पिछले हफ्ते का रुझान, मंडी की तुलना या भाव अलर्ट पूछें।"
          : "Ask for today's or yesterday's price, a seven-day trend, mandi rankings, or a price alert.")
        return
      }
      if (payload.intent === "market_prices" || payload.intent === "state_prices") {
        setResult(payload)
        const prices = payload.prices ?? []
        const scopeName = payload.market?.name ?? payload.state ?? ""
        if (!prices.length) {
          const message = language === "hi"
            ? `${scopeName} में अभी कोई सहेजा हुआ भाव नहीं है।`
            : `No saved mandi prices are available for ${scopeName} yet.`
          setError(message)
          speak(message)
          return
        }
        const firstPrice = prices[0]
        const cropName = t.crops[firstPrice.cropId as keyof typeof t.crops] ?? firstPrice.crop
        const date = firstPrice.arrival_date ?? firstPrice.date
        const message = language === "hi"
          ? `${scopeName} के ${prices.length} सहेजे भाव मिले। ${firstPrice.market} में ${cropName} ${formatPrice(firstPrice.modal_price)} रुपये प्रति क्विंटल, ${date}, ${firstPrice.source}.`
          : `Found ${prices.length} saved prices for ${scopeName}. ${firstPrice.crop} in ${firstPrice.market}: ${formatPrice(firstPrice.modal_price)} rupees per quintal, ${date}, ${firstPrice.source}.`
        speak(message)
        return
      }
      if (payload.intent === "set_alert" && payload.crop && payload.market) {
        setResult(payload)
        if (!payload.threshold) {
          setAlertOpen(true)
          setAlertMessage(language === "hi" ? "कितने रुपये पर अलर्ट चाहिए? भाव लिखें, फिर पुष्टि करें।" : "What price should I watch for? Enter a target, then confirm.")
        } else {
          setAlertDirection(payload.direction ?? "above")
          setPendingAlert({
            cropId: payload.crop.id,
            marketId: payload.market.id,
            threshold: payload.threshold,
            direction: payload.direction ?? "above",
          })
          speak(featureText.confirm(t.crops[payload.crop.id as keyof typeof t.crops], formatPrice(payload.threshold), payload.direction ?? "above"))
        }
      } else if (["highest_mandi", "lowest_mandi", "best_nearby", "highest_crop", "lowest_crop"].includes(payload.intent)) {
        setResult(payload)
        const ranked = payload.ranking?.rows ?? []
        const main = ranked[0]
        const bottom = payload.intent === "highest_mandi" || payload.intent === "best_nearby"
          ? payload.ranking?.bottom?.[0]
          : null
        if (main) {
          const cropName = payload.crop ? t.crops[payload.crop.id as keyof typeof t.crops] : ""
          const answer = payload.intent.includes("_crop")
            ? `${t.crops[main.cropId as keyof typeof t.crops] ?? main.commodity} · ${formatPrice(main.modal_price)} ${language === "hi" ? "रुपये प्रति क्विंटल" : "rupees per quintal"}, ${main.arrival_date}.`
            : `${main.market} ${language === "hi" ? "मंडी में" : "mandi has"} ${cropName} ${formatPrice(main.modal_price)} ${language === "hi" ? "रुपये प्रति क्विंटल" : "rupees per quintal"}, ${main.arrival_date}.${bottom ? ` ${language === "hi" ? "सबसे कम" : "Lowest"} ${bottom.market}: ${formatPrice(bottom.modal_price)}.` : ""}`
          speak(answer)
        } else {
          setError(featureText.noNearby)
        }
      } else if (payload.price && payload.crop && payload.market) {
        setResult(payload)
        const cropName = t.crops[payload.crop.id as keyof typeof t.crops]
        if ((payload.intent === "yesterday_price" || payload.intent === "trend") && !payload.price.yesterdayDate) {
            setError(t.noYesterday)
            return
        }
        const amount = payload.intent === "yesterday_price" ? payload.price.yesterday : payload.price.today
        let reply = payload.intent === "yesterday_price"
          ? t.yesterdayReply(cropName, payload.price.market, formatPrice(amount ?? 0))
          : t.todayReply(cropName, payload.price.market, formatPrice(amount ?? 0))
        if (payload.intent === "price_fallback" && payload.requestedMarket) {
          reply = language === "hi"
            ? `${payload.requestedMarket.name} में ${cropName} का भाव नहीं मिला। नज़दीकी उपलब्ध मंडी ${payload.price.market} में ${formatPrice(amount ?? 0)} रुपये प्रति क्विंटल है।`
            : `No saved ${cropName} price was found in ${payload.requestedMarket.name}. The nearby available mandi is ${payload.price.market} at ${formatPrice(amount ?? 0)} rupees per quintal.`
        } else if (payload.scopeLabel && payload.price.fallbackScope === "aggregate") {
          reply = language === "hi"
            ? `${payload.scopeLabel} में ${cropName} की माध्यिका कीमत ${formatPrice(amount ?? 0)} रुपये प्रति क्विंटल है। सबसे अच्छा भाव ${payload.price.bestMarket} में है।`
            : `The median ${cropName} price in ${payload.scopeLabel} is ${formatPrice(amount ?? 0)} rupees per quintal. The best price is in ${payload.price.bestMarket}.`
        }
        if (payload.localQuery) reply = `${featureText.locationAnswer(payload.price.market)} ${reply}`
        if ((payload.intent === "yesterday_price" || payload.intent === "trend") && payload.price.change !== null) {
          const movement = `${payload.price.change >= 0 ? "+" : "−"}${formatPrice(Math.abs(payload.price.change))} (${payload.price.changePercent?.toFixed(1) ?? "0"}%)`
          const description = payload.intent === "trend"
            ? language === "hi"
              ? `पिछले सहेजे दिनों में भाव ${movement} रुपये (${payload.price.changePercent?.toFixed(1) ?? "0"} प्रतिशत) बदला।`
              : `Across saved days, the price moved ${movement} rupees (${payload.price.changePercent?.toFixed(1) ?? "0"} percent).`
            : language === "hi"
              ? `भाव में ${movement} रुपये का बदलाव हुआ।`
              : `The saved price moved ${movement} rupees (${payload.price.changePercent?.toFixed(1) ?? "0"} percent).`
          reply = `${reply} ${description}`
        }
        const metadata = payload.intent === "yesterday_price" && payload.price.history?.at(-2)
          ? { source: payload.price.history.at(-2)!.source, date: payload.price.history.at(-2)!.date, isStale: false }
          : payload.price
        speakWithMetadata(reply, {
          ...metadata,
          date: payload.intent === "yesterday_price"
            ? payload.price.history?.at(-2)?.arrival_date ?? metadata.date
            : payload.price.arrival_date ?? metadata.date,
        })
      }
    } catch (reason) {
      void reason
      const message = language === "hi"
        ? "भाव अभी नहीं मिल पाया। इंटरनेट जाँचकर फिर कोशिश करें।"
        : "I couldn't retrieve the price. Check your connection and try again."
      setError(message)
      speak(t.priceUnavailable)
    } finally {
      setStatus("idle")
    }
  }, [chooseMarket, confirmAlert, coordinates, districtFilter, featureText, focusLocationSelectors, language, loadAlerts, marketId, pendingAlert, result, selectedMarket, speak, speakWithMetadata, stateFilter, t])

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
    recognition.lang = autoSpeech ? "hi-IN" : t.speech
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
        window.setTimeout(() => void askQuestion(transcript), 2_000)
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

  function handleMandiSelection(nextMarketId: string) {
    chooseMarket(nextMarketId)
    const mandi = locations.find((location) => location.marketId === nextMarketId)
    if (!mandi) return
    const prompt = cropPromptFor(language, mandi.mandi)
    setQuestion("")
    setError("")
    lastAnswerRef.current = prompt
    if (!("speechSynthesis" in window)) {
      startListening()
      return
    }
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(prompt)
    utterance.lang = t.speech
    utterance.onend = () => window.setTimeout(startListening, 250)
    window.speechSynthesis.speak(utterance)
  }

  function submitQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void askQuestion(question)
  }

  async function saveAlert(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!result?.crop || !result.market || !alertDraft.trim()) return
    const number = Number(alertDraft)
    if (!Number.isFinite(number) || number < 1) {
      setError(language === "hi" ? "सही लक्ष्य भाव लिखें।" : "Enter a valid target price.")
      return
    }
    setPendingAlert({ cropId: result.crop.id, marketId: result.market.id, threshold: number, direction: alertDirection })
    speak(featureText.confirm(t.crops[result.crop.id as keyof typeof t.crops], formatPrice(number), alertDirection))
  }

  async function removeAlert(id: number) {
    try {
      const response = await fetch(`/api/alerts/${id}`, { method: "DELETE" })
      if (!response.ok) throw new Error("Could not remove this alert.")
      setAlerts((current) => current.filter((alert) => alert.id !== id))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not remove this alert.")
    }
  }

  const folderCropOrder = ["wheat", "mustard", "potato", "onion", "rice", "maize", "gram", "tomato", "bajra", "sugarcane"]
  const folderCropIds = [...folderCropOrder.filter((id) => dailyPrices.some((price) => price.cropId === id)), ...folderCropOrder]
    .filter((id, index, all) => all.indexOf(id) === index)
    .slice(0, 4)
  const folderSheets: FolderSheet[] = folderCropIds.map((id) => {
    const price = dailyPrices.find((entry) => entry.cropId === id)
    const name = t.crops[id as keyof typeof t.crops]
    const details: string[] = []
    if (price?.arrival_date || price?.date) {
      details.push(formatSourceDate(price.arrival_date ?? price.date!, language))
    }
    if (price?.market) {
      details.push(`${price.market}${price.distanceKm != null ? ` · ${price.distanceKm.toFixed(0)} km` : ""}`)
    }
    if (price?.source) details.push(price.source)
    if (price?.change !== null && price?.change !== undefined) {
      details.push(`${price.change >= 0 ? "▲" : "▼"} ₹${formatPrice(Math.abs(price.change))} ${language === "hi" ? "पिछले उपलब्ध भाव से" : "since previous available day"}`)
    }
    if (price?.fallbackScope === "aggregate" && price.bestMarket && price.bestModalPrice !== undefined) {
      details.push(`${language === "hi" ? "सबसे अच्छा" : "Best"}: ${price.bestMarket} ₹${formatPrice(price.bestModalPrice)}`)
    }
    const medianPrefix = price?.fallbackScope === "aggregate" ? `${language === "hi" ? "माध्यिका" : "Median"} ` : ""
    const range = price?.min_price != null && price.max_price != null
      ? ` · ₹${formatPrice(price.min_price)}–${formatPrice(price.max_price)}`
      : ""
    return {
      title: name,
      code: price
        ? `${medianPrefix}₹${formatPrice(price.modal_price)}${range} / qtl`
        : !stateFilter
          ? language === "hi" ? "पहले राज्य या मंडी चुनें" : "Choose a state or mandi first"
          : language === "hi" ? "सहेजा भाव उपलब्ध नहीं" : "No saved price",
      detail: details.join(" · ") || (price ? scopeLabel : ""),
      emoji: ({ wheat: "🌾", mustard: "🌼", potato: "🥔", onion: "🧅", rice: "🍚", maize: "🌽", gram: "🫘", tomato: "🍅", bajra: "🌾", sugarcane: "🎋" }[id] ?? "🌱"),
      image: cropImages[id],
    }
  })

  const visiblePrice = result?.price
  const amount = result?.intent === "yesterday_price" ? result.price?.yesterday : visiblePrice?.today
  const displayCrop = result?.crop
  const displayBestMarket = result?.bestMarket
  const priceChange = visiblePrice?.change ?? null
  const yesterdaySnapshot = result?.price?.history?.at(-2)
  const spokenMetadata = result?.intent === "yesterday_price" && yesterdaySnapshot
    ? { source: yesterdaySnapshot.source, date: yesterdaySnapshot.date, isStale: false }
    : visiblePrice
  const sourceNotice = spokenMetadata
    ? [
      spokenMetadata.source,
      (visiblePrice?.arrival_date ?? spokenMetadata.date)
        ? formatSourceDate(visiblePrice?.arrival_date ?? spokenMetadata.date!, language)
        : "",
      spokenMetadata.isStale && spokenMetadata.date
        ? t.stale(formatSourceDate(spokenMetadata.date, language))
        : "",
    ].filter(Boolean).join(" · ")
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

        <section className="location-section" aria-label={t.locationLabel}>
          <div className="current-mandi">
            <strong>{featureText.currentMarket}:</strong> {selectedMarket
              ? `${selectedMarket.mandi} mandi, ${selectedMarket.state}`
              : districtFilter
                ? `${districtFilter}, ${stateFilter}`
                : stateFilter
                  ? `${stateFilter} (state-wide)`
                  : featureText.locationPrompt}
            <button type="button" className="change-mandi-button" onClick={() => focusLocationSelectors()}>
              {featureText.changeMarket}
            </button>
          </div>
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
          <p className="location-privacy">{featureText.locationPrivacy}</p>
          {locationMessage && <p className="location-message" role="status">{locationMessage}</p>}
          {locationStatus === "error" && (
            <button type="button" className="location-retry" onClick={() => void requestLocation()}>
              {featureText.retry}
            </button>
          )}
          {locationListLoading && <p className="location-message" role="status">{language === "hi" ? "मंडियाँ लोड हो रही हैं…" : "Loading mandis…"}</p>}
          {locationListError && (
            <div className="location-list-error" role="alert">
              <span>{locationListError}</span>
              <button type="button" onClick={() => void loadLocations()}>{featureText.retry}</button>
            </div>
          )}
          <div className="location-selectors">
            <select
              id="state-select"
              aria-label={featureText.selectState}
              value={stateFilter}
              disabled={locationListLoading || Boolean(locationListError)}
              onChange={(event) => {
                manualLocationRef.current = true
                setSelectedLocation({ state: event.target.value, district: "", mandi: "" })
              }}
            >
              <option value="">{featureText.selectState}</option>
              {availableStates.map((state) => <option value={state} key={state}>{state}</option>)}
            </select>
            <select
              aria-label={featureText.selectDistrict}
              value={districtFilter}
              disabled={locationListLoading || Boolean(locationListError) || !stateFilter}
              onChange={(event) => {
                manualLocationRef.current = true
                setSelectedLocation({ state: stateFilter, district: event.target.value, mandi: "" })
              }}
            >
              <option value="">{featureText.selectDistrict}</option>
              {districts.map((district) => <option value={district} key={district}>{district}</option>)}
            </select>
            <select
              id="mandi-select"
              aria-label={featureText.selectMarket}
              value={availableMandis.some((mandi) => mandi.marketId === marketId) ? marketId : ""}
              disabled={locationListLoading || Boolean(locationListError) || !districtFilter}
              onChange={(event) => handleMandiSelection(event.target.value)}
            >
              <option value="">{featureText.selectMarket}</option>
              {availableMandis.map((mandi) => (
                <option value={mandi.marketId} key={mandi.marketId}>
                  {mandi.hasRecentPrice ? "● " : ""}{mandi.mandi}{mandi.hasRecentPrice ? "" : ` · ${featureText.noPriceToday}`}
                </option>
              ))}
            </select>
          </div>
          <p className="location-scope" aria-live="polite">{showingLabel}</p>
          {selectedMarket && (
            <section className="selected-mandi-prices" aria-label={`${selectedMarket.mandi} prices`} aria-live="polite">
              <div className="selected-mandi-prices-heading">
                <h2>{language === "hi" ? `${selectedMarket.mandi} मंडी के भाव` : `${selectedMarket.mandi} mandi prices`}</h2>
                <button type="button" onClick={() => void loadDailyPrices()} disabled={dailyPricesLoading}>
                  {dailyPricesLoading ? "…" : language === "hi" ? "ताज़ा करें" : "Refresh"}
                </button>
              </div>
              {dailyPricesLoading && <p role="status">{language === "hi" ? "भाव लोड हो रहे हैं…" : "Loading saved prices…"}</p>}
              {dailyPricesError && (
                <p className="selected-mandi-prices-message" role="alert">
                  {dailyPricesError}
                  <button type="button" onClick={() => void loadDailyPrices()}>{featureText.retry}</button>
                </p>
              )}
              {!dailyPricesLoading && !dailyPricesError && dailyPrices.length === 0 && (
                <p className="selected-mandi-prices-message">
                  {language === "hi"
                    ? `${selectedMarket.mandi} में अभी कोई सहेजा भाव नहीं है।`
                    : `No saved prices are available for ${selectedMarket.mandi} yet.`}
                </p>
              )}
              {dailyPrices.length > 0 && (
                <div className="market-prices-list">
                  {dailyPrices.map((price) => (
                    <article className="market-price-row" key={`${price.marketId}-${price.cropId}`}>
                      <div>
                        <strong>{t.crops[price.cropId as keyof typeof t.crops] ?? price.crop}</strong>
                        <small>{price.market}{price.distanceKm != null ? ` · ${price.distanceKm.toFixed(0)} km` : ""} · {price.arrival_date ?? price.date}{price.isStale ? ` · ${language === "hi" ? "पुराना भाव" : "stale"}` : ""}</small>
                      </div>
                      <div>
                        <strong>₹{formatPrice(price.modal_price)}</strong>
                        <small>₹{formatPrice(price.min_price ?? price.modal_price)}–₹{formatPrice(price.max_price ?? price.modal_price)} · {price.source} · {language === "hi" ? "प्रति क्विंटल" : "per quintal"}</small>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}
          {selectedMarket && (!selectedMarket.hasRecentPrice || showNearbyHint) && (
            <div className="home-location-guidance">
              <p>
                {selectedMarket.date
                  ? `${selectedMarket.source ?? ""} · ${formatSourceDate(selectedMarket.date, language)}`
                  : featureText.noPriceToday}
              </p>
              {nearestPricedMandi && (
                <p>{nearestPricedMandi.market} · {nearestPricedMandi.distanceKm.toFixed(1)} km · {nearestPricedMandi.arrival_date}</p>
              )}
              <button type="button" onClick={() => void showNearbyPrice()}>{featureText.showNearbyPrice}</button>
            </div>
          )}
          {nearestMandis.length > 0 && (
            <div className="nearest-mandis">
              <strong>{t.nearby}</strong>
              {nearestMandis.map((mandi) => (
                <button type="button" key={mandi.marketId} onClick={() => handleMandiSelection(mandi.marketId)}>
                  {mandi.hasRecentPrice ? "● " : ""}                  {mandi.market} · {mandi.distanceKm.toFixed(1)} km · {mandi.hasRecentPrice && mandi.modal_price !== null
                      ? `₹${formatPrice(mandi.modal_price)} · ${mandi.arrival_date ?? ""} · ${mandi.source ?? ""}`
                    : featureText.noPriceToday}
                </button>
              ))}
            </div>
          )}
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
          <GlyphSwell
            className="glyph-swell-accent"
            colors={glyphSwellColors}
            cell={16}
          />
          <FrostedFolderLookbook
            title="Kisan Awaaz"
            subtitle="Voice mandi assistant"
            line={showingLabel}
            footer={language === "hi" ? "आज का भाव" : "Today's prices"}
            wordmark="Awaaz"
            tint="#9ccc65"
            paper="#fbf6e6"
            background="transparent"
            height="70svh"
            openLabel={t.open}
            closeLabel={t.close}
            sheets={folderSheets}
            sheetKey={`${stateFilter}-${districtFilter}-${marketId}`}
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
          <p className="voice-prompt">{status === "listening"
            ? t.listening
            : status === "processing"
              ? t.processing
              : selectedMarket && !result
                ? cropPromptFor(language, selectedMarket.mandi)
                : t.ask}</p>
          {status === "listening" && <p className="voice-hint">{language === "hi" ? "फसल या मंडी का नाम बोलें" : "Say a crop or mandi name"}</p>}
          {liveText && <p className="live-transcript">“{liveText}”</p>}
          <form className="question-form" onSubmit={submitQuestion}>
            <input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder={t.placeholder} aria-label={t.placeholder} />
            <button type="submit" disabled={!question.trim() || status === "processing"} aria-label={t.ask}><Send size={17} /></button>
          </form>
          {error && <p className="error-message" role="alert">{error}</p>}
          {alternativeMarketId && (
            <button
              type="button"
              className="location-retry"
              onClick={() => {
                handleMandiSelection(alternativeMarketId)
                setAlternativeMarketId("")
              }}
            >
              {language === "hi" ? "यह मंडी खोलें" : "Open this mandi"}
            </button>
          )}
        </section>

        <AnimatePresence>
          {displayCrop && visiblePrice && result?.market && amount !== undefined && amount !== null && (
            <motion.section
              className="price-card"
              initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 35, scale: prefersReducedMotion ? 1 : 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ type: "spring", stiffness: 150, damping: 18 }}
              key={`${displayCrop.id}-${result.intent}-${result.market.id}`}
            >
              <div className="price-card-top">
                <div className="crop-title">
                  <motion.span className="crop-emoji" initial={{ scale: 0.6, rotate: -10 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 240, damping: 10 }}>
                    {displayCrop.emoji}
                  </motion.span>
                  <span>
                    <small>{result.scopeLabel ?? `${visiblePrice.market} · ${t.market}`}</small>
                    <strong>{t.crops[displayCrop.id as keyof typeof t.crops]}</strong>
                  </span>
                </div>
                <span className="today-tag">{result.intent === "yesterday_price" ? t.yesterday : t.today}</span>
              </div>
              <div className="price-number-row">
                <strong className="price-number" key={amount}>
                  ₹<PriceCounter value={amount} />
                </strong>
                <span className="price-unit">{t.perQuintal}</span>
              </div>
              {sourceNotice && <p className={`source-notice${visiblePrice?.isStale ? " stale" : ""}`}>{sourceNotice}</p>}
              {priceChange !== null && (
                <div className={`change-pill ${priceChange >= 0 ? "up" : "down"}`}>
                  <motion.span
                    animate={prefersReducedMotion ? undefined : { y: priceChange >= 0 ? [0, -3, 0] : [0, 3, 0] }}
                    transition={prefersReducedMotion ? undefined : { duration: 1.1, repeat: Infinity }}
                  >
                    {priceChange >= 0 ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
                  </motion.span>
                  ₹{formatPrice(Math.abs(priceChange))} ({visiblePrice.changePercent?.toFixed(1) ?? "0"}%) {t.change}
                </div>
              )}
              {visiblePrice.min_price != null && visiblePrice.max_price != null && (
                <p className="source-notice">
                  {language === "hi" ? "न्यूनतम–अधिकतम" : "Min–max"}: ₹{formatPrice(visiblePrice.min_price)}–₹{formatPrice(visiblePrice.max_price)} / qtl
                </p>
              )}
              {result.requestedMarket && visiblePrice.market !== result.requestedMarket.name && (
                <p className="source-notice">
                  {language === "hi"
                    ? `${result.requestedMarket.name} में भाव नहीं मिला; ${visiblePrice.market} मंडी का सहेजा भाव दिखाया है${visiblePrice.distanceKm != null ? `, ${visiblePrice.distanceKm.toFixed(0)} km` : ""}।`
                    : `No price was saved for ${result.requestedMarket.name}; showing ${visiblePrice.market}${visiblePrice.distanceKm != null ? `, ${visiblePrice.distanceKm.toFixed(0)} km` : ""}.`}
                </p>
              )}
              <div className="trend-row">
                <div><small>{t.trend}</small><strong>{t.crops[displayCrop.id as keyof typeof t.crops]} · ₹{formatPrice(visiblePrice.today)}</strong></div>
                <MiniTrend values={visiblePrice.trend ?? []} />
              </div>
              {displayBestMarket && (
              <div className="best-market-row">
                <span className="best-market-icon">✦</span>
                <span>
                  <small>{t.best} · {displayBestMarket.arrival_date} · {displayBestMarket.source}</small>
                  <strong>{displayBestMarket.market} · ₹{formatPrice(displayBestMarket.today)} / qtl</strong>
                </span>
                <button type="button" className="speak-answer" onClick={() => speakWithMetadata(t.todayReply(t.crops[displayCrop.id as keyof typeof t.crops], visiblePrice.market, formatPrice(visiblePrice.today)), visiblePrice)} aria-label={t.speak}><Volume2 size={17} /></button>
              </div>
              )}
              <div className="card-actions">
                {result.market.id !== selectedLocation.mandi && (
                  <button type="button" className="refresh-button" onClick={() => chooseMarket(result.market!.id)}>
                    {language === "hi" ? "इसे मेरी मंडी बनाएं" : "Make this my mandi?"}
                  </button>
                )}
                <button type="button" className="alert-toggle" onClick={() => { setAlertOpen((value) => !value); setAlertMessage("") }}>
                  <Bell size={15} /> {t.alert}
                </button>
                <button type="button" className="refresh-button" onClick={() => void askQuestion(displayCrop.name)}><RefreshCw size={14} /> {language === "hi" ? "ताज़ा करें" : "Refresh"}</button>
              </div>
              {alertOpen && (
                <form className="alert-form" onSubmit={(event) => void saveAlert(event)}>
                  <span>₹</span>
                  <input value={alertDraft} onChange={(event) => setAlertDraft(event.target.value)} inputMode="numeric" type="number" min="1" placeholder={language === "hi" ? "लक्ष्य भाव" : "Target price"} aria-label={language === "hi" ? "लक्ष्य भाव" : "Target price"} required />
                  <select value={alertDirection} onChange={(event) => setAlertDirection(event.target.value === "below" ? "below" : "above")} aria-label={language === "hi" ? "भाव की दिशा" : "Price direction"}>
                    <option value="above">{language === "hi" ? "इससे ऊपर" : "At or above"}</option>
                    <option value="below">{language === "hi" ? "इससे नीचे" : "At or below"}</option>
                  </select>
                  <button type="submit">{language === "hi" ? "जारी रखें" : "Continue"}</button>
                  <button type="button" className="close-alert" onClick={() => setAlertOpen(false)} aria-label="Close"><X size={15} /></button>
                </form>
              )}
              {pendingAlert && (
                <div className="alert-confirmation">
                  <p>{featureText.confirm(t.crops[pendingAlert.cropId as keyof typeof t.crops], formatPrice(pendingAlert.threshold), pendingAlert.direction)}</p>
                  <div className="confirmation-buttons">
                    <button type="button" onClick={() => void confirmAlert()}>{featureText.yes}</button>
                    <button type="button" className="confirmation-no" onClick={() => setPendingAlert(null)}>{featureText.no}</button>
                  </div>
                </div>
              )}
              {alertMessage && <p className="alert-success"><Bell size={13} /> {alertMessage}</p>}
            </motion.section>
          )}
        </AnimatePresence>

        {result?.ranking && (
          <section className="ranking-card">
            <h2>{language === "hi" ? "मंडी भाव की तुलना" : "Mandi price comparison"}</h2>
            <div className="rank-columns">
              {[
                { label: language === "hi" ? (result.intent.includes("lowest") ? "सबसे कम" : "सबसे ज़्यादा") : (result.intent.includes("lowest") ? "Lowest" : "Highest"), rows: result.ranking.top ?? result.ranking.rows.slice(0, 5) },
                { label: language === "hi" ? (result.intent.includes("lowest") ? "सबसे ज़्यादा" : "सबसे कम") : (result.intent.includes("lowest") ? "Highest" : "Lowest"), rows: result.ranking.bottom ?? result.ranking.rows.slice(-5).reverse() },
              ].map((group) => (
                <div className="rank-group" key={group.label}>
                  <h3>{group.label}</h3>
                  {group.rows.slice(0, 5).map((row, index) => (
                    <div className="rank-row" key={`${row.marketId ?? row.market}-${row.cropId}-${index}`}>
                      <span>{row.market ?? row.commodity} <small>{row.distanceKm !== null && row.distanceKm !== undefined ? `${row.distanceKm.toFixed(1)} km` : ""}</small></span>
                      <strong>₹{formatPrice(row.modal_price)}</strong>
                      <small>{row.arrival_date}</small>
                      <small>{row.source}</small>
                    </div>
                  ))}
                </div>
              ))}
            </div>
            {(result.intent === "highest_crop" || result.intent === "lowest_crop") && (
              <p className="rank-note">{language === "hi" ? "अलग-अलग फसलों का भाव गुणवत्ता के कारण सीधे तुलनीय नहीं है; सभी भाव प्रति क्विंटल हैं।" : "Different crops are not comparable by quality; all prices are per quintal."}</p>
            )}
          </section>
        )}

        {(result?.intent === "market_prices" || result?.intent === "state_prices") && (
          <section className="ranking-card market-prices-card">
            <h2>{language === "hi"
              ? `${result.market?.name ?? result.state} के सहेजे मंडी भाव`
              : `Saved mandi prices · ${result.market?.name ?? result.state}`}</h2>
            <div className="market-prices-list">
              {(result.prices ?? []).map((price) => (
                <article className="market-price-row" key={`${price.marketId}-${price.cropId}`}>
                  <div>
                    <strong>{t.crops[price.cropId as keyof typeof t.crops] ?? price.crop}</strong>
                    <small>{price.market} · {price.arrival_date ?? price.date}{price.isStale ? ` · ${language === "hi" ? "पुराना" : "stale"}` : ""}</small>
                  </div>
                  <div>
                    <strong>₹{formatPrice(price.modal_price)}</strong>
                    <small>{price.source} · {language === "hi" ? "प्रति क्विंटल" : "per quintal"}</small>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {triggeredAlerts.map((alert) => (
          <section className="triggered-banner" role="status" key={alert.id}>
            <Bell size={18} />
            <div className="triggered-copy">
              <span>{featureText.triggered(
                t.crops[alert.crop_id as keyof typeof t.crops] ?? alert.crop,
                alert.mandi,
                formatPrice(alert.triggered_price ?? alert.modal_price ?? alert.target_price),
              )}</span>
              <small>
                {language === "hi" ? "लक्ष्य" : "Target"} ₹{formatPrice(alert.target_price)}
                {alert.triggered_date || alert.date ? ` · ${formatSourceDate(alert.triggered_date ?? alert.date!, language)}` : ""}
                {alert.triggered_source ?? alert.source ? ` · ${alert.triggered_source ?? alert.source}` : ""}
              </small>
            </div>
            <button type="button" onClick={() => setTriggeredAlerts((current) => current.filter((entry) => entry.id !== alert.id))} aria-label={featureText.no}><X size={15} /></button>
          </section>
        ))}

        {alerts.length > 0 && (
          <section className="alerts-section">
            <div className="alerts-heading"><Bell size={14} /> {t.alert} <span>{alerts.length}</span></div>
            <div className="alert-chips">
              {alerts.map((alert) => (
                <span className="alert-chip" key={alert.id}>
                  {t.crops[alert.crop_id as keyof typeof t.crops] ?? alert.crop} · {language === "hi" ? "लक्ष्य" : "Target"} ₹{formatPrice(alert.target_price)} {alert.direction === "above" ? featureText.directionAbove : featureText.directionBelow}
                  <button type="button" onClick={() => void removeAlert(alert.id)} aria-label={`${featureText.no} ${alert.crop}`}><Trash2 size={13} /></button>
                </span>
              ))}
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
