/**
 * Flight Schedule Lookup & Auto-Population Service
 * Two-tier pipeline:
 *   Tier A: Optional Live Schedule API (AirLabs or AviationStack) via Cloudflare Proxy (/api/proxy?url=)
 *   Tier B: Zero-Config Learned Schedule Cache (pre-seeded from presets + updated on every leg save/edit)
 * Handles same-day domestic flights, overnight red-eyes (+1 day), and International Date Line rollovers.
 */

import { ROUTE_PRESETS } from '../data/presets.js';
import { buildFeedUrl } from './faaNas.js';
import { normalizeDateISO } from '../ui/datePicker.js';

const AIRLABS_SCHEDULES_URL = 'https://airlabs.co/api/v9/schedules';
const AVIATIONSTACK_FLIGHTS_URL = 'https://api.aviationstack.com/v1/flights';

// East-Asia / Oceania hubs that cross the International Date Line westbound (+1 day) from North America / Hawaii
const WEST_PACIFIC_DATELINE_AIRPORTS = new Set([
  'HND', 'NRT', 'KIX', 'NGO', 'FUK', 'CTS', 'OKA',
  'ICN', 'GMP', 'TPE', 'HKG', 'MFM', 'PVG', 'PEK', 'PKX', 'CAN',
  'SIN', 'BKK', 'MNL', 'SGN', 'HAN', 'KUL', 'CGK',
  'SYD', 'MEL', 'BNE', 'AKL', 'CHC', 'NAN', 'GUM'
]);

const AMERICAS_PACIFIC_ORIGINS = new Set([
  'SEA', 'PAE', 'PDX', 'SFO', 'LAX', 'SAN', 'SJC', 'OAK', 'SMF',
  'YVR', 'YYC', 'ANC', 'HNL', 'OGG', 'KOA', 'LIH',
  'DTW', 'PHX', 'TPA', 'SRQ', 'MSP', 'ORD', 'DFW', 'IAH', 'DEN', 'SLC', 'LAS',
  'ATL', 'JFK', 'EWR', 'BOS', 'IAD', 'YYZ', 'YUL'
]);

/**
 * Normalize flight codes: strip spaces/dashes, uppercase carrier + digits.
 * Example: "as 622" -> { compact: "AS622", display: "AS 622", carrier: "AS", number: "622" }
 */
export function normalizeFlightCode(raw) {
  const cleaned = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleaned) {
    return { compact: '', display: '', carrier: '', number: '' };
  }

  // Standard 2-char IATA carrier (e.g., AS, DL, B6, F9, 9E) + 1-4 digits
  let match = cleaned.match(/^([A-Z]{2}|[A-Z]\d|\d[A-Z])(\d{1,4})[A-Z]?$/);
  if (!match) {
    // Fallback for 3-char ICAO carrier (e.g., ASA622, DAL167)
    match = cleaned.match(/^([A-Z]{3})(\d{1,4})[A-Z]?$/);
  }
  if (!match) {
    return { compact: cleaned, display: cleaned, carrier: cleaned.slice(0, 2), number: '' };
  }

  const carrier = match[1];
  const number = String(parseInt(match[2], 10)); // strip leading zeros consistently (e.g., JL 001 -> JL 1)
  return {
    compact: `${carrier}${number}`,
    display: `${carrier} ${number}`,
    carrier,
    number
  };
}

/**
 * Add signed day offset (+0, +1, -1) to a YYYY-MM-DD date string safely in UTC.
 */
export function addDaysISO(dateISO, dayOffset = 0) {
  const norm = normalizeDateISO(dateISO);
  if (!norm) return '';
  const offset = Number(dayOffset) || 0;
  if (offset === 0) return norm;
  const [y, m, d] = norm.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offset));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Compute exact integer day difference (arrDate - depDate).
 */
export function diffDaysISO(depDateISO, arrDateISO) {
  const d1 = normalizeDateISO(depDateISO);
  const d2 = normalizeDateISO(arrDateISO);
  if (!d1 || !d2) return null;
  const [y1, m1, day1] = d1.split('-').map(Number);
  const [y2, m2, day2] = d2.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, day1);
  const t2 = Date.UTC(y2, m2 - 1, day2);
  return Math.round((t2 - t1) / 86400000);
}

function parseMinutesOfDay(hhmm) {
  if (!hhmm || !String(hhmm).includes(':')) return null;
  const [h, m] = String(hhmm).split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

/**
 * Infer arrival date offset (+0, +1, -1) from origin/dest geography and local dep/arr times.
 * Correctly detects:
 * - Westbound transpacific International Date Line crossings (e.g. SEA -> HND/NRT => +1 day)
 * - Eastbound transpacific crossings (e.g. HND/NRT -> SEA => +0 or -1 day)
 * - Overnight red-eyes where arrival local time is earlier than departure local time (+1 day)
 */
export function inferDayOffset({ origin = '', dest = '', dep = '', arr = '', depDate = '', arrDate = '' } = {}) {
  const explicitDiff = diffDaysISO(depDate, arrDate);
  if (explicitDiff !== null && explicitDiff >= -1 && explicitDiff <= 2 && explicitDiff !== 0) {
    return explicitDiff;
  }

  const orig = String(origin || '').trim().toUpperCase();
  const dst = String(dest || '').trim().toUpperCase();
  const depMin = parseMinutesOfDay(dep);
  const arrMin = parseMinutesOfDay(arr);

  // Westbound across International Date Line (Americas/Hawaii -> Japan/Asia/Oceania): always +1 calendar day
  if (AMERICAS_PACIFIC_ORIGINS.has(orig) && WEST_PACIFIC_DATELINE_AIRPORTS.has(dst)) {
    return 1;
  }

  // Eastbound across International Date Line (Japan/Asia -> Americas/Hawaii): typically arrives same calendar day (+0)
  if (WEST_PACIFIC_DATELINE_AIRPORTS.has(orig) && AMERICAS_PACIFIC_ORIGINS.has(dst)) {
    if (depMin !== null && arrMin !== null && depMin < 480 && arrMin > 1080) {
      return -1;
    }
    return 0;
  }

  // Standard overnight / red-eye rollover (arr local time earlier than dep local time)
  if (depMin !== null && arrMin !== null && arrMin < depMin) {
    return 1;
  }

  return 0;
}

/**
 * Pre-seed learnedSchedules dictionary from all built-in route presets.
 */
export function seedLearnedSchedulesFromPresets() {
  const map = {};
  for (const preset of ROUTE_PRESETS) {
    for (const base of ['SEA', 'PAE']) {
      const trip = preset.build(base);
      for (const leg of trip.legs || []) {
        const norm = normalizeFlightCode(leg.flight);
        if (!norm.compact) continue;
        if (!map[norm.compact]) {
          map[norm.compact] = {
            flight: norm.display,
            carrier: norm.carrier,
            origin: (leg.origin || '').toUpperCase(),
            dest: (leg.dest || '').toUpperCase(),
            dep: leg.dep || '',
            arr: leg.arr || '',
            dayOffset: inferDayOffset(leg),
            aircraft: (leg.aircraft || '').toUpperCase(),
            source: 'preset',
            updatedAt: null
          };
        }
      }
    }
  }
  return map;
}

/**
 * Record/update a flight schedule entry whenever a user adds or edits a leg.
 */
export function recordLearnedSchedule(learnedSchedules, leg) {
  if (!learnedSchedules || typeof learnedSchedules !== 'object' || !leg?.flight) return learnedSchedules;
  const norm = normalizeFlightCode(leg.flight);
  if (!norm.compact || !leg.dep || !leg.arr) return learnedSchedules;

  const explicitDiff = diffDaysISO(leg.depDate, leg.arrDate);
  const dayOffset = explicitDiff !== null && explicitDiff >= -1 && explicitDiff <= 2
    ? (explicitDiff === 0 ? inferDayOffset({ origin: leg.origin, dest: leg.dest, dep: leg.dep, arr: leg.arr }) : explicitDiff)
    : inferDayOffset(leg);

  // If user explicitly set same-day depDate & arrDate on a non-dateline flight, keep 0;
  // if user explicitly set +1 or -1, honor explicitDiff verbatim.
  const finalOffset = explicitDiff !== null && explicitDiff >= -1 && explicitDiff <= 2
    ? explicitDiff
    : dayOffset;

  learnedSchedules[norm.compact] = {
    flight: norm.display,
    carrier: norm.carrier || (leg.carrier || '').toUpperCase(),
    origin: (leg.origin || '').trim().toUpperCase(),
    dest: (leg.dest || '').trim().toUpperCase(),
    dep: leg.dep,
    arr: leg.arr,
    dayOffset: finalOffset,
    aircraft: (leg.aircraft || '').trim().toUpperCase(),
    source: 'learned',
    updatedAt: new Date().toISOString()
  };

  return learnedSchedules;
}

function extractHHMM(dateTimeStr) {
  if (!dateTimeStr) return '';
  const m = String(dateTimeStr).match(/(\d{2}:\d{2})/);
  return m ? m[1] : '';
}

function extractDatePart(dateTimeStr) {
  if (!dateTimeStr) return '';
  const m = String(dateTimeStr).match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}

/**
 * Parse AirLabs or AviationStack schedule response into normalized schedule object.
 */
export function parseLiveScheduleResponse(provider, data, fallbackFlightDisplay) {
  if (!data || typeof data !== 'object') return null;

  if (provider === 'aviationstack') {
    const item = Array.isArray(data.data) ? data.data[0] : null;
    if (!item || !item.departure || !item.arrival) return null;

    const depStr = item.departure.scheduled || item.departure.estimated || '';
    const arrStr = item.arrival.scheduled || item.arrival.estimated || '';
    const dep = extractHHMM(depStr);
    const arr = extractHHMM(arrStr);
    if (!dep || !arr) return null;

    const origin = (item.departure.iata || '').toUpperCase();
    const dest = (item.arrival.iata || '').toUpperCase();
    const depDatePart = extractDatePart(depStr);
    const arrDatePart = extractDatePart(arrStr);
    const apiDiff = diffDaysISO(depDatePart, arrDatePart);
    const dayOffset = apiDiff !== null ? apiDiff : inferDayOffset({ origin, dest, dep, arr });
    const aircraft = (item.aircraft?.iata || item.aircraft?.icao || '').toUpperCase();

    return {
      flight: item.flight?.iata ? normalizeFlightCode(item.flight.iata).display : fallbackFlightDisplay,
      origin,
      dest,
      dep,
      arr,
      dayOffset,
      aircraft
    };
  }

  // Default: AirLabs (/v9/schedules)
  const list = Array.isArray(data.response) ? data.response : (data.response ? [data.response] : []);
  const item = list[0];
  if (!item) return null;

  const depStr = item.dep_time || item.dep_estimated || '';
  const arrStr = item.arr_time || item.arr_estimated || '';
  const dep = extractHHMM(depStr);
  const arr = extractHHMM(arrStr);
  if (!dep || !arr) return null;

  const origin = (item.dep_iata || '').toUpperCase();
  const dest = (item.arr_iata || '').toUpperCase();
  const depDatePart = extractDatePart(depStr);
  const arrDatePart = extractDatePart(arrStr);
  const apiDiff = diffDaysISO(depDatePart, arrDatePart);
  const dayOffset = apiDiff !== null ? apiDiff : inferDayOffset({ origin, dest, dep, arr });
  const aircraft = (item.aircraft_icao || item.aircraft_iata || '').toUpperCase();

  return {
    flight: item.flight_iata ? normalizeFlightCode(item.flight_iata).display : fallbackFlightDisplay,
    origin,
    dest,
    dep,
    arr,
    dayOffset,
    aircraft
  };
}

/**
 * Tier A: Query live schedule API via Cloudflare Proxy (or direct if proxy disabled).
 */
async function fetchLiveScheduleApi(normFlight, depDate, scheduleApiConfig, feedConfig) {
  const apiKey = (scheduleApiConfig?.apiKey || '').trim();
  if (!apiKey) return { ok: false, skipped: true };

  const provider = scheduleApiConfig?.provider === 'aviationstack' ? 'aviationstack' : 'airlabs';
  const targetUrl = provider === 'aviationstack'
    ? `${AVIATIONSTACK_FLIGHTS_URL}?access_key=${encodeURIComponent(apiKey)}&flight_iata=${encodeURIComponent(normFlight.compact)}${depDate ? `&flight_date=${encodeURIComponent(depDate)}` : ''}`
    : `${AIRLABS_SCHEDULES_URL}?api_key=${encodeURIComponent(apiKey)}&flight_iata=${encodeURIComponent(normFlight.compact)}`;

  // Always prefer Cloudflare proxy if configured (defaulting to /api/proxy?url= when useProxy is enabled)
  const proxyCfg = feedConfig?.useProxy
    ? feedConfig
    : { useProxy: true, proxyUrl: feedConfig?.proxyUrl || '/api/proxy?url=' };

  const urlsToTry = [buildFeedUrl(targetUrl, proxyCfg)];
  if (!feedConfig?.useProxy) {
    urlsToTry.push(targetUrl);
  }

  for (const url of urlsToTry) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
      clearTimeout(timer);
      if (!res.ok) continue;
      const json = await res.json();
      if (json?.error) continue;
      const parsed = parseLiveScheduleResponse(provider, json, normFlight.display);
      if (parsed) {
        return { ok: true, provider, schedule: parsed };
      }
    } catch {
      clearTimeout(timer);
    }
  }

  return { ok: false, error: 'Live schedule API unavailable or returned no match' };
}

/**
 * Tier B: Lookup in learnedSchedules dictionary and existing saved trips.
 */
function lookupLearnedOrSavedTrips(normFlight, learnedSchedules = {}, trips = []) {
  // 1. Direct match in learnedSchedules
  if (learnedSchedules && learnedSchedules[normFlight.compact]) {
    return learnedSchedules[normFlight.compact];
  }

  // 2. Scan saved trips for matching flight number
  for (const trip of trips || []) {
    for (const leg of trip.legs || []) {
      const legNorm = normalizeFlightCode(leg.flight);
      if (legNorm.compact === normFlight.compact && leg.dep && leg.arr) {
        return {
          flight: legNorm.display,
          origin: (leg.origin || '').toUpperCase(),
          dest: (leg.dest || '').toUpperCase(),
          dep: leg.dep,
          arr: leg.arr,
          dayOffset: inferDayOffset(leg),
          aircraft: (leg.aircraft || '').toUpperCase()
        };
      }
    }
  }

  // 3. Fallback to built-in preset seeds
  const presetSeeds = seedLearnedSchedulesFromPresets();
  if (presetSeeds[normFlight.compact]) {
    return presetSeeds[normFlight.compact];
  }

  return null;
}

/**
 * Main two-tier schedule lookup entry point.
 */
export async function lookupFlightSchedule({
  flight,
  depDate = '',
  learnedSchedules = {},
  trips = [],
  scheduleApiConfig = {},
  feedConfig = {}
} = {}) {
  const norm = normalizeFlightCode(flight);
  if (!norm.compact || !norm.number) {
    return {
      found: false,
      source: 'invalid',
      message: 'Enter a valid flight # (e.g. AS 622 or DL 167)',
      schedule: null
    };
  }

  const normalizedDepDate = normalizeDateISO(depDate);

  // Tier A: Try live schedule API if an API key is configured
  const live = await fetchLiveScheduleApi(norm, normalizedDepDate, scheduleApiConfig, feedConfig);
  if (live.ok && live.schedule) {
    const arrDate = normalizedDepDate ? addDaysISO(normalizedDepDate, live.schedule.dayOffset) : '';
    return {
      found: true,
      source: 'live',
      message: `✓ Filled from live schedule (${live.provider === 'aviationstack' ? 'AviationStack' : 'AirLabs'})`,
      schedule: {
        ...live.schedule,
        compact: norm.compact,
        depDate: normalizedDepDate,
        arrDate
      }
    };
  }

  // Tier B: Fallback to zero-config learnedSchedules + saved trips + presets
  const cached = lookupLearnedOrSavedTrips(norm, learnedSchedules, trips);
  if (cached) {
    const dayOffset = typeof cached.dayOffset === 'number'
      ? cached.dayOffset
      : inferDayOffset(cached);
    const arrDate = normalizedDepDate ? addDaysISO(normalizedDepDate, dayOffset) : '';
    const offsetNote = dayOffset > 0 ? ` (+${dayOffset}d)` : dayOffset < 0 ? ` (${dayOffset}d)` : '';
    return {
      found: true,
      source: 'cache',
      message: `✓ Filled from saved flight history${offsetNote}`,
      schedule: {
        ...cached,
        flight: norm.display,
        compact: norm.compact,
        dayOffset,
        depDate: normalizedDepDate,
        arrDate
      }
    };
  }

  return {
    found: false,
    source: 'none',
    message: 'No schedule cached — enter times once to save for future lookups',
    schedule: null
  };
}
