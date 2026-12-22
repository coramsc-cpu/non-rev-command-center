/**
 * Non-Rev Standby & ZED Decision Engine
 * Calculates per-leg GO / MARGINAL / NO-GO confidence, seat-to-standby ratio,
 * priority boarding weight, "Last Flight Out" stranding risk, minimum connection buffers
 * (< 90m domestic, < 150m / 2.5h international), FAA NAS delays/stops, and Trip Bottleneck Score.
 */

import {
  getAirportProfile,
  getCommuterProfile,
  isHeavyCommuterCorridor,
  isCarrierCrewBase
} from '../data/airports.js';
import { getPriorityMeta, resolveZedPortal } from '../data/zedCarriers.js';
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
  gatePositionNote: 'Once check-in opens (within T-24h), entering your actual waitlist spot (Pos #1, Pos #4, etc.) compares your exact place in line against open seats (J + W + Y) regardless of lower-priority standbys behind you. Positions entered >24h out are saved as tentative and lock in automatically at T-24h.',
  modifiersNote: 'Confidence also adjusts automatically for Lead-Time Booking-Curve Risk (>24h seat attrition, early J0/W0 sellout signals & far-out certainty caps), Role-Aware Airport WX/FAA Risk (full weight at Origin & Connecting Hubs; attenuated at Final Terminal Destinations unless cancellation/closure severity occurs), Commuter Hubs & Crew Bases (late T-2h employee listings), Business-Hour / Sunday Return waves vs. Off-Peak mid-week banks, Regional Jet W&B vs. Widebody no-show churn, Economy-only ZED vs. J-ZED cabin eligibility, US Holiday / Seasonal surges, and Cross-Carrier terminal transfers.'
};

const KNOWN_DOMESTIC_US = new Set([
  'SEA', 'PAE', 'DTW', 'PHX', 'TPA', 'SRQ', 'SFO', 'LAX', 'HNL',
  'ATL', 'ORD', 'DFW', 'DEN', 'JFK', 'EWR', 'LAS', 'MCO', 'MIA',
  'MSP', 'SLC', 'PDX', 'SAN', 'BOS', 'IAD', 'DCA', 'CLT', 'ANC', 'OGG', 'KOA', 'LIH',
  'BOI', 'GEG', 'SMF', 'OAK', 'SJC', 'SNA', 'BUR', 'ONT', 'AUS', 'BNA', 'RDU',
  'DAL', 'MDW', 'BWI', 'FLL', 'IAH', 'LGA', 'JAC', 'ASE', 'EGE', 'EYW', 'ABQ', 'TUS',
  'FAI', 'JNU', 'KTN', 'SIT'
]);

const ALASKA_GROUP_CARRIERS = new Set(['AS', 'QX', 'HA']);

function parseDepMinutes(hhmm) {
  if (!hhmm || !String(hhmm).includes(':')) return null;
  const [h, m] = String(hhmm).trim().split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

function parseIsoDateParts(isoDate) {
  const s = String(isoDate || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(dt.getTime())) return null;
  return { year, month, day, dow: dt.getUTCDay(), utcMs: dt.getTime() };
}

function nthWeekdayOfMonthUtcMs(year, month1Based, targetDow, n) {
  const first = new Date(Date.UTC(year, month1Based - 1, 1));
  const offset = (targetDow - first.getUTCDay() + 7) % 7;
  return Date.UTC(year, month1Based - 1, 1 + offset + (n - 1) * 7);
}

function lastWeekdayOfMonthUtcMs(year, month1Based, targetDow) {
  const last = new Date(Date.UTC(year, month1Based, 0));
  const offset = (last.getUTCDay() - targetDow + 7) % 7;
  return Date.UTC(year, month1Based - 1, last.getUTCDate() - offset);
}

/**
 * Evaluate aircraft gauge for regional jet weight/balance risk vs. widebody no-show churn advantage.
 */
export function evaluateAircraftGauge(aircraftStr = '', origin = '', dest = '') {
  const ac = String(aircraftStr || '').trim().toUpperCase();
  const origProf = getCommuterProfile(origin);
  const destProf = getCommuterProfile(dest);
  const payloadSensitive = Boolean(origProf?.payloadSensitive || destProf?.payloadSensitive);

  if (!ac) {
    return { gauge: 'UNKNOWN', payloadSensitive, delta: 0, flag: null, label: '', detail: '' };
  }

  const isRegional = /(E17[05]|E75[LS]?|E145|E135|ERJ|CRJ|CR[279]|DH8|DH4|Q400|AT[47]|ATR|SF3|B190|C208|EMBRAER\s*17[05]|EMBRAER\s*145|BOMBARDIER\s*CRJ|DASH\s*8)/.test(ac);
  if (isRegional) {
    const hotHub = origProf?.payloadSensitive ? origin.toUpperCase() : (destProf?.payloadSensitive ? dest.toUpperCase() : '');
    return {
      gauge: 'REGIONAL',
      payloadSensitive,
      delta: payloadSensitive ? -6 : -4,
      flag: { label: 'RJ W&B', tone: payloadSensitive ? 'nogo' : 'caution', title: `Regional aircraft (${ac}) — smaller seat pool & weight/balance risk${hotHub ? ` at ${hotHub}` : ''}` },
      label: payloadSensitive ? `Regional Jet W&B (${ac} @ ${hotHub})` : `Regional Aircraft Gauge (${ac})`,
      detail: payloadSensitive
        ? `Small regional cabin on payload-sensitive station (${hotHub}: short runway / elevation / heat) — seat blocks common`
        : `Smaller regional cabin (${ac}) means tighter standby margin and higher weight/balance sensitivity`
    };
  }

  const isWidebody = /(B?78[789X]|B?77[237W]|B?76[347]|B?74[478]|A35[09K]|A33[02389]|A38[08]|A34[036]|DREAMLINER)/.test(ac);
  if (isWidebody) {
    return {
      gauge: 'WIDEBODY',
      payloadSensitive: false,
      delta: 3,
      flag: { label: 'WIDEBODY', tone: 'go', title: `Widebody aircraft (${ac}) — larger seat pool & natural no-show/misconnect churn` },
      label: `Widebody Capacity Cushion (${ac})`,
      detail: `High-capacity widebody (${ac}) typically yields stronger last-minute no-show & misconnect seat turnover`
    };
  }

  return { gauge: 'NARROWBODY', payloadSensitive, delta: 0, flag: null, label: '', detail: '' };
}

/**
 * Evaluate crew & airline employee commuter traffic pressure on the route.
 */
export function evaluateCommuterPressure(
  leg,
  { priorityMeta, totalOpen = null, netMargin = null, ratio = null, hasGatePos = false, gateCushion = null, hoursOut = 0 } = {}
) {
  const orig = String(leg?.origin || '').trim().toUpperCase();
  const dest = String(leg?.dest || '').trim().toUpperCase();
  const carrier = String(leg?.carrier || '').trim().toUpperCase();
  const origProf = getCommuterProfile(orig);
  const destProf = getCommuterProfile(dest);
  const isCorridor = isHeavyCommuterCorridor(orig, dest);
  const origCrewBase = isCarrierCrewBase(carrier, orig);
  const destCrewBase = isCarrierCrewBase(carrier, dest);
  const crewBaseMatch = origCrewBase || destCrewBase;

  if (!isCorridor && !origProf && !destProf) return null;

  const bothExtremeOrHigh = Boolean(
    origProf && destProf &&
    ['EXTREME', 'HIGH'].includes(origProf.commuterTier) &&
    ['EXTREME', 'HIGH'].includes(destProf.commuterTier)
  );
  const anyExtreme = origProf?.commuterTier === 'EXTREME' || destProf?.commuterTier === 'EXTREME';
  const anyHigh = anyExtreme || origProf?.commuterTier === 'HIGH' || destProf?.commuterTier === 'HIGH';

  if (!isCorridor && !anyHigh && !crewBaseMatch) return null;

  const isZedOrLower = priorityMeta?.tier === 'ZED' || priorityMeta?.value === 'COMPANION';
  const isFarOut = Number(hoursOut) > 48;
  const wideOpen = isFarOut
    ? (totalOpen !== null && totalOpen >= 45)
    : ((hasGatePos && gateCushion !== null && gateCushion >= 7) ||
      (!hasGatePos && ratio !== null && ratio >= 2.8 && netMargin !== null && netMargin >= 22));
  const tightLoads = (hasGatePos && gateCushion !== null && gateCushion <= 3) ||
    (!hasGatePos && ((netMargin !== null && netMargin < 8) || (ratio !== null && ratio < 1.5)));

  let rawDelta = 0;
  if (!wideOpen) {
    if (isCorridor || (bothExtremeOrHigh && anyExtreme)) {
      rawDelta = tightLoads ? -5 : -3;
    } else if (anyExtreme || (crewBaseMatch && anyHigh)) {
      rawDelta = tightLoads ? -3 : -2;
    } else {
      rawDelta = tightLoads ? -2 : -1;
    }

    // ZED / Companion flying out of/into the operating carrier's own crew domicile faces heavy own-metal priority bump risk
    if (isZedOrLower && crewBaseMatch) {
      rawDelta -= 2;
    }

    // Confirmed gate position with moderate cushion already reflects most check-ins
    if (hasGatePos && gateCushion !== null && gateCushion >= 4) {
      rawDelta = Math.ceil(rawDelta / 2);
    }
  }

  const baseList = [origCrewBase ? orig : '', destCrewBase ? dest : ''].filter(Boolean).join('/');
  const label = isCorridor
    ? `Heavy Commuter Corridor (${orig}→${dest})`
    : crewBaseMatch
      ? `${carrier} Crew Base Commuter Hub (${baseList})`
      : `High-Volume Commuter Hub (${anyExtreme ? (origProf?.commuterTier === 'EXTREME' ? orig : dest) : orig})`;

  const detailParts = [];
  if (isCorridor) detailParts.push('Known high-density airline employee & crew commuter trunk — expect late T-4h to T-1h standby surges');
  if (crewBaseMatch && isZedOrLower) detailParts.push(`${carrier} domicile (${baseList}) means own-metal commuters & deadheading crews board ahead of ${priorityMeta?.label || 'ZED'}`);
  else if (crewBaseMatch) detailParts.push(`${carrier} crew domicile at ${baseList} — watch jumpseat & crew commuter rollovers`);
  if (wideOpen) detailParts.push('Wide seat cushion currently absorbs typical commuter surge');
  else if (origProf?.note) detailParts.push(origProf.note);

  return {
    delta: rawDelta,
    isCorridor,
    crewBaseMatch,
    flag: {
      label: isCorridor ? 'COMMUTER' : 'CREW HUB',
      tone: rawDelta <= -5 ? 'nogo' : rawDelta < 0 ? 'caution' : 'neutral',
      title: `${label}: ${detailParts[0] || ''}`
    },
    label,
    detail: detailParts.join(' • ')
  };
}

/**
 * Evaluate predictable business-hour, Sunday-return, evening-rollover, and mid-week off-peak demand banks.
 */
export function evaluateBusinessHourAndDayRisk(
  leg,
  { hasGatePos = false, gateCushion = null, ratio = null, netMargin = null, totalOpen = null, hoursOut = 0, isHolidayPeak = false } = {}
) {
  const orig = String(leg?.origin || '').trim().toUpperCase();
  const dest = String(leg?.dest || '').trim().toUpperCase();
  const depMin = parseDepMinutes(leg?.dep || leg?.depTime);
  const dateInfo = parseIsoDateParts(leg?.depDate);

  if (depMin === null && !dateInfo) return null;

  const origProf = getCommuterProfile(orig);
  const destProf = getCommuterProfile(dest);
  const isBusinessCorridor = Boolean(origProf?.businessHub || destProf?.businessHub);
  const isCongestedEvening = Boolean(origProf?.congestedEveningHub);
  const isFarOut = Number(hoursOut) > 48;
  const wideOpen = isFarOut
    ? (totalOpen !== null && totalOpen >= 45)
    : ((hasGatePos && gateCushion !== null && gateCushion >= 6) ||
      (!hasGatePos && ratio !== null && ratio >= 2.8 && netMargin !== null && netMargin >= 22));
  const tightLoads = (hasGatePos && gateCushion !== null && gateCushion <= 3) ||
    (!hasGatePos && ((netMargin !== null && netMargin < 8) || (ratio !== null && ratio < 1.5)));

  const dow = dateInfo ? dateInfo.dow : null; // 0=Sun, 1=Mon, ... 6=Sat

  // 1. Monday Morning Business Rush (Mon 05:30 - 10:30)
  if (dow === 1 && depMin !== null && depMin >= 330 && depMin <= 630 && isBusinessCorridor) {
    const delta = wideOpen ? 0 : (tightLoads ? -5 : -3);
    return {
      delta,
      flag: { label: 'MON AM PEAK', tone: delta <= -5 ? 'nogo' : delta < 0 ? 'caution' : 'neutral', title: 'Monday morning business rush — heavy corporate & commuter walk-up bookings' },
      label: 'Monday AM Business-Hour Bottleneck',
      detail: wideOpen
        ? 'Peak Mon 05:30–10:30 corporate & commuter bank (wide cushion absorbs walk-ups)'
        : 'Peak Mon 05:30–10:30 business & commuter bank — high same-day confirmed swaps & elite demand'
    };
  }

  // 2. Thursday / Friday Afternoon-Evening Business & Commuter Exodus (14:00 - 20:30)
  if ((dow === 4 || dow === 5) && depMin !== null && depMin >= 840 && depMin <= 1230 &&
    (isBusinessCorridor || origProf?.commuterTier === 'EXTREME' || destProf?.commuterTier === 'EXTREME')) {
    const dayName = dow === 4 ? 'Thursday' : 'Friday';
    const delta = wideOpen ? 0 : (tightLoads ? -5 : -3);
    return {
      delta,
      flag: { label: `${dow === 4 ? 'THU' : 'FRI'} PM PEAK`, tone: delta <= -5 ? 'nogo' : delta < 0 ? 'caution' : 'neutral', title: `${dayName} afternoon/evening business & commuter exodus` },
      label: `${dayName} PM Business / Commuter Rush`,
      detail: wideOpen
        ? `${dayName} 14:00–20:30 peak exodus bank (wide cushion mitigates volatility)`
        : `${dayName} 14:00–20:30 peak outbound bank — heavy corporate travelers & crews commuting home`
    };
  }

  // 3. Sunday Afternoon / Evening Return Wave (Sun 12:30 - 21:30)
  if (dow === 0 && depMin !== null && depMin >= 750 && depMin <= 1290) {
    const delta = wideOpen ? 0 : (tightLoads ? -5 : -3);
    return {
      delta,
      flag: { label: 'SUN RETURN', tone: delta <= -5 ? 'nogo' : delta < 0 ? 'caution' : 'neutral', title: 'Sunday afternoon/evening return crunch — toughest weekly non-rev bank' },
      label: 'Sunday Return Wave Bottleneck',
      detail: wideOpen
        ? 'Sunday 12:30–21:30 return bank (wide seat cushion mitigates crunch)'
        : 'Sunday 12:30–21:30 peak leisure + crew-commuter return wave — high bump & rollover risk'
    };
  }

  // 4. Late-Afternoon / Evening Congested Hub Rollover Bank (16:00 - 21:30)
  if (depMin !== null && depMin >= 960 && depMin <= 1290 && isCongestedEvening) {
    const delta = wideOpen ? 0 : (tightLoads ? -4 : -2);
    return {
      delta,
      flag: { label: 'PM ROLLOVER', tone: delta < 0 ? 'caution' : 'neutral', title: `Evening bank at congested hub ${orig} — earlier misconnects & bumped standbys roll onto later flights` },
      label: `Evening Rollover Bank (${orig})`,
      detail: wideOpen
        ? `Late-day bank at ${orig} (wide cushion buffers prior-flight rollovers)`
        : `16:00–21:30 bank at ${orig} inherits cascading delays, revenue rebookings & bumped standbys from earlier flights`
    };
  }

  // 5. Off-Peak Mid-Week (Tue/Wed) or Saturday Midday Relief + First-Wave Overnighted Aircraft Bonus
  // Never grant off-peak bonuses during major US holiday peak windows (e.g., Wed before Thanksgiving / Dec 22-Jan 4)
  const notOversubscribed = !isHolidayPeak &&
    ((hasGatePos && gateCushion !== null && gateCushion >= 1) ||
    (!hasGatePos && netMargin !== null && netMargin >= 0 && (!isFarOut || (totalOpen !== null && totalOpen >= 25))));

  if (notOversubscribed) {
    if ((dow === 2 || dow === 3 || dow === 6) && depMin !== null && depMin >= 300 && depMin <= 450) {
      return {
        delta: 3,
        flag: { label: '1ST WAVE', tone: 'go', title: 'Off-peak early first-wave flight — overnighted aircraft with minimal rollover & business churn' },
        label: 'Off-Peak First-Wave Departure',
        detail: 'Early-morning Tue/Wed/Sat departure uses overnighted aircraft with zero prior-leg rollover and light walk-up demand'
      };
    }
    if ((dow === 2 || dow === 3) || (dow === 6 && depMin !== null && depMin >= 690 && depMin <= 1080)) {
      return {
        delta: 2,
        flag: { label: 'OFF-PEAK', tone: 'go', title: 'Off-peak mid-week / Saturday midday window — lower revenue & commuter churn' },
        label: dow === 6 ? 'Saturday Midday Off-Peak' : 'Mid-Week Off-Peak Window',
        detail: 'Lower corporate walk-up bookings and lighter crew commuter competition'
      };
    }
  }

  return null;
}

/**
 * Evaluate US Peak Holiday & Seasonal Surge Windows based on leg.depDate and route profile.
 */
export function evaluateHolidayPeakRisk(
  leg,
  { hasGatePos = false, gateCushion = null, ratio = null, netMargin = null, totalOpen = null, hoursOut = 0 } = {}
) {
  const dateInfo = parseIsoDateParts(leg?.depDate);
  if (!dateInfo) return null;

  const orig = String(leg?.origin || '').trim().toUpperCase();
  const dest = String(leg?.dest || '').trim().toUpperCase();
  const origProf = getCommuterProfile(orig);
  const destProf = getCommuterProfile(dest);
  const { year, month, day, utcMs } = dateInfo;

  let holidayName = '';
  let basePenalty = 0;

  // Thanksgiving: Mon before through Mon after 4th Thursday of Nov
  const thxThu = nthWeekdayOfMonthUtcMs(year, 11, 4, 4);
  if (utcMs >= thxThu - 3 * 86400000 && utcMs <= thxThu + 4 * 86400000) {
    holidayName = 'Thanksgiving Peak Week';
    basePenalty = -5;
  }
  // Winter Holidays / New Year's (Dec 19 - Jan 4)
  else if ((month === 12 && day >= 19) || (month === 1 && day <= 4)) {
    holidayName = 'Winter Holiday / New Year Peak';
    basePenalty = -5;
  }
  // Memorial Day Weekend (Thu before through Tue after last Mon of May)
  else if (month === 5 || (month === 6 && day <= 2)) {
    const memMon = lastWeekdayOfMonthUtcMs(year, 5, 1);
    if (utcMs >= memMon - 4 * 86400000 && utcMs <= memMon + 1 * 86400000) {
      holidayName = 'Memorial Day Peak Weekend';
      basePenalty = -4;
    }
  }
  // Independence Day (Jul 1 - Jul 7)
  if (!holidayName && month === 7 && day >= 1 && day <= 7) {
    holidayName = 'July 4th Holiday Peak';
    basePenalty = -4;
  }
  // Labor Day Weekend (Thu before through Tue after 1st Mon of Sep)
  if (!holidayName && (month === 8 || month === 9)) {
    const labMon = nthWeekdayOfMonthUtcMs(year, 9, 1, 1);
    if (utcMs >= labMon - 4 * 86400000 && utcMs <= labMon + 1 * 86400000) {
      holidayName = 'Labor Day Peak Weekend';
      basePenalty = -4;
    }
  }
  // Spring Break sun-destination surge (Mar 10 - Apr 10)
  if (!holidayName && ((month === 3 && day >= 10) || (month === 4 && day <= 10)) &&
    (origProf?.leisurePeak === 'sun' || destProf?.leisurePeak === 'sun')) {
    holidayName = 'Spring Break Sun-Dest Surge';
    basePenalty = -4;
  }
  // Alaska Summer Cruise Peak (Jun 1 - Aug 31)
  if (!holidayName && month >= 6 && month <= 8 &&
    (['ANC', 'FAI', 'JNU', 'KTN', 'SIT'].includes(orig) || ['ANC', 'FAI', 'JNU', 'KTN', 'SIT'].includes(dest))) {
    holidayName = 'Alaska Summer Cruise Peak';
    basePenalty = -3;
  }

  if (!holidayName) return null;

  const isFarOut = Number(hoursOut) > 48;
  const wideOpen = isFarOut
    ? (totalOpen !== null && totalOpen >= 60)
    : ((hasGatePos && gateCushion !== null && gateCushion >= 6) ||
      (!hasGatePos && ratio !== null && ratio >= 2.8 && netMargin !== null && netMargin >= 22));

  const delta = wideOpen ? 0 : basePenalty;
  return {
    delta,
    holidayName,
    flag: { label: 'HOLIDAY', tone: delta <= -5 ? 'nogo' : delta < 0 ? 'caution' : 'neutral', title: `${holidayName} — elevated revenue load factors & low no-show rates` },
    label: holidayName,
    detail: wideOpen
      ? `${holidayName} — watch late revenue bookings (wide cushion currently holds)`
      : `${holidayName} — high paid load factors, family groups, and lower no-show rates tighten standby clearing`
  };
}

/**
 * Evaluate lead-time seat attrition & booking-curve sellout risk for flights beyond T-24h.
 * Captures veteran airline non-rev reality:
 * - Check-in & true gate position do not lock until T-24h.
 * - Low open-seat counts days/weeks out (especially with J0/W0 sold out or on peak holidays)
 *   often sell out to paid revenue bookings, IRROPS rebookings, and late T-24h non-rev surges.
 * - Far-out flights carry a realistic confidence ceiling until check-in & forecast windows open.
 */
export function evaluateBookingCurveRisk(
  leg,
  {
    horizon = null,
    totalOpen = null,
    openJ = null,
    openW = null,
    standby = null,
    party = 1,
    aircraftGauge = 'NARROWBODY',
    isHolidayPeak = false,
    holidayName = ''
  } = {}
) {
  if (!horizon || !horizon.depDate || horizon.hoursOut <= 24 || totalOpen === null || totalOpen === undefined) {
    return {
      active: false,
      hoursOut: horizon?.hoursOut ?? 0,
      daysOut: horizon?.daysOut ?? 0,
      tierLabel: '',
      attritionDelta: 0,
      premiumSoldOut: false,
      premiumDelta: 0,
      holidaySurgeDelta: 0,
      partyScaleDelta: 0,
      totalDelta: 0,
      maxScoreCap: 100,
      severity: 'NONE',
      flag: null,
      label: '',
      detail: ''
    };
  }

  const hoursOut = Number(horizon.hoursOut) || 0;
  const daysOut = Math.max(1, Math.round(hoursOut / 24));
  const gaugeScale = aircraftGauge === 'REGIONAL' ? 0.65 : aircraftGauge === 'WIDEBODY' ? 1.35 : 1.0;
  const scaledOpen = totalOpen / gaugeScale;

  let attritionDelta = 0;
  let maxScoreCap = 100;
  let tierLabel = '';

  if (hoursOut > 240) {
    tierLabel = `T-${daysOut}d`;
    maxScoreCap = isHolidayPeak ? 78 : 80;
    if (scaledOpen <= 12) attritionDelta = -22;
    else if (scaledOpen <= 20) attritionDelta = -16;
    else if (scaledOpen <= 32) attritionDelta = -9;
    else if (scaledOpen <= 45) attritionDelta = -4;
  } else if (hoursOut > 120) {
    tierLabel = `T-${daysOut}d`;
    maxScoreCap = isHolidayPeak ? 78 : 82;
    if (scaledOpen <= 10) attritionDelta = -18;
    else if (scaledOpen <= 18) attritionDelta = -13;
    else if (scaledOpen <= 28) attritionDelta = -7;
    else if (scaledOpen <= 38) attritionDelta = -3;
  } else if (hoursOut > 48) {
    tierLabel = `T-${daysOut}d`;
    maxScoreCap = isHolidayPeak ? 82 : 86;
    if (scaledOpen <= 8) attritionDelta = -14;
    else if (scaledOpen <= 15) attritionDelta = -9;
    else if (scaledOpen <= 24) attritionDelta = -4;
  } else {
    tierLabel = `T-${Math.round(hoursOut)}h`;
    maxScoreCap = 90;
    if (scaledOpen <= 6) attritionDelta = -8;
    else if (scaledOpen <= 12) attritionDelta = -4;
  }

  // Premium sold-out signal (J0 W0 explicitly entered while cabin is already tight > 48h out)
  const hasPremiumInput = openJ !== null || openW !== null;
  const premiumSoldOut = Boolean(hasPremiumInput && (openJ || 0) === 0 && (openW || 0) === 0);
  const premiumDelta = (hoursOut > 48 && premiumSoldOut && scaledOpen <= 28) ? -4 : 0;

  // Peak holiday return waves & winter/holiday IRROPS devour remaining seats far faster
  let holidaySurgeDelta = 0;
  if (isHolidayPeak && hoursOut > 48 && scaledOpen <= 35) {
    holidaySurgeDelta = hoursOut > 120 ? -6 : -4;
  }

  // Multi-traveler parties face compounded erosion on tight far-out cabins
  const partyScaleDelta = (party > 1 && hoursOut > 48 && attritionDelta <= -9) ? -2 : 0;

  const totalDelta = attritionDelta + premiumDelta + holidaySurgeDelta + partyScaleDelta;

  let severity = 'LOW';
  if (totalDelta <= -20) severity = 'HIGH';
  else if (totalDelta <= -10) severity = 'MOD';

  const parts = [];
  if (attritionDelta < 0) {
    parts.push(`${totalOpen} open seat${totalOpen === 1 ? '' : 's'} at ${tierLabel} can sell down rapidly to paid bookings & late T-24h non-rev listings`);
  }
  if (premiumDelta < 0) {
    parts.push('J0/W0 already sold out (heavy paid demand & zero upgrade cascade cushion)');
  }
  if (holidaySurgeDelta < 0) {
    parts.push(`${holidayName || 'Peak holiday'} demand & IRROPS rebookings accelerate sellout`);
  }
  if (partyScaleDelta < 0) {
    parts.push(`party of ${party} needs multiple seats to survive booking-curve erosion`);
  }
  if (standby !== null && standby <= 2 && hoursOut > 48) {
    parts.push('standby list is still unformed until T-24h check-in');
  }

  let flag = null;
  if (severity === 'HIGH') {
    flag = {
      label: 'SELLOUT RISK',
      tone: 'nogo',
      title: `High booking-curve sellout risk (${tierLabel}): ${parts.join(' • ')}`
    };
  } else if (severity === 'MOD') {
    flag = {
      label: 'EARLY SNAPSHOT',
      tone: 'caution',
      title: `Booking-curve watch (${tierLabel}): ${parts.join(' • ')}`
    };
  }

  const labelTags = [];
  if (premiumDelta < 0) labelTags.push('J0/W0');
  if (holidaySurgeDelta < 0) labelTags.push('Holiday Surge');
  const tagSuffix = labelTags.length ? ` · ${labelTags.join(' + ')}` : '';
  const label = severity === 'HIGH'
    ? `Booking-Curve Sellout Risk (${tierLabel}${tagSuffix})`
    : `Booking-Curve Attrition (${tierLabel}${tagSuffix})`;

  return {
    active: true,
    hoursOut,
    daysOut,
    tierLabel,
    attritionDelta,
    premiumSoldOut,
    premiumDelta,
    holidaySurgeDelta,
    partyScaleDelta,
    totalDelta,
    maxScoreCap,
    severity,
    flag,
    label,
    detail: parts.join(' • ')
  };
}

/**
 * Evaluate ZED cabin eligibility (Economy-only ZED relying on J-to-Y upgrades vs. J-ZED eligible) & carrier warnings.
 */
export function evaluateCabinZedEligibility(
  leg,
  { priorityMeta, openJ = null, openY = null, party = 1, savedCarriers = [] } = {}
) {
  const zedInfo = resolveZedPortal(leg?.flight || leg?.carrier, { savedCarriers });
  const results = [];

  if (zedInfo.warning) {
    const depDate = String(leg?.depDate || '').trim();
    const isOzPostShutdown = zedInfo.code === 'OZ' && depDate && depDate >= '2026-12-16';
    results.push({
      delta: isOzPostShutdown ? -25 : 0,
      tone: isOzPostShutdown ? 'nogo' : 'caution',
      flag: { label: 'OPS WARN', tone: isOzPostShutdown ? 'nogo' : 'caution', title: `${zedInfo.name}: ${zedInfo.warning}` },
      label: `${zedInfo.code} Carrier Notice`,
      detail: zedInfo.warning
    });
  }

  if (priorityMeta?.tier === 'ZED') {
    if (zedInfo.portal === 'NONE') {
      results.push({
        delta: -8,
        tone: 'nogo',
        flag: { label: 'NO AS ZED', tone: 'nogo', title: `${zedInfo.code} is not listed in Alaska Airlines' ZED directory` },
        label: `Unlisted ZED Carrier (${zedInfo.code})`,
        detail: `${zedInfo.name} is not in Alaska's ZED portal roster — verify agreement in ZED Partners before relying on this leg`
      });
    } else if (openJ !== null && openJ >= 3) {
      if (!zedInfo.jZed && openY !== null && openY <= Math.max(2, party)) {
        results.push({
          delta: -5,
          tone: 'caution',
          flag: { label: 'Y-ONLY ZED', tone: 'caution', title: `${zedInfo.name} is Economy-only ZED (no J-ZED) — open F/J seats only help if elites upgrade out of Y` },
          label: `Economy-Only ZED Cabin Trap (${zedInfo.code})`,
          detail: `${openJ} open F/J seats vs ${openY} Main Y — ${zedInfo.name} does not offer J-ZED, so clearing relies on gate upgrades cascading out of Y`
        });
      } else if (zedInfo.jZed) {
        results.push({
          delta: 2,
          tone: 'go',
          flag: null,
          label: `J-ZED Eligible (${zedInfo.code})`,
          detail: `${zedInfo.name} permits Business/First ZED ticketing — ${openJ} open F/J seats directly expand clearable inventory`
        });
      }
    }
  }

  return results;
}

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

/**
 * Normalize multi-person standby list positions into a sorted array of unique positive integers.
 * Falls back to legacy single standbyPosition when rawPositions is undefined/null.
 */
export function normalizeStandbyPositions(rawPositions, legacyPosition = null) {
  if (Array.isArray(rawPositions)) {
    const nums = [];
    for (const v of rawPositions) {
      const n = normalizeStandbyPosition(v);
      if (n !== null && !nums.includes(n)) nums.push(n);
    }
    return nums.sort((a, b) => a - b);
  }
  if (typeof rawPositions === 'string') {
    const trimmed = rawPositions.trim();
    if (!trimmed) return [];
    const nums = [];
    for (const token of trimmed.split(/[\s,;]+/)) {
      const n = normalizeStandbyPosition(token);
      if (n !== null && !nums.includes(n)) nums.push(n);
    }
    return nums.sort((a, b) => a - b);
  }
  const single = normalizeStandbyPosition(legacyPosition);
  return single !== null ? [single] : [];
}

/**
 * Keep legacy scalar standbyPosition synced to the highest group position (or null).
 */
export function syncLegacyStandbyPosition(positions = []) {
  if (!Array.isArray(positions) || positions.length === 0) return null;
  return Math.max(...positions);
}

/**
 * Format standby positions cleanly:
 * - Consecutive spots: "Pos #1–#3"
 * - Non-consecutive spots: "Pos #1, #2, #7"
 * - Single spot: "Pos #4"
 */
export function formatStandbyPositionsLabel(positions = []) {
  if (!Array.isArray(positions) || positions.length === 0) return '';
  const sorted = [...positions].sort((a, b) => a - b);
  if (sorted.length === 1) return `Pos #${sorted[0]}`;
  let consecutive = true;
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] !== sorted[i - 1] + 1) {
      consecutive = false;
      break;
    }
  }
  if (consecutive) {
    return `Pos #${sorted[0]}–#${sorted[sorted.length - 1]}`;
  }
  return `Pos ${sorted.map((p) => `#${p}`).join(', ')}`;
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

/**
 * Detect cancellation/diversion-grade severity at a terminal destination:
 * - Active FAA Ground Stop (GS) or commercial Airport/Runway Closure (CLSD / RWY)
 * - LIFR ceilings (< 500 ft) or visibility < 0.5 mi
 * - Thunderstorm / convective squall
 * - Severe freezing precipitation / blizzard conditions
 * Standard HIGH risk (gusty winds, standard IFR, routine GDP arrival metering) returns false.
 */
export function isSevereTerminalDisruption(stationState = {}) {
  const st = stationState || {};
  const commercialFaa = getCommercialFaaEvents(st.faa);
  if (commercialFaa.some((e) => e.type === 'GS' || e.type === 'CLSD' || e.type === 'RWY')) {
    return true;
  }

  const wx = st.wx || {};
  const cat = String(wx.fltCat || st.wxCat || '').toUpperCase();
  const wxStr = String(wx.wxString || '').toUpperCase();
  const summaryHay = [
    wx.plainSummary,
    ...(Array.isArray(wx.flags) ? wx.flags : []),
    wx.wmoDesc
  ].filter(Boolean).join(' ');
  const wmo = Number(wx.wmoCode);

  // LIFR or extreme low visibility (< 0.5 mi)
  if (
    cat === 'LIFR' ||
    (wx.ceilingFt !== null && wx.ceilingFt !== undefined && Number(wx.ceilingFt) < 500) ||
    (wx.visSm !== null && wx.visSm !== undefined && Number(wx.visSm) < 0.5)
  ) {
    return true;
  }

  // Thunderstorm / convective squall
  if (
    /\b(?:\+?TS(?:RA|SN|GR|GS|PL)?|VCTS|SQ|FC)\b/.test(wxStr) ||
    (!Number.isNaN(wmo) && wmo >= 95) ||
    /\b(?:thunderstorm|t-?storm|squall|tornado|microburst)\b/i.test(summaryHay)
  ) {
    return true;
  }

  // Severe freezing precipitation / blizzard
  if (
    /\b(?:FZRA|FZDZ|FZFG|BLSN|\+SN|PL|GR|IC)\b/.test(wxStr) ||
    [56, 57, 66, 67, 75, 86].includes(wmo) ||
    (wx.snowCm !== null && wx.snowCm !== undefined && Number(wx.snowCm) >= 5) ||
    /\b(?:blizzard|freezing\s+(?:rain|drizzle|precip|fog)|heavy\s+snow|ice\s+storm|severe\s+freezing)\b/i.test(summaryHay)
  ) {
    return true;
  }

  return false;
}

/**
 * Detect severe origin winter de-icing / freezing precipitation cancellation risk.
 */
export function isSevereOriginDeiceRisk(stationState = {}) {
  const wx = stationState?.wx || {};
  const wxStr = String(wx.wxString || '').toUpperCase();
  const summaryHay = [
    wx.plainSummary,
    ...(Array.isArray(wx.flags) ? wx.flags : []),
    wx.wmoDesc
  ].filter(Boolean).join(' ');
  const wmo = Number(wx.wmoCode);
  const tempC = wx.tempC !== null && wx.tempC !== undefined ? Number(wx.tempC) : null;
  const snowCm = wx.snowCm !== null && wx.snowCm !== undefined ? Number(wx.snowCm) : 0;

  if (/\b(?:FZRA|FZDZ|BLSN|\+SN|PL|IC)\b/.test(wxStr)) return true;
  if ([56, 57, 66, 67, 75, 86].includes(wmo)) return true;
  if (snowCm >= 4 && tempC !== null && tempC <= 0) return true;
  if (/\b(?:blizzard|freezing\s+(?:rain|drizzle|precip)|heavy\s+snow|winter\s+de-?icing\s*\/\s*freezing\s+precip)\b/i.test(summaryHay)) {
    return true;
  }
  return false;
}

export function evaluateLeg(
  leg,
  {
    partySize = 1,
    airportStates = {},
    prevLeg = null,
    nextLeg = null,
    legIndex = null,
    branchLegCount = null,
    isFinalLeg = null,
    hasOnwardConnection = null,
    tripType = 'direct',
    savedCarriers = [],
    nowMs = Date.now()
  } = {}
) {
  const isNextReturn = Boolean(nextLeg && isReturnSegment(nextLeg, leg, tripType));
  const resolvedIsFinalLeg = typeof isFinalLeg === 'boolean'
    ? isFinalLeg
    : (typeof hasOnwardConnection === 'boolean'
      ? !hasOnwardConnection
      : (legIndex !== null && branchLegCount !== null
        ? (legIndex >= branchLegCount - 1 || isNextReturn)
        : (nextLeg ? isNextReturn : true)));
  const resolvedHasOnwardConnection = !resolvedIsFinalLeg;
  const onwardLayoverMin = resolvedHasOnwardConnection && nextLeg
    ? resolveLayoverMinutes(leg, nextLeg)
    : null;
  const onwardDestCode = resolvedHasOnwardConnection && nextLeg?.dest
    ? String(nextLeg.dest).trim().toUpperCase()
    : '';
  const openJ = normalizeNullableCount(leg.openJ);
  const openW = normalizeNullableCount(leg.openW);
  const openY = normalizeNullableCount(leg.openY);
  const totalOpen = getLegTotalOpen(leg);
  const standby = normalizeNullableCount(leg.standby ?? leg.standbys);
  const party = Math.max(1, Number(partySize) || 1);
  const priorityMeta = getPriorityMeta(leg.priorityCode);
  const standbyPositions = normalizeStandbyPositions(leg.standbyPositions, leg.standbyPosition);
  const standbyPosition = syncLegacyStandbyPosition(standbyPositions);
  const hasMultiPositions = standbyPositions.length > 1;
  const horizon = computeWeatherHorizon(leg.depDate, leg.dep || leg.depTime, nowMs);
  const isCheckInWindow = !horizon.depDate || horizon.hoursOut <= 24;
  const hasAnyGatePosInput = hasMultiPositions || standbyPosition !== null;
  const isGatePosConfirmed = hasAnyGatePosInput && isCheckInWindow;
  const gatePosTentative = hasAnyGatePosInput && !isGatePosConfirmed;
  const opsFlags = [];
  const pushOpsFlag = (flagObj) => {
    if (!flagObj?.label) return;
    if (!opsFlags.some((f) => f.label === flagObj.label)) opsFlags.push(flagObj);
  };
  const groupStandby = (() => {
    if (!standbyPositions.length) return null;
    const minPos = standbyPositions[0];
    const maxPos = standbyPositions[standbyPositions.length - 1];
    const count = standbyPositions.length;
    if (totalOpen === null || totalOpen === undefined) {
      return {
        positions: standbyPositions,
        count,
        minPos,
        maxPos,
        clearedCount: null,
        clearedPositions: [],
        missedPositions: [],
        status: 'UNKNOWN',
        buffer: null,
        shortfall: null,
        minShortfall: null
      };
    }
    const clearedPositions = standbyPositions.filter((p) => p <= totalOpen);
    const missedPositions = standbyPositions.filter((p) => p > totalOpen);
    const clearedCount = clearedPositions.length;
    const status = totalOpen >= maxPos
      ? 'ALL_CLEAR'
      : totalOpen >= minPos
        ? 'PARTIAL'
        : 'NONE_CLEAR';
    return {
      positions: standbyPositions,
      count,
      minPos,
      maxPos,
      clearedCount,
      clearedPositions,
      missedPositions,
      status,
      buffer: totalOpen - maxPos,
      shortfall: Math.max(0, maxPos - totalOpen),
      minShortfall: Math.max(0, minPos - totalOpen)
    };
  })();

  const reasons = [];
  const breakdown = [];
  const pushFactor = (label, delta, { category = 'ops', isBase = false, tone = 'neutral', detail = '', windowTag = '' } = {}) => {
    breakdown.push({ label, delta, category, isBase, tone, detail, windowTag });
  };

  const formatFlightWindowTag = (isOrig) => {
    const prefix = isOrig ? 'At Dep' : 'At Arr';
    const rawDate = isOrig ? leg.depDate : (leg.arrDate || leg.depDate);
    const rawTime = isOrig ? (leg.dep || leg.depTime) : (leg.arr || leg.arrTime);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    let datePart = '';
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(rawDate || '').trim());
    if (m) {
      const mo = months[Number(m[2]) - 1];
      if (mo) datePart = `${mo} ${Number(m[3])}`;
    }
    const timePart = String(rawTime || '').trim();
    const parts = [datePart, timePart].filter(Boolean).join(' ');
    return parts ? `${prefix} · ${parts}` : prefix;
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
      standbyPositions,
      groupStandby,
      seatsNeeded: null,
      cushion: null,
      priorityMeta,
      connCheck,
      opsFlags: [],
      reasons: ['Flight canceled / scrubbed'],
      breakdown,
      overrideNote: 'Flight status is CANCELED (forces NO-GO).'
    };
  }

  if (leg.status === 'DEPARTED') {
    pushFactor('Flight departed', 100, { category: 'ops', isBase: true, tone: 'go', detail: 'Earlier leg has already departed — focus shifted to onward legs' });
    return {
      verdict: 'GO',
      verdictLabel: 'DEPARTED',
      departed: true,
      awaitingLoads: false,
      score: 100,
      ratio: null,
      netMargin: null,
      totalOpen,
      standby,
      standbyPosition,
      standbyPositions,
      groupStandby,
      seatsNeeded: null,
      cushion: null,
      priorityMeta,
      connCheck,
      opsFlags: [],
      reasons: ['Leg departed'],
      breakdown,
      overrideNote: null
    };
  }

  if (leg.status === 'CLEARED') {
    pushFactor('Seat already cleared', 99, { category: 'ops', isBase: true, tone: 'go', detail: 'Boarding pass issued / cleared' });
    const clearedSeatsNeeded = hasMultiPositions
      ? groupStandby.maxPos
      : (standbyPosition !== null ? standbyPosition + party - 1 : null);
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
      standbyPositions,
      groupStandby,
      seatsNeeded: clearedSeatsNeeded,
      cushion: openY !== null && clearedSeatsNeeded !== null ? totalOpen - clearedSeatsNeeded : null,
      priorityMeta,
      connCheck,
      opsFlags: [],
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

    // Surface commuter, peak-hour, aircraft & holiday flags even before seat loads are entered
    const preCommuter = evaluateCommuterPressure(leg, { priorityMeta });
    if (preCommuter?.flag) pushOpsFlag(preCommuter.flag);
    const preSched = evaluateBusinessHourAndDayRisk(leg, {});
    if (preSched?.flag && preSched.delta <= 0) pushOpsFlag(preSched.flag);
    const preAc = evaluateAircraftGauge(leg.aircraft, leg.origin, leg.dest);
    if (preAc?.flag && preAc.gauge === 'REGIONAL') pushOpsFlag(preAc.flag);
    const preHol = evaluateHolidayPeakRisk(leg, {});
    if (preHol?.flag) pushOpsFlag(preHol.flag);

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
      standbyPositions,
      groupStandby,
      seatsNeeded: hasMultiPositions ? groupStandby.maxPos : (standbyPosition !== null ? standbyPosition + party - 1 : null),
      cushion: null,
      priorityMeta,
      connCheck,
      opsFlags,
      reasons,
      breakdown: [],
      overrideNote: null
    };
  }

  const effectiveStandby = standby;
  const demand = effectiveStandby + party;
  const ratio = Number((totalOpen / Math.max(1, demand)).toFixed(2));
  const netMargin = totalOpen - demand;
  const seatsNeeded = isGatePosConfirmed
    ? (hasMultiPositions
      ? groupStandby.maxPos
      : (standbyPosition !== null ? standbyPosition + party - 1 : null))
    : null;
  const cushion = seatsNeeded !== null ? totalOpen - seatsNeeded : null;

  let score = 50;

  if (isGatePosConfirmed && hasMultiPositions) {
    const posListText = standbyPositions.map((p) => `#${p}`).join(', ');
    const groupCount = standbyPositions.length;

    if (totalOpen >= groupStandby.maxPos) {
      // Full Group Clears
      const buffer = totalOpen - groupStandby.maxPos;
      const bufferBonus = buffer > 0 ? Math.min(5, Math.ceil(buffer / 3)) : 0;
      score = 95 + bufferBonus;
      const msg = `Group Positions ${posListText} (+${buffer} seat buffer — all ${groupCount} clear)`;
      reasons.push(msg);
      pushFactor(msg, 95, {
        category: 'seats',
        isBase: true,
        tone: 'go',
        detail: `${totalOpen} open (J+W+Y) vs max group position #${groupStandby.maxPos}`
      });
      if (bufferBonus > 0) {
        pushFactor('Group Seat Buffer Bonus', bufferBonus, {
          category: 'seats',
          tone: 'go',
          detail: `+${buffer} open seat${buffer === 1 ? '' : 's'} above last group member (#${groupStandby.maxPos})`
        });
      }
    } else if (totalOpen >= groupStandby.minPos) {
      // Partial / Split Group (MARGINAL band 50-68%)
      const clearRatio = groupStandby.clearedCount / groupCount;
      score = Math.max(50, Math.min(68, Math.round(50 + clearRatio * 18)));
      const clearedStr = groupStandby.clearedPositions.map((p) => `#${p}`).join(', ');
      const missedStr = groupStandby.missedPositions.map((p) => `#${p}`).join(', ');
      const shortfall = groupStandby.shortfall;
      const msg = `Split Group Risk: ${groupStandby.clearedCount} of ${groupCount} clear (${clearedStr} in; ${missedStr} short by ${shortfall} seat${shortfall === 1 ? '' : 's'})`;
      reasons.push(msg);
      pushFactor(msg, score, {
        category: 'seats',
        isBase: true,
        tone: 'caution',
        detail: `${totalOpen} open (J+W+Y) — ${groupStandby.clearedCount} of ${groupCount} positions clear; need ${shortfall} more seat${shortfall === 1 ? '' : 's'} for #${groupStandby.maxPos}`
      });
    } else {
      // None Clear (NO-GO band)
      const minShort = groupStandby.minShortfall;
      score = Math.max(8, 36 - minShort * 6);
      const msg = `Group Positions ${posListText} (0 of ${groupCount} clear — #${groupStandby.minPos} short by ${minShort} seat${minShort === 1 ? '' : 's'})`;
      reasons.push(msg);
      pushFactor(msg, score, {
        category: 'seats',
        isBase: true,
        tone: 'nogo',
        detail: `${totalOpen} open (J+W+Y) vs first group position #${groupStandby.minPos}`
      });
    }
  } else if (isGatePosConfirmed && standbyPosition !== null) {
    // Checked-in actual standby list position calculation (single position)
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

    if (gatePosTentative) {
      const posLbl = formatStandbyPositionsLabel(standbyPositions);
      const leadLbl = horizon.hoursOut > 48 ? `T-${Math.max(2, horizon.daysOut)}d` : `T-${Math.round(horizon.hoursOut)}h`;
      pushFactor(`Tentative Pre-Check-In ${posLbl} (${leadLbl})`, 0, {
        category: 'horizon',
        tone: 'neutral',
        detail: 'Check-in opens at T-24h — early listing order is not locked; scored using open seats & booking-curve risk until T-24h'
      });
    }
  }

  if (leg.isLastFlightOut) {
    if (isGatePosConfirmed && standbyPosition !== null) {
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

  // Cross-carrier / split-terminal transfer risk on connecting legs
  if (prevLeg && !isReturn && connCheck.layoverMin !== null) {
    const prevCar = String(prevLeg.carrier || '').trim().toUpperCase();
    const curCar = String(leg.carrier || '').trim().toUpperCase();
    const sameAlaskaGroup = ALASKA_GROUP_CARRIERS.has(prevCar) && ALASKA_GROUP_CARRIERS.has(curCar);
    if (prevCar && curCar && prevCar !== curCar && !sameAlaskaGroup) {
      const hubCode = String(leg.origin || prevLeg.dest || '').trim().toUpperCase();
      const hubProf = getCommuterProfile(hubCode);
      const minXCarrier = connCheck.isIntl ? 180 : 120;
      if (connCheck.layoverMin < minXCarrier) {
        const pen = hubProf?.splitTerminal ? -7 : -5;
        score += pen;
        const msg = `Cross-carrier transfer (${prevCar}→${curCar}) at ${hubCode}${hubProf?.splitTerminal ? ' (split terminal)' : ''}`;
        reasons.push(msg);
        pushOpsFlag({ label: 'X-CARRIER', tone: 'caution', title: `${msg} — allow terminal transfer, TSA re-clear & ZED check-in cutoff` });
        pushFactor(msg, pen, {
          category: 'connection',
          tone: 'caution',
          detail: `${formatDuration(connCheck.layoverMin)} layover between different carriers (< ${formatDuration(minXCarrier)} recommended for baggage/terminal transfer & ZED T-45/T-60 check-in cutoff)`
        });
      }
    }
  }

  // Real-World Non-Rev Modifiers: Commuter Hubs, Business/Return Peak Waves, Holidays, Aircraft Gauge, Booking Curve & ZED Cabin Eligibility
  const hasGatePos = isGatePosConfirmed;
  const aircraftEval = evaluateAircraftGauge(leg.aircraft, leg.origin, leg.dest);
  const evalCtx = {
    priorityMeta,
    totalOpen,
    netMargin,
    ratio,
    hasGatePos,
    gateCushion: cushion,
    hoursOut: horizon.hoursOut
  };

  const holidayEval = evaluateHolidayPeakRisk(leg, evalCtx);
  const isHolidayPeak = Boolean(holidayEval);
  const commuterEval = evaluateCommuterPressure(leg, evalCtx);
  const schedEval = evaluateBusinessHourAndDayRisk(leg, { ...evalCtx, isHolidayPeak });

  // Cap combined negative soft demand-pressure modifiers (commuter + peak-hour + holiday) at -12 pts
  // so soft demand heuristics inform borderline calls without overriding massive open seat counts.
  let remainingSoftPenaltyCap = 12;
  const applySoftDemandFactor = (evObj, category) => {
    if (!evObj) return;
    if (evObj.flag) pushOpsFlag(evObj.flag);
    let applied = evObj.delta;
    if (applied < 0) {
      const mag = Math.min(Math.abs(applied), remainingSoftPenaltyCap);
      applied = -mag;
      remainingSoftPenaltyCap = Math.max(0, remainingSoftPenaltyCap - mag);
    }
    score += applied;
    if (applied < 0) reasons.push(evObj.label);
    pushFactor(evObj.label, applied, {
      category,
      tone: applied > 0 ? 'go' : applied <= -5 ? 'nogo' : applied < 0 ? 'caution' : 'neutral',
      detail: applied !== evObj.delta
        ? `${evObj.detail} (capped within -12 pt combined demand-pressure ceiling)`
        : evObj.detail
    });
  };

  applySoftDemandFactor(commuterEval, 'commuter');
  applySoftDemandFactor(schedEval, 'schedule');
  applySoftDemandFactor(holidayEval, 'seasonal');

  // Lead-Time Booking-Curve & Cabin Sellout Realism (> 24h before departure)
  const bookingCurve = evaluateBookingCurveRisk(leg, {
    horizon,
    totalOpen,
    openJ,
    openW,
    standby: effectiveStandby,
    party,
    aircraftGauge: aircraftEval.gauge,
    isHolidayPeak,
    holidayName: holidayEval?.holidayName || ''
  });
  if (bookingCurve.active && bookingCurve.totalDelta < 0) {
    score += bookingCurve.totalDelta;
    reasons.push(bookingCurve.label);
    if (bookingCurve.flag) {
      if (bookingCurve.severity === 'HIGH') {
        if (!opsFlags.some((f) => f.label === bookingCurve.flag.label)) opsFlags.unshift(bookingCurve.flag);
      } else {
        pushOpsFlag(bookingCurve.flag);
      }
    }
    pushFactor(bookingCurve.label, bookingCurve.totalDelta, {
      category: 'horizon',
      tone: bookingCurve.severity === 'HIGH' ? 'nogo' : 'caution',
      detail: bookingCurve.detail
    });
  }

  // Aircraft Gauge: Regional Jet W&B vs. Widebody no-show turnover
  if (aircraftEval.gauge === 'REGIONAL') {
    const rjPen = (hasGatePos && cushion !== null && cushion >= 6) ? -2 : aircraftEval.delta;
    score += rjPen;
    reasons.push(aircraftEval.label);
    if (aircraftEval.flag) pushOpsFlag(aircraftEval.flag);
    pushFactor(aircraftEval.label, rjPen, {
      category: 'aircraft',
      tone: rjPen <= -6 ? 'nogo' : 'caution',
      detail: aircraftEval.detail
    });
  } else if (aircraftEval.gauge === 'WIDEBODY' && totalOpen >= party && leg.status !== 'WEIGHT_RESTR') {
    score += aircraftEval.delta;
    if (aircraftEval.flag) pushOpsFlag(aircraftEval.flag);
    pushFactor(aircraftEval.label, aircraftEval.delta, {
      category: 'aircraft',
      tone: 'go',
      detail: aircraftEval.detail
    });
  }

  // ZED Cabin Eligibility (Economy-only J-seat cascade trap vs. J-ZED eligible) & Carrier Ops Warnings
  const cabinChecks = evaluateCabinZedEligibility(leg, {
    priorityMeta,
    openJ,
    openY,
    party,
    savedCarriers
  });
  for (const chk of cabinChecks) {
    score += chk.delta;
    if (chk.delta < 0) reasons.push(chk.label);
    if (chk.flag) pushOpsFlag(chk.flag);
    pushFactor(chk.label, chk.delta, {
      category: 'cabin',
      tone: chk.tone,
      detail: chk.detail
    });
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

  // Date-Aware & Role-Aware Airport, Weather & Active FAA NAS Impact
  const origCode = (leg.origin || '').toUpperCase();
  const destCode = (leg.dest || '').toUpperCase();
  const origState = airportStates[origCode] || {};
  const destState = airportStates[destCode] || {};
  const origRisk = origState.risk || getAirportProfile(origCode).defaultRisk;
  const destRisk = destState.risk || getAirportProfile(destCode).defaultRisk;

  const destRoleLabel = resolvedHasOnwardConnection
    ? 'Connecting Hub'
    : 'Final Dest — No Onward Leg';

  const buildDestRoleSubtext = (isSevere = false) => {
    if (resolvedHasOnwardConnection) {
      const tightSuffix = onwardLayoverMin !== null && onwardLayoverMin < 75
        ? ` (${formatDuration(onwardLayoverMin)} tight onward layover)`
        : '';
      return `Full hub weight protects onward connection${onwardDestCode ? ` to ${onwardDestCode}` : ''}${tightSuffix}`;
    }
    if (isSevere) {
      return 'Severe terminal disruption (cancellation / diversion / closure risk)';
    }
    return 'Attenuated weight: terminal arrival weather/delays rarely prevent boarding unless cancellations/closures occur';
  };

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
      const roleTxt = isOrig ? 'Origin' : destRoleLabel;
      const fcst = evaluateExtendedDateForecast(code, horizon.depDate, st);
      if (fcst.severe) {
        anySevereForecast = true;
        const isSevereFcst = fcst.risk === 'HIGH' && /TS|FZRA|HVY SN/i.test(fcst.shortTag || '');
        let pen;
        if (isOrig) {
          pen = fcst.risk === 'HIGH' ? -12 : -5;
        } else if (resolvedHasOnwardConnection) {
          pen = fcst.risk === 'HIGH' ? -10 : -5;
        } else {
          pen = fcst.risk === 'HIGH' ? (isSevereFcst ? -6 : -4) : -2;
        }
        score += pen;
        reasons.push(fcst.summary);
        const detailTxt = isOrig
          ? fcst.summary
          : `${fcst.summary} • ${buildDestRoleSubtext(isSevereFcst)}`;
        pushFactor(`${code} (${roleTxt}) Severe Forecast (${fcst.shortTag})`, pen, {
          category: 'weather',
          tone: (fcst.risk === 'HIGH' && (isOrig || resolvedHasOnwardConnection || isSevereFcst)) ? 'nogo' : 'caution',
          detail: detailTxt,
          windowTag: formatFlightWindowTag(isOrig)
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
    // Tactical Window (<= 36h out): apply role-aware live METAR/TAF weather & active commercial FAA NAS rules
    for (const [code, st, isOrig] of [[origCode, origState, true], [destCode, destState, false]]) {
      if (!code) continue;
      const roleTxt = isOrig ? 'Origin' : destRoleLabel;
      const winTag = formatFlightWindowTag(isOrig);
      const commercialFaa = getCommercialFaaEvents(st.faa);
      if (commercialFaa.length > 0) {
        const gs = commercialFaa.find((e) => e.type === 'GS' || (e.type === 'CLSD' && !e.gaOnly));
        const rwyClosure = commercialFaa.find((e) => e.type === 'RWY');
        if (gs) {
          activeGroundStop = true;
          const pen = isOrig ? -22 : (resolvedHasOnwardConnection ? -20 : -9);
          score += pen;
          reasons.push(`${code} FAA ${gs.detail}`);
          const detailTxt = isOrig
            ? gs.detail
            : `${gs.detail} • ${buildDestRoleSubtext(true)}`;
          pushFactor(`${code} (${roleTxt}) FAA Ground Stop / Closure`, pen, {
            category: 'faa',
            tone: 'nogo',
            detail: detailTxt,
            windowTag: winTag
          });
        } else {
          const isHighFaa = st.faa?.severity === 'HIGH';
          const isSevereDestRwy = !isOrig && resolvedIsFinalLeg && Boolean(rwyClosure);
          let pen;
          if (isOrig) {
            pen = isHighFaa ? -16 : -8;
          } else if (resolvedHasOnwardConnection) {
            pen = isHighFaa ? -14 : -7;
          } else {
            pen = isSevereDestRwy ? -9 : (isHighFaa ? -4 : -2);
          }
          score += pen;
          reasons.push(`${code} FAA ${st.faa.shortTag}`);
          const baseDetail = commercialFaa[0]?.detail || 'Active FAA NAS delay program';
          const detailTxt = isOrig
            ? baseDetail
            : `${baseDetail} • ${buildDestRoleSubtext(isSevereDestRwy)}`;
          pushFactor(`${code} (${roleTxt}) FAA ${st.faa.shortTag}`, pen, {
            category: 'faa',
            tone: (isSevereDestRwy || (isHighFaa && (isOrig || resolvedHasOnwardConnection))) ? 'nogo' : 'caution',
            detail: detailTxt,
            windowTag: winTag
          });
        }
      } else {
        // If cached st.faa only had GA/PPR closures and no manual override, rely on weather risk rather than stale GA-elevated risk
        const hadOnlyGaFaa = Array.isArray(st.faa?.events) && st.faa.events.length > 0 && commercialFaa.length === 0;
        const risk = (hadOnlyGaFaa && !st.manualRiskOverride)
          ? (st.wx?.risk || getAirportProfile(code).defaultRisk)
          : (isOrig ? origRisk : destRisk);
        const wxSummary = st.manualRiskOverride && st.manualRiskOverride !== st.wx?.risk
          ? `Manual ${st.manualRiskOverride} watch active${st.wx?.plainSummary ? ` (current station: ${st.wx.plainSummary})` : ''}`
          : (st.wx?.plainSummary || (st.manualRiskOverride ? `Manual ${st.manualRiskOverride} risk override active` : 'Elevated station disruption risk'));

        if (risk === 'HIGH') {
          let pen;
          let tone = 'nogo';
          let detailTxt = wxSummary;
          if (isOrig) {
            const severeDeice = isSevereOriginDeiceRisk(st);
            pen = severeDeice ? -22 : -16;
            if (severeDeice) {
              detailTxt = `${wxSummary} • Severe winter de-icing / cancellation risk`;
            }
          } else if (resolvedHasOnwardConnection) {
            pen = -14;
            detailTxt = `${wxSummary} • ${buildDestRoleSubtext(false)}`;
          } else {
            const severeTerm = isSevereTerminalDisruption(st);
            pen = severeTerm ? -9 : -4;
            tone = severeTerm ? 'nogo' : 'caution';
            detailTxt = `${wxSummary} • ${buildDestRoleSubtext(severeTerm)}`;
          }
          score += pen;
          reasons.push(`${code} HIGH disruption risk`);
          pushFactor(`${code} (${roleTxt}) HIGH WX / Ops Risk`, pen, {
            category: 'weather',
            tone,
            detail: detailTxt,
            windowTag: winTag
          });
        } else if (risk === 'MOD') {
          let pen;
          let detailTxt = wxSummary;
          if (isOrig) {
            pen = -8;
          } else if (resolvedHasOnwardConnection) {
            pen = -7;
            detailTxt = `${wxSummary} • ${buildDestRoleSubtext(false)}`;
          } else {
            pen = -2;
            detailTxt = `${wxSummary} • ${buildDestRoleSubtext(false)}`;
          }
          score += pen;
          reasons.push(`${code} MOD WX/ops watch`);
          pushFactor(`${code} (${roleTxt}) MOD WX / Ops Risk`, pen, {
            category: 'weather',
            tone: 'caution',
            detail: detailTxt,
            windowTag: winTag
          });
        }
      }
    }
  }

  score = Math.max(0, Math.min(100, Math.round(score)));

  // Far-out lead-time certainty cap: flights days/weeks out cannot claim 95% gate-side certainty
  // while revenue sales, non-rev surges, and weather forecasts remain unsettled.
  if (bookingCurve.active && bookingCurve.maxScoreCap < 100 && score > bookingCurve.maxScoreCap) {
    const capDelta = bookingCurve.maxScoreCap - score;
    score = bookingCurve.maxScoreCap;
    pushFactor(`Lead-Time Certainty Cap (${bookingCurve.tierLabel})`, capDelta, {
      category: 'horizon',
      tone: 'neutral',
      detail: `Flights at ${bookingCurve.tierLabel} are capped at ${bookingCurve.maxScoreCap}% until check-in (T-24h) & forecast windows settle`
    });
  }

  let verdict = 'GO';
  let overrideNote = null;
  if (score < 45 || activeGroundStop) {
    verdict = 'NO-GO';
    if (score >= 45 && activeGroundStop) {
      overrideNote = 'Active commercial FAA Ground Stop / full airfield closure overrides score to NO-GO.';
    }
  } else if (score < 72) {
    verdict = 'MARGINAL';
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
    standbyPositions,
    groupStandby,
    gatePosTentative,
    bookingCurve,
    seatsNeeded,
    cushion,
    priorityMeta,
    connCheck,
    opsFlags,
    activeGroundStop,
    reasons,
    breakdown,
    overrideNote,
    horizon
  };
}

export function evaluateTripBranches(trip, airportStates = {}, { savedCarriers = [], nowMs = Date.now() } = {}) {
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
    const scoredLegs = sortedLegs.map((leg, idx) => {
      const nextLeg = idx < sortedLegs.length - 1 ? sortedLegs[idx + 1] : null;
      const isNextReturn = Boolean(nextLeg && isReturnSegment(nextLeg, leg, tripType));
      const isFinalLeg = (idx === sortedLegs.length - 1) || isNextReturn;
      const hasOnwardConnection = !isFinalLeg;
      return {
        leg,
        eval: evaluateLeg(leg, {
          partySize: trip.partySize,
          airportStates,
          prevLeg: idx > 0 ? sortedLegs[idx - 1] : null,
          nextLeg,
          legIndex: idx,
          branchLegCount: sortedLegs.length,
          isFinalLeg,
          hasOnwardConnection,
          tripType,
          savedCarriers,
          nowMs
        })
      };
    });

    const allLegsDeparted = sortedLegs.length > 0 && sortedLegs.every((l) => l.status === 'DEPARTED');
    const evaluatedLegs = allLegsDeparted
      ? []
      : scoredLegs.filter((s) => !s.eval.departed && !s.eval.awaitingLoads && s.eval.score !== null);
    const bottleneckItem = evaluatedLegs.length
      ? [...evaluatedLegs].sort((a, b) => a.eval.score - b.eval.score)[0]
      : null;

    let branchScore = null;
    let verdict = allLegsDeparted ? 'DEPARTED' : 'AWAITING';
    let branchFormula = null;

    if (!allLegsDeparted && evaluatedLegs.length > 0) {
      const minScore = bottleneckItem.eval.score;
      const avgScore = Math.round(evaluatedLegs.reduce((acc, s) => acc + s.eval.score, 0) / evaluatedLegs.length);
      // Do not penalize separate-day round-trip outbound + return turnarounds or already-departed legs as connecting domino chains
      const nonReturnConnections = scoredLegs.filter(
        (s, idx) => idx > 0 && !s.eval.departed && !scoredLegs[idx - 1]?.eval?.departed && s.eval.connCheck.status !== 'RETURN'
      ).length;
      const chainPenalty = nonReturnConnections > 0 ? nonReturnConnections * 4 : 0;
      const weightedScore = Math.round(minScore * 0.82 + avgScore * 0.18);
      branchScore = Math.max(0, Math.min(100, Math.round(minScore * 0.82 + avgScore * 0.18 - chainPenalty)));

      const hasActiveCommercialGs = evaluatedLegs.some((s) => Boolean(s.eval.activeGroundStop));
      if (branchScore < 45 || hasActiveCommercialGs) {
        verdict = 'NO-GO';
      } else if (branchScore < 72) {
        verdict = 'MARGINAL';
      } else {
        verdict = 'GO';
      }

      branchFormula = {
        branchSlot: group.slot,
        branchName: name,
        branchScore,
        branchVerdict: verdict,
        legCount: evaluatedLegs.length,
        minScore,
        avgScore,
        weightedScore,
        chainPenalty,
        bottleneckFlight: bottleneckItem.leg.flight,
        bottleneckLegId: bottleneckItem.leg.id,
        legs: evaluatedLegs.map((s, idx) => ({
          legNum: idx + 1,
          id: s.leg.id,
          flight: s.leg.flight,
          origin: s.leg.origin,
          dest: s.leg.dest,
          score: s.eval.score,
          verdict: s.eval.verdict,
          isBottleneck: s.leg.id === bottleneckItem.leg.id
        }))
      };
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
      .filter((s) => !s.eval.departed && (s.eval.connCheck.status === 'WARN' || s.eval.connCheck.status === 'CRITICAL'))
      .map((s) => s.eval.connCheck.warning);

    const scoredMargins = evaluatedLegs.map((s) => s.eval.netMargin).filter((m) => m !== null);

    branches.push({
      name,
      planSlot: group.slot,
      isPrimary: trip.primaryBranch === name || group.slot === 'A',
      allDeparted: allLegsDeparted,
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

  const activeBranches = branches.filter((b) => !b.allDeparted);
  const scoredBranches = activeBranches.filter((b) => b.verdict !== 'AWAITING' && b.score !== null);
  const bestBranch = scoredBranches.length
    ? [...scoredBranches].sort((a, b) => b.score - a.score)[0]
    : null;

  const primaryBranchObj = branches.find((b) => b.planSlot === 'A') || branches[0] || null;
  const activeBackups = activeBranches.filter((b) => b.planSlot !== 'A');
  const strongestActiveBackup = activeBackups.length
    ? [...activeBackups].sort((a, b) => (b.score ?? -1) - (a.score ?? -1))[0]
    : null;
  const planADepartedWithActiveBackups = Boolean(primaryBranchObj?.allDeparted && activeBackups.length > 0);
  const focusBranchObj = planADepartedWithActiveBackups
    ? (bestBranch || strongestActiveBackup)
    : (primaryBranchObj?.allDeparted ? bestBranch : (primaryBranchObj || bestBranch));
  const activeBottleneck = focusBranchObj?.bottleneck || bestBranch?.bottleneck || null;

  const goCount = activeBranches.filter((b) => b.verdict === 'GO').length;
  const marginalCount = activeBranches.filter((b) => b.verdict === 'MARGINAL').length;
  const nogoCount = activeBranches.filter((b) => b.verdict === 'NO-GO').length;
  const awaitingCount = activeBranches.filter((b) => b.verdict === 'AWAITING').length;

  let overallVerdict = branches.length > 0 && activeBranches.length === 0 ? 'DEPARTED' : 'AWAITING';
  let overallScore = null;
  let summary = branches.length === 0
    ? 'Add at least one flight leg to evaluate GO / MARGINAL / NO-GO survivability.'
    : activeBranches.length === 0
      ? 'All staged flight legs have departed.'
      : planADepartedWithActiveBackups
        ? 'Plan A departed — enter loads on remaining backup plan(s) to evaluate boarding margin.'
        : 'Awaiting loads — type live Open (J/W/Y) and Stby counts directly into the Load Table to calculate GO / NO-GO.';

  if (bestBranch) {
    overallScore = bestBranch.score;
    overallVerdict = bestBranch.verdict;

    if (planADepartedWithActiveBackups) {
      summary = `Plan A departed — strongest remaining backup: Plan ${bestBranch.planSlot} (${bestBranch.path}, ${bestBranch.score}%).`;
    } else if (overallVerdict === 'GO') {
      summary = `Strongest path: Plan ${bestBranch.planSlot} (${bestBranch.path}, ${bestBranch.score}%). ${goCount} GO branch${goCount === 1 ? '' : 'es'} ready.`;
    } else if (overallVerdict === 'MARGINAL') {
      summary = `Marginal clearance — keep backup listing active. Top branch: Plan ${bestBranch.planSlot} (${bestBranch.path}, ${bestBranch.score}%).`;
    } else {
      summary = `High bump risk across scored branches. Activate Plan C/D ZED or co-terminal escape hatch.`;
    }
  }

  return {
    branches,
    activeBranches,
    bestBranch,
    primaryBranch: primaryBranchObj,
    strongestActiveBackup,
    planADepartedWithActiveBackups,
    bottleneck: activeBottleneck,
    bottleneckScore: activeBottleneck?.eval?.score ?? overallScore,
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
  if (verdict === 'AWAITING' || verdict === 'DEPARTED') return 'neutral';
  return 'nogo';
}
