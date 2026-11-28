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
`)
