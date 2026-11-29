import express from "express"
import {
  listMandiDistricts,
  listMandiLocations,
  listMandiStates,
  listMandis,
} from "./mandi-directory.js"

export function createLocationRouter(database, currentDate) {
  const router = express.Router()
  const today = () => currentDate()

  router.get("/", (_request, response) => {
    response.json(listMandiLocations(database, today()))
  })

  router.get("/states", (_request, response) => {
    response.json(listMandiStates(database))
  })

  router.get("/districts", (request, response) => {
    const state = String(request.query.state ?? "").trim()
    if (!state) return response.status(400).json({ error: "Select a state." })
    return response.json(listMandiDistricts(database, state))
  })

  router.get("/mandis", (request, response) => {
    const state = String(request.query.state ?? "").trim()
    const district = String(request.query.district ?? "").trim()
    if (!state || !district) {
      return response.status(400).json({ error: "Select a state and district." })
    }
    return response.json(listMandis(database, state, district, today()))
  })

  return router
}
