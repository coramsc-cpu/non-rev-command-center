/**
 * Origin-to-Destination Route Discovery Engine powered by AeroDataBox RapidAPI (12-hour FIDS windows).
 * Automatically discovers real nonstop flights (Plan A) and legal 1-stop connecting flights (Plans B, C & D)
 * between any origin and destination on any date, initializing all legs with null seat/standby loads.
 */

import { buildFeedUrl } from './faaNas.js';
import {
  normalizeFlightCode,
  addDaysISO,
  diffDaysISO,
  inferDayOffset,
  formatTime12h
} from './flightSchedule.js';
import { isLegInternational, formatDuration } from '../engine/scoring.js';
import { makeId } from '../data/presets.js';
import { ALASKA_ZED_ELIGIBLE_CODES } from '../data/zedCarriers.js';
import { normalizeDateISO } from '../ui/datePicker.js';

const AERODATABOX_HOST = 'aerodatabox.p.rapidapi.com';
const AERODATABOX_FIDS_BASE = `https://${AERODATABOX_HOST}/flights/airports/iata`;

export const PRIORITY_CONNECT_HUBS = [
  'SFO', 'LAX', 'PDX', 'SEA', 'PHX', 'DFW', 'ORD', 'ANC', 'HNL', 'OGG'
];

export const ALASKA_METAL_CARRIERS = new Set(['AS', 'QX', 'HA']);

export const ONEWORLD_ZED_PARTNERS = ALASKA_ZED_ELIGIBLE_CODES;

export const ROUTE_MCT_DOMESTIC_MIN = 60;
export const ROUTE_MCT_INTL_MIN = 150;
export const ROUTE_MAX_LAYOVER_MIN = 360; // 6 hours

export function matchesCarrierFilter(carrierCode, carrierFilter = 'oneworld_zed') {
  const code = String(carrierCode || '').trim().toUpperCase();
  if (!code) return false;
  if (carrierFilter === 'alaska') return ALASKA_METAL_CARRIERS.has(code);
  if (carrierFilter === 'oneworld_zed' || carrierFilter === 'as_zed') return ALASKA_ZED_ELIGIBLE_CODES.has(code);
  return true; // 'all'
}

function extractHHMM(str) {
  if (!str) return '';
  const m = String(str).match(/(\d{2}:\d{2})/);
  return m ? m[1] : '';
}

function extractDatePart(str) {
  if (!str) return '';
  const m = String(str).match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}

function parseTimestampMs(str) {
  if (!str) return null;
  const iso = String(str).trim().replace(' ', 'T');
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Parse AeroDataBox FIDS response (`departures` or `arrivals`) into normalized flight leg records.
 */
export function parseFidsResponse(rawFids, stationIata, direction = 'Departure') {
  const station = String(stationIata || '').trim().toUpperCase();
  const list = direction === 'Arrival'
    ? (Array.isArray(rawFids?.arrivals) ? rawFids.arrivals : [])
    : (Array.isArray(rawFids?.departures) ? rawFids.departures : []);

  const results = [];
  const seen = new Set();

  for (const item of list) {
    if (!item) continue;
    // Skip explicit codeshares if AeroDataBox marks them
    if (item.codeshareStatus && String(item.codeshareStatus).toLowerCase() === 'iscodeshared') continue;

    const norm = normalizeFlightCode(item.number || `${item.airline?.iata || ''}${item.flightNumber || ''}`);
    if (!norm.compact || !norm.number) continue;

    const depObj = item.departure || {};
    const arrObj = item.arrival || {};
    const origin = (direction === 'Departure' ? (depObj.airport?.iata || station) : (depObj.airport?.iata || '')).toUpperCase();
    const dest = (direction === 'Arrival' ? (arrObj.airport?.iata || station) : (arrObj.airport?.iata || '')).toUpperCase();
    if (origin.length !== 3 || dest.length !== 3 || origin === dest) continue;

    const depLocal = depObj.scheduledTime?.local || depObj.scheduledTimeLocal || depObj.revisedTime?.local || '';
    const arrLocal = arrObj.scheduledTime?.local || arrObj.scheduledTimeLocal || arrObj.revisedTime?.local || '';
    const depUtc = depObj.scheduledTime?.utc || depObj.scheduledTimeUtc || depLocal;
    const arrUtc = arrObj.scheduledTime?.utc || arrObj.scheduledTimeUtc || arrLocal;

    const dep = extractHHMM(depLocal);
    const arr = extractHHMM(arrLocal);
    if (!dep || !arr) continue;

    const depDate = extractDatePart(depLocal);
    const arrDate = extractDatePart(arrLocal) || (depDate ? addDaysISO(depDate, inferDayOffset({ origin, dest, dep, arr })) : '');
    const dayOffset = diffDaysISO(depDate, arrDate) ?? inferDayOffset({ origin, dest, dep, arr });
    const aircraft = String(item.aircraft?.model || item.aircraft?.iata || '').trim();

    const dedupeKey = `${norm.compact}|${origin}|${dest}|${depDate}|${dep}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    results.push({
      flight: norm.display,
      compact: norm.compact,
      carrier: norm.carrier || String(item.airline?.iata || '').toUpperCase(),
      origin,
      dest,
      depDate,
      arrDate,
      dep,
      arr,
      dayOffset,
      depUtcMs: parseTimestampMs(depUtc),
      arrUtcMs: parseTimestampMs(arrUtc),
      aircraft,
      isInternational: isLegInternational({ origin, dest })
    });
  }

  return results;
}

const FIDS_CACHE_TTL_MS = 180000; // 3 minutes
const FIDS_CACHE_MAX_ENTRIES = 40;
const fidsWindowCache = new Map();

function getCachedFidsWindow(cacheKey) {
  const entry = fidsWindowCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > FIDS_CACHE_TTL_MS) {
    fidsWindowCache.delete(cacheKey);
    return null;
  }
  return entry.result;
}

function setCachedFidsWindow(cacheKey, result) {
  if (fidsWindowCache.size >= FIDS_CACHE_MAX_ENTRIES) {
    const oldestKey = fidsWindowCache.keys().next().value;
    if (oldestKey !== undefined) fidsWindowCache.delete(oldestKey);
  }
  fidsWindowCache.set(cacheKey, { fetchedAt: Date.now(), result });
}

/**
 * Fetch a single <= 12-hour FIDS window from AeroDataBox (proxy first, direct browser fallback).
 */
async function fetchFidsWindow(iata, fromLocal, toLocal, direction, rapidApiKey, feedConfig, { forceRefresh = false } = {}) {
  const cacheKey = `${iata}|${fromLocal}|${toLocal}|${direction}`;
  if (!forceRefresh) {
    const cached = getCachedFidsWindow(cacheKey);
    if (cached) return cached;
  }

  const targetUrl = `${AERODATABOX_FIDS_BASE}/${encodeURIComponent(iata)}/${fromLocal}/${toLocal}?direction=${encodeURIComponent(direction)}&withLeg=true&withCancelled=false&withCodeshared=false`;
  const proxyCfg = {
    useProxy: true,
    proxyUrl: feedConfig?.proxyUrl || '/api/proxy?url='
  };
  const candidates = [buildFeedUrl(targetUrl, proxyCfg), targetUrl];
  const headers = {
    'X-RapidAPI-Key': rapidApiKey,
    'X-RapidAPI-Host': AERODATABOX_HOST,
    Accept: 'application/json'
  };

  let lastError = 'AeroDataBox FIDS request failed';

  for (const url of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const res = await fetch(url, { signal: controller.signal, headers, cache: 'no-store' });
      clearTimeout(timer);
      if (res.status === 401 || res.status === 403) {
        return { ok: false, authError: true, error: 'RapidAPI key rejected (401/403). Check your AeroDataBox subscription & key.' };
      }
      if (res.status === 429) {
        return { ok: false, rateLimited: true, error: 'AeroDataBox RapidAPI rate limit reached (429). Wait a moment and retry.' };
      }
      if (res.status === 204) {
        const emptyRes = { ok: true, data: { departures: [], arrivals: [] } };
        setCachedFidsWindow(cacheKey, emptyRes);
        return emptyRes;
      }
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        continue;
      }
      const data = await res.json();
      const okRes = { ok: true, data };
      setCachedFidsWindow(cacheKey, okRes);
      return okRes;
    } catch (err) {
      clearTimeout(timer);
      lastError = err.message || 'Network/CORS error';
    }
  }

  return { ok: false, error: lastError };
}

function computeConnectionMinutes(leg1, leg2) {
  if (leg1.arrUtcMs !== null && leg2.depUtcMs !== null) {
    return Math.round((leg2.depUtcMs - leg1.arrUtcMs) / 60000);
  }
  // Fallback: compute from local dates + HH:MM (both are at the same connecting hub timezone!)
  if (leg1.arrDate && leg2.depDate && leg1.arr && leg2.dep) {
    const dayDiff = diffDaysISO(leg1.arrDate, leg2.depDate) || 0;
    const [ah, am] = leg1.arr.split(':').map(Number);
    const [dh, dm] = leg2.dep.split(':').map(Number);
    return dayDiff * 1440 + (dh * 60 + dm) - (ah * 60 + am);
  }
  return null;
}

/**
 * Stitch legal 1-stop connections from origin departures + destination arrivals.
 * Enforces >= 60m domestic MCT, >= 150m international MCT, <= 6h (360m) max layover.
 */
export function stitchConnections(originDepartures, destArrivals, origin, dest, carrierFilter = 'oneworld_zed') {
  const orig = String(origin || '').toUpperCase();
  const dst = String(dest || '').toUpperCase();

  const filteredDeps = originDepartures.filter((f) => f.origin === orig && matchesCarrierFilter(f.carrier, carrierFilter));
  const filteredArrs = destArrivals.filter((f) => f.dest === dst && matchesCarrierFilter(f.carrier, carrierFilter));

  // Direct nonstops
  const direct = filteredDeps
    .filter((f) => f.dest === dst)
    .sort((a, b) => (a.dep || '').localeCompare(b.dep || ''))
    .map((leg, idx) => ({
      id: `direct-${leg.compact}-${idx}`,
      type: 'direct',
      hub: null,
      layoverMin: null,
      legs: [leg],
      label: `${leg.flight} Nonstop (${leg.origin}→${leg.dest})`,
      summary: `${formatTime12h(leg.dep)} – ${formatTime12h(leg.arr)}${leg.dayOffset > 0 ? ` (+${leg.dayOffset}d)` : ''}${leg.aircraft ? ` • ${leg.aircraft}` : ''}`
    }));

  // Index destination arrivals by their origin hub
  const arrByHub = new Map();
  for (const leg2 of filteredArrs) {
    if (leg2.origin === orig) continue;
    if (!arrByHub.has(leg2.origin)) arrByHub.set(leg2.origin, []);
    arrByHub.get(leg2.origin).push(leg2);
  }

  const priorityRank = new Map(PRIORITY_CONNECT_HUBS.map((h, i) => [h, i]));
  const oneStopRaw = [];

  for (const leg1 of filteredDeps) {
    const hub = leg1.dest;
    if (hub === dst || !arrByHub.has(hub)) continue;

    for (const leg2 of arrByHub.get(hub)) {
      const layoverMin = computeConnectionMinutes(leg1, leg2);
      if (layoverMin === null) continue;

      const isIntl = leg1.isInternational || leg2.isInternational;
      const minMct = isIntl ? ROUTE_MCT_INTL_MIN : ROUTE_MCT_DOMESTIC_MIN;
      if (layoverMin < minMct || layoverMin > ROUTE_MAX_LAYOVER_MIN) continue;

      const isPriorityHub = priorityRank.has(hub);
      const hubScore = isPriorityHub ? (100 - priorityRank.get(hub) * 4) : 40;
      const alaskaBonus = (ALASKA_METAL_CARRIERS.has(leg1.carrier) ? 15 : 0) + (ALASKA_METAL_CARRIERS.has(leg2.carrier) ? 15 : 0);
      // Prefer sweet-spot layovers around 105-180 min
      const idealDist = Math.abs(layoverMin - (isIntl ? 185 : 115));
      const rankScore = hubScore + alaskaBonus - idealDist * 0.12;

      oneStopRaw.push({
        id: `conn-${leg1.compact}-${leg2.compact}`,
        type: '1-stop',
        hub,
        layoverMin,
        rankScore,
        isPriorityHub,
        legs: [leg1, leg2],
        label: `via ${hub}: ${leg1.flight} + ${leg2.flight}`,
        summary: `${formatTime12h(leg1.dep)} → ${formatDuration(layoverMin)} @ ${hub} → ${formatTime12h(leg2.arr)}`
      });
    }
  }

  oneStopRaw.sort((a, b) => b.rankScore - a.rankScore);

  // Deduplicate keeping top options across diverse connecting hubs (max 2 per hub, up to 12 total)
  const hubCounts = new Map();
  const oneStops = [];
  for (const opt of oneStopRaw) {
    const cnt = hubCounts.get(opt.hub) || 0;
    if (cnt >= 2) continue;
    hubCounts.set(opt.hub, cnt + 1);
    oneStops.push(opt);
    if (oneStops.length >= 12) break;
  }

  return { direct, oneStops };
}

/**
 * Main AeroDataBox Origin-to-Destination Route Discovery function.
 * Splits FIDS queries into 12-hour windows for AeroDataBox Basic tier compatibility.
 */
export async function discoverRouteOptions(origin, dest, depDate, carrierFilter = 'oneworld_zed', { rapidApiKey = '', feedConfig = {} } = {}) {
  const orig = String(origin || '').trim().toUpperCase();
  const dst = String(dest || '').trim().toUpperCase();
  const cleanDate = normalizeDateISO(depDate);
  const key = String(rapidApiKey || '').trim();

  if (orig.length !== 3 || dst.length !== 3 || orig === dst) {
    return { ok: false, error: 'Enter distinct 3-letter Origin and Destination IATA codes (e.g. HNL → SEA).' };
  }
  if (!cleanDate) {
    return { ok: false, error: 'Select a Departure Date first.' };
  }
  if (!key) {
    return {
      ok: false,
      needsKey: true,
      error: 'No live flights returned from AeroDataBox — verify RapidAPI key or date'
    };
  }

  const nextDate = addDaysISO(cleanDate, 1);

  // Fetch origin departures (AM/PM) and destination arrivals (AM/PM/+1d AM) in parallel
  const [depAm, depPm, arrAm, arrPm, arrNextAm] = await Promise.all([
    fetchFidsWindow(orig, `${cleanDate}T00:00`, `${cleanDate}T11:59`, 'Departure', key, feedConfig),
    fetchFidsWindow(orig, `${cleanDate}T12:00`, `${cleanDate}T23:59`, 'Departure', key, feedConfig),
    fetchFidsWindow(dst, `${cleanDate}T00:00`, `${cleanDate}T11:59`, 'Arrival', key, feedConfig),
    fetchFidsWindow(dst, `${cleanDate}T12:00`, `${cleanDate}T23:59`, 'Arrival', key, feedConfig),
    fetchFidsWindow(dst, `${nextDate}T00:00`, `${nextDate}T11:59`, 'Arrival', key, feedConfig)
  ]);

  if (!depAm.ok && !depPm.ok) {
    return {
      ok: false,
      needsKey: Boolean(depAm.authError || depPm.authError),
      error: 'No live flights returned from AeroDataBox — verify RapidAPI key or date'
    };
  }

  const originDepartures = [
    ...(depAm.ok ? parseFidsResponse(depAm.data, orig, 'Departure') : []),
    ...(depPm.ok ? parseFidsResponse(depPm.data, orig, 'Departure') : [])
  ];

  const destArrivals = [
    ...(arrAm.ok ? parseFidsResponse(arrAm.data, dst, 'Arrival') : []),
    ...(arrPm.ok ? parseFidsResponse(arrPm.data, dst, 'Arrival') : []),
    ...(arrNextAm.ok ? parseFidsResponse(arrNextAm.data, dst, 'Arrival') : [])
  ];

  const { direct, oneStops } = stitchConnections(originDepartures, destArrivals, orig, dst, carrierFilter);

  if (direct.length === 0 && oneStops.length === 0) {
    return {
      ok: false,
      error: 'No live flights returned from AeroDataBox — verify RapidAPI key or date'
    };
  }

  return {
    ok: true,
    origin: orig,
    dest: dst,
    depDate: cleanDate,
    carrierFilter,
    direct,
    oneStops,
    verifiedAt: new Date().toISOString(),
    totalScanned: originDepartures.length + destArrivals.length
  };
}

/**
 * Fast AeroDataBox single-corridor nonstop flight search for Origin + Destination + Date.
 * Queries only the origin's two 12-hour departure FIDS windows (2 API calls) and returns
 * every matching nonstop flight sorted chronologically with `scheduleSource: 'aerodatabox'`.
 */
export async function searchRouteFlights(
  origin,
  dest,
  depDate,
  { rapidApiKey = '', feedConfig = '' } = {}
) {
  const orig = String(origin || '').trim().toUpperCase();
  const dst = String(dest || '').trim().toUpperCase();
  const cleanDate = normalizeDateISO(depDate);
  const key = String(rapidApiKey || '').trim();

  if (orig.length !== 3 || dst.length !== 3 || orig === dst) {
    return {
      ok: false,
      flights: [],
      error: 'Enter distinct 3-letter Origin and Destination IATA codes (e.g. SEA and DTW).'
    };
  }
  if (!cleanDate) {
    return {
      ok: false,
      flights: [],
      error: 'Select a Departure Date first.'
    };
  }
  if (!key) {
    return {
      ok: false,
      needsKey: true,
      flights: [],
      error: 'No live flights returned from AeroDataBox — verify RapidAPI key or date'
    };
  }

  const [depAm, depPm] = await Promise.all([
    fetchFidsWindow(orig, `${cleanDate}T00:00`, `${cleanDate}T11:59`, 'Departure', key, feedConfig),
    fetchFidsWindow(orig, `${cleanDate}T12:00`, `${cleanDate}T23:59`, 'Departure', key, feedConfig)
  ]);

  if (!depAm.ok && !depPm.ok) {
    return {
      ok: false,
      needsKey: Boolean(depAm.authError || depPm.authError),
      flights: [],
      error: depAm.authError || depPm.authError
        ? 'RapidAPI key rejected (401/403). Check your AeroDataBox key in Schedule API settings.'
        : 'No live flights returned from AeroDataBox — verify RapidAPI key or date'
    };
  }

  const verifiedAt = new Date().toISOString();
  const seen = new Set();
  const allDepartures = [
    ...(depAm.ok ? parseFidsResponse(depAm.data, orig, 'Departure') : []),
    ...(depPm.ok ? parseFidsResponse(depPm.data, orig, 'Departure') : [])
  ];

  const flights = allDepartures
    .filter((f) => f.origin === orig && f.dest === dst)
    .filter((f) => {
      const k = `${f.compact}|${f.depDate}|${f.dep}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => (a.dep || '').localeCompare(b.dep || ''))
    .map((f) => ({
      ...f,
      flightNumber: f.flight,
      depTime: f.dep,
      arrTime: f.arr,
      depDate: f.depDate || cleanDate,
      arrDate: f.arrDate || addDaysISO(f.depDate || cleanDate, f.dayOffset || 0),
      source: 'aerodatabox',
      scheduleSource: 'aerodatabox',
      verifiedAt
    }));

  if (flights.length === 0) {
    return {
      ok: false,
      flights: [],
      error: `No nonstop AeroDataBox flights found for ${orig} → ${dst} on ${cleanDate}. Try Multi-Leg or Auto-Build Routes for 1-stop connections.`
    };
  }

  return {
    ok: true,
    origin: orig,
    dest: dst,
    depDate: cleanDate,
    verifiedAt,
    flights
  };
}

/**
 * Convert selected discovered route options into Plan A–D (or Plans B–D when preserving Plan A) leg objects.
 * Guarantees every leg has null seat/standby counts (no fake numbers ever injected)
 * and scheduleSource: 'aerodatabox' with an ISO verifiedAt timestamp.
 */
export function buildPlanLegsFromDiscovery(
  selectedOptions = [],
  verifiedAtIso = null,
  { startSlotIndex = 0 } = {}
) {
  const allSlots = ['A', 'B', 'C', 'D'];
  const startIdx = Math.max(0, Math.min(allSlots.length - 1, Number(startSlotIndex) || 0));
  const slots = allSlots.slice(startIdx);
  const legs = [];
  let primaryBranch = 'Plan A';
  const verifiedAt = verifiedAtIso || new Date().toISOString();

  const chosen = selectedOptions.slice(0, slots.length);

  chosen.forEach((opt, idx) => {
    const slot = slots[idx] || 'D';
    const isDirect = opt.type === 'direct';
    const branchName = isDirect
      ? `Plan ${slot}: Nonstop (${opt.legs[0].flight})`
      : `Plan ${slot}: via ${opt.hub}`;

    if (slot === 'A') primaryBranch = branchName;

    opt.legs.forEach((f, legIdx) => {
      const isAlaska = ALASKA_METAL_CARRIERS.has(f.carrier);
      const priorityCode = isAlaska ? 'EMP_METAL_HIGH' : 'ZED_LOW';
      legs.push({
        id: makeId('leg'),
        planSlot: slot,
        branch: branchName,
        seq: legIdx + 1,
        carrier: f.carrier,
        flight: f.flight,
        origin: f.origin,
        dest: f.dest,
        depDate: f.depDate,
        arrDate: f.arrDate,
        dep: f.dep,
        arr: f.arr,
        aircraft: f.aircraft || '',
        priorityCode,
        passType: isAlaska ? 'Employee/Spouse Metal (S2/SA1)' : 'ZED Low',
        openJ: null,
        openW: null,
        openY: null,
        standby: null,
        standbyPosition: null,
        connectMin: legIdx > 0 ? opt.layoverMin : null,
        terminalNote: legIdx > 0 ? `${formatDuration(opt.layoverMin)} connection at ${opt.hub}` : '',
        isLastFlightOut: false,
        isInternational: Boolean(f.isInternational),
        status: 'SCHEDULED',
        scheduleSource: 'aerodatabox',
        verifiedAt,
        notes: ''
      });
    });
  });

  return { legs, primaryBranch, assignedSlots: chosen.map((_, i) => slots[i] || 'D') };
}

const airportCarriersCache = new Map();

/**
 * Scan live departures from an airport via AeroDataBox FIDS to discover every airline
 * currently operating out of that airport (with departure counts & sample destinations).
 */
export async function fetchAirportCarriers(
  airportCode,
  { rapidApiKey = '', feedConfig = {}, depDate = '', forceRefresh = false } = {}
) {
  const iata = String(airportCode || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
  if (iata.length !== 3) {
    return { ok: false, error: 'Enter a valid 3-letter IATA airport code (e.g. SEA, DTW, SFO).' };
  }

  const key = String(rapidApiKey || '').trim();
  if (!key) {
    return {
      ok: false,
      needsKey: true,
      error: 'Add your RapidAPI AeroDataBox key (via Schedule API) to scan live operating airlines at this airport.'
    };
  }

  const date = normalizeDateISO(depDate) || new Date().toISOString().slice(0, 10);
  const cacheKey = `${iata}|${date}`;
  if (!forceRefresh && airportCarriersCache.has(cacheKey)) {
    return { ...airportCarriersCache.get(cacheKey), cached: true };
  }

  // Query peak 12-hour departure window (06:00 to 18:00 local) to capture all major operating airlines
  const res = await fetchFidsWindow(iata, `${date}T06:00`, `${date}T18:00`, 'Departure', key, feedConfig, { forceRefresh });
  if (!res.ok) {
    return { ok: false, error: res.error || `Unable to scan departures at ${iata}.` };
  }

  const list = Array.isArray(res.data?.departures) ? res.data.departures : [];
  const byCarrier = new Map();

  for (const item of list) {
    if (!item) continue;
    if (item.codeshareStatus && String(item.codeshareStatus).toLowerCase() === 'iscodeshared') continue;
    const norm = normalizeFlightCode(item.number || `${item.airline?.iata || ''}${item.flightNumber || ''}`);
    const code = String(norm.carrier || item.airline?.iata || '').trim().toUpperCase();
    if (!code || code.length < 2 || code.length > 3) continue;

    const airlineName = String(item.airline?.name || '').trim();
    const dest = String(item.arrival?.airport?.iata || '').trim().toUpperCase();

    if (!byCarrier.has(code)) {
      byCarrier.set(code, {
        code,
        name: airlineName,
        flightCount: 0,
        destSet: new Set()
      });
    }
    const entry = byCarrier.get(code);
    entry.flightCount += 1;
    if (!entry.name && airlineName) entry.name = airlineName;
    if (dest && dest.length === 3 && dest !== iata) entry.destSet.add(dest);
  }

  const carriers = [...byCarrier.values()]
    .map((c) => ({
      code: c.code,
      name: c.name,
      flightCount: c.flightCount,
      sampleDests: [...c.destSet].slice(0, 5)
    }))
    .sort((a, b) => b.flightCount - a.flightCount || a.code.localeCompare(b.code));

  const payload = {
    ok: true,
    airport: iata,
    date,
    carriers,
    fetchedAt: new Date().toISOString(),
    cached: false
  };
  airportCarriersCache.set(cacheKey, payload);
  return payload;
}
