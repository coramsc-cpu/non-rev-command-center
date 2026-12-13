# Non-Rev Flight Command Center — Aviation UX Audit & Redesign Plan

**Role:** Principal Aviation UX Architect & Design Systems Director  
**Scope:** Full UI/UX & Information Architecture Redesign Plan (`index.html`, `css/tokens.css`, `css/layout.css`, `css/components.css`, `js/ui/*`, `js/app.js`)  
**Design North Star:** **The 3-Second Gate-Side Glance Test** & **Airbus/Boeing "Dark Cockpit" Philosophy** *(if everything glows, nothing is a warning)*  
**Code Integrity Rule:** 100% preservation of all standby scoring math, commuter/holiday/gauge modifiers, date-aware weather horizons, AeroDataBox/FIDS discovery, multi-person standby (`partySize > 1`), GitHub Gist sync schema, and Alaska Airlines ID90/myIDTravel ZED ticketing workflows.

---

## Executive Diagnosis: Why You Currently Have to "Study" the Screen

The underlying engine of the Non-Rev Flight Command Center is remarkably sophisticated—combining multi-branch weakest-link scoring, commuter corridor heuristics, 3-tier weather horizons, schedule verification, and 195-carrier ZED portal resolution.

However, **every feature added over time was promoted directly to Tier-1 chrome at equal visual volume**:
- **5 stacked horizontal bars** sit above the very first flight row (`Status Bar` → `Hub Ripple Bar` → `Panel Title Bar` → `Decision Banner` → `Plan Slot Bar + Add Plan Row` → `2-Row Unified Board Toolbar`). On a 900px laptop screen, **over 52% of vertical viewport height is consumed before the first flight leg appears**.
- **Color inflation ("Christmas Tree Cockpit"):** A single nominal `GO` flight row can simultaneously display **9 to 14 saturated colored pills/borders** (full-row Plan tint + glowing Plan tag + emerald `★ BEST PATH` + glowing `GO 95%` + emerald `✓ AERODATABOX` + amber `myIDTravel ↗` or blue `ID90 Travel ↗` + emerald `Forecast OK` + cyan/amber input labels + emerald `9.00x` ratio + emerald `Pos #2/2` + orange/amber `COMMUTER`/`HOLIDAY` flags). Because routine metadata (`✓ AERODATABOX`, `Forecast OK`, `ENGINE ACTIVE`, `AS Metal`, `PLAN A`) uses the exact same emerald/cyan/amber hues as operational verdicts and hazards, the eye cannot pre-attentively separate *signal* from *chrome*.
- **Permanent tax-form inputs:** Every leg row permanently renders **5 to 12 dark bordered `<input type="number">` boxes** (`J`, `W`, `Y`, `SB`, `Pos` / `P1..P8`) even when you are simply scanning options—yet there is **no visual seat-buffer gauge** comparing *open seats* against *your standby position*.
- **Unfiltered telemetry:** Both the 10-hub Ripple Strip and Right-Rail Airport Risk cards broadcast today's live tactical METAR ceilings/fog (`ANC DE-ICE`, `HND FOG`, `SEA MVFR 1400 ft`) with expanded raw ICAO text even when viewing a `SEA → SAN` trip **11 days in the future** where today's ceiling has zero effect on the trip.

---

## 1. Brutal Friction Audit (Exact Files, Selectors & Redundancies)

### 1.1 Top Status Bar (`index.html:22-105`, `css/layout.css:8-139`, `js/app.js:295-330`)
**14 distinct interactive/readout elements packed into a 60px header:**
1. **3× / 4× Duplicate Trip Status (`FIRM` / `LOOSE`):**
   - Rendered in `#active-trip-status-pill` (`index.html:51`),
   - Prefixed again inside `#active-trip-select` `<option>` text as `[FIRM] SEA → SAN...` (`js/app.js:306`),
   - Rendered a 3rd time in `#board-trip-subtitle` (`js/ui/routeTree.js:1090`),
   - Rendered a 4th time as `.trip-status-pill` (`FIRM / LISTED ⇄`) inside `.decision-banner` (`js/ui/routeTree.js:1142`).
2. **4× Duplicate Trip Start Date:**
   - Embedded inside `#active-trip-select` option label (`• 2026-12-22`),
   - Repeated immediately next to it in `#active-trip-date-pill` (`index.html:56`),
   - Repeated 80px lower in `#board-trip-subtitle` (`js/ui/routeTree.js:1091`),
   - Repeated per leg when dates differ.
3. **2× Duplicate Destructive Trip Delete Buttons Above the Fold:**
   - `#btn-delete-active-trip` trash icon in `.trip-bar` (`index.html:69`), AND
   - `[data-action="delete-active-trip"]` red `Delete` button inside `.decision-banner` (`js/ui/routeTree.js:1158`).
4. **2× Duplicate ZED Drawer Triggers:**
   - `#btn-open-zed-drawer` (`ZED SEA`) in `.sync-cluster` (`index.html:80`), AND
   - `[data-action="open-zed-drawer"]` (`ZED Partners`) in `.board-toolbar__right` (`js/ui/routeTree.js:1250`).
5. **Low-Frequency Sync & Install Plumbing in Primary Ops Chrome:**
   - `#btn-sync-pull` (`Pull`) and `#btn-sync-push` (`Push`) (`index.html:91-100`) occupy permanent header button slots right next to `#btn-sync-status`, even when `GIST AUTO-SYNC` is already active and debouncing pushes automatically every 3 seconds (`js/app.js:228`).
   - `#btn-install-pwa` (`Install`) (`index.html:101`) sits in the top-right corner as a bright accent button.
6. **Ticking Seconds Visual Jitter:**
   - `#clock-utc` and `#clock-local` (`js/ui/clock.js`) tick `HH:MM:SS` every second in high-contrast monospace at the top of the viewport. Seconds are unnecessary for standby gate decisions and create peripheral motion noise; `HH:MMZ` / `HH:MM PST` suffices.

### 1.2 Hub Ripple Monitor Strip (`index.html:108`, `js/ui/airportRisk.js:76-144`, `css/components.css:1560-1710`)
1. **Unfiltered 10-Hub Rainbow Unrelated to Active Trip or Date Horizon:**
   - `RIPPLE_HUBS` (`SEA`, `PAE`, `SFO`, `LAX`, `ANC`, `PDX`, `YVR`, `DTW`, `HND`, `NRT`) always renders 10 brightly bordered pills across the full screen width.
   - If the user's active trip is `SEA → SAN` on `2026-12-22` (11 days away), seeing red `ANC DE-ICE` and amber `HND FOG` / `NRT FOG` / `YVR WIND 24kt` creates false alarm fatigue and violates Question #2 (*"What could break THIS trip?"*).
2. **Duplicate Weather Refresh Buttons 60px Apart:**
   - `[data-action="ripple-refresh"]` (`↻ Refresh`) on the right end of `#hub-ripple-bar` (`js/ui/airportRisk.js:120`) sits directly above `#btn-refresh-wx` (`↻ Live WX/FAA`) in `#panel-risk .panel-header` (`index.html:157`).

### 1.3 Standby Engine Header, Decision Banner & Stacking Toolbars (`index.html:126-140`, `js/ui/routeTree.js:1082-1258`)
1. **Redundant Panel Title & Fake Status Badge (`index.html:127-138`):**
   - `MULTI-LEG ROUTE TREE & STANDBY ENGINE` is static boilerplate label text, paired with `.engine-live-pill` (`● ENGINE ACTIVE`)—a pulsing green badge that visually impersonates a `GO` verdict pill while conveying zero operational state (the client-side JS math engine is *always* active).
2. **Missing "Edit Trip" Button (Dead Hook Uncovered in Audit):**
   - `#modal-edit-trip` exists in `index.html:772`, and `js/ui/routeTree.js:1285` attaches a click listener to `[data-action="edit-active-trip"]` calling `handlers.onOpenEditTripModal()`—**yet no button with `data-action="edit-active-trip"` is rendered anywhere in `routeTree.js` or `index.html`!** Users currently have no direct button on the active trip hero to edit trip name, party size, target window, or strategy notes.
3. **Low-Yield KPI Triplet Boxes (`.decision-kpis`, `js/ui/routeTree.js:1184-1197`):**
   - Three large bordered KPI boxes (`1 GO`, `0 MARG`, `0 NO-GO`) consume ~220px on the right of `.decision-banner`, merely counting branches that are already listed immediately below. Meanwhile, the single number the user cares about most—**exact seat cushion (`+25 buffer`, `Pos #2 vs 27 open`)**—is absent from the hero lamp and buried in small text inside the table.
4. **3-Row Toolbar Pileup Below the Hero (`js/ui/routeTree.js:1202-1255`):**
   - **Row A (`.plan-slot-bar__overview`):** `PLANS (1/4):` + 4 slot pills (`PLAN A Primary Metal ×`, `PLAN B Alternate Gateway`, `PLAN C ZED Partner`, `PLAN D Next-Day / Co-Terminal`).
   - **Row B (`.plan-slot-bar__actions`):** Immediately repeats the empty slots a second time as full buttons (`+ Plan B (Alternate Gateway)`, `+ Plan C (ZED Partner)`, `+ Plan D (Next-Day / Co-Terminal)`).
   - **Row C & D (`.board-toolbar--unified`):** Two sub-bars containing `Load Table | Route Tree`, `+ Add Leg`, `Auto-Build Routes [ADB]`, `#btn-schedule-api` gear icon, `All Plans (1)`, `GO Only (1)`, `Plan A Only`, `? Ratio Key`, and `ZED Partners`.

### 1.4 Load Table & Route Tree Cards (`js/ui/routeTree.js:580-1080`, `css/components.css:3140-3750`)
1. **Full-Row Plan Color Washes Competing with Verdict Semantics (`css/components.css:3340-3460`):**
   - `.flight-strip--plan-A` (Cyan), `--plan-B` (Indigo), `--plan-C` (Violet), and `--plan-D` (Amber) tint the entire row background and border. Notice the collision: **Plan D uses Amber (`#fbbf24`), which is identical to `--caution-bright` (`MARGINAL` / `MOD` weather warning)!** A `GO` flight in Plan D looks visually cautionary at a glance.
2. **Green-on-Green Metadata Noise:**
   - `✓ AERODATABOX`, `AS Metal`, and `Forecast OK` all render as green/emerald pills alongside `★ BEST PATH`, `GO 95%`, `9.00x`, and `Pos #2/2 • +25 buffer`. When a flight is *not* clearing (`MARGINAL` or `NO-GO`), green `✓ AERODATABOX` and green `Forecast OK` pills still glow inside the row, diluting the warning.
3. **Permanent Number-Input Grid (`5–12` inputs per row in Table; `7–14` form fields per card in Route Tree):**
   - In `renderTableView` (`js/ui/routeTree.js:946-1049`), `J`, `W`, `Y`, `SB`, and `Pos` (or `P1..P8` when `partySize > 1`) render as permanent dark input boxes with overhead micro-labels on *every* row.
   - In `renderTreeView` (`js/ui/routeTree.js:670-816`), `.inline-calc-grid` permanently renders `Flight #`, `Aircraft`, `F/J Open`, `Prem W`, `Main Y`, `Standbys`, `My Stby Pos`, and a full-width `Priority / Boarding Code` `<select>` dropdown inside *every* leg card—duplicating `#modal-leg` (`Edit` button) and turning the visual route tree into stacked forms.
4. **No Visual Seat-Buffer Bar:**
   - Comparing `Y: 27`, `SB: 2`, `Pos: 2`, `9.00x`, and `+25 buffer` requires reading five separate numeric cells instead of seeing a single proportional bar (`[██░░░░░░░░] Pos #2 / 27 Seats (+25)`).

### 1.5 Right Rail: Airport & WX Risk (`index.html:143-164`, `js/ui/airportRisk.js:151-431`)
1. **240px of Above-the-Fold Setup & Diagnostic Boxes Before the First Airport Card:**
   - `.home-base-bar` (`HOME BASE ORIGIN: SEA PRIMARY | PAE ALT`, `airportRisk.js:173-196`) is a user-profile setting that almost never changes mid-trip, yet occupies prime top-of-rail space permanently.
   - `.wx-lookup-bar` (`MANUAL AIRPORT CHECK` input + button, `airportRisk.js:199-216`) stays permanently expanded.
   - `.feed-source-banner` (`LIVE FEEDS: FAA NAS (Proxy) • AviationWeather.gov • Open-Meteo`, `airportRisk.js:230-238`) is static system plumbing text.
2. **Raw ICAO METAR/TAF & Encyclopedia Blocks Expanded by Default (`airportRisk.js:362`):**
   - `<details class="metar-details" open>` defaults to **`open`** on every airport card! Each station dumps raw METAR strings, raw TAF strings, `Ops / Bottlenecks`, `Commuter Intel`, `Non-Rev Intel`, 3 metric boxes (`CEILING`, `VISIBILITY`, `WIND / GUST`), a 4-button `AUTO / LOW / MOD / HIGH` toggle, and a permanent 2-row `<textarea>`—forcing massive scrolling and causing header pill wrapping on narrow viewports.
3. **Horizon Mismatch Between Right Rail & Flight Rows:**
   - When a trip is 11 days out (`2026-12-22`), the flight row correctly shows `Forecast OK` (via Open-Meteo extended horizon), while the right rail right next to it blares a red/amber border on `SEA` (`Hub Disruption Risk: Moderate — Marginal VFR ceilings/vis (1400 ft)`) based on *today's* live METAR without framing that the trip itself is 11 days out.

---

## 2. Protected Logic & Feature Contract ("Leave Alone" List)

Every item below is part of the protected functional backbone and **MUST remain 100% intact** across Phase A and Phase B. No scoring math, storage schema, sync payload, API waterfall, or ZED resolution rule may be altered or removed.

### 2.1 Persistence, State Schema & Gist Sync Contract
| Module | Protected Keys, Exports & Behavior |
| :--- | :--- |
| **`localStorage` & `sessionStorage`** (`js/services/storage.js`) | `nrfcc_state_v1` (`SCHEMA_VERSION = 3`), `nrfcc_sync_config_v1` (PAT, Gist ID, `autoSync`, timestamps), `nrfcc_feed_config_v1` (Cloudflare proxy URL, live WX auto-refresh), `nrfcc_schedule_api_v1` (RapidAPI key, host, fallback AirLabs/AviationStack key), `sessionStorage['nrfcc_ratio_key_open']`. |
| **Root State Fields** (`storage.js`) | `schemaVersion`, `homeBase` (`'SEA'` \| `'PAE'`), `activeTripId`, `trips[]`, `zedCarriers[]`, `zedPortalUrls` (`{ myid, id90, flyzed }`), `learnedSchedules`, `rapidApiKey`, `customWxAirports[]`, `airportStates`, `updatedAt`. |
| **Normalization & Cleanup** (`storage.js`) | `normalizeTrip()`, `buildTripBranchesList()`, `purgeLegacySampleTrips()`, `pruneLearnedSchedules()` (45-day TTL / 120-entry cap), `exportStateJson()`. |
| **GitHub Gist Two-Way Sync** (`js/services/gistSync.js`) | `buildSyncPayload()` (strips transient live `wx`/`faa` telemetry while keeping `note`, `manualRiskOverride`, `stationMeta`), `createPrivateGist()`, `pushToGist()`, `pullFromGist()`, and 3-second debounced `scheduleAutoSync()` on state mutations (`js/app.js:228`). |

### 2.2 Standby Decision Engine, Multi-Position Standby & Weather Horizons
| Module | Protected Rules & Thresholds |
| :--- | :--- |
| **Verdict Thresholds & Overrides** (`js/engine/scoring.js`) | `evaluateLeg()` & `evaluateTripBranches()`: `GO >= 72`, `MARGINAL 45–71`, `NO-GO < 45` (or active commercial FAA Ground Stop/closure within tactical window). `AWAITING` until **both** `openY !== null` AND `standby !== null`. `gateStatus === 'CLEARED'` → `99% GO`; `gateStatus === 'CANCELED'` → `0% NO-GO`. |
| **Multi-Passenger Standby (`partySize > 1`)** (`scoring.js`) | `standbyPositions[]` array (`P1..P8`) + `syncLegacyStandbyPosition()`, `evaluateGroupPositions()` (`ALL_CLEAR`, `PARTIAL` split-group cap `50–68% MARGINAL`, `NONE_CLEAR`), sequential `"Fill 3, 4, 5"` modal helper. |
| **Operational Modifiers & Soft Cap** (`scoring.js`, `js/data/airports.js`) | `COMMUTER_HUB_PROFILES` (50+ hubs) & `HEAVY_COMMUTER_CORRIDORS` (70+ pairs); `evaluateCommuterPressure`, `evaluateBusinessHourAndDayRisk`, `evaluateHolidayPeakRisk` (combined `-12 pt` soft demand cap, damped to `0` on wide-open cushions); `evaluateAircraftGauge` (`RJ W&B` vs `WIDEBODY`); `evaluateCabinZedEligibility` (`Y-ONLY ZED` trap vs `J-ZED`); cross-carrier transfer buffer penalty (`X-CARRIER`); `opsFlags[]`; and full expandable `breakdown` ledger (`renderHeroScoreBreakdown` & `renderLegScoreBreakdownCard`). |
| **Branch Roll-Up & Round-Trip Handling** (`scoring.js`) | Weakest-link branch score (`round(0.82 * minScore + 0.18 * avgScore) - 4 * nonReturnConnections`), `RETURN` leg exclusion from layover penalties, `computeDestinationStayLabel()`, `bestBranch` selection. |
| **3-Tier Weather Horizon & FAA Filtering** (`js/services/weather.js`, `js/services/faaNas.js`) | `computeWeatherHorizon()` (`<= 36h` tactical live METAR/TAF + FAA NAS; `> 36h && <= 14d` extended Open-Meteo daily forecast; `> 14d` strategic deferred `0 pts`), `evaluateWindowDisruption()`, `isNonCommercialClosureReason()` filtering GA/PPR NOTAMs, 2-min FAA TTL cache, parallel `fetchLiveFeedsForAirports()`. |

### 2.3 Schedule Verification, Route Discovery & Alaska ZED Ticketing
| Module | Protected Capabilities |
| :--- | :--- |
| **3-Tier Flight Schedule Lookup** (`js/services/flightSchedule.js`) | `lookupFlightSchedule()` (verified `flight_date` cache fast-path → AeroDataBox RapidAPI → AirLabs/AviationStack → zero-key `/api/proxy?flight=` HTML parser → learned/trip cache), `verifiedSnapshot` provenance tracking (downgrading `scheduleSource` to `'manual'` only if flight/origin/dest/dates/times change), one-click `[data-action="verify-leg"]`. |
| **Route & FIDS Discovery** (`js/services/routeFinder.js`) | `discoverRouteOptions()` (5 parallel 12h FIDS windows, 3-min cache, `60m` domestic / `150m` international MCT, `<= 360m` max layover), `searchRouteFlights()`, `fetchAirportCarriers()`. |
| **Alaska ZED Portal Directory** (`js/data/zedCarriers.js`) | All 195 carriers (`OWN_METAL`: `AS/QX/HA`; `ID90`: `F9/SY/UA/Y4`; `BOTH`: `G4`; `MYID`: 187 carriers; `NONE`: `NK/SQ`), `jZed`, `r1Eligible`, `partnerEligible`, `warning` (Asiana `OZ` Dec 16, 2026), `DEFAULT_ZED_PORTAL_URLS` (`id90: 'https://www.id90travel.com/'`, `myid: 'https://fly.alaskasworld.com/SignIn/Login?ReturnUrl=%2F'`, `flyzed: 'https://www.flyzed.info/{IATA}'`), `resolveZedPortal()`. |
| **1-Click Smart ZED Ticketing** (`js/app.js:355-384`, `js/ui/zedDrawer.js`) | Delegated `[data-zed-ticket-portal]` click handler (opens configured portal URL in `_blank` + copies `"{FLIGHT} {ORIG}-{DEST} {DATE}"` to clipboard + non-blocking toast), `[data-action="open-zed-for-carrier"]` drawer focus, `AS Metal + ZED Only` filter in Auto-Build, ZED Drawer portal filters (`All`, `myIDTravel`, `ID90 Travel`, `J-Class ZED`), custom carrier override & portal base URL editor. |

### 2.4 Protected Static DOM IDs, Modals & Event Hooks
- **All 8 `<dialog>` Elements & Internal Form IDs (`index.html`):**
  1. `#modal-sync` (`#sync-settings-form`, `#gist-pat`, `#gist-id`, `#gist-autosync`, `#btn-create-gist`, `#btn-test-pull`, `#btn-clear-sync`, `#btn-export-json`)
  2. `#modal-leg` (`#leg-form`, `#leg-id`, `#leg-plan-slot`, `#leg-branch`, `#leg-flight`, `#btn-lookup-schedule`, `#leg-dep-date`, `#leg-arr-date`, `#btn-route-finder`, `#leg-route-results`, `#leg-origin`, `#leg-dest`, `#leg-dep`, `#leg-arr`, `#leg-aircraft`, `#leg-gate-status`, `#leg-priority`, `#leg-open-j`, `#leg-open-w`, `#leg-open-y`, `#leg-standby`, `#leg-standby-pos` / `#leg-pos-slots-grid`, `#leg-lfo`, `#leg-Layover` / `#leg-terminal-note`, `#leg-notes`, `#btn-delete-leg`)
  3. `#modal-new-trip` (`#new-trip-form` and all flight-lookup / route-search / schedule fields)
  4. `#modal-trips` (`#trips-portfolio-content`)
  5. `#modal-feeds` (`#feeds-settings-form`, `#proxy-base-url`, `#feeds-auto-refresh`)
  6. `#modal-schedule-api` (`#schedule-api-form`, `#rapidapi-key`, `#rapidapi-host`, `#fallback-schedule-provider`, `#fallback-schedule-key`)
  7. `#modal-auto-build` (`#auto-build-content`)
  8. `#modal-edit-trip` (`#edit-trip-form`, `#edit-trip-name`, `#edit-trip-type`, `#edit-trip-status`, `#edit-trip-party`, `#edit-trip-start-date`, `#edit-trip-return-date`, `#edit-trip-window`, `#edit-trip-notes`)
- **Core Shell & Delegated Attributes:**
  - `#app-shell`, `#clock-utc`, `#clock-local`, `#clock-local-tz`, `#active-trip-select`, `#btn-new-trip`, `#btn-trip-manager`, `#trip-count-badge`, `#btn-sync-status`, `#sync-dot`, `#sync-state-label`, `#sync-timestamp`, `#btn-sync-pull`, `#btn-sync-push`, `#btn-install-pwa`, `#hub-ripple-bar`, `#mobile-nav-nas-dot`, `#panel-board`, `#board-content`, `#panel-risk`, `#risk-content`, `#zed-drawer`, `#zed-drawer-backdrop`, `#toast-region`.
  - Delegated inline load attributes: `[data-inline-leg]`, `[data-inline-field]`, `[data-pos-index]` (including active focus restoration across re-renders in `js/app.js`), `initGlobalDatePickers()` on `input[type="date"]`, and Cloudflare Function `/functions/api/proxy.js`.

---

## 3. New Information Architecture & Progressive Disclosure Map

Every element on screen is assigned to a strict disclosure tier based on **frequency of use at the gate** and the **4 Gate-Side Glance Questions**.

```mermaid
flowchart TD
  subgraph T1["TIER 1: 3-Second Gate-Side Scan (Always Visible)"]
    Q1["Q1: Am I getting on?<br/>Hero Verdict + Seat Buffer Margin (+25 Seats • Pos #2/27)"]
    Q2["Q2: What could break it?<br/>Trip-Scoped Threat Strip + Active Bottleneck / WX Callouts Only"]
    Q3["Q3: What's my Plan B/C & how to ticket?<br/>Inline Plan A–D Comparison Tabs + 1-Click ID90 / myIDTravel Pills"]
    Q4["Q4: Fast Gate Numbers?<br/>Visual Seat-Buffer Gauge Bar + Tappable Load Readout Chip"]
  end

  subgraph T2["TIER 2: Contextual Expand / 1-Tap Gate Edit (On Demand)"]
    E1["1-Tap Inline Gate Load Editor<br/>(J / W / Y / SB / Pos or P1..PN + Tab/Stepper flow)"]
    E2["Why? Score Math Breakdown Ledger<br/>(Hero & Per-Leg modifier itemized table)"]
    E3["Station Detail Expand & Full 10-Hub Network Ripple<br/>(Raw METAR/TAF, Commuter Intel, Manual Risk Override, Notes)"]
  end

  subgraph T3["TIER 3: Ops Settings Popover & Reference Drawers (Tucked Away)"]
    S1["Ops & Sync Menu (⚙ / Sync Pill)<br/>Home Base (SEA/PAE) • Gist Pull/Push • Proxy & Schedule API • Install PWA"]
    S2["Reference Drawers & Modals<br/>ZED Partners Directory • ? Ratio Key • All Trips Portfolio • Edit Trip / Delete"]
  end

  T1 -->|"Tap chip / row control"| T2
  T1 -->|"Open utility menu / drawer"| T3
```

### 3.1 Tier-by-Tier Element Mapping

| UI Element / Feature | Current Location | New Tier & Placement | Clarity Win |
| :--- | :--- | :--- | :--- |
| **Overall Verdict + Score (`GO 95%`)** | `.decision-lamp` | **Tier 1:** Hero Verdict Card (Left Primary Instrument) | Larger tabular typography; zero competing green `ENGINE ACTIVE` pill above it. |
| **Seat Cushion (`+25 Seats • Pos #2 of 27`)** | Buried in Table Col 6 | **Tier 1:** Hero Verdict Sub-Readout **AND** Per-Row Visual Buffer Bar | Answers *"Am I getting on & by how much?"* in < 1 second. |
| **3 KPI Count Boxes (`1 GO / 0 MARG / 0 NO-GO`)** | `.decision-kpis` (220px right of Hero) | **Removed as big boxes** (folded into Plan A–D comparison tab badges) | Eliminates 3 large colored boxes that duplicated the Plan tabs right below them. |
| **Active Trip Title, Date, Party & Status** | Duplicated 3–4× across Header, Panel Title & Hero | **Tier 1:** Single clean Trip Selector in Header + concise metadata line in Hero (`Dec 22 • Party 1 • Firm • 1-Way`) | Removes 6 redundant pills/subtitles. |
| **`Edit Trip` Trigger (`#modal-edit-trip`)** | **Missing from UI** (dead hook!) | **Tier 1:** Clean `Edit Trip` button on Hero header | Restores ability to edit trip title, party size, dates & notes in 1 click. |
| **Trip `Delete` Button** | Duplicated twice above the fold | **Tier 3:** Inside `Edit Trip` modal footer & `All Trips` portfolio (with 2-tap confirm) | Stops accidental destructive actions & removes 2 red danger buttons from primary scan. |
| **Plan A–D Overview + `+ Plan B/C/D` + Plan Filter Chips** | 3 separate stacked rows (10+ buttons) | **Tier 1:** Single **Unified Plan Switcher & Comparison Bar** (`All (4)` \| `Plan A ★ GO 95%` \| `Plan B MARG 64%` \| `+ Plan C` \| `+ Plan D`) | Collapses 3 rows into 1 tactile comparison bar; empty slots act directly as `+ Plan` triggers. |
| **Open Seats & Standbys (`J/W/Y/SB/Pos`)** | 5–12 permanent `<input>` boxes per row | **Tier 1 Readout + Tier 2 Click-to-Edit:** Clean tabular readout + **Visual Buffer Bar** by default; 1 tap turns that leg's load cell into live `[J][W][Y][SB][Pos]` editor | Eliminates 35+ empty spreadsheet boxes when scanning 4 plans, while keeping 1-tap gate speed. |
| **1-Click ZED Ticketing (`myIDTravel ↗`, `ID90 Travel ↗`, `J-ZED`)** | Next to green `✓ AERODATABOX` pill | **Tier 1:** Dedicated carrier/ticketing slot under flight number; provenance muted to quiet `✓` or subtle `Verify ↻` | Ticketing button stands out immediately on every Plan B/C/D partner flight. |
| **Hub Ripple Strip (10 hubs)** | Full-width 10-pill rainbow bar | **Tier 1 (Trip-Scoped) + Tier 2 (Expand Network):** Shows active trip/connecting stations' horizon-matched threats + compact `NAS Network (10) ▾` pill to expand all 10 hubs | Eliminates irrelevant `HND FOG` / `ANC DE-ICE` noise on a future `SEA → SAN` trip. |
| **Right-Rail Airport Cards** | Raw METAR/TAF `<details open>` + textarea always open | **Tier 1 Summary + Tier 2 Accordion:** Horizon-badged compact card (`Forecast OK` vs `LIVE METAR`); auto-expands *only* if `HIGH` threat within 36h, otherwise click to expand METAR/Intel/Notes | Fits 4–6 trip stations cleanly above the fold with zero horizontal pill clipping. |
| **Home Base (`SEA / PAE`), `Proxy`, `Schedule API`, `Gist Pull/Push`, `Install`** | Scattered across Header, Board Toolbar & Top of Right Rail | **Tier 3:** Consolidated **Ops & Sync Popover / Settings Bar** in Header (`Base: SEA ▾`, `Sync Pill` expanding Pull/Push/Settings, `⚙ Feeds & API`) | Reclaims ~240px in Right Rail and declutters Header from 14 controls down to 6. |
| **`? Ratio Key` & `ZED Partners` Directory** | Duplicated in Header & Board Toolbar | **Tier 3:** Single `ZED` button in Header + subtle `?` trigger on Load/Buffer column header | Removes toolbar duplication while keeping reference 1 click away. |

---

## 4. Refined Visual Design System ("Dark Cockpit" Tokens & Schematics)

### 4.1 Strict Aviation Color Discipline
Modern flight decks (Airbus ECAM / Boeing EICAS) follow one unbreakable rule: **normal operational state is quiet slate/white; saturated color means an actionable condition or alert.**

1. **Neutral Chrome & Plan Structure (85% of pixels):**
   - **No full-row Plan A/B/C/D rainbow background washes.** Plan A, B, C, and D are structural groupings, not hazard levels. They will be distinguished by clean surface grouping, crisp typography (`PLAN A`, `PLAN B`), and subtle cool-slate architectural left accents—never Amber (which collided with `MARGINAL`) or glowing neon borders.
   - **Quiet Provenance & Nominal Weather:** Schedule verification (`✓ Verified`) and nominal weather (`Forecast OK` / `VFR`) shift from glowing emerald pills to quiet secondary slate text with a tiny muted check/dot. **Silence = Nominal.**
2. **Saturated Semantic Colors (Reserved Strictly for 4 Meanings):**
   - **Emerald (`--go: #10b981`):** `GO` verdicts, `★ BEST PATH` indicator, positive seat-buffer gauge fill, and `CLEARED` status.
   - **Amber (`--caution: #f59e0b`):** `MARGINAL` verdicts, tight buffer gauge (`0 to +3` seats / partial group clear), active `MOD` weather/commuter bottlenecks, and **`myIDTravel ↗`** ticketing CTA (subtle outline/amber glyph).
   - **Crimson (`--nogo: #ef4444`):** `NO-GO` verdicts, `Pos > Open Seats` deficit bar, FAA Ground Stop / `HIGH` WX / `LFO` (Last Flight Out) hazard flags, and `CANCELED`.
   - **Electric Cyan / Indigo (`--accent: #38bdf8` / `#60a5fa`):** Primary interactive focus, `+ New Trip` / `Auto-Build` primary action, and **`ID90 Travel ↗`** ticketing CTA.

### 4.2 Proposed CSS Tokens (`css/tokens.css`)

```css
:root {
  /* 1. Surface Elevation Hierarchy (replaces heavy 1px nested box borders) */
  --surface-0: #060911;                 /* App canvas */
  --surface-1: #0b111e;                 /* Primary panel container */
  --surface-2: #111a2e;                 /* Flight row / airport card resting surface */
  --surface-2-hover: #16223b;           /* Interactive row / card hover */
  --surface-3: #1c2b4a;                 /* Active popover / inline load editor / selected tab */
  --surface-recessed: #070b14;          /* Recessed gauge track & active inputs */

  /* Hairlines: whisper-quiet by default */
  --hairline-subtle: rgba(148, 163, 184, 0.08);
  --hairline-default: rgba(148, 163, 184, 0.15);
  --hairline-focus: rgba(56, 189, 248, 0.55);

  /* 2. Avionics Typographic Scale (strictly tabular numerals) */
  --font-num-settings: 'tnum' 1, 'zero' 1;
  --text-hero-verdict: clamp(1.5rem, 2.2vw, 1.85rem); /* 24–30px bold verdict/score */
  --text-data-xl: 1.25rem;              /* 20px — Open seats, Standby count, Buffer delta */
  --text-data-md: 0.9375rem;            /* 15px — Flight #, Dep/Arr times, City pair */
  --text-body: 0.8125rem;               /* 13px — Summaries, notes, modal inputs */
  --text-label: 0.6875rem;              /* 11px — Uppercase quiet column/field labels */
  --tracking-label: 0.07em;

  /* 3. Text Hierarchy */
  --ink-primary: #f8fafc;               /* High-contrast data numerals & flight IDs */
  --ink-secondary: #94a3b8;             /* Aircraft type, nominal WX, timestamps */
  --ink-quiet: #64748b;                 /* Micro-labels, provenance checkmarks */

  /* 4. Semantic Signal Tokens (ONLY for Verdicts, Threats, Buffer Gauges & CTAs) */
  --sig-go: #10b981;
  --sig-go-surface: rgba(16, 185, 129, 0.12);
  --sig-caution: #f59e0b;
  --sig-caution-surface: rgba(245, 158, 11, 0.12);
  --sig-nogo: #ef4444;
  --sig-nogo-surface: rgba(239, 68, 68, 0.13);
  --sig-action: #38bdf8;
  --sig-action-surface: rgba(56, 189, 248, 0.12);
}
```

### 4.3 Target Layout & Component Schematics

#### A. Streamlined Top Header + Trip-Contextual Threat Strip + Hero Verdict
```text
┌──────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ ✦ NON-REV OPS   17:51Z │ 09:51 PST   [ SEA → SAN (AS 621) · Dec 22 ▾ ] [+ New] [Trips 6]   [ZED] [● Synced ▾] [⚙] │
├──────────────────────────────────────────────────────────────────────────────────────────────────────┤
│ TRIP STATIONS (Dec 22 · 11d Fcst):  ● SEA Forecast OK   ● SAN Forecast OK     │ NAS Live (10 hubs) ▾ │
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘

┌─ HERO VERDICT (3-Second Answer to Q1 & Q2) ──────────────────────────────────────────────────────────┐
│ ┌───────────────┐  SEA → SAN (AS 621)                        [Edit Trip] [Auto-Build] [+ Add Leg]    │
│ │   GO · 95%    │  Dec 22, 2026 · Party of 1 · Firm / Listed ⇄ · Direct 1-Way · ✓ Verified          │
│ │  +25 BUFFER   │  ██████████████████░░  Pos #2 of 2 listed vs 27 Open Seats (9.00x) · [Why? ⓘ]      │
│ └───────────────┘  Best Path: Plan A (AS 621 nonstop, arr 15:45). No active WX/FAA threats for Dec 22.│
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

#### B. Unified Plan Switcher & Clean Flight Strip (Read Mode vs. 1-Tap Gate Edit Mode)
```text
┌─ UNIFIED PLAN COMPARISON BAR (Replaces 3 stacked toolbars) ──────────────────────────────────────────┐
│ [All Plans (3)]  [ PLAN A ★ · GO 95% · +25 ]  [ PLAN B · GO 81% · +11 ]  [ + Plan C ]  [ + Plan D ]  │
│                                                                      [GO Only]  [Table │ Tree]  [?]  │
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘

── FLIGHT ROW: DEFAULT READ MODE (Zero Input-Box Clutter, Instant Visual Buffer) ──────────────────────
┌──────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ PLAN A ★  │ AS 621          │ SEA → SAN   │ Forecast OK │  27 OPEN · 2 STBY · POS #2   │ —    │ ···  │
│ [GO 95% ⓘ]│ B737-900 · ✓ADB │ 12:55–15:45 │ (11d out)   │  [██░░░░░░░░░░] +25seats ✎   │      │      │
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ PLAN B    │ UA 1550         │ DTW → SFO   │ ⚠ DTW SNOW  │  14 OPEN · 9 STBY · POS #6   │ COMM │ ···  │
│ [MARG 64%]│ A319 · ✓ADB     │ 08:25–10:55 │ SFO OK      │  [████████░░░░] +8 seats ✎   │ PEAK │      │
│           │ [ID90 Travel ↗] │             │             │  (J0 · W2 · Y14)             │      │      │
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘

── FLIGHT ROW: AFTER TAPPING THE LOAD MODULE (Tier 2 Inline Gate Quick-Edit) ──────────────────────────
             ... │  [J: 0] [W: 2] [Y: 14]  │  [SB: 9] [Pos: 6]   [Done ✓]  (Live recalculates on type)
```
*(When `partySize > 1`, tapping the load module reveals `[P1] [P2] ... [PN]` right inline using the exact existing `data-inline-field="standbyPositions"` + `data-pos-index` contract, while Read Mode displays `P1 #3 · P2 #4 → All Clear (+10)` or `⚠ Split Risk (1/2 clear)`.)*

---

## 5. Implementation Sequence (Clean 2-Phase Execution)

### Phase A: Shell, Quiet Header, Contextual Hub Strip, Hero Verdict & Unified Plan Switcher
**Goal:** Cut vertical chrome above the flight list by **~45%**, eliminate all 3×/4× status/date/delete/ZED redundancies, restore the missing `Edit Trip` button, and establish the Dark Cockpit token hierarchy.

1. **`css/tokens.css` & `css/layout.css`:**
   - Introduce `--surface-0..3`, whisper-quiet hairlines, tabular numeral scale (`--text-hero-verdict`, `--text-data-xl`), and neutral chrome styling while keeping backward-compatible aliases for all existing modal classes.
   - Streamline `.status-bar` (`HH:MMZ` / `HH:MM LCL` without seconds jitter; clean trip switcher without duplicate `#active-trip-date-pill` or header trash icon).
2. **`index.html` & `js/app.js` (Header & Consolidated Ops/Sync Controls):**
   - Consolidate low-frequency plumbing (`Home Base SEA/PAE`, manual `Pull`/`Push`, `Proxy / Live Feeds`, `Schedule API`, `Install PWA`) into clean header popover/menu triggers while **keeping every existing button ID in the DOM** (`#btn-sync-pull`, `#btn-sync-push`, `#btn-feed-settings`, `#btn-install-pwa`, etc.) so zero JS bindings break.
   - Remove the redundant `MULTI-LEG ROUTE TREE & STANDBY ENGINE` + pulsing green `ENGINE ACTIVE` banner header (`index.html:127-138`) so the Hero Verdict Card sits immediately at the top of `#panel-board`.
3. **`js/ui/airportRisk.js` (`renderHubRippleStrip`):**
   - Refactor the top strip to be **Trip-Contextual first**: highlight stations on the active trip (and active threats within the trip's date horizon), and collapse non-trip network hubs behind an inline expandable `NAS Network (10) ▾` toggle pill.
4. **`js/ui/routeTree.js` (Hero Verdict Card & Unified Plan Switcher Bar):**
   - Redesign `.decision-banner` around **Q1 & Q2**: large Verdict + Score, prominent **Seat Buffer Margin readout + mini gauge** (`+25 Seat Buffer • Pos #2 of 27 Open`), single clean metadata line, restored **`Edit Trip`** button (`data-action="edit-active-trip"`), and active-only bottleneck/threat callout (removing the 3 redundant `.decision-kpis` count boxes and duplicate hero `Delete` button—moving `Delete Trip` safely into `#modal-edit-trip` / `#modal-trips`).
   - Merge `.plan-slot-bar` (2 rows) + `.board-toolbar` plan filters into a single **Unified Plan Comparison & Action Bar** where populated plans show live verdict + buffer (`Plan A ★ GO 95%`) and empty slots appear inline as compact `+ Plan B / C / D` triggers.

**Phase A Verification Gate:**
- Syntax check all modified ES modules + run full `scoring.js` / `storage.js` / `zedCarriers.js` automated regression suite.
- Verify every modal (`#modal-sync`, `#modal-edit-trip`, `#modal-new-trip`, `#modal-trips`, `#modal-feeds`, `#modal-schedule-api`, `#modal-auto-build`, `#zed-drawer`) opens and saves identically.

---

### Phase B: Flight Strips, Visual Buffer Gauges, 1-Tap Gate Load Editor, Right-Rail Threats & Mobile Gate Mode
**Goal:** Nail **Q3 & Q4**—replace permanent input-box clutter and neon row washes with avionics-grade visual seat-buffer bars, 1-tap inline load editing, prominent ZED ticketing pills, and a horizon-aware Right Rail.

1. **`js/ui/routeTree.js` & `css/components.css` (Flight Rows & Route Tree Cards):**
   - Replace full-row Plan A–D rainbow washes with clean `--surface-2` elevation cards/rows, grouping legs under crisp Plan headers or left architectural spines, reserving saturated emerald/amber/crimson strictly for verdicts, buffer bars, and active hazard flags.
   - Mute nominal metadata (`✓ ADB` checkmark instead of green pill; quiet `Forecast OK` text instead of green pill) so **`myIDTravel ↗`**, **`ID90 Travel ↗`**, **`J-ZED`**, **`LFO`**, and **`WX/FAA`** alerts pop immediately.
   - Build the **Visual Seat-Buffer Gauge Bar** component (`renderSeatBufferGauge(leg, ev, partySize)`) showing proportional *Demand/Pos vs. Bookable Seats* + bold tabular buffer (`+25` / `-2` / `Split 1/2`).
   - Implement **Tier-2 Click-to-Edit Gate Loads** (`uiState.editingLoadsLegId`):
     - **Default Read State:** Crisp tappable summary (`27 Open · 2 Stby · Pos #2` + Buffer Bar, or `+ Enter Gate Loads` prompt if `AWAITING`).
     - **Active Edit State (1 tap / click):** Expands `[J] [W] [Y] [SB] [Pos / P1..PN]` inputs (plus mobile `- / +` quick steppers) in-place using the exact `[data-inline-leg]`, `[data-inline-field]`, and `[data-pos-index]` attributes, auto-focusing `Y` (or the tapped metric) with smooth `Tab` / `Enter` / `Done` dismissal.
   - Clean up **Route Tree View (`renderTreeView`)** so cards show visual connection flow, layover buffers, ZED portal CTAs, and the same 1-tap load editor instead of 8 permanent form fields per card.
2. **`js/ui/airportRisk.js` & `css/components.css` (Horizon-Aware Threat Rail):**
   - Relocate `HOME BASE ORIGIN (SEA / PAE)` and `LIVE FEEDS` diagnostic box out of the top of `#panel-risk`; turn `Manual Airport Check` into a compact inline search bar.
   - Frame each airport card by the **active trip's weather horizon** (clearly tagging when live METAR is *Current Station Ops* vs *Trip Day Forecast*), sort active threats first, and default `<details class="metar-details">` to **collapsed** on nominal `LOW` stations (auto-opening only on `HIGH` threats or user click, persisted per session in `uiState`).
3. **Mobile Gate-Side Ergonomics (`css/layout.css`, `css/components.css`) & `sw.js`:**
   - Optimize `< 768px` flight cards into a **one-thumb Gate Card** (Row 1: Plan + Flight + Times + Verdict; Row 2: Visual Seat-Buffer Bar + 1-tap Load Stepper; Row 3: Active Threats + 1-click `ID90` / `myIDTravel` button).
   - Bump `CACHE_VERSION` in `sw.js` so PWA clients pick up the redesigned UI immediately.

**Phase B Verification Gate:**
- Automated unit & DOM contract verification across `partySize = 1` and `partySize > 1`, `AWAITING` / `GO` / `MARGINAL` / `NO-GO` / `CLEARED` / `CANCELED` states, ZED smart-copy ticketing links, Gist sync round-trip payload check, and mobile/desktop viewport overflow audit.
