import assert from "node:assert/strict"
import test from "node:test"
import { parseHindiNumber, parseIntent, parseRequestedDate } from "./intent-parser.js"

test("parses Hindi voice intents", () => {
  const examples = [
    ["कल गेहूँ का भाव क्या था?", "yesterday_price"],
    ["पिछले हफ्ते का भाव", "trend"],
    ["भाव बढ़ा या घटा?", "trend"],
    ["गेहूँ सबसे ज़्यादा किस मंडी में बिक रहा है?", "highest_mandi"],
    ["मेरे अलर्ट दिखाओ", "list_alerts"],
    ["अलर्ट हटाओ", "delete_alert"],
  ]
  for (const [phrase, expected] of examples) assert.equal(parseIntent(phrase).intent, expected, phrase)
})

test("parses English voice intents", () => {
  const examples = [
    ["Yesterday's wheat price?", "yesterday_price"],
    ["Show the last 7 days trend for wheat", "trend"],
    ["Which mandi has the highest-priced wheat?", "highest_mandi"],
    ["Show my alerts", "list_alerts"],
    ["Delete my alert", "delete_alert"],
  ]
  for (const [phrase, expected] of examples) assert.equal(parseIntent(phrase).intent, expected, phrase)
})

test("parses Hinglish voice intents", () => {
  const examples = [
    ["Kal ka rate kya tha gehu ka?", "yesterday_price"],
    ["Pichle hafte ka gehu bhaav", "trend"],
    ["Gehu sabse zyada kis mandi mein?", "highest_mandi"],
    ["Mere alerts dikhao", "list_alerts"],
    ["Alert lagao jab gehu 2500 ho jaye", "set_alert"],
  ]
  for (const [phrase, expected] of examples) assert.equal(parseIntent(phrase).intent, expected, phrase)
})

test("parses Hindi number words and numeric digits", () => {
  assert.equal(parseHindiNumber("do hazaar paanch sau"), 2500)
  assert.equal(parseHindiNumber("दो हज़ार पाँच सौ"), 2500)
  assert.equal(parseHindiNumber("₹2,500"), 2500)
  assert.equal(parseHindiNumber("२५००"), 2500)
})

test("keeps a nearby-market price question as a contextual price lookup", () => {
  const examples = [
    ["yahan ke mandi ka bhaav batao", "hi"],
    ["mere paas ki mandi mein gehu ka rate", "hinglish"],
    ["price here", "en"],
    ["nearby mandi price", "en"],
    ["local price", "en"],
  ]
  for (const [phrase] of examples) {
    const parsed = parseIntent(phrase, { crop: "wheat", marketId: "bareilly" })
    assert.equal(parsed.intent, "price_lookup", phrase)
    assert.equal(parsed.localQuery, true, phrase)
  }
  assert.equal(parseIntent("Mere paas ki mandi mein gehu ka bhaav").intent, "price_lookup")
})

test("parses change-location and what-is-my-location voice commands", () => {
  assert.equal(parseIntent("meri mandi badlo").intent, "change_location")
  assert.equal(parseIntent("meri mandi Bareilly hai").intent, "change_location")
  assert.equal(parseIntent("meri location kya hai").intent, "my_location")
  assert.equal(parseIntent("what is my location").intent, "my_location")
})

test("asks for clarification instead of treating unclear speech as a price query", () => {
  assert.equal(parseIntent("something unclear", { crop: "wheat", marketId: "bareilly" }).intent, "help")
})

test("parses requested dates without inventing dates", () => {
  assert.equal(parseRequestedDate("yesterday's wheat price", "2026-11-30"), "2026-11-29")
  assert.equal(parseRequestedDate("29 November 2026", "2026-11-30"), "2026-11-29")
  assert.equal(parseRequestedDate("2026-11-29", "2026-11-30"), "2026-11-29")
  assert.equal(parseRequestedDate("31/02/2026", "2026-11-30"), null)
})
