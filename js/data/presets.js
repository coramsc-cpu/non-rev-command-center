/**
 * Clean, zero-placeholder Trip & Corridor Shortcut definitions.
 * Zero hardcoded sample flights, fake schedules, or fake seat/standby numbers.
 */

import { createDefaultChecklist } from './zedCarriers.js';

function todayPlus(days = 2) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

let idSeq = 1;
export function makeId(prefix = 'id') {
  idSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${idSeq.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Corridor Search Shortcuts: populate Origin & Dest into Auto-Build Routes
 * and run a live AeroDataBox schedule query — never inserting hardcoded flights.
 */
export const CORRIDOR_SHORTCUTS = [
  { id: 'corr-dtw', origin: 'SEA', dest: 'DTW', label: 'SEA → DTW', meta: 'Detroit Metro' },
  { id: 'corr-phx', origin: 'SEA', dest: 'PHX', label: 'SEA → PHX', meta: 'Phoenix Sky Harbor' },
  { id: 'corr-tpa', origin: 'SEA', dest: 'TPA', label: 'SEA → TPA', meta: 'Tampa Intl' },
  { id: 'corr-hnd', origin: 'SEA', dest: 'HND', label: 'SEA → HND', meta: 'Tokyo Haneda' },
  { id: 'corr-nrt', origin: 'SEA', dest: 'NRT', label: 'SEA → NRT', meta: 'Tokyo Narita' },
  { id: 'corr-pae-phx', origin: 'PAE', dest: 'PHX', label: 'PAE → PHX', meta: 'Paine Field → PHX' }
];

// Kept empty so no module ever injects static template legs
export const ROUTE_PRESETS = [];

// Signatures of legacy hardcoded sample flights from earlier builds (for Purge Sample Trips)
export const LEGACY_SAMPLE_FLIGHT_CODES = new Set([
  'DL1024', 'DL1348', 'AS420', 'AS2180', 'DL1492',
  'AS2294', 'AS622', 'DL1185', 'AS336', 'DL2145', 'AA1844',
  'DL167', 'JL67', 'NH117', 'AS1208', 'AS2152', 'JL1',
  'AS1094', 'AS2144', 'NH105', 'AC8092', 'JL17', 'HA21', 'NH183',
  'UA875', 'DL7', 'AS803', 'AS100'
]);

const LEGACY_SAMPLE_TRIP_PATTERNS = [
  /^Tokyo Gateway Matrix/i,
  /→ DTW Domestic Hop$/i,
  /→ PHX Sun Hop$/i,
  /→ TPA \/ SRQ Florida Strategy$/i,
  /^SEA → Tokyo Nonstop Comparison$/i,
  /→ Tokyo via SFO & LAX$/i,
  /^Tokyo Escape Gateways/i,
  /^Custom Trip \((SEA|PAE)\)$/i
];

function compactFlight(flightStr) {
  return String(flightStr || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Detect whether a trip is a legacy pre-seeded sample trip containing hardcoded template legs.
 */
export function isLegacySampleTrip(trip) {
  if (!trip || typeof trip !== 'object') return false;
  const legs = Array.isArray(trip.legs) ? trip.legs : [];
  if (legs.length === 0) return false;

  const sampleLegMatches = legs.filter((l) => LEGACY_SAMPLE_FLIGHT_CODES.has(compactFlight(l.flight))).length;
  const titleMatches = LEGACY_SAMPLE_TRIP_PATTERNS.some((re) => re.test(String(trip.name || '').trim()));

  // Match if majority of legs are hardcoded legacy template flights, or title + at least 1 legacy flight match
  if (sampleLegMatches >= 2 && sampleLegMatches / legs.length >= 0.5) return true;
  if (titleMatches && sampleLegMatches >= 1) return true;
  if (legs.length === 1 && compactFlight(legs[0].flight) === 'AS100' && legs[0].notes?.includes('Edit inline')) return true;
  return false;
}

/**
 * Create a completely clean, empty trip with zero legs and branches: [].
 */
export function createBlankTrip(homeBase = 'SEA', overrides = {}) {
  const cleanBase = homeBase === 'PAE' ? 'PAE' : 'SEA';
  const startDate = overrides.startDate || overrides.date || todayPlus(2);
  const status = overrides.status === 'loose' ? 'loose' : 'firm';
  return {
    id: makeId('trip'),
    name: String(overrides.name || '').trim() || `New Non-Rev Trip (${cleanBase})`,
    status,
    startDate,
    date: startDate,
    targetWindow: String(overrides.targetWindow || '').trim(),
    homeBase: cleanBase,
    partySize: Math.max(1, Number(overrides.partySize) || 1),
    priority: 'Employee/Spouse Metal',
    primaryBranch: '',
    notes: String(overrides.notes || '').trim(),
    updatedAt: new Date().toISOString(),
    checklist: createDefaultChecklist(makeId),
    branches: [],
    legs: []
  };
}

/**
 * Fresh startup state initializes with a single clean, empty trip (zero fake flights).
 */
export function getInitialTrips() {
  return [
    createBlankTrip('SEA', {
      name: 'My Non-Rev Trip (SEA)',
      status: 'firm'
    })
  ];
}
