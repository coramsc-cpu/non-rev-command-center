/**
 * Flight Schedule Lookup & Auto-Population Service
 * Three-tier pipeline:
 *   Tier A: Configured Live Schedule API (AirLabs / AviationStack) via Cloudflare Proxy (/api/proxy?url=)
 *   Tier B: Zero-Key Public Schedule Resolver (/api/proxy?flight=AS313&date=YYYY-MM-DD)
 *   Tier C: Zero-Config Learned Schedule Cache (pre-seeded from presets + updated on every successful lookup or leg save)
 * Handles same-day domestic flights, overnight red-eyes (+1 day), and International Date Line rollovers.
 */

import { buildFeedUrl } from './faaNas.js';
import { normalizeDateISO } from '../ui/datePicker.js';

const AERODATABOX_HOST = 'aerodatabox.p.rapidapi.com';
const AERODATABOX_FLIGHT_URL = `https://${AERODATABOX_HOST}/flights/number`;
const AIRLABS_SCHEDULES_URL = 'https://airlabs.co/api/v9/schedules';
const AIRLABS_FLIGHT_URL = 'https://airlabs.co/api/v9/flight';
const AVIATIONSTACK_FLIGHTS_URL = 'https://api.aviationstack.com/v1/flights';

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

export function normalizeFlightCode(raw) {
  const cleaned = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleaned) {
    return { compact: '', display: '', carrier: '', number: '' };
  }

  let match = cleaned.match(/^([A-Z]{2}|[A-Z]\d|\d[A-Z])(\d{1,4})[A-Z]?$/);
  if (!match) {
    match = cleaned.match(/^([A-Z]{3})(\d{1,4})[A-Z]?$/);
  }
  if (!match) {
    return { compact: cleaned, display: cleaned, carrier: cleaned.slice(0, 2), number: '' };
  }

  const carrier = match[1];
  const number = String(parseInt(match[2], 10));
  return {
    compact: `${carrier}${number}`,
    display: `${carrier} ${number}`,
    carrier,
    number
  };
}

export function formatTime12h(hhmm) {
  if (!hhmm || !String(hhmm).includes(':')) return hhmm || '';
  const [hRaw, mRaw] = String(hhmm).split(':');
  const h = parseInt(hRaw, 10);
  const m = String(parseInt(mRaw, 10)).padStart(2, '0');
  if (Number.isNaN(h)) return hhmm;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m} ${suffix}`;
}

export function formatScheduleSuccessSummary(schedule) {
  if (!schedule) return '✓ Schedule loaded';
  const route = schedule.origin && schedule.dest ? `${schedule.origin} → ${schedule.dest}` : '';
  const dep12 = formatTime12h(schedule.dep);
  const arr12 = formatTime12h(schedule.arr);
  const offsetTag = schedule.dayOffset > 0 ? ` (+${schedule.dayOffset}d)` : schedule.dayOffset < 0 ? ` (${schedule.dayOffset}d)` : '';
  const timePart = dep12 && arr12 ? `${dep12} – ${arr12}${offsetTag}` : '';
  return `✓ ${[schedule.flight, route, timePart].filter(Boolean).join(' • ')}`;
}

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

export function inferDayOffset({ origin = '', dest = '', dep = '', arr = '', depDate = '', arrDate = '' } = {}) {
  const explicitDiff = diffDaysISO(depDate, arrDate);
  if (explicitDiff !== null && explicitDiff >= -1 && explicitDiff <= 2 && explicitDiff !== 0) {
    return explicitDiff;
  }

  const orig = String(origin || '').trim().toUpperCase();
  const dst = String(dest || '').trim().toUpperCase();
  const depMin = parseMinutesOfDay(dep);
  const arrMin = parseMinutesOfDay(arr);

  if (AMERICAS_PACIFIC_ORIGINS.has(orig) && WEST_PACIFIC_DATELINE_AIRPORTS.has(dst)) {
    return 1;
  }

  if (WEST_PACIFIC_DATELINE_AIRPORTS.has(orig) && AMERICAS_PACIFIC_ORIGINS.has(dst)) {
    if (depMin !== null && arrMin !== null && depMin < 480 && arrMin > 1080) {
      return -1;
    }
    return 0;
  }

  if (depMin !== null && arrMin !== null && arrMin < depMin) {
    return 1;
  }

  return 0;
}

export function normalizeScheduleSource(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'aerodatabox') return 'aerodatabox';
  if (s === 'cached') return 'cached';
  return 'manual';
}

export function normalizeVerifiedAt(raw, scheduleSource = 'manual') {
  const src = normalizeScheduleSource(scheduleSource);
  if (src === 'manual') return null;
  if (!raw) return null;
  const s = String(raw).trim();
  const ts = Date.parse(s);
  return Number.isNaN(ts) ? null : new Date(ts).toISOString();
}

export function seedLearnedSchedulesFromPresets() {
  return {};
}

function isVerifiedScheduleSource(source) {
  return ['aerodatabox', 'live', 'public', 'cached'].includes(String(source || '').toLowerCase());
}

export function recordLearnedSchedule(learnedSchedules, leg) {
  if (!learnedSchedules || typeof learnedSchedules !== 'object' || !leg?.flight) return learnedSchedules;
  const norm = normalizeFlightCode(leg.flight);
  if (!norm.compact || !leg.dep || !leg.arr) return learnedSchedules;

  const explicitDiff = diffDaysISO(leg.depDate, leg.arrDate);
  const dayOffset = typeof leg.dayOffset === 'number'
    ? leg.dayOffset
    : (explicitDiff !== null && explicitDiff >= -1 && explicitDiff <= 2
      ? explicitDiff
      : inferDayOffset(leg));

  const incomingSource = leg.scheduleSource || leg.source || 'manual';
  const incomingVerified = isVerifiedScheduleSource(incomingSource);
  const existing = learnedSchedules[norm.compact];
  const existingVerified = existing && isVerifiedScheduleSource(existing.scheduleSource || existing.source);

  // Never downgrade an already verified AeroDataBox schedule in cache with an unverified manual entry
  if (existingVerified && !incomingVerified) {
    return learnedSchedules;
  }

  const nowIso = new Date().toISOString();
  const verifiedAt = incomingVerified
    ? (normalizeVerifiedAt(leg.verifiedAt, 'aerodatabox') || nowIso)
    : null;

  learnedSchedules[norm.compact] = {
    flight: norm.display,
    carrier: norm.carrier || (leg.carrier || '').toUpperCase(),
    origin: (leg.origin || '').trim().toUpperCase(),
    dest: (leg.dest || '').trim().toUpperCase(),
    dep: leg.dep,
    arr: leg.arr,
    dayOffset,
    aircraft: (leg.aircraft || '').trim().toUpperCase(),
    source: incomingVerified ? (leg.source || 'aerodatabox') : 'manual',
    scheduleSource: incomingVerified ? 'aerodatabox' : 'manual',
    verifiedAt,
    updatedAt: nowIso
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
    const apiDiff = diffDaysISO(extractDatePart(depStr), extractDatePart(arrStr));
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

  // AirLabs (/v9/schedules or /v9/flight)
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
  const apiDiff = diffDaysISO(extractDatePart(depStr), extractDatePart(arrStr));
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

function getProxyBaseUrl(feedConfig = {}) {
  const raw = (feedConfig?.proxyUrl || '/api/proxy?url=').trim();
  const qIdx = raw.indexOf('?');
  return qIdx !== -1 ? raw.slice(0, qIdx) : raw;
}

/**
 * Parse AeroDataBox GET /flights/number/{flight}/{date} JSON response.
 */
export function parseAeroDataBoxFlight(data, fallbackFlightDisplay = '') {
  const list = Array.isArray(data) ? data : (data ? [data] : []);
  const item = list.find((f) => f?.departure && f?.arrival) || list[0];
  if (!item || !item.departure || !item.arrival) return null;

  const depLocalStr = item.departure.scheduledTime?.local || item.departure.scheduledTimeLocal || item.departure.revisedTime?.local || '';
  const arrLocalStr = item.arrival.scheduledTime?.local || item.arrival.scheduledTimeLocal || item.arrival.revisedTime?.local || '';
  const dep = extractHHMM(depLocalStr);
  const arr = extractHHMM(arrLocalStr);
  if (!dep || !arr) return null;

  const origin = String(item.departure.airport?.iata || '').toUpperCase();
  const dest = String(item.arrival.airport?.iata || '').toUpperCase();
  const depDatePart = extractDatePart(depLocalStr);
  const arrDatePart = extractDatePart(arrLocalStr);
  const apiDiff = diffDaysISO(depDatePart, arrDatePart);
  const dayOffset = apiDiff !== null ? apiDiff : inferDayOffset({ origin, dest, dep, arr });
  const aircraft = String(item.aircraft?.model || item.aircraft?.iata || '').trim();
  const flightDisplay = item.number ? normalizeFlightCode(item.number).display : fallbackFlightDisplay;

  return {
    flight: flightDisplay || fallbackFlightDisplay,
    origin,
    dest,
    dep,
    arr,
    dayOffset,
    aircraft
  };
}

/**
 * Tier 0 (Primary): Query AeroDataBox RapidAPI for exact flight number + date.
 * Uses Cloudflare proxy (/api/proxy?url=...) with direct browser fetch fallback.
 */
async function fetchAeroDataBoxFlight(normFlight, depDate, scheduleApiConfig, feedConfig) {
  const rapidKey = (scheduleApiConfig?.rapidApiKey || '').trim();
  if (!rapidKey) return { ok: false, skipped: true };

  const queryDate = normalizeDateISO(depDate) || new Date().toISOString().slice(0, 10);
  const targetUrl = `${AERODATABOX_FLIGHT_URL}/${encodeURIComponent(normFlight.compact)}/${encodeURIComponent(queryDate)}?withAircraftImage=false&withLocation=false`;
  const proxyCfg = {
    useProxy: true,
    proxyUrl: feedConfig?.proxyUrl || '/api/proxy?url='
  };

  const candidates = [buildFeedUrl(targetUrl, proxyCfg), targetUrl];
  const headers = {
    'X-RapidAPI-Key': rapidKey,
    'X-RapidAPI-Host': AERODATABOX_HOST,
    Accept: 'application/json'
  };

  for (const url of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(url, { signal: controller.signal, headers, cache: 'no-store' });
      clearTimeout(timer);
      if (!res.ok) continue;
      const json = await res.json();
      const parsed = parseAeroDataBoxFlight(json, normFlight.display);
      if (parsed) {
        return { ok: true, provider: 'aerodatabox', schedule: parsed };
      }
    } catch {
      clearTimeout(timer);
    }
  }

  return { ok: false, error: 'AeroDataBox lookup unavailable or flight not found' };
}

/**
 * Tier A: Configured AirLabs or AviationStack API via Cloudflare Proxy.
 */
async function fetchLiveScheduleApi(normFlight, depDate, scheduleApiConfig, feedConfig) {
  const apiKey = (scheduleApiConfig?.apiKey || '').trim();
  if (!apiKey) return { ok: false, skipped: true };

  const provider = scheduleApiConfig?.provider === 'aviationstack' ? 'aviationstack' : 'airlabs';
  const targetUrls = provider === 'aviationstack'
    ? [
      `${AVIATIONSTACK_FLIGHTS_URL}?access_key=${encodeURIComponent(apiKey)}&flight_iata=${encodeURIComponent(normFlight.compact)}${depDate ? `&flight_date=${encodeURIComponent(depDate)}` : ''}`
    ]
    : [
      `${AIRLABS_SCHEDULES_URL}?api_key=${encodeURIComponent(apiKey)}&flight_iata=${encodeURIComponent(normFlight.compact)}`,
      `${AIRLABS_FLIGHT_URL}?api_key=${encodeURIComponent(apiKey)}&flight_iata=${encodeURIComponent(normFlight.compact)}`
    ];

  const proxyCfg = {
    useProxy: true,
    proxyUrl: feedConfig?.proxyUrl || '/api/proxy?url='
  };

  for (const targetUrl of targetUrls) {
    const candidates = [buildFeedUrl(targetUrl, proxyCfg)];
    if (!feedConfig?.useProxy) candidates.push(targetUrl);

    for (const url of candidates) {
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
  }

  return { ok: false, error: 'Live schedule API unavailable or returned no match' };
}

/**
 * Tier B: Zero-Key Public Schedule Resolver via Cloudflare Pages Function (/api/proxy?flight=...&date=...).
 */
async function fetchPublicProxySchedule(normFlight, depDate, feedConfig) {
  const base = getProxyBaseUrl(feedConfig);
  const url = `${base}?flight=${encodeURIComponent(normFlight.compact)}${depDate ? `&date=${encodeURIComponent(depDate)}` : ''}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7500);
  try {
    const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
    clearTimeout(timer);
    if (!res.ok) return { ok: false };
    const data = await res.json();
    if (!data?.found || !data.depTime || !data.arrTime) return { ok: false };

    const origin = (data.origin || '').toUpperCase();
    const dest = (data.dest || '').toUpperCase();
    const dep = extractHHMM(data.depTime);
    const arr = extractHHMM(data.arrTime);
    const dayOffset = typeof data.dayOffset === 'number'
      ? data.dayOffset
      : inferDayOffset({ origin, dest, dep, arr });

    return {
      ok: true,
      source: data.source || 'public',
      schedule: {
        flight: normFlight.display,
        origin,
        dest,
        dep,
        arr,
        dayOffset,
        aircraft: (data.aircraft || '').toUpperCase()
      }
    };
  } catch {
    clearTimeout(timer);
    return { ok: false };
  }
}

/**
 * Tier C: Learned Schedule Cache, Saved Trips & Built-in Presets.
 */
function lookupLearnedOrSavedTrips(normFlight, learnedSchedules = {}, trips = []) {
  if (learnedSchedules && learnedSchedules[normFlight.compact] && learnedSchedules[normFlight.compact].source !== 'preset') {
    const entry = learnedSchedules[normFlight.compact];
    const verified = isVerifiedScheduleSource(entry.scheduleSource || entry.source);
    return {
      ...entry,
      scheduleSource: verified ? 'cached' : 'manual',
      verifiedAt: verified ? (entry.verifiedAt || entry.updatedAt || null) : null
    };
  }

  for (const trip of trips || []) {
    for (const leg of trip.legs || []) {
      const legNorm = normalizeFlightCode(leg.flight);
      if (legNorm.compact === normFlight.compact && leg.dep && leg.arr) {
        const verified = isVerifiedScheduleSource(leg.scheduleSource);
        return {
          flight: legNorm.display,
          origin: (leg.origin || '').toUpperCase(),
          dest: (leg.dest || '').toUpperCase(),
          dep: leg.dep,
          arr: leg.arr,
          dayOffset: inferDayOffset(leg),
          aircraft: (leg.aircraft || '').toUpperCase(),
          scheduleSource: verified ? 'cached' : 'manual',
          verifiedAt: verified ? (leg.verifiedAt || null) : null
        };
      }
    }
  }

  return null;
}

/**
 * Main 3-tier flight schedule lookup entry point.
 * Supports both lookupFlightSchedule(flightNumber, depDate, options) and lookupFlightSchedule({ flight, depDate, ... }).
 */
export async function lookupFlightSchedule(arg1, arg2, arg3) {
  const opts = typeof arg1 === 'object' && arg1 !== null
    ? arg1
    : { flight: arg1, depDate: arg2 || '', ...(arg3 || {}) };

  const {
    flight,
    depDate = '',
    learnedSchedules = {},
    trips = [],
    scheduleApiConfig = {},
    feedConfig = {},
    skipPublicProxy = false,
    forceLive = false
  } = opts;

  const norm = normalizeFlightCode(flight);
  if (!norm.compact || !norm.number) {
    return {
      found: false,
      source: 'invalid',
      scheduleSource: 'manual',
      verifiedAt: null,
      message: 'Enter a valid flight # (e.g. AS 313, AS 622, or DL 167)',
      schedule: null
    };
  }

  const normalizedDepDate = normalizeDateISO(depDate);

  // Tier 0 (Primary): AeroDataBox RapidAPI when X-RapidAPI-Key is configured
  const adb = await fetchAeroDataBoxFlight(norm, normalizedDepDate, scheduleApiConfig, feedConfig);
  if (adb.ok && adb.schedule) {
    const arrDate = normalizedDepDate ? addDaysISO(normalizedDepDate, adb.schedule.dayOffset) : '';
    const verifiedAt = new Date().toISOString();
    const resolved = {
      ...adb.schedule,
      flight: norm.display,
      carrier: norm.carrier,
      compact: norm.compact,
      depDate: normalizedDepDate,
      arrDate,
      source: 'aerodatabox',
      scheduleSource: 'aerodatabox',
      verifiedAt
    };
    recordLearnedSchedule(learnedSchedules, resolved);
    return {
      found: true,
      source: 'aerodatabox',
      scheduleSource: 'aerodatabox',
      verifiedAt,
      learnedUpdated: true,
      message: formatScheduleSuccessSummary(resolved),
      schedule: resolved
    };
  }

  // Tier A: Configured Live Schedule API (AirLabs / AviationStack)
  const live = await fetchLiveScheduleApi(norm, normalizedDepDate, scheduleApiConfig, feedConfig);
  if (live.ok && live.schedule) {
    const arrDate = normalizedDepDate ? addDaysISO(normalizedDepDate, live.schedule.dayOffset) : '';
    const verifiedAt = new Date().toISOString();
    const resolved = {
      ...live.schedule,
      flight: norm.display,
      carrier: norm.carrier,
      compact: norm.compact,
      depDate: normalizedDepDate,
      arrDate,
      source: 'live',
      scheduleSource: 'aerodatabox',
      verifiedAt
    };
    recordLearnedSchedule(learnedSchedules, resolved);
    return {
      found: true,
      source: 'live',
      scheduleSource: 'aerodatabox',
      verifiedAt,
      learnedUpdated: true,
      message: formatScheduleSuccessSummary(resolved),
      schedule: resolved
    };
  }

  // Tier B: Zero-Key Public Schedule Resolver (/api/proxy?flight=...&date=...)
  if (!skipPublicProxy && !forceLive) {
    const pub = await fetchPublicProxySchedule(norm, normalizedDepDate, feedConfig);
    if (pub.ok && pub.schedule) {
      const arrDate = normalizedDepDate ? addDaysISO(normalizedDepDate, pub.schedule.dayOffset) : '';
      const verifiedAt = new Date().toISOString();
      const resolved = {
        ...pub.schedule,
        flight: norm.display,
        carrier: norm.carrier,
        compact: norm.compact,
        depDate: normalizedDepDate,
        arrDate,
        source: 'public',
        scheduleSource: 'aerodatabox',
        verifiedAt
      };
      recordLearnedSchedule(learnedSchedules, resolved);
      return {
        found: true,
        source: 'public',
        scheduleSource: 'aerodatabox',
        verifiedAt,
        learnedUpdated: true,
        message: formatScheduleSuccessSummary(resolved),
        schedule: resolved
      };
    }
  }

  // Tier C: Learned Schedule Cache + Saved Trips (skipped when forceLive is true)
  if (!forceLive) {
    const cached = lookupLearnedOrSavedTrips(norm, learnedSchedules, trips);
    if (cached) {
      const dayOffset = typeof cached.dayOffset === 'number'
        ? cached.dayOffset
        : inferDayOffset(cached);
      const arrDate = normalizedDepDate ? addDaysISO(normalizedDepDate, dayOffset) : '';
      const scheduleSource = cached.scheduleSource === 'cached' ? 'cached' : 'manual';
      const verifiedAt = scheduleSource === 'cached' ? (cached.verifiedAt || new Date().toISOString()) : null;
      const resolved = {
        ...cached,
        flight: norm.display,
        carrier: norm.carrier,
        compact: norm.compact,
        dayOffset,
        depDate: normalizedDepDate,
        arrDate,
        scheduleSource,
        verifiedAt
      };
      return {
        found: true,
        source: 'cache',
        scheduleSource,
        verifiedAt,
        learnedUpdated: false,
        message: formatScheduleSuccessSummary(resolved),
        schedule: resolved
      };
    }
  }

  return {
    found: false,
    source: 'none',
    scheduleSource: 'manual',
    verifiedAt: null,
    message: 'No live flights returned from AeroDataBox — verify RapidAPI key or date',
    schedule: null
  };
}
