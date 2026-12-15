/**
 * Live Flight Departure Detection & Trip Auto-Cleanup Engine
 * - Smart Trigger Window: only queries AeroDataBox when scheduled departure (origin local -> UTC)
 *   is between T-15 minutes and T+6 hours of now, avoiding wasted API calls.
 * - Throttled per flight (10-minute cooldown) so focus/interval checks never spam RapidAPI.
 * - Evaluates Departed / EnRoute / Landed, Delayed (with future revised departure), and Canceled.
 * - Offline / schedule fallback: marks departed once now > effectiveDepartureUTC + graceBufferMinutes.
 */

import { getAirportProfile } from '../data/airports.js';
import { buildFeedUrl } from './faaNas.js';
import { normalizeFlightCode } from './flightSchedule.js';
import { normalizeDateISO } from '../ui/datePicker.js';

const AERODATABOX_HOST = 'aerodatabox.p.rapidapi.com';
const AERODATABOX_FLIGHT_URL = 'https://aerodatabox.p.rapidapi.com/flights/number';

export const DEPARTURE_WINDOW_BEFORE_MIN = 15;
export const DEPARTURE_WINDOW_AFTER_MIN = 360; // 6 hours
export const STATUS_THROTTLE_MS = 10 * 60 * 1000; // 10 minutes
export const DEFAULT_GRACE_MINUTES = 60;
export const BACKUP_GRACE_MINUTES = 15;

const internalThrottleCache = new Map();

export function clearFlightStatusThrottleCache() {
  internalThrottleCache.clear();
}

/**
 * Convert an airport's local ISO date (YYYY-MM-DD) + HH:MM time to UTC epoch milliseconds.
 * Uses IANA timezone (DST-accurate), falling back to explicit utcOffsetSeconds or longitude offset.
 */
export function localDateTimeToUtcMs(isoDate = '', hhmm = '', { tz = '', utcOffsetSeconds = null, lon = null } = {}) {
  const mDate = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  const mTime = /^(\d{1,2}):(\d{2})/.exec(String(hhmm || '').trim());
  if (!mDate || !mTime) return null;

  const year = Number(mDate[1]);
  const monthIdx = Number(mDate[2]) - 1;
  const day = Number(mDate[3]);
  const hh = Number(mTime[1]);
  const mm = Number(mTime[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;

  const naiveUtcMs = Date.UTC(year, monthIdx, day, hh, mm, 0, 0);

  if (tz) {
    try {
      // Iterative 2-pass offset resolution so DST transition hours converge accurately
      let guessUtcMs = naiveUtcMs;
      const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      });
      for (let i = 0; i < 2; i += 1) {
        const parts = fmt.formatToParts(new Date(guessUtcMs));
        const getN = (type) => Number(parts.find((p) => p.type === type)?.value);
        const locH = getN('hour') % 24;
        const locAsUtcMs = Date.UTC(getN('year'), getN('month') - 1, getN('day'), locH, getN('minute'), 0, 0);
        const offsetMs = locAsUtcMs - guessUtcMs;
        guessUtcMs = naiveUtcMs - offsetMs;
      }
      return guessUtcMs;
    } catch {
      // fall through to numeric offset fallback
    }
  }

  if (typeof utcOffsetSeconds === 'number' && !Number.isNaN(utcOffsetSeconds)) {
    return naiveUtcMs - utcOffsetSeconds * 1000;
  }
  if (typeof lon === 'number' && !Number.isNaN(lon)) {
    return naiveUtcMs - Math.round(lon / 15) * 3600000;
  }

  // Last resort: browser local interpretation
  const localDt = new Date(year, monthIdx, day, hh, mm, 0, 0);
  return Number.isNaN(localDt.getTime()) ? null : localDt.getTime();
}

function parseUtcTimestampMs(val) {
  if (!val) return null;
  if (typeof val === 'number' && !Number.isNaN(val)) return val;
  const s = String(val).trim();
  if (!s) return null;
  // AeroDataBox UTC strings look like "2026-12-14 18:18Z" or "2026-12-14T18:18:00Z"
  const iso = s.includes('T') ? s : s.replace(' ', 'T');
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? null : parsed;
}

function extractHHMMFromTimeObj(timeObj) {
  const raw = typeof timeObj === 'string' ? timeObj : (timeObj?.local || timeObj?.utc || '');
  const m = /(\d{2}:\d{2})/.exec(String(raw || ''));
  return m ? m[1] : '';
}

/**
 * Resolve a leg's effective departure time in UTC milliseconds, honoring any revised delayed departure.
 */
export function resolveLegEffectiveDepartureUtcMs(leg, airportStates = {}, tripFallbackDate = '') {
  if (!leg) return null;

  const revisedMs = parseUtcTimestampMs(leg.revisedDepUtc);
  if (revisedMs !== null) return revisedMs;

  const depDate = normalizeDateISO(leg.depDate) || normalizeDateISO(tripFallbackDate);
  const depTime = String(leg.dep || leg.depTime || '').trim();
  if (!depDate || !depTime) return null;

  const orig = String(leg.origin || '').trim().toUpperCase();
  const prof = orig ? getAirportProfile(orig) : null;
  const stWx = orig ? airportStates?.[orig]?.wx : null;

  return localDateTimeToUtcMs(depDate, depTime, {
    tz: stWx?.timezone || prof?.tz || '',
    utcOffsetSeconds: typeof stWx?.utcOffsetSeconds === 'number' ? stWx.utcOffsetSeconds : null,
    lon: typeof prof?.lon === 'number' ? prof.lon : null
  });
}

/**
 * Smart Trigger Window: only query live AeroDataBox status between T-15 minutes and T+6 hours.
 */
export function isWithinDepartureQueryWindow(depUtcMs, nowMs = Date.now()) {
  if (depUtcMs === null || depUtcMs === undefined || Number.isNaN(Number(depUtcMs))) return false;
  const diffMin = (nowMs - Number(depUtcMs)) / 60000;
  return diffMin >= -DEPARTURE_WINDOW_BEFORE_MIN && diffMin <= DEPARTURE_WINDOW_AFTER_MIN;
}

/**
 * Parse AeroDataBox flight status payload (/flights/number/{carrier}{number}/{YYYY-MM-DD})
 * into normalized { state: 'DEPARTED' | 'DELAYED' | 'CANCELED' | 'ACTIVE', actualDep, revisedDep, revisedDepLocal, rawStatus }.
 */
export function parseAeroDataBoxFlightStatus(apiData, { origin = '', dest = '', nowMs = Date.now() } = {}) {
  const items = Array.isArray(apiData) ? apiData : (apiData ? [apiData] : []);
  if (!items.length) return null;

  const targetOrig = String(origin || '').trim().toUpperCase();
  const targetDest = String(dest || '').trim().toUpperCase();

  const getOrig = (it) => String(it?.departure?.airport?.iata || it?.departure?.airport?.icao || '').trim().toUpperCase();
  const getDest = (it) => String(it?.arrival?.airport?.iata || it?.arrival?.airport?.icao || '').trim().toUpperCase();

  let matched = null;
  if (targetOrig && targetDest) {
    matched = items.find((it) => getOrig(it) === targetOrig && getDest(it) === targetDest) || null;
  }
  if (!matched && targetOrig) {
    matched = items.find((it) => getOrig(it) === targetOrig) || null;
  }
  if (!matched && targetDest) {
    matched = items.find((it) => getDest(it) === targetDest) || null;
  }
  if (!matched) matched = items[0];
  if (!matched || typeof matched !== 'object') return null;

  const rawStatus = String(matched.status || '').trim();
  const dep = matched.departure || {};

  const schedUtcMs = parseUtcTimestampMs(dep.scheduledTime?.utc || dep.scheduledTimeUtc);
  const revisedUtcMs = parseUtcTimestampMs(dep.revisedTime?.utc || dep.revisedTimeUtc || dep.predictedTime?.utc);
  const runwayUtcMs = parseUtcTimestampMs(dep.runwayTime?.utc || dep.runwayTimeUtc || dep.actualTime?.utc || dep.actualTimeUtc);

  // 1. Canceled
  if (/\bcancel/i.test(rawStatus)) {
    return {
      state: 'CANCELED',
      actualDep: null,
      revisedDep: null,
      revisedDepLocal: '',
      rawStatus,
      source: 'aerodatabox'
    };
  }

  // 2. Departed / EnRoute / Landed / Arrived, OR actual/runway-off departure time is already in the past
  const isDepartedStatus = /\b(?:departed|en\s*route|enroute|landed|arrived|approaching|diverted)\b/i.test(rawStatus);
  const hasPastActualDep = runwayUtcMs !== null && runwayUtcMs <= nowMs;
  if (isDepartedStatus || hasPastActualDep) {
    const actualMs = runwayUtcMs ?? revisedUtcMs ?? schedUtcMs ?? nowMs;
    return {
      state: 'DEPARTED',
      actualDep: new Date(actualMs).toISOString(),
      revisedDep: null,
      revisedDepLocal: '',
      rawStatus: rawStatus || 'Departed',
      source: 'aerodatabox'
    };
  }

  // 3. Delayed with revised departure still in the future
  const isDelayedStatus = /\bdelay/i.test(rawStatus);
  const isRevisedLater = revisedUtcMs !== null && (schedUtcMs === null || revisedUtcMs > schedUtcMs + 60000);
  if ((isDelayedStatus || isRevisedLater) && revisedUtcMs !== null && revisedUtcMs > nowMs) {
    return {
      state: 'DELAYED',
      actualDep: null,
      revisedDep: new Date(revisedUtcMs).toISOString(),
      revisedDepLocal: extractHHMMFromTimeObj(dep.revisedTime || dep.predictedTime),
      rawStatus: rawStatus || 'Delayed',
      source: 'aerodatabox'
    };
  }

  // 4. Still active / boarding / scheduled
  return {
    state: 'ACTIVE',
    actualDep: null,
    revisedDep: revisedUtcMs !== null ? new Date(revisedUtcMs).toISOString() : null,
    revisedDepLocal: extractHHMMFromTimeObj(dep.revisedTime || dep.predictedTime),
    rawStatus: rawStatus || 'Scheduled',
    source: 'aerodatabox'
  };
}

async function queryAeroDataBoxFlightStatus(normFlight, depDate, { origin = '', dest = '', scheduleApiConfig = {}, feedConfig = {}, nowMs = Date.now() } = {}) {
  const rapidKey = String(scheduleApiConfig?.rapidApiKey || '').trim();
  if (!rapidKey || !normFlight?.compact || !depDate) {
    return { ok: false, skipped: true };
  }

  const targetUrl = `${AERODATABOX_FLIGHT_URL}/${encodeURIComponent(normFlight.compact)}/${encodeURIComponent(depDate)}?withAircraftImage=false&withLocation=false`;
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
    const timer = setTimeout(() => controller.abort(), 7500);
    try {
      const res = await fetch(url, { signal: controller.signal, headers, cache: 'no-store' });
      clearTimeout(timer);
      if (!res.ok) continue;
      const text = await res.text();
      if (!text.trim() || /^<!doctype\s+html\b|^<html\b/i.test(text.trim())) continue;
      const json = JSON.parse(text);
      const parsed = parseAeroDataBoxFlightStatus(json, { origin, dest, nowMs });
      if (parsed) {
        return { ok: true, status: parsed };
      }
    } catch {
      clearTimeout(timer);
    }
  }

  return { ok: false };
}

/**
 * Check a single flight leg's live departure status with Smart Trigger Window (T-15m .. T+6h),
 * 10-minute per-flight throttling, AeroDataBox status lookup, and grace-buffer schedule fallback.
 */
export async function checkLegDepartureStatus(
  leg,
  {
    tripDate = '',
    airportStates = {},
    scheduleApiConfig = {},
    feedConfig = {},
    graceBufferMinutes = DEFAULT_GRACE_MINUTES,
    nowMs = Date.now(),
    force = false,
    throttleCache = internalThrottleCache
  } = {}
) {
  if (!leg) return { state: 'UNKNOWN', skipped: true };
  if (leg.status === 'DEPARTED') {
    return { state: 'DEPARTED', actualDep: leg.departedAt || null, source: 'already-departed' };
  }
  if (leg.status === 'CANCELED') {
    return { state: 'CANCELED', source: 'already-canceled' };
  }

  const effectiveDepUtcMs = resolveLegEffectiveDepartureUtcMs(leg, airportStates, tripDate);
  if (effectiveDepUtcMs === null) {
    return { state: 'UNKNOWN', skipped: true };
  }

  const graceMin = Math.max(10, Number(graceBufferMinutes) || DEFAULT_GRACE_MINUTES);
  const graceMs = graceMin * 60000;

  // Before T-15m: future flight — never query API
  if (nowMs < effectiveDepUtcMs - DEPARTURE_WINDOW_BEFORE_MIN * 60000) {
    return { state: 'FUTURE', effectiveDepUtcMs, skipped: true };
  }

  // Past T+6h: flight is well past departure — apply schedule fallback without burning API quota
  if (nowMs > effectiveDepUtcMs + DEPARTURE_WINDOW_AFTER_MIN * 60000) {
    return {
      state: 'DEPARTED',
      actualDep: new Date(effectiveDepUtcMs).toISOString(),
      effectiveDepUtcMs,
      source: 'schedule-fallback'
    };
  }

  // Within Smart Trigger Window (T-15m to T+6h): query AeroDataBox (throttled per flight at 10m)
  const norm = normalizeFlightCode(leg.flight || '');
  const depDate = normalizeDateISO(leg.depDate) || normalizeDateISO(tripDate);
  const origin = String(leg.origin || '').trim().toUpperCase();
  const dest = String(leg.dest || '').trim().toUpperCase();
  const throttleKey = `${norm.compact || leg.id}|${depDate}|${origin}|${dest}`;

  let liveStatus = null;
  const cachedEntry = throttleCache.get(throttleKey);
  if (!force && cachedEntry && (nowMs - cachedEntry.queriedAt) < STATUS_THROTTLE_MS) {
    liveStatus = cachedEntry.status;
  } else if (norm.compact && depDate && String(scheduleApiConfig?.rapidApiKey || '').trim()) {
    const apiRes = await queryAeroDataBoxFlightStatus(norm, depDate, {
      origin,
      dest,
      scheduleApiConfig,
      feedConfig,
      nowMs
    });
    liveStatus = apiRes.ok ? apiRes.status : null;
    throttleCache.set(throttleKey, { queriedAt: nowMs, status: liveStatus });
  }

  if (liveStatus) {
    if (liveStatus.state === 'DEPARTED') {
      return { ...liveStatus, effectiveDepUtcMs };
    }
    if (liveStatus.state === 'CANCELED') {
      return { ...liveStatus, effectiveDepUtcMs };
    }
    if (liveStatus.state === 'DELAYED' && liveStatus.revisedDep) {
      const revMs = parseUtcTimestampMs(liveStatus.revisedDep);
      if (revMs !== null && revMs > nowMs) {
        return { ...liveStatus, effectiveDepUtcMs: revMs };
      }
    }
    // If AeroDataBox returned a revised departure time, use it for grace-buffer comparison
    const liveEffectiveMs = parseUtcTimestampMs(liveStatus.revisedDep) ?? effectiveDepUtcMs;
    if (nowMs > liveEffectiveMs + graceMs) {
      return {
        state: 'DEPARTED',
        actualDep: new Date(liveEffectiveMs).toISOString(),
        effectiveDepUtcMs: liveEffectiveMs,
        source: 'schedule-fallback'
      };
    }
    return { ...liveStatus, effectiveDepUtcMs: liveEffectiveMs };
  }

  // Offline / no API key / unavailable fallback: mark DEPARTED after effectiveDepartureUTC + graceBufferMinutes
  if (nowMs > effectiveDepUtcMs + graceMs) {
    return {
      state: 'DEPARTED',
      actualDep: new Date(effectiveDepUtcMs).toISOString(),
      effectiveDepUtcMs,
      source: 'schedule-fallback'
    };
  }

  return { state: 'ACTIVE', effectiveDepUtcMs, source: 'schedule-window' };
}

/**
 * Group all trip legs cleanly by planSlot (A, B, C, D) in segment order.
 */
export function getTripPlanGroups(trip) {
  const legs = Array.isArray(trip?.legs) ? trip.legs : [];
  if (!legs.length) return [];

  const slotOrder = ['A', 'B', 'C', 'D'];
  const bySlot = new Map();
  for (const leg of legs) {
    const slot = slotOrder.includes(leg.planSlot) ? leg.planSlot : 'A';
    if (!bySlot.has(slot)) {
      bySlot.set(slot, {
        slot,
        branchName: leg.branch || `Plan ${slot}`,
        legs: []
      });
    }
    bySlot.get(slot).legs.push(leg);
  }

  return slotOrder
    .filter((slot) => bySlot.has(slot))
    .map((slot) => {
      const grp = bySlot.get(slot);
      const sorted = [...grp.legs].sort(
        (a, b) => (Number(a.seq) || 1) - (Number(b.seq) || 1) ||
          String(a.depDate || '').localeCompare(String(b.depDate || '')) ||
          String(a.dep || '').localeCompare(String(b.dep || ''))
      );
      return {
        slot,
        branchName: sorted[0]?.branch || grp.branchName,
        legs: sorted
      };
    });
}

/**
 * Determine the active primary plan's ordered legs (Plan A, or primaryBranch fallback).
 */
export function getTripActivePlanLegs(trip) {
  const groups = getTripPlanGroups(trip);
  if (!groups.length) return [];
  const planA = groups.find((g) => g.slot === 'A');
  if (planA) return planA.legs;
  const legs = Array.isArray(trip?.legs) ? trip.legs : [];
  const byPrimary = trip.primaryBranch
    ? legs.filter((l) => l.branch === trip.primaryBranch)
    : [];
  const list = byPrimary.length ? byPrimary : groups[0].legs;
  return [...list].sort(
    (a, b) => (Number(a.seq) || 1) - (Number(b.seq) || 1) ||
      String(a.depDate || '').localeCompare(String(b.depDate || '')) ||
      String(a.dep || '').localeCompare(String(b.dep || ''))
  );
}

/**
 * List all legs that should be evaluated for departure status on a trip:
 * - Plan A legs use the user-configured graceBufferMinutes (default 60m).
 * - Backup plans (Plan B, C, D) use BACKUP_GRACE_MINUTES (15m):
 *   - Single-leg backup: check that leg.
 *   - Multi-leg backup: check its first leg (once Leg 1 departs, onward connection is unreachable).
 */
export function getLegsToCheckForTrip(trip, { primaryGraceMinutes = DEFAULT_GRACE_MINUTES, backupGraceMinutes = BACKUP_GRACE_MINUTES, nowMs = Date.now() } = {}) {
  const groups = getTripPlanGroups(trip);
  const targets = [];

  for (const grp of groups) {
    if (grp.slot === 'A') {
      for (const leg of grp.legs) {
        targets.push({ leg, slot: 'A', isBackup: false, graceMinutes: primaryGraceMinutes });
      }
    } else if (grp.legs.length > 0) {
      // Skip backup plan if user explicitly restored it within the last 24 hours
      const firstLeg = grp.legs[0];
      if (firstLeg.autoPruneSuppressedUntil) {
        const supMs = Date.parse(firstLeg.autoPruneSuppressedUntil);
        if (!Number.isNaN(supMs) && nowMs < supMs) continue;
      }
      targets.push({ leg: firstLeg, slot: grp.slot, isBackup: true, graceMinutes: backupGraceMinutes });
    }
  }

  return targets;
}

/**
 * Evaluate full trip & backup-plan departure cleanup given per-leg status results:
 * 1. Backup Plans (B, C, D):
 *    - Single-leg backup: prune once its leg is DEPARTED.
 *    - Multi-leg backup: prune entire branch once its first leg is DEPARTED.
 * 2. Gate-Side Safeguard when Plan A departs:
 *    - If viable backup plans still remain, keep trip open, mark Plan A as DEPARTED,
 *      and return planADepartedWithBackups: true so UI auto-focuses strongest backup + shows archive banner.
 *    - If no backups remain (or last remaining backup has departed), return REMOVE_TRIP.
 * 3. Any CANCELED Plan A leg keeps the trip open for Plan B/C pivot.
 */
export function evaluateTripDepartureCleanup(trip, statusByLegId = new Map(), { nowMs = Date.now() } = {}) {
  const groups = getTripPlanGroups(trip);
  if (!groups.length) {
    return {
      action: 'NOOP',
      departedLegIds: [],
      canceledLegIds: [],
      delayedUpdates: [],
      prunedBackups: [],
      remainingBackupSlots: [],
      planADepartedWithBackups: false,
      triggerLeg: null
    };
  }

  const planA = groups.find((g) => g.slot === 'A') || null;
  const backupGroups = groups.filter((g) => g.slot !== 'A');

  const departedLegIds = [];
  const canceledLegIds = [];
  const delayedUpdates = [];
  const prunedBackups = [];
  const remainingBackupSlots = [];

  // 1. Evaluate backup plans (Plan B, C, D)
  for (const grp of backupGroups) {
    const firstLeg = grp.legs[0];
    if (!firstLeg) continue;

    // Respect 24h restore suppression on restored backups
    const isSuppressed = Boolean(
      firstLeg.autoPruneSuppressedUntil &&
      !Number.isNaN(Date.parse(firstLeg.autoPruneSuppressedUntil)) &&
      nowMs < Date.parse(firstLeg.autoPruneSuppressedUntil)
    );

    const st = statusByLegId.get(firstLeg.id);
    if (st?.state === 'CANCELED') {
      canceledLegIds.push({ legId: firstLeg.id, rawStatus: st.rawStatus || 'Canceled' });
      remainingBackupSlots.push(grp.slot);
      continue;
    }

    if (st?.state === 'DELAYED' && st.revisedDep) {
      delayedUpdates.push({
        legId: firstLeg.id,
        revisedDepUtc: st.revisedDep,
        revisedDepLocal: st.revisedDepLocal || ''
      });
      remainingBackupSlots.push(grp.slot);
      continue;
    }

    if (!isSuppressed && (st?.state === 'DEPARTED' || firstLeg.status === 'DEPARTED')) {
      prunedBackups.push({
        slot: grp.slot,
        branchName: grp.branchName,
        legs: grp.legs,
        triggerLeg: firstLeg,
        actualDep: st?.actualDep || firstLeg.departedAt || null,
        source: st?.source || 'schedule-fallback'
      });
      continue;
    }

    remainingBackupSlots.push(grp.slot);
  }

  // 2. Evaluate Plan A (if present)
  let planAFinalDeparted = false;
  let planAHasCanceled = false;
  let planAFinalStatus = null;
  let planAFinalLeg = null;

  if (planA && planA.legs.length > 0) {
    planAFinalLeg = planA.legs[planA.legs.length - 1];
    planAFinalStatus = statusByLegId.get(planAFinalLeg.id) || null;

    for (const leg of planA.legs) {
      const st = statusByLegId.get(leg.id);
      if (!st) continue;
      if (st.state === 'DEPARTED') {
        departedLegIds.push({ legId: leg.id, actualDep: st.actualDep || null, source: st.source || 'schedule-fallback' });
      } else if (st.state === 'CANCELED') {
        planAHasCanceled = true;
        canceledLegIds.push({ legId: leg.id, rawStatus: st.rawStatus || 'Canceled' });
      } else if (st.state === 'DELAYED' && st.revisedDep) {
        delayedUpdates.push({
          legId: leg.id,
          revisedDepUtc: st.revisedDep,
          revisedDepLocal: st.revisedDepLocal || ''
        });
      }
    }

    if (planA.legs.some((l) => l.status === 'CANCELED')) {
      planAHasCanceled = true;
    }
    planAFinalDeparted = Boolean(
      !planAHasCanceled &&
      (planAFinalStatus?.state === 'DEPARTED' || planAFinalLeg.status === 'DEPARTED')
    );
  }

  // 3. Decide trip-level outcome with Gate-Side Safeguard
  if (!planA) {
    // Backup-only trip (no Plan A): auto-archive once last backup departs
    if (remainingBackupSlots.length === 0 && prunedBackups.length > 0) {
      const lastPruned = prunedBackups[prunedBackups.length - 1];
      return {
        action: 'REMOVE_TRIP',
        departedLegIds,
        canceledLegIds,
        delayedUpdates,
        prunedBackups,
        remainingBackupSlots: [],
        planADepartedWithBackups: false,
        triggerLeg: lastPruned.triggerLeg,
        actualDep: lastPruned.actualDep,
        source: lastPruned.source
      };
    }
  } else if (planAFinalDeparted) {
    if (remainingBackupSlots.length === 0) {
      // No future backups remain (either none existed or last backup just departed): auto-archive entire trip
      const triggerLeg = prunedBackups.length > 0 && planAFinalLeg.status === 'DEPARTED'
        ? prunedBackups[prunedBackups.length - 1].triggerLeg
        : planAFinalLeg;
      const src = prunedBackups.length > 0 && planAFinalLeg.status === 'DEPARTED'
        ? prunedBackups[prunedBackups.length - 1].source
        : (planAFinalStatus?.source || 'schedule-fallback');
      return {
        action: 'REMOVE_TRIP',
        departedLegIds,
        canceledLegIds,
        delayedUpdates,
        prunedBackups,
        remainingBackupSlots: [],
        planADepartedWithBackups: false,
        triggerLeg,
        actualDep: planAFinalStatus?.actualDep || null,
        source: src
      };
    }

    // Gate-Side Safeguard: Plan A departed, but future Plan B/C/D backups still remain!
    // Mark all Plan A legs DEPARTED so UI highlights remaining backups + shows archive banner.
    const existingDepIds = new Set(departedLegIds.map((d) => d.legId));
    for (const leg of planA.legs) {
      if (!existingDepIds.has(leg.id)) {
        departedLegIds.push({
          legId: leg.id,
          actualDep: planAFinalStatus?.actualDep || null,
          source: planAFinalStatus?.source || 'schedule-fallback'
        });
      }
    }
    return {
      action: 'UPDATE_ONLY',
      departedLegIds,
      canceledLegIds,
      delayedUpdates,
      prunedBackups,
      remainingBackupSlots,
      planADepartedWithBackups: true,
      triggerLeg: planAFinalLeg,
      actualDep: planAFinalStatus?.actualDep || null,
      source: planAFinalStatus?.source || 'schedule-fallback'
    };
  }

  if (departedLegIds.length > 0 || canceledLegIds.length > 0 || delayedUpdates.length > 0 || prunedBackups.length > 0) {
    return {
      action: 'UPDATE_ONLY',
      departedLegIds,
      canceledLegIds,
      delayedUpdates,
      prunedBackups,
      remainingBackupSlots,
      planADepartedWithBackups: false,
      triggerLeg: null
    };
  }

  return {
    action: 'NOOP',
    departedLegIds: [],
    canceledLegIds: [],
    delayedUpdates: [],
    prunedBackups: [],
    remainingBackupSlots,
    planADepartedWithBackups: false,
    triggerLeg: null
  };
}
