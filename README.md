# Non-Rev Flight Command Center

An aviation-grade, zero-dependency Progressive Web App (PWA) for standby/non-rev flight planning, interactive route trees, real-time GO/NO-GO survivability scoring, and cross-device GitHub Gist two-way sync. Designed for direct static deployment on **Cloudflare Pages**.

## Features

- **Offline-First PWA**: Installable on iOS, Android, and desktop with Service Worker caching (`sw.js`), Web App Manifest (`manifest.webmanifest`), and Cloudflare Pages `_headers`.
- **Two-Way GitHub Gist Sync**: Local `localStorage` caching paired with GitHub Gist REST API v3 sync (Personal Access Token + Gist ID modal, one-click private Gist creation, manual Push/Pull buttons, optional debounced auto-sync, and UTC/Local sync timestamps). Credentials are stored locally and never written to the synced Gist payload.
- **Pre-Configured PNW Home Bases**: `SEA` (Seattle-Tacoma, Primary) and `PAE` (Paine Field, Everett, Secondary).
- **Quick-Load Route Templates**:
  - **Domestic Hops**: `SEA/PAE → DTW`, `SEA/PAE → PHX`, `SEA/PAE → TPA/SRQ` (co-terminal strategy)
  - **International Gateways**: `SEA → HND/NRT` (Full Multi-Gateway Matrix: Direct + via `SFO`, `LAX`, `YVR`, and `HNL`, plus focused gateway presets)
- **Aviation Cockpit Dashboard**:
  - Top Status Bar with live dual **UTC (Zulu) / Local** clock, active trip selector, and Gist sync telemetry
  - **Trip & Leg Builder** panel with base switcher, 1-tap presets, party size/priority settings, and quick leg entry
  - **Interactive Route Tree & GO/NO-GO Decision Board** with inline gate-friendly `Y` / `SB` `+/-` steppers, connection MCT checks, and responsive Load Table view
  - **Airport & Weather Risk & Live Aviation Feeds**:
  - **FAA NAS Status**: Live Ground Stops, Ground Delay Programs (GDPs), runway/airport closures, and arrival/departure delays via `nasstatus.faa.gov` with graceful CORS fallback and a toggleable Cloudflare Worker / Pages Function proxy (`functions/api/proxy.js`, available at `/api/proxy?url=` on Cloudflare Pages).
  - **Aviation Weather (METAR/TAF + Open-Meteo)**: Visibility, ceiling, wind gusts, precipitation, temp/dewpoint spread (fog/de-icing risk), plain-English **Hub Disruption Risk** (`Low` / `Moderate` / `High`) per airport and per leg departure/arrival window.
  - **Hub Ripple-Effect Monitor**: Persistent quick-check status strip across `SEA, PAE, SFO, LAX, ANC, PDX, YVR, DTW, HND, NRT`.

## Local Preview

Serve the folder with any static HTTP server (required for ES Modules and Service Worker):

```bash
cd non-rev-command-center
python3 -m http.server 8080
```

Then open `http://localhost:8080`.

## Deploying to Cloudflare Pages

1. Push this directory to a GitHub/GitLab repository (or deploy directly via Wrangler).
2. In **Cloudflare Pages**, create a new project:
   - **Framework preset**: `None`
   - **Build command**: *(leave empty)*
   - **Build output directory**: `/` (or `non-rev-command-center` if nested in a monorepo)
3. Or deploy from CLI with Wrangler:
   ```bash
   npx wrangler pages deploy . --project-name=non-rev-command-center
   ```

## Setting Up Cross-Device GitHub Gist Sync

1. On GitHub, go to **Settings → Developer settings → Personal access tokens** and generate a token with the **`gist`** scope (classic PAT) or **Gists: Read and write** (fine-grained PAT).
2. In the app's top bar, click the **Sync Status** pill to open **GitHub Gist Two-Way Sync**.
3. Paste your token and click **Create New Gist** on your first device — this creates a private (secret) Gist and fills in the Gist ID automatically.
4. On your second device (mobile/desktop), enter the same PAT and Gist ID, then tap **Pull Now** (and optionally enable **Auto-sync**).
