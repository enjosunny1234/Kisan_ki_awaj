import Database from "better-sqlite3"
import { mkdirSync } from "node:fs"
import path from "node:path"
import { config } from "./config.js"

mkdirSync(path.dirname(config.databasePath), { recursive: true })

export const db = new Database(config.databasePath)

db.pragma("journal_mode = WAL")
db.pragma("busy_timeout = 5000")
db.exec(`
  CREATE TABLE IF NOT EXISTS mandi_prices (
    date TEXT NOT NULL,
    state TEXT NOT NULL,
    district TEXT NOT NULL,
    market TEXT NOT NULL,
    market_key TEXT NOT NULL,
    commodity TEXT NOT NULL,
    crop_id TEXT NOT NULL,
    min_price REAL,
    max_price REAL,
    modal_price REAL NOT NULL,
    arrival_date TEXT NOT NULL,
    source TEXT NOT NULL,
    PRIMARY KEY (date, state, market, commodity)
  );
  CREATE INDEX IF NOT EXISTS mandi_prices_crop_market_date
    ON mandi_prices (crop_id, market_key, date DESC);
  CREATE INDEX IF NOT EXISTS mandi_prices_crop_date
    ON mandi_prices (crop_id, date DESC);
  CREATE TABLE IF NOT EXISTS sync_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at TEXT NOT NULL,
    completed_at TEXT NOT NULL,
    status TEXT NOT NULL,
    rows_added INTEGER NOT NULL,
    errors TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS price_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    crop_id TEXT NOT NULL,
    crop TEXT NOT NULL,
    market_key TEXT NOT NULL,
    mandi TEXT NOT NULL,
    target_price REAL NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('above', 'below')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'triggered', 'deleted')),
    created_at TEXT NOT NULL,
    triggered_at TEXT,
    triggered_price REAL,
    triggered_date TEXT,
    triggered_arrival_date TEXT,
    triggered_source TEXT
  );
  CREATE INDEX IF NOT EXISTS price_alerts_status ON price_alerts (status, crop_id, market_key);
  CREATE TABLE IF NOT EXISTS mandi_locations (
    market_key TEXT PRIMARY KEY,
    state TEXT NOT NULL,
    district TEXT NOT NULL,
    mandi TEXT NOT NULL,
    latitude REAL,
    longitude REAL
  );
`)

const locationColumns = new Map(db.pragma("table_info(mandi_locations)").map((column) => [column.name, column]))
if (locationColumns.get("latitude")?.notnull || locationColumns.get("longitude")?.notnull) {
  db.transaction(() => {
    db.exec(`
      ALTER TABLE mandi_locations RENAME TO mandi_locations_previous;
      CREATE TABLE mandi_locations (
        market_key TEXT PRIMARY KEY,
        state TEXT NOT NULL,
        district TEXT NOT NULL,
        mandi TEXT NOT NULL,
        latitude REAL,
        longitude REAL
      );
      INSERT INTO mandi_locations (market_key, state, district, mandi, latitude, longitude)
        SELECT market_key, state, district, mandi, latitude, longitude
        FROM mandi_locations_previous;
      DROP TABLE mandi_locations_previous;
    `)
  })()
}
const alertColumns = new Set(db.pragma("table_info(price_alerts)").map((column) => column.name))
for (const [column, definition] of Object.entries({
  triggered_price: "REAL",
  triggered_date: "TEXT",
  triggered_arrival_date: "TEXT",
  triggered_source: "TEXT",
})) {
  if (!alertColumns.has(column)) {
    db.exec(`ALTER TABLE price_alerts ADD COLUMN ${column} ${definition}`)
  }
}
