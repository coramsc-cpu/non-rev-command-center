/**
 * localStorage persistence layer.
 * Keeps app payload strictly separated from GitHub PAT credentials & feed proxy settings.
 */

import { getInitialTrips, createBlankTrip, isLegacySampleTrip, normalizeTripType, makeId } from '../data/presets.js';
import {
  createDefaultChecklist,
  createDefaultZedCarriers,
  normalizeZedPortalUrls,
  normalizeZedPortal
} from '../data/zedCarriers.js';
import { normalizeDateISO } from '../ui/datePicker.js';
import {
  normalizeStandbyPositions,
  syncLegacyStandbyPosition,
  normalizeNullableCount
} from '../engine/scoring.js';
import {
  inferDayOffset,
  addDaysISO,
  normalizeScheduleSource,
  normalizeVerifiedAt
} from './flightSchedule.js';

const STATE_KEY = 'nrfcc_state_v1';
const SYNC_CFG_KEY = 'nrfcc_sync_config_v1';
const FEED_CFG_KEY = 'nrfcc_feed_config_v1';
const SCHEDULE_API_KEY = 'nrfcc_schedule_api_v1';
const RECENTLY_DEPARTED_KEY = 'nrfcc_recently_departed_v1';

export const RECENTLY_DEPARTED_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const SCHEMA_VERSION = 3;

export function buildTripBranchesList(legs = []) {
  if (!Array.isArray(legs) || legs.length === 0) return [];
  const bySlot = new Map();
  for (const leg of legs) {
    const slot = ['A', 'B', 'C', 'D'].includes(leg.planSlot) ? leg.planSlot : 'A';
    if (!bySlot.has(slot)) {
      bySlot.set(slot, {
        slot,
        name: leg.branch || `Plan ${slot}`,
        legIds: []
      });
    }
    bySlot.get(slot).legIds.push(leg.id);
  }
  const slotOrder = { A: 0, B: 1, C: 2, D: 3 };
  return [...bySlot.values()].sort((a, b) => (slotOrder[a.slot] ?? 9) - (slotOrder[b.slot] ?? 9));
}

export const buildTripBranchesMap = buildTripBranchesList;

/**
 * Remove any legacy seeded sample trips (DL 1024, AS 2180, AS 420, etc.) and preset-seeded schedules.
 */
export function purgeLegacySampleTrips(state) {
  const beforeCount = (state.trips || []).length;
  const keptTrips = (state.trips || []).filter((t) => !isLegacySampleTrip(t));
  const removedCount = beforeCount - keptTrips.length;

  const finalTrips = keptTrips.length > 0
    ? keptTrips
    : [normalizeTrip(createBlankTrip(state.homeBase || 'SEA', { name: `My Non-Rev Trip (${state.homeBase || 'SEA'})`, status: 'firm' }))];

  const cleanSchedules = {};
  for (const [k, v] of Object.entries(state.learnedSchedules || {})) {
    if (v && v.source !== 'preset') {
      cleanSchedules[k] = v;
    }
  }

  const activeStillExists = finalTrips.some((t) => t.id === state.activeTripId);
  return {
    removedCount,
    state: {
      ...state,
      trips: finalTrips,
      activeTripId: activeStillExists ? state.activeTripId : finalTrips[0].id,
      learnedSchedules: cleanSchedules,
      updatedAt: new Date().toISOString()
    }
  };
}

function normalizeTripStatus(status) {
  const s = String(status || '').trim().toLowerCase();
  return s === 'loose' || s === 'watchlist' ? 'loose' : 'firm';
}

function inferPriorityCode(passType) {
  const p = String(passType || '').toLowerCase();
  if (p.includes('zed low')) return 'ZED_LOW';
  if (p.includes('zed med')) return 'ZED_MED';
  if (p.includes('zed high')) return 'ZED_HIGH';
  if (p.includes('jumpseat')) return 'JUMPSEAT';
  if (p.includes('id90') || p.includes('interline')) return 'ZED_MED';
  return 'EMP_METAL_HIGH';
}

export function normalizeTrip(trip) {
  const seenBranches = new Map();
  const slots = ['A', 'B', 'C', 'D'];
  const startDate = normalizeDateISO(trip.startDate || trip.date);
  const rawLegs = Array.isArray(trip.legs)
    ? trip.legs
    : (trip.branches && typeof trip.branches === 'object'
      ? Object.values(trip.branches).flatMap((b) => (Array.isArray(b?.legs) ? b.legs : []))
      : []);

  const legs = rawLegs.map((leg) => {
    const branchName = (leg.branch || 'Plan A: Primary Metal').trim();
    let planSlot = leg.planSlot;
    if (!['A', 'B', 'C', 'D'].includes(planSlot)) {
      if (!seenBranches.has(branchName)) {
        const idx = Math.min(seenBranches.size, slots.length - 1);
        seenBranches.set(branchName, slots[idx]);
      }
      planSlot = seenBranches.get(branchName);
    } else {
      seenBranches.set(branchName, planSlot);
    }

    const depDate = normalizeDateISO(leg.depDate) || startDate;
    const arrDate = normalizeDateISO(leg.arrDate) || (depDate ? addDaysISO(depDate, inferDayOffset(leg)) : '');
    const scheduleSource = normalizeScheduleSource(leg.scheduleSource);
    const verifiedAt = normalizeVerifiedAt(leg.verifiedAt, scheduleSource);
    const standbyPositions = normalizeStandbyPositions(leg.standbyPositions, leg.standbyPosition);
    const standbyPosition = syncLegacyStandbyPosition(standbyPositions);

    return {
      ...leg,
      id: leg.id || makeId('leg'),
      planSlot,
      branch: branchName,
      depDate,
      arrDate,
      openJ: normalizeNullableCount(leg.openJ),
      openW: normalizeNullableCount(leg.openW),
      openY: normalizeNullableCount(leg.openY),
      standby: normalizeNullableCount(leg.standby ?? leg.standbys),
      standbyPositions,
      standbyPosition,
      priorityCode: leg.priorityCode || inferPriorityCode(leg.passType),
      terminalNote: leg.terminalNote || '',
      isLastFlightOut: Boolean(leg.isLastFlightOut),
      isInternational: typeof leg.isInternational === 'boolean'
        ? leg.isInternational
        : ['HND', 'NRT', 'YVR'].includes((leg.origin || '').toUpperCase()) ||
          ['HND', 'NRT', 'YVR'].includes((leg.dest || '').toUpperCase()),
      scheduleSource,
      verifiedAt
    };
  });

  const checklist = Array.isArray(trip.checklist) && trip.checklist.length > 0
    ? trip.checklist
    : createDefaultChecklist(makeId);

  const tripType = normalizeTripType(trip.tripType);
  const returnDate = tripType === 'roundtrip'
    ? normalizeDateISO(trip.returnDate)
    : '';

  return {
    ...trip,
    id: trip.id || makeId('trip'),
    name: String(trip.name || 'Untitled Trip').trim(),
    status: normalizeTripStatus(trip.status),
    tripType,
    startDate,
    date: startDate,
    returnDate,
    targetWindow: String(trip.targetWindow || '').trim(),
    homeBase: trip.homeBase === 'PAE' ? 'PAE' : 'SEA',
    partySize: Math.max(1, Number(trip.partySize) || 1),
    notes: String(trip.notes || ''),
    updatedAt: trip.updatedAt || new Date().toISOString(),
    branches: buildTripBranchesMap(legs),
    checklist,
    legs
  };
}

/**
 * Migrate legacy single-trip or multi-trip payloads cleanly into the normalized v3 root state.
 */
function extractTripsArray(data) {
  if (!data || typeof data !== 'object') return [];
  if (Array.isArray(data.trips) && data.trips.length > 0) {
    return data.trips;
  }
  // Legacy single-trip wrapper: { trip: { ... } }
  if (data.trip && typeof data.trip === 'object') {
    return [data.trip];
  }
  // Legacy bare single-trip root: { name, legs: [...] } or { branches: {...} }
  if (Array.isArray(data.legs) || (data.branches && typeof data.branches === 'object')) {
    return [{
      id: data.id || makeId('trip'),
      name: data.name || 'Migrated Trip',
      status: data.status || 'firm',
      startDate: data.startDate || data.date || '',
      targetWindow: data.targetWindow || '',
      homeBase: data.homeBase || 'SEA',
      partySize: data.partySize || 1,
      notes: data.notes || '',
      legs: data.legs || [],
      branches: data.branches,
      checklist: data.checklist
    }];
  }
  return [];
}

function normalizeCustomWxAirports(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const result = [];
  for (const raw of list) {
    const code = String(raw || '').trim().toUpperCase();
    if (/^[A-Z]{3,4}$/.test(code) && !seen.has(code)) {
      seen.add(code);
      result.push(code);
    }
  }
  return result;
}

function normalizeSavedZedCarriers(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .filter((c) => c && typeof c === 'object' && String(c.code || '').trim())
    .map((c) => ({
      ...c,
      code: String(c.code || '').trim().toUpperCase(),
      ...(c.portal ? { portal: normalizeZedPortal(c.portal) } : {}),
      ...(typeof c.jZed === 'boolean' ? { jZed: c.jZed } : {}),
      ...(typeof c.r1Eligible === 'boolean' ? { r1Eligible: c.r1Eligible } : {}),
      ...(typeof c.partnerEligible === 'boolean' ? { partnerEligible: c.partnerEligible } : {})
    }));
}

export function createDefaultState() {
  const trips = getInitialTrips().map(normalizeTrip);
  return {
    schemaVersion: SCHEMA_VERSION,
    homeBase: 'SEA',
    activeTripId: trips[0].id,
    trips,
    zedCarriers: createDefaultZedCarriers(),
    zedPortalUrls: normalizeZedPortalUrls(),
    learnedSchedules: {},
    rapidApiKey: '',
    customProxyUrl: '',
    customWxAirports: [],
    airportStates: {},
    updatedAt: new Date().toISOString()
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw);
    const rawTrips = extractTripsArray(parsed);
    if (!rawTrips.length) {
      return createDefaultState();
    }
    const trips = rawTrips.map(normalizeTrip);
    const activeExists = trips.some((t) => t.id === parsed.activeTripId);
    const cleanSchedules = {};
    if (parsed.learnedSchedules && typeof parsed.learnedSchedules === 'object') {
      for (const [k, v] of Object.entries(parsed.learnedSchedules)) {
        if (v && v.source !== 'preset') cleanSchedules[k] = v;
      }
    }
    return {
      schemaVersion: SCHEMA_VERSION,
      homeBase: parsed.homeBase === 'PAE' ? 'PAE' : 'SEA',
      activeTripId: activeExists ? parsed.activeTripId : trips[0].id,
      trips,
      zedCarriers: Array.isArray(parsed.zedCarriers) && parsed.zedCarriers.length > 0
        ? normalizeSavedZedCarriers(parsed.zedCarriers)
        : createDefaultZedCarriers(),
      zedPortalUrls: normalizeZedPortalUrls(parsed.zedPortalUrls),
      learnedSchedules: cleanSchedules,
      rapidApiKey: typeof parsed.rapidApiKey === 'string' ? parsed.rapidApiKey.trim() : '',
      customProxyUrl: typeof parsed.customProxyUrl === 'string' ? parsed.customProxyUrl.trim() : '',
      customWxAirports: normalizeCustomWxAirports(parsed.customWxAirports),
      airportStates: parsed.airportStates && typeof parsed.airportStates === 'object' ? parsed.airportStates : {},
      updatedAt: parsed.updatedAt || new Date().toISOString()
    };
  } catch (err) {
    console.warn('[Storage] Failed to parse saved state, loading defaults:', err);
    return createDefaultState();
  }
}

const LEARNED_SCHEDULES_MAX_ENTRIES = 120;
const LEARNED_SCHEDULES_MAX_AGE_MS = 45 * 24 * 60 * 60 * 1000; // 45 days

/**
 * Prune stale or excess learnedSchedules entries so localStorage and Gist payloads stay bounded.
 */
export function pruneLearnedSchedules(learnedSchedules, nowMs = Date.now()) {
  if (!learnedSchedules || typeof learnedSchedules !== 'object') return {};
  const entries = [];
  for (const [key, val] of Object.entries(learnedSchedules)) {
    if (!val || typeof val !== 'object' || val.source === 'preset') continue;
    const ts = Date.parse(val.updatedAt || val.verifiedAt || '') || 0;
    if (ts > 0 && nowMs - ts > LEARNED_SCHEDULES_MAX_AGE_MS) continue;
    entries.push([key, val, ts]);
  }
  if (entries.length > LEARNED_SCHEDULES_MAX_ENTRIES) {
    entries.sort((a, b) => b[2] - a[2]);
    entries.length = LEARNED_SCHEDULES_MAX_ENTRIES;
  }
  const pruned = {};
  for (const [key, val] of entries) {
    pruned[key] = val;
  }
  return pruned;
}

/**
 * Build a lean payload for GitHub Gist sync: omits transient live weather/FAA blobs
 * while preserving user station notes, manual risk overrides, and custom station metadata.
 */
export function buildSyncPayload(state) {
  const savedPayload = saveState(state);
  const syncAirportStates = {};

  for (const [code, entry] of Object.entries(savedPayload.airportStates || {})) {
    if (!entry || typeof entry !== 'object') continue;
    const kept = {};
    if (entry.note) kept.note = entry.note;
    if (entry.manualRiskOverride) {
      kept.manualRiskOverride = entry.manualRiskOverride;
      kept.risk = entry.manualRiskOverride;
    }
    if (entry.stationMeta?.icao) {
      kept.stationMeta = entry.stationMeta;
    }
    if (Object.keys(kept).length > 0) {
      syncAirportStates[code] = kept;
    }
  }

  return {
    ...savedPayload,
    airportStates: syncAirportStates
  };
}

export function saveState(state) {
  // Strip bulky transient hourly forecast arrays before writing to localStorage / Gist
  const cleanAirportStates = {};
  for (const [code, entry] of Object.entries(state.airportStates || {})) {
    const { wx, faa, ...rest } = entry || {};
    cleanAirportStates[code] = {
      ...rest,
      ...(wx ? {
        wx: {
          rawOb: wx.rawOb || '',
          rawTaf: wx.rawTaf || '',
          fltCat: wx.fltCat || '',
          ceilingFt: wx.ceilingFt ?? null,
          visSm: wx.visSm ?? null,
          windDir: wx.windDir ?? null,
          windKt: wx.windKt ?? null,
          gustKt: wx.gustKt ?? null,
          tempC: wx.tempC ?? null,
          dewpointC: wx.dewpointC ?? null,
          spreadC: wx.spreadC ?? null,
          precipMm: wx.precipMm ?? null,
          snowCm: wx.snowCm ?? null,
          wmoDesc: wx.wmoDesc || '',
          timezone: wx.timezone || '',
          utcOffsetSeconds: wx.utcOffsetSeconds ?? null,
          metarStale: Boolean(wx.metarStale),
          metarObsIso: wx.metarObsIso || null,
          primarySource: wx.primarySource || '',
          risk: wx.risk || 'LOW',
          riskLabel: wx.riskLabel || 'Low',
          shortTag: wx.shortTag || 'OK',
          flags: wx.flags || [],
          plainSummary: wx.plainSummary || '',
          daily: wx.daily && typeof wx.daily === 'object' ? wx.daily : {},
          sources: wx.sources || [],
          fetchedAt: wx.fetchedAt || null
        }
      } : {}),
      ...(faa ? { faa } : {})
    };
  }

  const normalizedTrips = (state.trips || []).map((t) => {
    const tripType = normalizeTripType(t.tripType);
    return {
      ...t,
      tripType,
      startDate: normalizeDateISO(t.startDate || t.date),
      date: normalizeDateISO(t.startDate || t.date),
      returnDate: tripType === 'roundtrip' ? normalizeDateISO(t.returnDate) : '',
      status: normalizeTripStatus(t.status),
      branches: buildTripBranchesMap(t.legs || [])
    };
  });

  const prunedSchedules = pruneLearnedSchedules(state.learnedSchedules);
  state.learnedSchedules = prunedSchedules;

  const payload = {
    schemaVersion: SCHEMA_VERSION,
    homeBase: state.homeBase,
    activeTripId: state.activeTripId,
    trips: normalizedTrips,
    zedCarriers: normalizeSavedZedCarriers(state.zedCarriers || createDefaultZedCarriers()),
    zedPortalUrls: normalizeZedPortalUrls(state.zedPortalUrls),
    learnedSchedules: prunedSchedules,
    rapidApiKey: typeof state.rapidApiKey === 'string' ? state.rapidApiKey.trim() : '',
    customProxyUrl: typeof state.customProxyUrl === 'string' ? state.customProxyUrl.trim() : '',
    customWxAirports: normalizeCustomWxAirports(state.customWxAirports),
    airportStates: cleanAirportStates,
    updatedAt: state.updatedAt || new Date().toISOString()
  };
  localStorage.setItem(STATE_KEY, JSON.stringify(payload));
  return payload;
}

export function loadSyncConfig() {
  const defaults = {
    pat: '',
    gistId: '',
    filename: 'nonrev-command-center.json',
    autoSync: false,
    lastSyncedAt: null,
    lastSyncAction: null,
    dirty: false
  };
  try {
    const raw = localStorage.getItem(SYNC_CFG_KEY);
    if (!raw) return defaults;
    return { ...defaults, ...JSON.parse(raw) };
  } catch {
    return defaults;
  }
}

export function saveSyncConfig(config) {
  localStorage.setItem(SYNC_CFG_KEY, JSON.stringify(config));
  return config;
}

export function loadFeedConfig() {
  const defaults = {
    useProxy: false,
    proxyUrl: '/api/proxy?url=',
    autoFetchOnLoad: true,
    autoRemoveDeparted: true,
    departureGraceMinutes: 60,
    lastFetchedAt: null
  };
  try {
    const raw = localStorage.getItem(FEED_CFG_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    const grace = [30, 60, 90].includes(Number(parsed?.departureGraceMinutes))
      ? Number(parsed.departureGraceMinutes)
      : defaults.departureGraceMinutes;
    return {
      ...defaults,
      ...parsed,
      autoRemoveDeparted: parsed?.autoRemoveDeparted !== undefined ? Boolean(parsed.autoRemoveDeparted) : defaults.autoRemoveDeparted,
      departureGraceMinutes: grace
    };
  } catch {
    return defaults;
  }
}

export function saveFeedConfig(config) {
  localStorage.setItem(FEED_CFG_KEY, JSON.stringify(config));
  return config;
}

/**
 * 24-hour localStorage recovery bin for auto-removed departed trips AND pruned backup plans (Plans B–D).
 * Automatically purges expired entries older than 24 hours on read/write.
 */
export function loadRecentlyDeparted(nowMs = Date.now()) {
  try {
    const raw = localStorage.getItem(RECENTLY_DEPARTED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const kept = parsed.filter((item) => {
      if (!item || !item.removedAt) return false;
      const isBackup = item.kind === 'backup';
      if (isBackup ? (!Array.isArray(item.legs) || !item.legs.length) : !item.trip) return false;
      const ts = Date.parse(item.removedAt);
      if (Number.isNaN(ts)) return false;
      return (nowMs - ts) <= RECENTLY_DEPARTED_TTL_MS;
    });
    if (kept.length !== parsed.length) {
      localStorage.setItem(RECENTLY_DEPARTED_KEY, JSON.stringify(kept));
    }
    return kept;
  } catch {
    return [];
  }
}

export function addRecentlyDeparted(entry, nowMs = Date.now()) {
  const isBackup = entry?.kind === 'backup';
  if (isBackup) {
    if (!entry?.tripId || !Array.isArray(entry.legs) || !entry.legs.length) {
      return loadRecentlyDeparted(nowMs);
    }
    const slot = String(entry.planSlot || 'B').toUpperCase();
    const recordId = entry.id || `bkp_${entry.tripId}_${slot}_${nowMs}`;
    const existing = loadRecentlyDeparted(nowMs).filter((item) => item.id !== recordId);
    const record = {
      id: recordId,
      kind: 'backup',
      tripId: entry.tripId,
      tripName: String(entry.tripName || '').trim(),
      planSlot: slot,
      branchName: String(entry.branchName || `Plan ${slot}`).trim(),
      removedAt: entry.removedAt || new Date(nowMs).toISOString(),
      triggerFlight: String(entry.triggerFlight || entry.legs[0]?.flight || '').trim(),
      triggerRoute: String(entry.triggerRoute || '').trim(),
      source: entry.source || 'schedule-fallback',
      legs: JSON.parse(JSON.stringify(entry.legs))
    };
    const next = [record, ...existing].slice(0, 35);
    try {
      localStorage.setItem(RECENTLY_DEPARTED_KEY, JSON.stringify(next));
    } catch (err) {
      console.warn('[Storage] Failed to save pruned backup to recentlyDeparted:', err);
    }
    return next;
  }

  if (!entry?.trip?.id) return loadRecentlyDeparted(nowMs);
  const existing = loadRecentlyDeparted(nowMs).filter((item) => !(item.kind !== 'backup' && (item.trip?.id === entry.trip.id || item.id === entry.trip.id)));
  const record = {
    id: entry.trip.id,
    kind: 'trip',
    removedAt: entry.removedAt || new Date(nowMs).toISOString(),
    triggerFlight: String(entry.triggerFlight || '').trim(),
    triggerRoute: String(entry.triggerRoute || '').trim(),
    source: entry.source || 'schedule-fallback',
    trip: normalizeTrip(JSON.parse(JSON.stringify(entry.trip)))
  };
  const next = [record, ...existing].slice(0, 35);
  try {
    localStorage.setItem(RECENTLY_DEPARTED_KEY, JSON.stringify(next));
  } catch (err) {
    console.warn('[Storage] Failed to save recentlyDeparted:', err);
  }
  return next;
}

export function removeRecentlyDeparted(entryId, nowMs = Date.now()) {
  const existing = loadRecentlyDeparted(nowMs);
  const target = existing.find((item) => item.id === entryId || (item.kind !== 'backup' && item.trip?.id === entryId)) || null;
  const next = existing.filter((item) => item !== target);
  try {
    localStorage.setItem(RECENTLY_DEPARTED_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return { removed: target, list: next };
}

export function loadScheduleApiConfig() {
  const defaults = {
    rapidApiKey: '',
    provider: 'airlabs', // 'airlabs' | 'aviationstack'
    apiKey: ''
  };
  try {
    const raw = localStorage.getItem(SCHEDULE_API_KEY);
    if (!raw) return defaults;
    return { ...defaults, ...JSON.parse(raw) };
  } catch {
    return defaults;
  }
}

export function saveScheduleApiConfig(config) {
  localStorage.setItem(SCHEDULE_API_KEY, JSON.stringify(config));
  return config;
}

export function validateImportedPayload(data) {
  if (!data || typeof data !== 'object') {
    throw new Error('Invalid JSON structure.');
  }
  const rawTrips = extractTripsArray(data);
  if (!rawTrips.length) {
    throw new Error('Payload must contain at least one trip in "trips" (or a legacy single-trip object).');
  }
  const trips = rawTrips.map(normalizeTrip);
  const cleanSchedules = {};
  if (data.learnedSchedules && typeof data.learnedSchedules === 'object') {
    for (const [k, v] of Object.entries(data.learnedSchedules)) {
      if (v && v.source !== 'preset') cleanSchedules[k] = v;
    }
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    homeBase: data.homeBase === 'PAE' ? 'PAE' : 'SEA',
    activeTripId: trips.some((t) => t.id === data.activeTripId)
      ? data.activeTripId
      : trips[0].id,
    trips,
    zedCarriers: Array.isArray(data.zedCarriers) && data.zedCarriers.length > 0
      ? normalizeSavedZedCarriers(data.zedCarriers)
      : createDefaultZedCarriers(),
    zedPortalUrls: normalizeZedPortalUrls(data.zedPortalUrls),
    learnedSchedules: cleanSchedules,
    rapidApiKey: typeof data.rapidApiKey === 'string' ? data.rapidApiKey.trim() : '',
    customProxyUrl: typeof data.customProxyUrl === 'string' ? data.customProxyUrl.trim() : '',
    customWxAirports: normalizeCustomWxAirports(data.customWxAirports),
    airportStates: data.airportStates && typeof data.airportStates === 'object' ? data.airportStates : {},
    updatedAt: data.updatedAt || new Date().toISOString()
  };
}
