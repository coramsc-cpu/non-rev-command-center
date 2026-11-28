/**
 * Non-Rev Standby & ZED Decision Engine
 * Calculates per-leg GO / MARGINAL / NO-GO confidence, seat-to-standby ratio,
 * priority boarding weight, "Last Flight Out" stranding risk, minimum connection buffers
 * (< 90m domestic, < 150m / 2.5h international), FAA NAS delays/stops, and Trip Bottleneck Score.
 */

import { getAirportProfile } from '../data/airports.js';
import { getPriorityMeta } from '../data/zedCarriers.js';
import { getCommercialFaaEvents } from '../services/faaNas.js';
import { computeWeatherHorizon, evaluateExtendedDateForecast } from '../services/weather.js';

export const MIN_CONN_DOMESTIC_MIN = 90;
export const MIN_CONN_INTL_MIN = 150; // 2.5 hours

export const RATIO_SCORING_KEY = {
  formula: 'Ratio = Total Open Seats (J + W + Y) ÷ (Listed Standbys + Party Size)',
  tiers: [
    {
      range: '2.5x+',
      label: 'Strong Cushion',
      verdict: 'GO',
      tone: 'go',
      detail: 'Plenty of open seats per standby; high clearing probability even if late listings arrive.'
    },
    {
      range: '1.5x – 2.49x',
      label: 'Solid Buffer',
      verdict: 'GO',
      tone: 'go-soft',
      detail: 'Favorable odds, though watch for last-minute revenue sales or misconnects.'
    },
    {
      range: '1.0x – 1.49x',
      label: 'Tight / Cutoff Battle',
      verdict: 'MARG',
      tone: 'caution',
      detail: 'Roughly one seat per standby; clearing depends on boarding priority (S2/SA1 vs. ZED) and gate list order.'
    },
    {
      range: '< 1.0x',
      label: 'Oversubscribed',
      verdict: 'NO-GO Risk',
      tone: 'nogo',
      detail: 'More standbys than open seats—only viable if your confirmed gate Pos # is ≤ total open seats.'
    }
  ],
  gatePositionNote: 'Once checked in, entering your actual waitlist spot (Pos #1, Pos #4, etc.) compares your exact place in line against open seats (J + W + Y) regardless of how many lower-priority standbys are behind you.'
};

const KNOWN_DOMESTIC_US = new Set([
  'SEA', 'PAE', 'DTW', 'PHX', 'TPA', 'SRQ', 'SFO', 'LAX', 'HNL',
  'ATL', 'ORD', 'DFW', 'DEN', 'JFK', 'EWR', 'LAS', 'MCO', 'MIA',
  'MSP', 'SLC', 'PDX', 'SAN', 'BOS', 'IAD', 'DCA', 'CLT', 'ANC', 'OGG', 'KOA', 'LIH'
]);

/**
 * Normalize an optional non-negative seat or standby count to integer >= 0 or null.
 */
export function normalizeNullableCount(val) {
  if (val === null || val === undefined || String(val).trim() === '') return null;
  const parsed = parseInt(String(val).trim(), 10);
  if (Number.isNaN(parsed) || parsed < 0) return null;
  return parsed;
}

export function hasAnyOpenSeatsEntered(leg) {
  return (
    normalizeNullableCount(leg?.openJ) !== null ||
    normalizeNullableCount(leg?.openW) !== null ||
    normalizeNullableCount(leg?.openY) !== null
  );
}

export function getLegTotalOpen(leg) {
  if (!hasAnyOpenSeatsEntered(leg)) return null;
  return (normalizeNullableCount(leg.openJ) || 0) +
    (normalizeNullableCount(leg.openW) || 0) +
    (normalizeNullableCount(leg.openY) || 0);
}

/**
 * Normalize optional standby list position to a positive integer (>= 1) or null.
 */
export function normalizeStandbyPosition(val) {
  if (val === null || val === undefined || val === '') return null;
  const parsed = parseInt(String(val).trim(), 10);
  if (Number.isNaN(parsed) || parsed < 1) return null;
  return parsed;
}

export function isLegInternational(leg) {
  if (typeof leg.isInternational === 'boolean') return leg.isInternational;
  const o = (leg.origin || '').toUpperCase();
  const d = (leg.dest || '').toUpperCase();
  if (!o || !d) return false;
  return !KNOWN_DOMESTIC_US.has(o) || !KNOWN_DOMESTIC_US.has(d);
}

export function resolveLayoverMinutes(prevLeg, leg) {
  if (leg.connectMin !== null && leg.connectMin !== '' && !Number.isNaN(Number(leg.connectMin))) {
    return Number(leg.connectMin);
  }
  if (!prevLeg?.arr || !leg?.dep) return null;
  const [ah, am] = prevLeg.arr.split(':').map(Number);
  const [dh, dm] = leg.dep.split(':').map(Number);
  if ([ah, am, dh, dm].some(Number.isNaN)) return null;
  let diff = (dh * 60 + dm) - (ah * 60 + am);
  if (diff < 0) diff += 24 * 60;
  return diff;
}

export function evaluateConnectionBuffer(prevLeg, leg) {
  const layoverMin = resolveLayoverMinutes(prevLeg, leg);
  const isIntl = isLegInternational(leg) || (prevLeg ? isLegInternational(prevLeg) : false);
  const minRequired = isIntl ? MIN_CONN_INTL_MIN : MIN_CONN_DOMESTIC_MIN;

  if (layoverMin === null) {
    return { layoverMin: null, minRequired, isIntl, status: 'UNKNOWN', warning: null };
  }

  if (layoverMin < Math.round(minRequired * 0.65)) {
    return {
      layoverMin,
      minRequired,
      isIntl,
      status: 'CRITICAL',
      warning: `Critical ${isIntl ? 'Intl' : 'Dom'} layover (${formatDuration(layoverMin)} < ${formatDuration(minRequired)} min)`
    };
  }
  if (layoverMin < minRequired) {
    return {
      layoverMin,
      minRequired,
      isIntl,
      status: 'WARN',
      warning: `Below ${isIntl ? '2.5h Intl' : '90m Dom'} buffer (${formatDuration(layoverMin)})`
    };
  }
  return { layoverMin, minRequired, isIntl, status: 'OK', warning: null };
}

export function formatDuration(mins) {
  if (mins === null || mins === undefined || Number.isNaN(Number(mins))) return '--';
  const total = Math.max(0, Math.round(Number(mins)));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/**
 * Compute human-readable stay duration at destination between an outbound leg and a return leg.
 * Example: "3d stay in DTW" or "18h stay in PHX".
 */
export function computeDestinationStayLabel(outboundLeg, returnLeg) {
  const hub = (returnLeg?.origin || outboundLeg?.dest || '').trim().toUpperCase();
  const inPlace = hub ? ` in ${hub}` : '';
  const arrDateStr = outboundLeg?.arrDate || outboundLeg?.depDate || '';
  const depDateStr = returnLeg?.depDate || '';

  if (arrDateStr && depDateStr && /^\d{4}-\d{2}-\d{2}$/.test(arrDateStr) && /^\d{4}-\d{2}-\d{2}$/.test(depDateStr)) {
    const [y1, m1, d1] = arrDateStr.split('-').map(Number);
    const [y2, m2, d2] = depDateStr.split('-').map(Number);
    const dayDiff = Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);

    if (dayDiff >= 1) {
      return `${dayDiff}d stay${inPlace}`;
    }
    if (dayDiff === 0 && outboundLeg?.arr && returnLeg?.dep) {
      const [ah, am] = outboundLeg.arr.split(':').map(Number);
      const [dh, dm] = returnLeg.dep.split(':').map(Number);
      if (![ah, am, dh, dm].some(Number.isNaN)) {
        const diffMin = (dh * 60 + dm) - (ah * 60 + am);
        if (diffMin > 0) {
          return `${formatDuration(diffMin)} stay${inPlace}`;
        }
      }
      return `Same-day turn${inPlace}`;
    }
  }
  return `Return from ${hub || 'destination'}`;
}

export function isReturnSegment(leg, prevLeg, tripType = 'direct') {
  if (leg?.legRole === 'return') return true;
  if (tripType === 'roundtrip' && (prevLeg || Number(leg?.seq) > 1)) return true;
  return false;
}

export function evaluateLeg(leg, { partySize = 1, airportStates = {}, prevLeg = null, tripType = 'direct', nowMs = Date.now() } = {}) {
  const openY = normalizeNullableCount(leg.openY);
  const totalOpen = getLegTotalOpen(leg);
  const standby = normalizeNullableCount(leg.standby ?? leg.standbys);
  const party = Math.max(1, Number(partySize) || 1);
  const priorityMeta = getPriorityMeta(leg.priorityCode);
  const standbyPosition = normalizeStandbyPosition(leg.standbyPosition);
  const reasons = [];
  const breakdown = [];
  const pushFactor = (label, delta, { category = 'ops', isBase = false, tone = 'neutral', detail = '' } = {}) => {
    breakdown.push({ label, delta, category, isBase, tone, detail });
  };

  const isReturn = isReturnSegment(leg, prevLeg, tripType);
  const connCheck = isReturn
    ? {
      layoverMin: null,
      minRequired: MIN_CONN_DOMESTIC_MIN,
      isIntl: isLegInternational(leg),
      status: 'RETURN',
      warning: null,
      stayLabel: computeDestinationStayLabel(prevLeg, leg)
    }
    : (Number(leg.seq) > 1 || prevLeg
      ? evaluateConnectionBuffer(prevLeg, leg)
      : { layoverMin: null, minRequired: MIN_CONN_DOMESTIC_MIN, isIntl: isLegInternational(leg), status: 'NONE', warning: null });

  if (leg.status === 'CANCELED') {
    pushFactor('Flight canceled / scrubbed', 0, { category: 'ops', isBase: true, tone: 'nogo', detail: 'Hard override to 0% NO-GO' });
    return {
      verdict: 'NO-GO',
      verdictLabel: 'NO-GO',
      awaitingLoads: false,
      score: 0,
      ratio: null,
      netMargin: null,
      totalOpen,
      standby,
      standbyPosition,
      seatsNeeded: null,
      cushion: null,
      priorityMeta,
      connCheck,
      reasons: ['Flight canceled / scrubbed'],
      breakdown,
      overrideNote: 'Flight status is CANCELED (forces NO-GO).'
    };
  }

  if (leg.status === 'CLEARED') {
    pushFactor('Seat already cleared', 99, { category: 'ops', isBase: true, tone: 'go', detail: 'Boarding pass issued / cleared' });
    return {
      verdict: 'GO',
      verdictLabel: 'CLEARED',
      awaitingLoads: false,
      score: 99,
      ratio: openY !== null && standby !== null ? Number((totalOpen / Math.max(1, standby + party)).toFixed(2)) : null,
      netMargin: openY !== null && standby !== null ? totalOpen - (standby + party) : null,
      totalOpen,
      standby,
      standbyPosition,
      seatsNeeded: standbyPosition !== null ? standbyPosition + party - 1 : null,
      cushion: openY !== null && standbyPosition !== null ? totalOpen - (standbyPosition + party - 1) : null,
      priorityMeta,
      connCheck,
      reasons: ['Seat already cleared'],
      breakdown,
      overrideNote: null
    };
  }

  // Strictly remain AWAITING LOADS until user explicitly enters BOTH openY and standbys
  if (openY === null || standby === null) {
    const missingParts = [];
    if (openY === null) missingParts.push('Main Y');
    if (standby === null) missingParts.push('Standbys');
    reasons.push(`Enter ${missingParts.join(' & ')} to compute GO / NO-GO`);
    if (connCheck.warning) reasons.push(connCheck.warning);
    if (leg.isLastFlightOut) reasons.push('Last Flight Out flagged');

    return {
      verdict: 'AWAITING',
      verdictLabel: 'AWAITING LOADS',
      awaitingLoads: true,
      score: null,
      ratio: null,
      netMargin: null,
      totalOpen,
      standby,
      standbyPosition,
      seatsNeeded: standbyPosition !== null ? standbyPosition + party - 1 : null,
      cushion: null,
      priorityMeta,
      connCheck,
      reasons,
      breakdown: [],
      overrideNote: null
    };
  }

  const effectiveStandby = standby;
  const demand = effectiveStandby + party;
  const ratio = Number((totalOpen / Math.max(1, demand)).toFixed(2));
  const netMargin = totalOpen - demand;
  const seatsNeeded = standbyPosition !== null ? standbyPosition + party - 1 : null;
  const cushion = seatsNeeded !== null ? totalOpen - seatsNeeded : null;

  let score = 50;

  if (standbyPosition !== null) {
    // Checked-in actual standby list position calculation
    const posDetail = `${totalOpen} open (J+W+Y) vs ${seatsNeeded} seat${seatsNeeded === 1 ? '' : 's'} needed for Pos #${standbyPosition} (party of ${party})`;
    if (cushion < 0) {
      const short = Math.abs(cushion);
      score = Math.max(8, 34 - short * 6);
      reasons.push(`Pos #${standbyPosition} — ${short} seat${short === 1 ? '' : 's'} short (${totalOpen} open vs ${seatsNeeded} needed)`);
      pushFactor(`Gate Position #${standbyPosition} (${short} short)`, score, { category: 'seats', isBase: true, tone: 'nogo', detail: posDetail });
    } else if (cushion === 0) {
      score = 56;
      reasons.push(`Pos #${standbyPosition} — exact cutoff (0 seat buffer)`);
      pushFactor(`Gate Position #${standbyPosition} (exact cutoff)`, score, { category: 'seats', isBase: true, tone: 'caution', detail: posDetail });
    } else if (cushion === 1) {
      score = 64;
      reasons.push(`Pos #${standbyPosition} — tight (+1 seat buffer)`);
      pushFactor(`Gate Position #${standbyPosition} (+1 seat buffer)`, score, { category: 'seats', isBase: true, tone: 'caution', detail: posDetail });
    } else if (cushion <= 4) {
      score = 78;
      reasons.push(`Pos #${standbyPosition} — solid clearance (+${cushion} seat buffer)`);
      pushFactor(`Gate Position #${standbyPosition} (+${cushion} seat buffer)`, score, { category: 'seats', isBase: true, tone: 'go', detail: posDetail });
    } else if (cushion <= 10) {
      score = 88;
      reasons.push(`Pos #${standbyPosition} — comfortable (+${cushion} seat buffer)`);
      pushFactor(`Gate Position #${standbyPosition} (+${cushion} seat buffer)`, score, { category: 'seats', isBase: true, tone: 'go', detail: posDetail });
    } else {
      score = 95;
      reasons.push(`Pos #${standbyPosition} — wide cushion (+${cushion} seat buffer)`);
      pushFactor(`Gate Position #${standbyPosition} (+${cushion} seat buffer)`, score, { category: 'seats', isBase: true, tone: 'go', detail: posDetail });
    }
  } else {
    // Pre-check-in Open Seats vs Total Standbys & Priority/Boarding Code calculation
    const effectiveRatio = ratio * priorityMeta.weight;
    const ratioDetail = `${totalOpen} open ÷ (${effectiveStandby} stby + ${party} party) = ${ratio}x • ${priorityMeta.label} (${priorityMeta.weight.toFixed(2)}x weight → ${effectiveRatio.toFixed(2)}x eff)`;

    if (totalOpen < party) {
      score = 12;
      reasons.push(`Only ${totalOpen} open seat(s) for party of ${party}`);
      pushFactor(`Insufficient seats (${totalOpen} open for party of ${party})`, score, { category: 'seats', isBase: true, tone: 'nogo', detail: ratioDetail });
    } else if (effectiveRatio >= 2.5 && netMargin >= 6) {
      score = 92;
      reasons.push(`Strong cushion ${ratio}x (+${netMargin} net)`);
      pushFactor(`Seat ratio ${ratio}x — Strong Cushion`, score, { category: 'seats', isBase: true, tone: 'go', detail: ratioDetail });
    } else if (effectiveRatio >= 1.5 && netMargin >= 2) {
      score = 81;
      reasons.push(`Solid buffer ${ratio}x (+${netMargin} net)`);
      pushFactor(`Seat ratio ${ratio}x — Solid Buffer`, score, { category: 'seats', isBase: true, tone: 'go', detail: ratioDetail });
    } else if (effectiveRatio >= 1.0) {
      score = netMargin >= 2 ? 66 : 58;
      reasons.push(`Tight cutoff ${ratio}x (${totalOpen} open / ${effectiveStandby} stby)`);
      pushFactor(`Seat ratio ${ratio}x — Tight Cutoff`, score, { category: 'seats', isBase: true, tone: 'caution', detail: ratioDetail });
    } else {
      score = 30;
      reasons.push(`Oversubscribed ${ratio}x (${totalOpen} open / ${effectiveStandby} stby)`);
      pushFactor(`Seat ratio ${ratio}x — Oversubscribed`, score, { category: 'seats', isBase: true, tone: 'nogo', detail: ratioDetail });
    }

    if (priorityMeta.tier === 'ZED' && ratio < 1.8) {
      score -= 6;
      reasons.push(`${priorityMeta.label} boards behind primary metal`);
      pushFactor(`${priorityMeta.label} boarding priority`, -6, { category: 'priority', tone: 'caution', detail: 'ZED pass boards after own-metal employees when ratio < 1.8x' });
    }
  }

  if (leg.isLastFlightOut) {
    if (standbyPosition !== null) {
      if (cushion <= 1) {
        score -= 14;
        reasons.push('LAST FLIGHT OUT — high overnight stranding risk');
        pushFactor('Last Flight Out (tight buffer)', -14, { category: 'ops', tone: 'nogo', detail: 'High overnight stranding risk with ≤1 seat buffer' });
      } else if (cushion < 6) {
        score -= 7;
        reasons.push('Last Flight Out — no same-day backup on this route');
        pushFactor('Last Flight Out', -7, { category: 'ops', tone: 'caution', detail: 'No same-day backup flight if bumped' });
      } else {
        score -= 3;
        reasons.push('Last Flight Out flagged');
        pushFactor('Last Flight Out flagged', -3, { category: 'ops', tone: 'caution', detail: 'Minor stranding risk modifier even with wide cushion' });
      }
    } else if (netMargin < 4 || ratio < 1.3) {
      score -= 14;
      reasons.push('LAST FLIGHT OUT — high overnight stranding risk');
      pushFactor('Last Flight Out (tight loads)', -14, { category: 'ops', tone: 'nogo', detail: 'High overnight stranding risk with ratio < 1.3x or net margin < 4' });
    } else if (netMargin < 12) {
      score -= 7;
      reasons.push('Last Flight Out — no same-day backup on this route');
      pushFactor('Last Flight Out', -7, { category: 'ops', tone: 'caution', detail: 'No same-day backup flight on this route' });
    } else {
      score -= 3;
      reasons.push('Last Flight Out flagged');
      pushFactor('Last Flight Out flagged', -3, { category: 'ops', tone: 'caution', detail: 'Minor stranding risk modifier' });
    }
  }

  if (connCheck.status === 'CRITICAL') {
    score -= 26;
    reasons.push(connCheck.warning);
    pushFactor('Critical layover buffer', -26, { category: 'connection', tone: 'nogo', detail: connCheck.warning });
  } else if (connCheck.status === 'WARN') {
    score -= 13;
    reasons.push(connCheck.warning);
    pushFactor('Tight layover buffer', -13, { category: 'connection', tone: 'caution', detail: connCheck.warning });
  }

  if (leg.status === 'WEIGHT_RESTR') {
    score -= 20;
    reasons.push('Payload / weight restriction flagged');
    pushFactor('Payload / weight restriction', -20, { category: 'ops', tone: 'nogo', detail: 'Aircraft weight/balance restriction can block open seats' });
  } else if (leg.status === 'DELAYED') {
    score -= 10;
    reasons.push('Flight delayed');
    pushFactor('Flight delayed', -10, { category: 'ops', tone: 'caution', detail: 'Operational delay can trigger revenue rebookings & misconnects' });
  } else if (leg.status === 'LISTED') {
    score += 3;
    pushFactor('Checked in / Listed', 3, { category: 'ops', tone: 'go', detail: 'Active standby listing confirmed' });
  }

  // Date-Aware Airport, Weather & Active FAA NAS Impact
  const origCode = (leg.origin || '').toUpperCase();
  const destCode = (leg.dest || '').toUpperCase();
  const origState = airportStates[origCode] || {};
  const destState = airportStates[destCode] || {};
  const origRisk = origState.risk || getAirportProfile(origCode).defaultRisk;
  const destRisk = destState.risk || getAirportProfile(destCode).defaultRisk;
  const horizon = computeWeatherHorizon(leg.depDate, leg.dep || leg.depTime, nowMs);

  let activeGroundStop = false;

  if (horizon.window === 'strategic') {
    // > 14 days out: defer live WX & FAA ops completely (0 pts)
    pushFactor('Future Date (>14d) — Live WX & FAA ops deferred until T-36h', 0, {
      category: 'horizon',
      tone: 'neutral',
      detail: `Scheduled ${horizon.depDate} (T-${horizon.daysOut}d) — today's METAR & FAA delays do not affect this trip`
    });
  } else if (horizon.window === 'extended') {
    // > 36h and <= 14 days out: ignore current METAR & live FAA delays; check Open-Meteo daily forecast for depDate only
    let anySevereForecast = false;
    for (const [code, st, isOrig] of [[origCode, origState, true], [destCode, destState, false]]) {
      if (!code) continue;
      const roleTxt = isOrig ? 'Origin' : 'Dest';
      const fcst = evaluateExtendedDateForecast(code, horizon.depDate, st);
      if (fcst.severe) {
        anySevereForecast = true;
        const pen = fcst.risk === 'HIGH' ? (isOrig ? -12 : -10) : (isOrig ? -5 : -4);
        score += pen;
        reasons.push(fcst.summary);
        pushFactor(`${code} (${roleTxt}) Severe Forecast (${fcst.shortTag})`, pen, {
          category: 'weather',
          tone: fcst.risk === 'HIGH' ? 'nogo' : 'caution',
          detail: fcst.summary
        });
      }
    }
    if (!anySevereForecast) {
      pushFactor(`Forecast Window (T-${horizon.daysOut}d) — No severe weather forecast for ${horizon.depDate}`, 0, {
        category: 'horizon',
        tone: 'neutral',
        detail: 'Current METAR & live FAA Ground Stops/GDPs ignored until T-36h'
      });
    }
  } else {
    // Tactical Window (<= 36h out): apply full live METAR/TAF weather & active commercial FAA NAS rules
    for (const [code, st, isOrig] of [[origCode, origState, true], [destCode, destState, false]]) {
      if (!code) continue;
      const roleTxt = isOrig ? 'Origin' : 'Dest';
      const commercialFaa = getCommercialFaaEvents(st.faa);
      if (commercialFaa.length > 0) {
        const gs = commercialFaa.find((e) => e.type === 'GS' || (e.type === 'CLSD' && !e.gaOnly));
        if (gs) {
          activeGroundStop = true;
          score -= 22;
          reasons.push(`${code} FAA ${gs.detail}`);
          pushFactor(`${code} (${roleTxt}) FAA Ground Stop / Closure`, -22, { category: 'faa', tone: 'nogo', detail: gs.detail });
        } else {
          score -= 9;
          reasons.push(`${code} FAA ${st.faa.shortTag}`);
          pushFactor(`${code} (${roleTxt}) FAA ${st.faa.shortTag}`, -9, { category: 'faa', tone: 'caution', detail: commercialFaa[0]?.detail || 'Active FAA NAS delay program' });
        }
      } else {
        // If cached st.faa only had GA/PPR closures and no manual override, rely on weather risk rather than stale GA-elevated risk
        const hadOnlyGaFaa = Array.isArray(st.faa?.events) && st.faa.events.length > 0 && commercialFaa.length === 0;
        const risk = (hadOnlyGaFaa && !st.manualRiskOverride)
          ? (st.wx?.risk || getAirportProfile(code).defaultRisk)
          : (isOrig ? origRisk : destRisk);
        const wxSummary = st.wx?.plainSummary || (st.manualRiskOverride ? 'Manual risk override active' : 'Elevated station disruption risk');
        if (risk === 'HIGH') {
          const pen = isOrig ? -16 : -14;
          score += pen;
          reasons.push(`${code} HIGH disruption risk`);
          pushFactor(`${code} (${roleTxt}) HIGH WX / Ops Risk`, pen, { category: 'weather', tone: 'nogo', detail: wxSummary });
        } else if (risk === 'MOD') {
          const pen = isOrig ? -6 : -5;
          score += pen;
          reasons.push(`${code} MOD WX/ops watch`);
          pushFactor(`${code} (${roleTxt}) MOD WX / Ops Watch`, pen, { category: 'weather', tone: 'caution', detail: wxSummary });
        }
      }
    }
  }

  score = Math.max(0, Math.min(100, Math.round(score)));

  let verdict = 'GO';
  let overrideNote = null;
  if (
    score < 45 ||
    totalOpen < party ||
    connCheck.status === 'CRITICAL' ||
    activeGroundStop ||
    (standbyPosition !== null && cushion < 0)
  ) {
    verdict = 'NO-GO';
    if (score >= 45) {
      if (activeGroundStop) overrideNote = 'Active FAA Ground Stop / airport closure overrides score to NO-GO.';
      else if (connCheck.status === 'CRITICAL') overrideNote = 'Critical connection buffer overrides score to NO-GO.';
      else if (standbyPosition !== null && cushion < 0) overrideNote = `Gate Pos #${standbyPosition} exceeds total open seats (${totalOpen}) — overrides to NO-GO.`;
      else if (totalOpen < party) overrideNote = `Fewer open seats (${totalOpen}) than party size (${party}) — overrides to NO-GO.`;
    }
  } else if (
    score < 72 ||
    connCheck.status === 'WARN' ||
    (standbyPosition !== null && (cushion === 0 || cushion === 1))
  ) {
    verdict = 'MARGINAL';
    if (score >= 72) {
      if (connCheck.status === 'WARN') overrideNote = 'Tight connection buffer caps verdict at MARGINAL.';
      else if (standbyPosition !== null && cushion <= 1) overrideNote = `Thin gate position buffer (+${cushion} seat${cushion === 1 ? '' : 's'}) caps verdict at MARGINAL.`;
    }
  }

  return {
    verdict,
    verdictLabel: verdict,
    awaitingLoads: false,
    score,
    ratio,
    netMargin,
    totalOpen,
    standby,
    standbyPosition,
    seatsNeeded,
    cushion,
    priorityMeta,
    connCheck,
    reasons,
    breakdown,
    overrideNote,
    horizon
  };
}

export function evaluateTripBranches(trip, airportStates = {}) {
  const branchMap = new Map();
  const legs = trip?.legs || [];

  for (const leg of legs) {
    const name = (leg.branch || 'Plan A: Primary Metal').trim();
    const slot = ['A', 'B', 'C', 'D'].includes(leg.planSlot) ? leg.planSlot : 'A';
    if (!branchMap.has(name)) {
      branchMap.set(name, { slot, legs: [] });
    }
    branchMap.get(name).legs.push(leg);
  }

  const branches = [];
  for (const [name, group] of branchMap.entries()) {
    const sortedLegs = [...group.legs].sort(
      (a, b) => (Number(a.seq) || 1) - (Number(b.seq) || 1) || (a.dep || '').localeCompare(b.dep || '')
    );

    const tripType = trip?.tripType || 'direct';
    const scoredLegs = sortedLegs.map((leg, idx) => ({
      leg,
      eval: evaluateLeg(leg, {
        partySize: trip.partySize,
        airportStates,
        prevLeg: idx > 0 ? sortedLegs[idx - 1] : null,
        tripType
      })
    }));

    const evaluatedLegs = scoredLegs.filter((s) => !s.eval.awaitingLoads && s.eval.score !== null);
    const bottleneckItem = evaluatedLegs.length
      ? [...evaluatedLegs].sort((a, b) => a.eval.score - b.eval.score)[0]
      : null;

    let branchScore = null;
    let verdict = 'AWAITING';
    let branchFormula = null;

    if (evaluatedLegs.length > 0) {
      const minScore = bottleneckItem.eval.score;
      const avgScore = Math.round(evaluatedLegs.reduce((acc, s) => acc + s.eval.score, 0) / evaluatedLegs.length);
      // Do not penalize separate-day round-trip outbound + return turnarounds as connecting domino chains
      const nonReturnConnections = scoredLegs.filter((s, idx) => idx > 0 && s.eval.connCheck.status !== 'RETURN').length;
      const chainPenalty = nonReturnConnections > 0 ? nonReturnConnections * 4 : 0;
      branchScore = Math.max(0, Math.min(100, Math.round(minScore * 0.82 + avgScore * 0.18 - chainPenalty)));
      branchFormula = {
        legCount: evaluatedLegs.length,
        minScore,
        avgScore,
        chainPenalty,
        bottleneckFlight: bottleneckItem.leg.flight
      };

      verdict = 'GO';
      if (evaluatedLegs.some((s) => s.eval.verdict === 'NO-GO') || branchScore < 45) {
        verdict = 'NO-GO';
      } else if (evaluatedLegs.some((s) => s.eval.verdict === 'MARGINAL') || branchScore < 72) {
        verdict = 'MARGINAL';
      }
    }

    const pathNodes = [];
    for (const l of sortedLegs) {
      const o = (l.origin || '').toUpperCase();
      const d = (l.dest || '').toUpperCase();
      if (pathNodes.length === 0 && o) pathNodes.push(o);
      if (d) pathNodes.push(d);
    }

    const hasLastFlightOut = sortedLegs.some((l) => Boolean(l.isLastFlightOut));
    const connWarnings = scoredLegs
      .filter((s) => s.eval.connCheck.status === 'WARN' || s.eval.connCheck.status === 'CRITICAL')
      .map((s) => s.eval.connCheck.warning);

    const scoredMargins = evaluatedLegs.map((s) => s.eval.netMargin).filter((m) => m !== null);

    branches.push({
      name,
      planSlot: group.slot,
      isPrimary: trip.primaryBranch === name || group.slot === 'A',
      legs: scoredLegs,
      bottleneck: bottleneckItem,
      score: branchScore,
      branchFormula,
      verdict,
      path: pathNodes.join(' → '),
      minMargin: scoredMargins.length ? Math.min(...scoredMargins) : null,
      hasLastFlightOut,
      connWarnings
    });
  }

  const slotRank = { A: 0, B: 1, C: 2, D: 3 };
  branches.sort((a, b) => {
    const rDiff = (slotRank[a.planSlot] ?? 9) - (slotRank[b.planSlot] ?? 9);
    if (rDiff !== 0) return rDiff;
    return (b.score ?? -1) - (a.score ?? -1);
  });

  const scoredBranches = branches.filter((b) => b.verdict !== 'AWAITING' && b.score !== null);
  const bestBranch = scoredBranches.length
    ? [...scoredBranches].sort((a, b) => b.score - a.score)[0]
    : null;

  const primaryBranchObj = branches.find((b) => b.planSlot === 'A') || branches[0] || null;
  const activeBottleneck = primaryBranchObj?.bottleneck || bestBranch?.bottleneck || null;

  const goCount = branches.filter((b) => b.verdict === 'GO').length;
  const marginalCount = branches.filter((b) => b.verdict === 'MARGINAL').length;
  const nogoCount = branches.filter((b) => b.verdict === 'NO-GO').length;
  const awaitingCount = branches.filter((b) => b.verdict === 'AWAITING').length;

  let overallVerdict = 'AWAITING';
  let overallScore = null;
  let summary = branches.length
    ? 'Awaiting loads — type live Open (J/W/Y) and Stby counts directly into the Load Table to calculate GO / NO-GO.'
    : 'Add at least one flight leg to evaluate GO / MARGINAL / NO-GO survivability.';

  if (bestBranch) {
    overallScore = bestBranch.score;
    overallVerdict = bestBranch.verdict;

    if (overallVerdict === 'GO') {
      summary = `Strongest path: Plan ${bestBranch.planSlot} (${bestBranch.path}, ${bestBranch.score}%). ${goCount} GO branch${goCount === 1 ? '' : 'es'} ready.`;
    } else if (overallVerdict === 'MARGINAL') {
      summary = `Marginal clearance — keep backup listing active. Top branch: Plan ${bestBranch.planSlot} (${bestBranch.path}, ${bestBranch.score}%).`;
    } else {
      summary = `High bump risk across scored branches. Activate Plan C/D ZED or co-terminal escape hatch.`;
    }
  }

  return {
    branches,
    bestBranch,
    primaryBranch: primaryBranchObj,
    bottleneck: activeBottleneck,
    bottleneckScore: primaryBranchObj?.score ?? overallScore,
    overallVerdict,
    overallScore,
    goCount,
    marginalCount,
    nogoCount,
    awaitingCount,
    summary
  };
}

export function verdictClass(verdict) {
  if (verdict === 'GO') return 'go';
  if (verdict === 'MARGINAL' || verdict === 'CAUTION') return 'caution';
  if (verdict === 'AWAITING') return 'neutral';
  return 'nogo';
}
