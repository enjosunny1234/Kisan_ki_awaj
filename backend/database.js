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
    latitude REAL NOT NULL,
    longitude REAL NOT NULL
  );
`)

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

// Approximate mandi-centre coordinates; locations are only inserted for mandis
// that actually occur in synchronized SQLite price rows.
export const approximateMandiCoordinates = {
  budaun: [28.0337, 79.1205],
  bareilly: [28.367, 79.4304],
  agra: [27.1767, 78.0081],
  lucknow: [26.8467, 80.9462],
  kanpur: [26.4499, 80.3319],
  meerut: [28.9845, 77.7064],
  aligarh: [27.8974, 78.088],
  moradabad: [28.8386, 78.7733],
}
