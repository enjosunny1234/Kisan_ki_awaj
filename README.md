# Kisan Awaaz

A mobile-first, voice-first mandi price assistant for farmers. Speech recognition, translated prompts, and spoken answers stay in the frontend; the Express API now reads mandi prices from SQLite snapshots.

## Features

- Animated frosted Mandi File, language selection, speech and typed queries.
- data.gov.in Agmarknet price sync for the ten supported crops across the twelve states in the mandi directory.
- Clearly labeled demo prices when no live price records are available, so voice and text queries can still be demonstrated without presenting them as real market rates.
- SQLite snapshots with a unique daily market/crop key, 90-day retention, and a seven-snapshot price trend.
- Yesterday and seven-day answers are read only from saved SQLite snapshots.
- Persistent above/below price alerts with voice confirmation, active alert chips, and triggered-alert banners/notifications.
- A static mandi directory, independent of price-sync availability, with state/district/mandi selectors and approximate coordinates.
- Geolocation-based nearest mandi suggestions, recent-price indicators, and nearby-price fallback.
- Single saved location scope for mandi, district, or state selections; automatic cascading dropdowns and 7-day folder-sheet snapshots with mandi/district/state fallback.
- Recent-data mandi rankings, crop rankings, and nearby comparisons (rupees per quintal).
- Sync on server start when the price table is empty, then at 09:00 and 15:00 Asia/Kolkata.
- Five-minute query cache, per-IP public API rate limits, and a secret-protected manual sync.
- Latest-snapshot stale notices; missing saved prices and missing history are reported without a fabricated value.
- Interactive Kinetic Grid component demo at `http://localhost:5173/demo`.
- Persistent SQLite storage in Docker Compose.

## Get a data.gov.in API key

1. Register or sign in at [data.gov.in](https://www.data.gov.in/).
2. Open your account's API key section and generate a key.
3. Open the **Current Daily Price of Various Commodities from Various Markets (Mandi)** dataset and copy its resource ID.

The backend reads the dataset's `state`, `district`, `market`, `commodity`, `min_price`, `max_price`, `modal_price`, and `arrival_date` fields. The API key and resource ID are read only by Node.js and are never included in frontend responses.

## Configure and run locally

Requirements: Node.js 20.19+ (or 22.12+) and npm.

```sh
npm install
cp .env.example .env
```

Set these values in `.env`:

```dotenv
API_KEY=your-data-gov-in-api-key
RESOURCE_ID=the-dataset-resource-id
ADMIN_SYNC_SECRET=choose-a-long-private-secret
DATABASE_PATH=./backend/data/mandi.sqlite
```

Start the app:

```sh
npm run dev
```

Open the Vite URL (normally `http://localhost:5173`). The Vite server proxies `/api` requests to Express on port `3000`. The mandi directory is seeded independently of price data. If a live quote cannot be loaded, the app uses clearly labeled demo values for testing and demonstration; they are not actual mandi prices.

The first sync is attempted automatically at backend startup. To run it manually, use either the hidden admin page at `http://localhost:5173/admin` and enter `ADMIN_SYNC_SECRET`, or:

```sh
curl -X POST http://localhost:3000/api/admin/sync \
  -H 'x-admin-secret: choose-a-long-private-secret'
```

The endpoint returns its status, rows added, and any errors. Sync results are also written to SQLite's `sync_log` table and printed to the server console.

## Deploy to Vercel

Import this repository into Vercel and keep the detected build command (`npm run build`) and output directory (`dist`). The `vercel.json` routes `/api/*` to the Express serverless function and sends frontend routes to the Vite app. No separate Node server or cron job runs in Vercel; its SQLite database is temporary per function instance, so saved prices and alerts are not persistent there. If live records are unavailable, clearly labeled demo prices may be generated for that function instance.

Set `API_KEY` and `RESOURCE_ID` in Vercel project environment variables to enable on-demand live queries. The serverless SQLite database is temporary per function instance, so Vercel does not provide durable snapshots, alerts, or scheduled sync. Browser speech recognition requires microphone permission and a secure HTTPS deployment; use the language selector to choose the language you are speaking.

## API

- `GET /api/price?crop=wheat&market=bareilly` — latest saved quote, prior snapshot, and trend.
- `GET /api/compare?crop=wheat` — saved mandi prices for the crop.
- `GET /api/history?crop=wheat&mandi=bareilly` — up to seven saved snapshots and the prior-snapshot change.
- `GET /api/nearby-mandis?lat=28.36&lng=79.43&crop=wheat` — nearest three directory mandis and the nearest one with a recent saved price.
- `GET /api/rank?crop=wheat&scope=nearby&order=highest&lat=28.36&lng=79.43&radius=100` — recent mandi ranking.
- `GET /api/rank-crops?mandi=bareilly&order=highest` — recent crop ranking in a mandi.
- `GET /api/locations` — full mandi directory merged with recent-price metadata.
- `GET /api/locations/states`, `/api/locations/districts?state=Uttar%20Pradesh`, and `/api/locations/mandis?state=Uttar%20Pradesh&district=Budaun` — cascading selector options, even when no prices are saved.
- `GET /api/prices?market=bareilly` — all saved crop prices for a mandi; add `state=Punjab` and optional `district=`/`crop=` to search saved prices across a state or district.
- `GET /api/status` — directory/price counts, latest saved price date, and last sync status.
- `POST /api/query` — rule-based crop, mandi, area, and date parsing; reads saved snapshots first, then requests matching records from data.gov.in and persists valid live records.
- `POST /api/alerts`, `GET /api/alerts`, and `DELETE /api/alerts/:id` — SQLite-backed price alerts.
- `POST /api/admin/sync` — protected manual sync.

Crop lookup accepts the configured Hindi, English, Punjabi, Marathi, Bengali, Tamil, and Telugu aliases and tolerates small spelling or speech-recognition errors. A mandi-only query lists its saved live crop prices; crop-specific state and mandi queries can request live records when a snapshot is missing. It cannot provide a reliable price for crops outside the dataset.

Price records include `arrival_date`, `source`, and `isStale`, along with the source field names. Quotes are compared in rupees per quintal. New public endpoints share the API's per-IP rate limit.

## Voice examples

- “Kal ka rate kya tha?”, “Yesterday's price?”, “Pichle hafte ka bhaav”, “Bhaav badha ya ghata?”
- “Yahan ke mandi ka bhaav batao”, “Mere paas gehu ka rate”, “price here”, “nearby mandi price”, “local price”.
- “Budaun mandi ka bhav” lists all saved crop prices in that mandi; “Uttar Pradesh gehu ka rate” lists saved wheat prices across that state.
- “Meri mandi Bareilly hai”, “Meri mandi badlo”, “Meri location kya hai”.
- “Alert lagao jab gehu 2500 ho jaye”, “Set an alert when wheat crosses 2500”, “Mere alerts dikhao”, “Alert hatao”. Alert creation asks for spoken and on-screen confirmation; Hindi number words such as “do hazaar paanch sau” are supported.
- “Meri mandi Bareilly hai”, “Gehu sabse zyada kis mandi mein?”, “Gehu sabse sasta kahan hai?”, “Budaun mein sabse mehnga kaunsi cheez hai?”, “Poore UP mein gehu ka bhaav”.
- Price questions keep the last crop/mandi context; an explicitly named mandi takes precedence. If no mandi has been selected, nearby-price voice questions ask the farmer to choose a city/mandi or use the location button.

## Fallback behavior

Live answers come only from saved SQLite snapshots or a filtered request to the configured data.gov.in Agmarknet resource. Valid provider records are normalized and saved with their actual arrival date, source, and min/max/modal prices. If no live quote can be loaded, deterministic demo values are stored and returned with the source `Demo sample only (not real market data)`. The UI and spoken answer explicitly identify these as demo data; the displayed demo dates are not actual arrival dates. A startup cleanup removes legacy rows labeled `Sample data`.

If there is no saved quote for a crop/mandi, the API reports that no saved price is available. If fewer than two daily snapshots exist, yesterday's price is explicitly reported as not saved yet. The `backend/data/prices.json` file contains crop names and aliases only. The sync job retains 90 days of source snapshots.

## Docker Compose

Copy `.env.example` to `.env`, add the data.gov.in key, resource ID, and admin secret, then run:

```sh
docker compose up
```

The named `mandi_data` volume stores `/app/data/mandi.sqlite` across container restarts. To stop the service, press `Ctrl+C` or run `docker compose down`.

## Browser notes

- Chrome on desktop or Android is recommended for the Web Speech API; support varies by browser and device.
- Allow microphone access. If recognition is unavailable, type the question instead.
- If the mic does not start, open Chrome's site settings for `localhost`, allow Microphone, choose the correct input device, and reload. Voice recognition may also need an internet connection.
- Tap **Choose mandi from my location** and allow browser location access. Geolocation requires HTTPS or localhost. Coordinates are stored only in this browser and sent to this app's rate-limited nearest-mandi endpoint; they are not logged or persisted by the server. Permission denial, timeout, and unavailable position are explained in the selected language, and the selectors are focused as a fallback.
- Static directory mandis are independent of synchronized prices. It covers all 75 Uttar Pradesh districts and main market towns in Punjab, Haryana, Rajasthan, Madhya Pradesh, Maharashtra, Bihar, West Bengal, Gujarat, Karnataka, Tamil Nadu, and Telangana. Coordinates are approximate city/market-area centers, not surveyed market-yard coordinates; verify them locally before relying on distance rankings. A synced mandi absent from the directory is retained with null coordinates and excluded from distance searches.
- Speech synthesis voices depend on the operating system. Browser microphone and speech APIs may require a secure origin outside `localhost`.
