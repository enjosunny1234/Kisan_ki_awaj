# Kisan Awaaz

A mobile-first, voice-first mandi price assistant for farmers. Speech recognition, translated prompts, and spoken answers stay in the frontend; the Express API now reads mandi prices from SQLite snapshots.

## Features

- Animated frosted Mandi File, language selection, speech and typed queries.
- data.gov.in Agmarknet price sync for the ten supported crops in Uttar Pradesh.
- SQLite snapshots with a unique daily market/crop key, 90-day retention, and a seven-snapshot price trend.
- Yesterday and seven-day answers are read only from saved SQLite snapshots; the app does not invent fallback prices.
- Persistent above/below price alerts with voice confirmation, active alert chips, and triggered-alert banners/notifications.
- Location-aware mandi selection from recent saved prices, followed by state, district, and mandi selectors.
- Recent-data mandi rankings, crop rankings, and nearby comparisons (rupees per quintal).
- Automatic sync on server start and at 09:00 and 15:00 Asia/Kolkata.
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

Open the Vite URL (normally `http://localhost:5173`). The Vite server proxies `/api` requests to Express on port `3000`. If credentials are absent or the upstream service is unavailable, the app still starts and shows only saved SQLite prices; missing quotes are reported without a fallback number.

The first sync is attempted automatically at backend startup. To run it manually, use either the hidden admin page at `http://localhost:5173/admin` and enter `ADMIN_SYNC_SECRET`, or:

```sh
curl -X POST http://localhost:3000/api/admin/sync \
  -H 'x-admin-secret: choose-a-long-private-secret'
```

The endpoint returns its status, rows added, and any errors. Sync results are also written to SQLite's `sync_log` table and printed to the server console.

## Deploy to Vercel

Import this repository into Vercel and keep the detected build command (`npm run build`) and output directory (`dist`). The `vercel.json` routes `/api/*` to the Express serverless function and sends frontend routes to the Vite app. No separate Node server or cron job runs in Vercel; its SQLite database is temporary per function instance, so saved prices and alerts are not persistent there. No sample prices are used when saved data is absent.

Set `API_KEY` and `RESOURCE_ID` in Vercel project environment variables only if you later connect a persistent store and scheduled sync. Browser speech recognition requires microphone permission and a secure HTTPS deployment; use the language selector to choose the language you are speaking.

## API

- `GET /api/price?crop=wheat&market=bareilly` — latest saved quote, prior snapshot, and trend.
- `GET /api/compare?crop=wheat` — saved mandi prices for the crop.
- `GET /api/history?crop=wheat&mandi=bareilly` — up to seven saved snapshots and the prior-snapshot change.
- `GET /api/nearby-mandis?lat=28.36&lng=79.43&crop=wheat` — nearest mandis with recent saved prices.
- `GET /api/rank?crop=wheat&scope=nearby&order=highest&lat=28.36&lng=79.43&radius=100` — recent mandi ranking.
- `GET /api/rank-crops?mandi=bareilly&order=highest` — recent crop ranking in a mandi.
- `GET /api/locations` — mandi/state/district options backed by saved synced rows.
- `POST /api/query` — rule-based Hindi, English, and Hinglish voice intent handling.
- `POST /api/alerts`, `GET /api/alerts`, and `DELETE /api/alerts/:id` — SQLite-backed price alerts.
- `POST /api/admin/sync` — protected manual sync.

Crop lookup accepts the configured crop aliases in supported Indian languages and tolerates small spelling or speech-recognition errors. It cannot provide a reliable price for crops outside the dataset.

Price records include `arrival_date`, `source`, and `isStale`, along with the source field names. Quotes are compared in rupees per quintal. New public endpoints share the API's per-IP rate limit.

## Voice examples

- “Kal ka rate kya tha?”, “Yesterday's price?”, “Pichle hafte ka bhaav”, “Bhaav badha ya ghata?”
- “Alert lagao jab gehu 2500 ho jaye”, “Set an alert when wheat crosses 2500”, “Mere alerts dikhao”, “Alert hatao”. Alert creation asks for spoken and on-screen confirmation; Hindi number words such as “do hazaar paanch sau” are supported.
- “Meri mandi Bareilly hai”, “Gehu sabse zyada kis mandi mein?”, “Gehu sabse sasta kahan hai?”, “Budaun mein sabse mehnga kaunsi cheez hai?”, “Poore UP mein gehu ka bhaav”.
- Use a mandi with saved data or select one on screen. Price questions keep the last crop/mandi context, and an explicitly named mandi takes precedence.

## Fallback behavior

Farmer price queries never call data.gov.in directly. They read saved SQLite snapshots and use a five-minute in-memory cache. If sync fails or the upstream quota is exhausted, the latest saved quote remains available and is marked stale; the app displays and speaks (in the selected language) that the quote is from its saved date and today's update is not available yet.

If there is no saved quote for a crop/mandi, the API reports that no saved price is available. If fewer than two daily snapshots exist, yesterday's price is explicitly reported as not saved yet. The `backend/data/prices.json` file contains crop names and aliases only; it is not a source of prices. The sync job retains 90 days of source snapshots.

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
- Tap **Choose mandi from my location** and allow browser location access. Geolocation requires HTTPS or localhost. Coordinates are stored only in this browser's local storage and sent to this app's API to find the nearest mandi with recent saved prices. Permission denial, timeout, and unavailable data leave the state/district/mandi selectors available. Static mandi-centre coordinates are approximate; the API only returns a mandi when it also exists in synchronized SQLite data.
- Speech synthesis voices depend on the operating system. Browser microphone and speech APIs may require a secure origin outside `localhost`.
