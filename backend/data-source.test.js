import assert from "node:assert/strict"
import test from "node:test"
import { resolveCrop } from "./data-source.js"

test("resolves crop names from Hindi and English phrases", () => {
  assert.equal(resolveCrop("आज आलू का भाव बताओ")?.id, "potato")
  assert.equal(resolveCrop("What is the price of potato?")?.id, "potato")
})

test("resolves a close speech or typing misspelling", () => {
  assert.equal(resolveCrop("poteto ka bhav")?.id, "potato")
})

test("does not guess when no supported crop matches", () => {
  assert.equal(resolveCrop("dragon fruit price"), null)
  assert.equal(resolveCrop("price in the mandi today"), null)
})
