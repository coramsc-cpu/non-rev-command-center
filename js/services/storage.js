/**
 * localStorage persistence layer.
 * Keeps app payload strictly separated from GitHub PAT credentials & feed proxy settings.
 */

import { getInitialTrips, makeId } from '../data/presets.js';
import { createDefaultChecklist, createDefaultZedCarriers } from '../data/zedCarriers.js';
import { normalizeDateISO } from '../ui/datePicker.js';
import { normalizeStandbyPosition } from '../engine/scoring.js';
import { seedLearnedSchedulesFromPresets, inferDayOffset, addDaysISO } from './flightSchedule.js';

const STATE_KEY = 'nrfcc_state_v1';
const SYNC_CFG_KEY = 'nrfcc_sync_config_v1';
const FEED_CFG_KEY = 'nrfcc_feed_config_v1';
const SCHEDULE_API_KEY = 'nrfcc_schedule_api_v1';

export const SCHEMA_VERSION = 2;

function inferPriorityCode(passType) {
  const p = String(passType || '').toLowerCase();
  if (p.includes('zed low')) return 'ZED_LOW';
  if (p.includes('zed med')) return 'ZED_MED';
  if (p.includes('zed high')) return 'ZED_HIGH';
  if (p.includes('jumpseat')) return 'JUMPSEAT';
  if (p.includes('id90') || p.includes('interline')) return 'ZED_MED';
  return 'EMP_METAL_HIGH';
}

function normalizeTrip(trip) {
  const seenBranches = new Map();
  const slots = ['A', 'B', 'C', 'D'];
  const tripDate = normalizeDateISO(trip.date);

  const legs = (trip.legs || []).map((leg) => {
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

    const depDate = normalizeDateISO(leg.depDate) || tripDate;
    const arrDate = normalizeDateISO(leg.arrDate) || (depDate ? addDaysISO(depDate, inferDayOffset(leg)) : '');

    return {
      ...leg,
      planSlot,
      branch: branchName,
      depDate,
      arrDate,
      standbyPosition: normalizeStandbyPosition(leg.standbyPosition),
      priorityCode: leg.priorityCode || inferPriorityCode(leg.passType),
      terminalNote: leg.terminalNote || '',
      isLastFlightOut: Boolean(leg.isLastFlightOut),
      isInternational: typeof leg.isInternational === 'boolean'
        ? leg.isInternational
        : ['HND', 'NRT', 'YVR'].includes((leg.origin || '').toUpperCase()) ||
          ['HND', 'NRT', 'YVR'].includes((leg.dest || '').toUpperCase())
    };
  });

  const checklist = Array.isArray(trip.checklist) && trip.checklist.length > 0
    ? trip.checklist
    : createDefaultChecklist(makeId);

  return {
    ...trip,
    date: tripDate,
    checklist,
    legs
  };
}

export function createDefaultState() {
  const trips = getInitialTrips().map(normalizeTrip);
  return {
    schemaVersion: SCHEMA_VERSION,
    homeBase: 'SEA',
    activeTripId: trips[0].id,
    trips,
    zedCarriers: createDefaultZedCarriers(),
    learnedSchedules: seedLearnedSchedulesFromPresets(),
    airportStates: {
      SFO: {
        risk: 'MOD',
        note: 'Watch morning marine stratus & runway 28L/R GDP metering.',
        metar: '',
        wxCat: ''
      }
    },
    updatedAt: new Date().toISOString()
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.trips) || parsed.trips.length === 0) {
      return createDefaultState();
    }
    const trips = parsed.trips.map(normalizeTrip);
    const activeExists = trips.some((t) => t.id === parsed.activeTripId);
    const mergedSchedules = {
      ...seedLearnedSchedulesFromPresets(),
      ...(parsed.learnedSchedules && typeof parsed.learnedSchedules === 'object' ? parsed.learnedSchedules : {})
    };
    return {
      schemaVersion: SCHEMA_VERSION,
      homeBase: parsed.homeBase === 'PAE' ? 'PAE' : 'SEA',
      activeTripId: activeExists ? parsed.activeTripId : trips[0].id,
      trips,
      zedCarriers: Array.isArray(parsed.zedCarriers) && parsed.zedCarriers.length > 0
        ? parsed.zedCarriers
        : createDefaultZedCarriers(),
      learnedSchedules: mergedSchedules,
      airportStates: parsed.airportStates && typeof parsed.airportStates === 'object' ? parsed.airportStates : {},
      updatedAt: parsed.updatedAt || new Date().toISOString()
    };
  } catch (err) {
    console.warn('[Storage] Failed to parse saved state, loading defaults:', err);
    return createDefaultState();
  }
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
          risk: wx.risk || 'LOW',
          riskLabel: wx.riskLabel || 'Low',
          shortTag: wx.shortTag || 'OK',
          flags: wx.flags || [],
          plainSummary: wx.plainSummary || '',
          sources: wx.sources || [],
          fetchedAt: wx.fetchedAt || null
        }
      } : {}),
      ...(faa ? { faa } : {})
    };
  }

  const payload = {
    schemaVersion: SCHEMA_VERSION,
    homeBase: state.homeBase,
    activeTripId: state.activeTripId,
    trips: state.trips,
    zedCarriers: state.zedCarriers || createDefaultZedCarriers(),
    learnedSchedules: state.learnedSchedules || seedLearnedSchedulesFromPresets(),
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
    lastFetchedAt: null
  };
  try {
    const raw = localStorage.getItem(FEED_CFG_KEY);
    if (!raw) return defaults;
    return { ...defaults, ...JSON.parse(raw) };
  } catch {
    return defaults;
  }
}

export function saveFeedConfig(config) {
  localStorage.setItem(FEED_CFG_KEY, JSON.stringify(config));
  return config;
}

export function loadScheduleApiConfig() {
  const defaults = {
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
  if (!Array.isArray(data.trips) || data.trips.length === 0) {
    throw new Error('Payload must contain at least one trip in "trips".');
  }
  for (const trip of data.trips) {
    if (!trip.id || !trip.name || !Array.isArray(trip.legs)) {
      throw new Error('One or more trips are missing id, name, or legs array.');
    }
  }
  const trips = data.trips.map(normalizeTrip);
  const mergedSchedules = {
    ...seedLearnedSchedulesFromPresets(),
    ...(data.learnedSchedules && typeof data.learnedSchedules === 'object' ? data.learnedSchedules : {})
  };
  return {
    schemaVersion: SCHEMA_VERSION,
    homeBase: data.homeBase === 'PAE' ? 'PAE' : 'SEA',
    activeTripId: trips.some((t) => t.id === data.activeTripId)
      ? data.activeTripId
      : trips[0].id,
    trips,
    zedCarriers: Array.isArray(data.zedCarriers) && data.zedCarriers.length > 0
      ? data.zedCarriers
      : createDefaultZedCarriers(),
    learnedSchedules: mergedSchedules,
    airportStates: data.airportStates && typeof data.airportStates === 'object' ? data.airportStates : {},
    updatedAt: data.updatedAt || new Date().toISOString()
  };
}
