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

export function recordLearnedScheduleBatch(learnedSchedules, flightCode, depDate, segments = []) {
  if (!learnedSchedules || typeof learnedSchedules !== 'object' || !Array.isArray(segments) || segments.length === 0) {
    return learnedSchedules;
  }
  const norm = normalizeFlightCode(flightCode || segments[0]?.flight);
  if (!norm.compact) return learnedSchedules;

  const normalizedDepDate = normalizeDateISO(depDate || segments[0]?.depDate);
  const nowIso = new Date().toISOString();
  const cleanSegments = segments.map((s) => {
    const segNorm = normalizeFlightCode(s.flight || s.flightNumber || norm.display);
    const segSrc = s.scheduleSource || s.source || 'aerodatabox';
    const verified = isVerifiedScheduleSource(segSrc);
    const verifiedAt = verified ? (normalizeVerifiedAt(s.verifiedAt, 'aerodatabox') || nowIso) : null;
    const explicitDiff = diffDaysISO(s.depDate, s.arrDate);
    const dayOffset = typeof s.dayOffset === 'number'
      ? s.dayOffset
      : (explicitDiff !== null && explicitDiff >= -1 && explicitDiff <= 2 ? explicitDiff : inferDayOffset(s));
    return {
      flight: segNorm.display || norm.display,
      flightNumber: segNorm.display || norm.display,
      compact: segNorm.compact || norm.compact,
      carrier: segNorm.carrier || (s.carrier || norm.carrier || '').toUpperCase(),
      origin: (s.origin || '').trim().toUpperCase(),
      dest: (s.dest || '').trim().toUpperCase(),
      depDate: normalizeDateISO(s.depDate) || normalizedDepDate,
      arrDate: normalizeDateISO(s.arrDate) || (normalizedDepDate ? addDaysISO(normalizedDepDate, dayOffset) : ''),
      dep: s.dep || s.depTime || '',
      depTime: s.depTime || s.dep || '',
      arr: s.arr || s.arrTime || '',
      arrTime: s.arrTime || s.arr || '',
      dayOffset,
      aircraft: (s.aircraft || '').trim(),
      source: verified ? (s.source || 'aerodatabox') : 'manual',
      scheduleSource: verified ? 'aerodatabox' : 'manual',
      verifiedAt
    };
  });

  const primary = cleanSegments[0];
  const verifiedAny = cleanSegments.some((s) => s.scheduleSource === 'aerodatabox');
  const batchVerifiedAt = cleanSegments.find((s) => s.verifiedAt)?.verifiedAt || (verifiedAny ? nowIso : null);

  if (normalizedDepDate) {
    learnedSchedules[`${norm.compact}_${normalizedDepDate}`] = {
      type: 'segments',
      flight: norm.display,
      compact: norm.compact,
      depDate: normalizedDepDate,
      segments: cleanSegments,
      source: verifiedAny ? 'aerodatabox' : 'manual',
      scheduleSource: verifiedAny ? 'aerodatabox' : 'manual',
      verifiedAt: batchVerifiedAt,
      updatedAt: nowIso
    };
  }

  // Also store/update flight-keyed entry (preserving all segments for cross-date cached lookups)
  const existing = learnedSchedules[norm.compact];
  const existingVerified = existing && isVerifiedScheduleSource(existing.scheduleSource || existing.source);
  if (!existingVerified || verifiedAny) {
    learnedSchedules[norm.compact] = {
      ...primary,
      segments: cleanSegments,
      source: verifiedAny ? 'aerodatabox' : 'manual',
      scheduleSource: verifiedAny ? 'aerodatabox' : 'manual',
      verifiedAt: batchVerifiedAt,
      updatedAt: nowIso
    };
  }

  return learnedSchedules;
}

export function findPreferredSegmentIndex(
  segments = [],
  { typedOrigin = '', typedDest = '', tripOrigins = [], tripDests = [] } = {}
) {
  if (!Array.isArray(segments) || segments.length === 0) return -1;
  if (segments.length === 1) return 0;

  const tOrig = String(typedOrigin || '').trim().toUpperCase();
  const tDest = String(typedDest || '').trim().toUpperCase();

  // 1. Exact typed origin + dest match
  if (tOrig && tDest) {
    const exact = segments.findIndex((s) => s.origin === tOrig && s.dest === tDest);
    if (exact !== -1) return exact;
  }
  // 2. Partial typed origin or dest match
  if (tOrig) {
    const byOrig = segments.findIndex((s) => s.origin === tOrig);
    if (byOrig !== -1) return byOrig;
  }
  if (tDest) {
    const byDest = segments.findIndex((s) => s.dest === tDest);
    if (byDest !== -1) return byDest;
  }

  // 3. Active trip corridor origin + dest match (when form inputs are blank)
  const tripOrigSet = new Set((tripOrigins || []).map((c) => String(c || '').trim().toUpperCase()).filter(Boolean));
  const tripDestSet = new Set((tripDests || []).map((c) => String(c || '').trim().toUpperCase()).filter(Boolean));
  if (tripOrigSet.size > 0 && tripDestSet.size > 0) {
    const exactTrip = segments.findIndex((s) => tripOrigSet.has(s.origin) && tripDestSet.has(s.dest));
    if (exactTrip !== -1) return exactTrip;
  }

  return -1;
}

export function formatSegmentChoiceText(seg) {
  if (!seg) return '';
  const flight = seg.flight || seg.flightNumber || '';
  const route = seg.origin && seg.dest ? `${seg.origin} → ${seg.dest}` : '';
  const dep12 = formatTime12h(seg.dep || seg.depTime);
  const arr12 = formatTime12h(seg.arr || seg.arrTime);
  const offsetTag = seg.dayOffset > 0 ? ` (+${seg.dayOffset}d)` : seg.dayOffset < 0 ? ` (${seg.dayOffset}d)` : '';
  const timePart = dep12 && arr12 ? `${dep12} – ${arr12}${offsetTag}` : '';
  return [flight, route, timePart, seg.aircraft || ''].filter(Boolean).join(' • ');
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
 * Parse ALL flight segments from AeroDataBox GET /flights/number/{flight}/{date} JSON response.
 * Supports round-trip / multi-segment flight numbers (e.g. AS 313 SEA→DTW and AS 313 DTW→SEA).
 */
export function parseAeroDataBoxFlights(data, fallbackFlightDisplay = '', fallbackDepDate = '') {
  const list = Array.isArray(data) ? data : (data ? [data] : []);
  const normFallback = normalizeFlightCode(fallbackFlightDisplay);
  const verifiedAt = new Date().toISOString();
  const results = [];
  const seen = new Set();

  for (const item of list) {
    if (!item || !item.departure || !item.arrival) continue;

    const depLocalStr = item.departure.scheduledTime?.local || item.departure.scheduledTimeLocal || item.departure.revisedTime?.local || '';
    const arrLocalStr = item.arrival.scheduledTime?.local || item.arrival.scheduledTimeLocal || item.arrival.revisedTime?.local || '';
    const dep = extractHHMM(depLocalStr);
    const arr = extractHHMM(arrLocalStr);
    if (!dep || !arr) continue;

    const origin = String(item.departure.airport?.iata || '').trim().toUpperCase();
    const dest = String(item.arrival.airport?.iata || '').trim().toUpperCase();
    const depDatePart = extractDatePart(depLocalStr) || normalizeDateISO(fallbackDepDate);
    const arrDatePart = extractDatePart(arrLocalStr);
    const apiDiff = diffDaysISO(depDatePart, arrDatePart);
    const dayOffset = apiDiff !== null ? apiDiff : inferDayOffset({ origin, dest, dep, arr });
    const resolvedArrDate = arrDatePart || (depDatePart ? addDaysISO(depDatePart, dayOffset) : '');
    const aircraft = String(item.aircraft?.model || item.aircraft?.iata || '').trim();
    const normItem = item.number ? normalizeFlightCode(item.number) : normFallback;
    const flightDisplay = normItem.display || fallbackFlightDisplay;
    const carrier = normItem.carrier || String(item.airline?.iata || '').trim().toUpperCase() || normFallback.carrier;

    const dedupeKey = `${normItem.compact || normFallback.compact}|${origin}|${dest}|${depDatePart}|${dep}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    results.push({
      flight: flightDisplay,
      flightNumber: flightDisplay,
      compact: normItem.compact || normFallback.compact,
      carrier,
      origin,
      dest,
      depDate: depDatePart,
      arrDate: resolvedArrDate,
      dep,
      depTime: dep,
      arr,
      arrTime: arr,
      dayOffset,
      aircraft,
      source: 'aerodatabox',
      scheduleSource: 'aerodatabox',
      verifiedAt
    });
  }

  return results;
}

/**
 * Parse first flight segment from AeroDataBox response (backward-compatible helper).
 */
export function parseAeroDataBoxFlight(data, fallbackFlightDisplay = '', fallbackDepDate = '') {
  return parseAeroDataBoxFlights(data, fallbackFlightDisplay, fallbackDepDate)[0] || null;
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
      const parsedList = parseAeroDataBoxFlights(json, normFlight.display, queryDate);
      if (parsedList.length > 0) {
        return { ok: true, provider: 'aerodatabox', schedules: parsedList, schedule: parsedList[0] };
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
function normalizeCachedSegment(rawSeg, normFlight, targetDepDate, fallbackSource, fallbackVerifiedAt) {
  const dep = rawSeg.dep || rawSeg.depTime || '';
  const arr = rawSeg.arr || rawSeg.arrTime || '';
  const dayOffset = typeof rawSeg.dayOffset === 'number'
    ? rawSeg.dayOffset
    : inferDayOffset(rawSeg);
  const depDate = targetDepDate || normalizeDateISO(rawSeg.depDate) || '';
  const arrDate = depDate ? addDaysISO(depDate, dayOffset) : normalizeDateISO(rawSeg.arrDate);
  const verified = isVerifiedScheduleSource(rawSeg.scheduleSource || rawSeg.source || fallbackSource);
  const scheduleSource = verified ? 'cached' : 'manual';
  const verifiedAt = verified ? (rawSeg.verifiedAt || fallbackVerifiedAt || null) : null;

  return {
    flight: normFlight.display,
    flightNumber: normFlight.display,
    compact: normFlight.compact,
    carrier: normFlight.carrier || (rawSeg.carrier || '').toUpperCase(),
    origin: (rawSeg.origin || '').trim().toUpperCase(),
    dest: (rawSeg.dest || '').trim().toUpperCase(),
    depDate,
    arrDate,
    dep,
    depTime: dep,
    arr,
    arrTime: arr,
    dayOffset,
    aircraft: (rawSeg.aircraft || '').trim(),
    scheduleSource,
    verifiedAt
  };
}

function lookupLearnedOrSavedTrips(normFlight, depDate = '', learnedSchedules = {}, trips = []) {
  const normDate = normalizeDateISO(depDate);

  // 1. Exact flight + date batch cache (${normalizedFlight}_${depDate})
  const dateKey = normDate ? `${normFlight.compact}_${normDate}` : '';
  if (dateKey && learnedSchedules?.[dateKey] && learnedSchedules[dateKey].source !== 'preset') {
    const entry = learnedSchedules[dateKey];
    const rawList = Array.isArray(entry.segments) && entry.segments.length ? entry.segments : [entry];
    const segments = rawList
      .filter((s) => (s.dep || s.depTime) && (s.arr || s.arrTime))
      .map((s) => normalizeCachedSegment(s, normFlight, normDate, entry.scheduleSource || entry.source, entry.verifiedAt || entry.updatedAt));
    if (segments.length) {
      return {
        segments,
        scheduleSource: segments[0].scheduleSource,
        verifiedAt: segments[0].verifiedAt
      };
    }
  }

  // 2. Flight-number cache (may hold a multi-segment array or a single segment)
  if (learnedSchedules?.[normFlight.compact] && learnedSchedules[normFlight.compact].source !== 'preset') {
    const entry = learnedSchedules[normFlight.compact];
    const rawList = Array.isArray(entry.segments) && entry.segments.length ? entry.segments : [entry];
    const segments = rawList
      .filter((s) => (s.dep || s.depTime) && (s.arr || s.arrTime))
      .map((s) => normalizeCachedSegment(s, normFlight, normDate, entry.scheduleSource || entry.source, entry.verifiedAt || entry.updatedAt));
    if (segments.length) {
      return {
        segments,
        scheduleSource: segments[0].scheduleSource,
        verifiedAt: segments[0].verifiedAt
      };
    }
  }

  // 3. Saved trips (collect all distinct matching segments)
  const foundFromTrips = [];
  const seenTripSeg = new Set();
  for (const trip of trips || []) {
    for (const leg of trip.legs || []) {
      const legNorm = normalizeFlightCode(leg.flight);
      if (legNorm.compact === normFlight.compact && leg.dep && leg.arr) {
        const key = `${(leg.origin || '').toUpperCase()}|${(leg.dest || '').toUpperCase()}|${leg.dep}`;
        if (seenTripSeg.has(key)) continue;
        seenTripSeg.add(key);
        foundFromTrips.push(
          normalizeCachedSegment(leg, normFlight, normDate, leg.scheduleSource, leg.verifiedAt)
        );
      }
    }
  }

  if (foundFromTrips.length) {
    return {
      segments: foundFromTrips,
      scheduleSource: foundFromTrips[0].scheduleSource,
      verifiedAt: foundFromTrips[0].verifiedAt
    };
  }

  return null;
}

/**
 * Main 3-tier flight schedule lookup entry point.
 * Supports both lookupFlightSchedule(flightNumber, depDate, options) and lookupFlightSchedule({ flight, depDate, ... }).
 * Always returns `schedules` (full array of matching segments) plus `schedule` (first segment for compatibility).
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
      multiple: false,
      schedules: [],
      message: 'Enter a valid flight # (e.g. AS 313, AS 622, or DL 167)',
      schedule: null
    };
  }

  const normalizedDepDate = normalizeDateISO(depDate);

  // Fast-path cache hit: when not forcing a live refresh, reuse an exact verified flight+date cache entry
  if (!forceLive && normalizedDepDate) {
    const exactDateKey = `${norm.compact}_${normalizedDepDate}`;
    const exactEntry = learnedSchedules?.[exactDateKey];
    if (exactEntry && exactEntry.source !== 'preset' && isVerifiedScheduleSource(exactEntry.scheduleSource || exactEntry.source)) {
      const rawList = Array.isArray(exactEntry.segments) && exactEntry.segments.length ? exactEntry.segments : [exactEntry];
      const segments = rawList
        .filter((s) => (s.dep || s.depTime) && (s.arr || s.arrTime))
        .map((s) => normalizeCachedSegment(s, norm, normalizedDepDate, exactEntry.scheduleSource || exactEntry.source, exactEntry.verifiedAt || exactEntry.updatedAt));
      if (segments.length > 0) {
        const multiple = segments.length > 1;
        return {
          found: true,
          source: 'cache',
          scheduleSource: segments[0].scheduleSource,
          verifiedAt: segments[0].verifiedAt,
          learnedUpdated: false,
          multiple,
          schedules: segments,
          message: multiple
            ? `Multiple flights found for ${norm.display} — click a segment to select:`
            : formatScheduleSuccessSummary(segments[0]),
          schedule: segments[0]
        };
      }
    }
  }

  // Tier 0 (Primary): AeroDataBox RapidAPI when X-RapidAPI-Key is configured
  const adb = await fetchAeroDataBoxFlight(norm, normalizedDepDate, scheduleApiConfig, feedConfig);
  if (adb.ok && Array.isArray(adb.schedules) && adb.schedules.length > 0) {
    const verifiedAt = adb.schedules[0].verifiedAt || new Date().toISOString();
    const resolvedList = adb.schedules.map((seg) => {
      const segDepDate = normalizedDepDate || seg.depDate || '';
      const segArrDate = seg.arrDate || (segDepDate ? addDaysISO(segDepDate, seg.dayOffset) : '');
      return {
        ...seg,
        flight: norm.display,
        flightNumber: norm.display,
        carrier: seg.carrier || norm.carrier,
        compact: norm.compact,
        depDate: segDepDate,
        arrDate: segArrDate,
        depTime: seg.dep,
        arrTime: seg.arr,
        source: 'aerodatabox',
        scheduleSource: 'aerodatabox',
        verifiedAt
      };
    });
    recordLearnedScheduleBatch(learnedSchedules, norm.display, normalizedDepDate || resolvedList[0].depDate, resolvedList);
    const multiple = resolvedList.length > 1;
    return {
      found: true,
      source: 'aerodatabox',
      scheduleSource: 'aerodatabox',
      verifiedAt,
      learnedUpdated: true,
      multiple,
      schedules: resolvedList,
      message: multiple
        ? `Multiple flights found for ${norm.display} — click a segment to select:`
        : formatScheduleSuccessSummary(resolvedList[0]),
      schedule: resolvedList[0]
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
      flightNumber: norm.display,
      carrier: norm.carrier,
      compact: norm.compact,
      depDate: normalizedDepDate,
      arrDate,
      depTime: live.schedule.dep,
      arrTime: live.schedule.arr,
      source: 'live',
      scheduleSource: 'aerodatabox',
      verifiedAt
    };
    recordLearnedScheduleBatch(learnedSchedules, norm.display, normalizedDepDate, [resolved]);
    return {
      found: true,
      source: 'live',
      scheduleSource: 'aerodatabox',
      verifiedAt,
      learnedUpdated: true,
      multiple: false,
      schedules: [resolved],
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
        flightNumber: norm.display,
        carrier: norm.carrier,
        compact: norm.compact,
        depDate: normalizedDepDate,
        arrDate,
        depTime: pub.schedule.dep,
        arrTime: pub.schedule.arr,
        source: 'public',
        scheduleSource: 'aerodatabox',
        verifiedAt
      };
      recordLearnedScheduleBatch(learnedSchedules, norm.display, normalizedDepDate, [resolved]);
      return {
        found: true,
        source: 'public',
        scheduleSource: 'aerodatabox',
        verifiedAt,
        learnedUpdated: true,
        multiple: false,
        schedules: [resolved],
        message: formatScheduleSuccessSummary(resolved),
        schedule: resolved
      };
    }
  }

  // Tier C: Learned Schedule Cache + Saved Trips (skipped when forceLive is true)
  if (!forceLive) {
    const cached = lookupLearnedOrSavedTrips(norm, normalizedDepDate, learnedSchedules, trips);
    if (cached && cached.segments.length > 0) {
      const multiple = cached.segments.length > 1;
      return {
        found: true,
        source: 'cache',
        scheduleSource: cached.scheduleSource,
        verifiedAt: cached.verifiedAt,
        learnedUpdated: false,
        multiple,
        schedules: cached.segments,
        message: multiple
          ? `Multiple flights found for ${norm.display} — click a segment to select:`
          : formatScheduleSuccessSummary(cached.segments[0]),
        schedule: cached.segments[0]
      };
    }
  }

  return {
    found: false,
    source: 'none',
    scheduleSource: 'manual',
    verifiedAt: null,
    multiple: false,
    schedules: [],
    message: 'No live flights returned from AeroDataBox — verify RapidAPI key or date',
    schedule: null
  };
}
