/**
 * Aviation Weather & Hub Disruption Risk Engine
 * Combines:
 * 1) AviationWeather.gov public METAR & TAF APIs (direct or via optional Cloudflare Worker proxy)
 * 2) Open-Meteo public no-API-key CORS-friendly weather API (visibility, gusts, precip, temp/dewpoint spread, hourly windows)
 * Produces plain-English "Hub Disruption Risk" (Low / Moderate / High) for airports and per-leg departure/arrival windows.
 */

import {
  AIRPORTS,
  INTL_IATA_TO_ICAO,
  getAirportProfile,
  registerDynamicAirport,
  resolveIcaoCandidates,
  resolveDisplayCodeFromIcao
} from '../data/airports.js';
import { buildFeedUrl, getCommercialFaaEvents, lookupFaaForAirport } from './faaNas.js';

const AWC_METAR_URL = 'https://aviationweather.gov/api/data/metar';
const AWC_TAF_URL = 'https://aviationweather.gov/api/data/taf';
const AWC_STATIONINFO_URL = 'https://aviationweather.gov/api/data/stationinfo';
const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast';

const RISK_RANK = { LOW: 0, MOD: 1, HIGH: 2 };

export function riskLabelPlain(level) {
  if (level === 'HIGH') return 'High';
  if (level === 'MOD') return 'Moderate';
  return 'Low';
}

export function celsiusToFahrenheit(c) {
  if (c === null || c === undefined || c === '' || Number.isNaN(Number(c))) return null;
  return Math.round((Number(c) * 9) / 5 + 32);
}

export function celsiusDeltaToFahrenheit(deltaC) {
  if (deltaC === null || deltaC === undefined || deltaC === '' || Number.isNaN(Number(deltaC))) return null;
  return Math.round(Number(deltaC) * 1.8);
}

export function cmToInches(cm) {
  if (cm === null || cm === undefined || cm === '' || Number.isNaN(Number(cm))) return null;
  return Number((Number(cm) / 2.54).toFixed(1));
}

export function mmToInches(mm) {
  if (mm === null || mm === undefined || mm === '' || Number.isNaN(Number(mm))) return null;
  return Number((Number(mm) / 25.4).toFixed(2));
}

function maxRisk(a, b) {
  return (RISK_RANK[b] || 0) > (RISK_RANK[a] || 0) ? b : a;
}

/**
 * Parse lowest ceiling (BKN / OVC / VV) in feet AGL from AviationWeather.gov clouds array or raw METAR.
 */
export function extractCeilingFt(metarItem) {
  if (Array.isArray(metarItem?.clouds)) {
    let lowest = null;
    for (const layer of metarItem.clouds) {
      const cov = String(layer.cover || layer.sky_cover || '').toUpperCase();
      const base = Number(layer.base ?? layer.cloud_base_ft_agl);
      if (['BKN', 'OVC', 'VV', 'OVX'].includes(cov) && !Number.isNaN(base)) {
        if (lowest === null || base < lowest) lowest = base;
      }
    }
    if (lowest !== null) return lowest;
  }

  const raw = String(metarItem?.rawOb || metarItem?.raw_text || '');
  const matches = [...raw.matchAll(/\b(BKN|OVC|VV)(\d{3})\b/g)];
  if (matches.length) {
    return Math.min(...matches.map((m) => parseInt(m[2], 10) * 100));
  }
  return null;
}

function parseVisMiles(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number(val.toFixed(1));
  const s = String(val).replace('+', '').trim();
  const n = parseFloat(s);
  return Number.isNaN(n) ? null : Number(n.toFixed(1));
}

function describeWmoCode(code) {
  const c = Number(code);
  if (Number.isNaN(c)) return '';
  if (c === 0) return 'Clear';
  if (c <= 3) return 'Partly Cloudy / Overcast';
  if (c === 45 || c === 48) return 'Fog / Freezing Fog';
  if (c >= 51 && c <= 57) return c >= 56 ? 'Freezing Drizzle' : 'Drizzle';
  if (c >= 61 && c <= 67) return c >= 66 ? 'Freezing Rain' : 'Rain';
  if (c >= 71 && c <= 77) return 'Snow';
  if (c >= 80 && c <= 82) return 'Rain Showers';
  if (c >= 85 && c <= 86) return 'Snow Showers';
  if (c >= 95) return 'Thunderstorms';
  return 'Mixed WX';
}

/**
 * Evaluate plain-English Hub Disruption Risk from combined METAR/TAF, Open-Meteo metrics, and FAA NAS data.
 */
export function assessDisruptionRisk({
  fltCat = '',
  ceilingFt = null,
  visSm = null,
  windKt = null,
  gustKt = null,
  tempC = null,
  dewpointC = null,
  precipMm = null,
  snowCm = null,
  wxString = '',
  wmoCode = null,
  faa = null
} = {}) {
  let risk = 'LOW';
  const flags = [];
  const highTags = [];
  const modTags = [];

  const cat = String(fltCat || '').toUpperCase();
  const wx = String(wxString || '').toUpperCase();
  const spreadC = tempC !== null && dewpointC !== null && !Number.isNaN(Number(tempC)) && !Number.isNaN(Number(dewpointC))
    ? Number((Number(tempC) - Number(dewpointC)).toFixed(1))
    : null;

  const tempF = celsiusToFahrenheit(tempC);
  const dewpointF = celsiusToFahrenheit(dewpointC);
  const spreadF = tempF !== null && dewpointF !== null
    ? tempF - dewpointF
    : celsiusDeltaToFahrenheit(spreadC);

  // 1. FAA NAS Ground Stops / GDPs / Closures / Delays (commercial airline impacting only)
  const commercialFaa = getCommercialFaaEvents(faa);
  if (commercialFaa.length > 0) {
    const faaSev = commercialFaa.some((e) => e.severity === 'HIGH') ? 'HIGH' : 'MOD';
    risk = maxRisk(risk, faaSev);
    if (faaSev === 'HIGH') highTags.push(faa.shortTag || 'FAA');
    else modTags.push(faa.shortTag || 'FAA');
    for (const ev of commercialFaa) {
      flags.push(`FAA ${ev.detail}`);
    }
  }

  // 2. Ceiling & Visibility (LIFR / IFR / MVFR)
  if (cat === 'LIFR' || (ceilingFt !== null && ceilingFt < 500) || (visSm !== null && visSm < 1)) {
    risk = maxRisk(risk, 'HIGH');
    highTags.push('LIFR');
    flags.push(`Low IFR ceiling/vis (${ceilingFt !== null ? `${ceilingFt} ft` : 'low'}, vis ${visSm !== null ? `${visSm} mi` : '<1 mi'})`);
  } else if (cat === 'IFR' || (ceilingFt !== null && ceilingFt < 1000) || (visSm !== null && visSm < 3)) {
    risk = maxRisk(risk, 'HIGH');
    highTags.push('IFR');
    flags.push(`IFR conditions (${ceilingFt !== null ? `ceil ${ceilingFt} ft` : ''}${visSm !== null ? `${ceilingFt !== null ? ', ' : ''}vis ${visSm} mi` : ''})`.trim());
  } else if (cat === 'MVFR' || (ceilingFt !== null && ceilingFt < 3000) || (visSm !== null && visSm < 5)) {
    risk = maxRisk(risk, 'MOD');
    modTags.push('MVFR');
    flags.push(`Marginal VFR ceilings/vis (${ceilingFt !== null ? `${ceilingFt} ft` : `${visSm} mi`})`);
  }

  // 3. Wind Gusts / Crosswind Risk
  const maxWind = Math.max(Number(windKt) || 0, Number(gustKt) || 0);
  if ((gustKt !== null && gustKt >= 30) || (windKt !== null && windKt >= 24)) {
    risk = maxRisk(risk, 'HIGH');
    highTags.push(`GUST ${Math.round(maxWind)}kt`);
    flags.push(`High crosswind / gust risk (${Math.round(maxWind)} kt)`);
  } else if ((gustKt !== null && gustKt >= 22) || (windKt !== null && windKt >= 16)) {
    risk = maxRisk(risk, 'MOD');
    modTags.push(`WIND ${Math.round(maxWind)}kt`);
    flags.push(`Gusty surface winds (${Math.round(maxWind)} kt)`);
  }

  // 4. Winter De-Icing / Freezing Precipitation Risk
  const freezingWx = /FZ|SN|PL|SG|GR|IC/.test(wx) || [56, 57, 66, 67, 71, 73, 75, 77, 85, 86].includes(Number(wmoCode));
  const hasPrecip = (precipMm !== null && precipMm > 0.2) || (snowCm !== null && snowCm > 0) || /RA|DZ|SN|SH/.test(wx);
  const coldWithMoisture = tempC !== null && tempC <= 2 && (hasPrecip || (spreadC !== null && spreadC <= 2));

  if (freezingWx || (tempC !== null && tempC <= 0 && hasPrecip)) {
    risk = maxRisk(risk, 'HIGH');
    highTags.push('DE-ICE');
    flags.push(`Winter de-icing / freezing precip (${tempF !== null ? `${tempF}°F` : 'freezing'})`);
  } else if (coldWithMoisture) {
    risk = maxRisk(risk, 'MOD');
    modTags.push('ICING');
    flags.push(`Frost / de-icing queue watch (${tempF !== null ? `${tempF}°F` : 'near freezing'}, spread ${spreadF !== null ? `${spreadF}°F` : '?'})`);
  }

  // 5. Fog / Stratus Spread Risk
  if (spreadC !== null && spreadC <= 2 && !freezingWx) {
    risk = maxRisk(risk, 'MOD');
    modTags.push('FOG');
    flags.push(`Fog / marine stratus risk (temp/dewpoint spread ${spreadF !== null ? `${spreadF}°F` : '?'})`);
  }

  // 6. Convective / Thunderstorms
  if (/TS/.test(wx) || (wmoCode !== null && Number(wmoCode) >= 95)) {
    risk = maxRisk(risk, 'HIGH');
    highTags.push('TS');
    flags.push('Thunderstorms / convective ground stop risk');
  }

  const shortTags = [...highTags, ...modTags];
  const plainSummary = flags.length
    ? `${riskLabelPlain(risk)} — ${flags.slice(0, 2).join('; ')}`
    : 'Low — VFR / favorable ops, no active weather or FAA disruptions';

  return {
    risk,
    label: riskLabelPlain(risk),
    shortTag: shortTags[0] || (risk === 'LOW' ? 'OK' : risk),
    flags,
    plainSummary,
    spreadC
  };
}

/**
 * Compute departure horizon in hours/days relative to now.
 * - tactical:  <= 36 hours out (or missing date) -> live METAR/TAF + live FAA NAS
 * - extended:  > 36 hours and <= 14 days out     -> Open-Meteo daily forecast for leg.depDate only
 * - strategic: > 14 days out                     -> deferred (0 pts)
 */
export function computeWeatherHorizon(depDate, depTime = '', nowMs = Date.now()) {
  const cleanDate = typeof depDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(depDate.trim())
    ? depDate.trim()
    : '';
  if (!cleanDate) {
    return { window: 'tactical', hoursOut: 0, daysOut: 0, depDate: '' };
  }

  const timeStr = typeof depTime === 'string' && /^\d{2}:\d{2}/.test(depTime.trim())
    ? depTime.trim().slice(0, 5)
    : '12:00';
  const [y, m, d] = cleanDate.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  const depLocalMs = new Date(y, m - 1, d, Number.isNaN(hh) ? 12 : hh, Number.isNaN(mm) ? 0 : mm, 0, 0).getTime();
  if (Number.isNaN(depLocalMs)) {
    return { window: 'tactical', hoursOut: 0, daysOut: 0, depDate: cleanDate };
  }

  const hoursOut = (depLocalMs - nowMs) / 3600000;
  const daysOut = Math.max(0, Math.round(hoursOut / 24));

  if (hoursOut > 14 * 24) {
    return { window: 'strategic', hoursOut, daysOut, depDate: cleanDate };
  }
  if (hoursOut > 36) {
    return { window: 'extended', hoursOut, daysOut: Math.max(2, daysOut), depDate: cleanDate };
  }
  return { window: 'tactical', hoursOut, daysOut, depDate: cleanDate };
}

/**
 * Evaluate Open-Meteo's daily forecast for a specific future date (> 36h and <= 14d out).
 * Only flags severe forecast weather (wind gusts >= 35 kt, heavy snow, freezing rain, or thunderstorms).
 */
export function evaluateExtendedDateForecast(airportCode, depDate, airportState = {}) {
  const code = (airportCode || '').toUpperCase();
  const day = depDate ? airportState?.wx?.daily?.[depDate] : null;
  if (!day) {
    return {
      risk: 'LOW',
      severe: false,
      shortTag: 'Forecast OK',
      summary: `No severe weather forecast for ${depDate || 'date'}`
    };
  }

  const wmo = day.wmoCode ?? null;
  const gustKt = day.gustMaxKt !== null && day.gustMaxKt !== undefined ? Number(day.gustMaxKt) : null;
  const snowCm = day.snowCm !== null && day.snowCm !== undefined ? Number(day.snowCm) : 0;

  if ([95, 96, 99].includes(wmo)) {
    return {
      risk: 'HIGH',
      severe: true,
      shortTag: 'FCST TSRA',
      summary: `${code} thunderstorm forecast for ${depDate} (${describeWmoCode(wmo)})`
    };
  }
  if ([66, 67].includes(wmo)) {
    return {
      risk: 'HIGH',
      severe: true,
      shortTag: 'FCST FZRA',
      summary: `${code} freezing rain forecast for ${depDate}`
    };
  }
  if (snowCm >= 5 || [75, 86].includes(wmo)) {
    const snowIn = cmToInches(snowCm);
    return {
      risk: 'HIGH',
      severe: true,
      shortTag: 'FCST HVY SN',
      summary: `${code} heavy snow forecast for ${depDate}${snowIn > 0 ? ` (${snowIn.toFixed(1)} in)` : ''}`
    };
  }
  if (gustKt !== null && gustKt >= 42) {
    return {
      risk: 'HIGH',
      severe: true,
      shortTag: `FCST G${Math.round(gustKt)}KT`,
      summary: `${code} severe wind gusts forecast (${Math.round(gustKt)} kt) on ${depDate}`
    };
  }
  if (gustKt !== null && gustKt >= 35) {
    return {
      risk: 'MOD',
      severe: true,
      shortTag: `FCST G${Math.round(gustKt)}KT`,
      summary: `${code} strong wind gusts forecast (${Math.round(gustKt)} kt) on ${depDate}`
    };
  }
  if (snowCm >= 2 || [73, 85].includes(wmo)) {
    const snowIn = cmToInches(snowCm);
    return {
      risk: 'MOD',
      severe: true,
      shortTag: 'FCST SNOW',
      summary: `${code} snow forecast for ${depDate}${snowIn > 0 ? ` (${snowIn.toFixed(1)} in)` : ''}`
    };
  }

  return {
    risk: 'LOW',
    severe: false,
    shortTag: 'Forecast OK',
    summary: `No severe weather forecast for ${depDate}`
  };
}

/**
 * Evaluate a specific flight leg's Departure or Arrival window using date-aware horizon rules:
 * - > 14d: Deferred (>14d)
 * - > 36h & <= 14d: Open-Meteo daily forecast for depDate only
 * - <= 36h: Live METAR/TAF + Open-Meteo hourly + commercial FAA NAS
 */
export function evaluateWindowDisruption(airportCode, hhmm, airportState = {}, { depDate = '', nowMs = Date.now() } = {}) {
  const code = (airportCode || '').toUpperCase();
  const horizon = computeWeatherHorizon(depDate, hhmm, nowMs);

  if (horizon.window === 'strategic') {
    return {
      risk: 'LOW',
      horizon: 'strategic',
      label: 'Deferred',
      shortTag: 'Deferred (>14d)',
      summary: 'Future Date (>14d) — Live WX & FAA ops deferred until T-36h'
    };
  }

  if (horizon.window === 'extended') {
    const fcst = evaluateExtendedDateForecast(code, horizon.depDate, airportState);
    return {
      risk: fcst.risk,
      horizon: 'extended',
      label: fcst.severe ? riskLabelPlain(fcst.risk) : 'Forecast OK',
      shortTag: fcst.shortTag,
      summary: fcst.severe
        ? fcst.summary
        : `Forecast Window (T-${horizon.daysOut}d) — No severe weather forecast for ${horizon.depDate}`
    };
  }

  const wx = airportState?.wx || null;
  const faa = airportState?.faa || null;

  if (!wx && !faa && !airportState?.risk) {
    return {
      risk: 'LOW',
      horizon: 'tactical',
      label: 'Low',
      shortTag: 'OK',
      summary: `${code}: No active alerts`
    };
  }

  // Match Open-Meteo hourly forecast slot if available for dep/arr local hour
  let hourMetrics = null;
  if (wx?.hourly?.length && hhmm) {
    const targetHour = parseInt(String(hhmm).split(':')[0], 10);
    if (!Number.isNaN(targetHour)) {
      hourMetrics = wx.hourly.find((h) => h.hour === targetHour) || null;
    }
  }

  if (hourMetrics) {
    const assessment = assessDisruptionRisk({
      fltCat: wx.fltCat,
      ceilingFt: wx.ceilingFt,
      visSm: hourMetrics.visSm ?? wx.visSm,
      windKt: hourMetrics.windKt ?? wx.windKt,
      gustKt: hourMetrics.gustKt ?? wx.gustKt,
      tempC: hourMetrics.tempC ?? wx.tempC,
      dewpointC: hourMetrics.dewpointC ?? wx.dewpointC,
      precipMm: hourMetrics.precipMm ?? wx.precipMm,
      snowCm: hourMetrics.snowCm ?? wx.snowCm,
      wxString: wx.wxString,
      wmoCode: hourMetrics.wmoCode ?? wx.wmoCode,
      faa
    });
    return {
      risk: airportState.manualRiskOverride || assessment.risk,
      horizon: 'tactical',
      label: riskLabelPlain(airportState.manualRiskOverride || assessment.risk),
      shortTag: assessment.shortTag,
      summary: assessment.flags[0] || 'Favorable ops'
    };
  }

  const commercialFaa = getCommercialFaaEvents(faa);
  const effectiveRisk = (Array.isArray(faa?.events) && faa.events.length > 0 && commercialFaa.length === 0 && !airportState.manualRiskOverride)
    ? (wx?.risk || 'LOW')
    : (airportState.risk || 'LOW');
  const tag = (commercialFaa.length > 0 ? faa?.shortTag : '') || wx?.shortTag || wx?.fltCat || (effectiveRisk === 'LOW' ? 'OK' : effectiveRisk);
  return {
    risk: effectiveRisk,
    horizon: 'tactical',
    label: riskLabelPlain(effectiveRisk),
    shortTag: tag,
    summary: wx?.plainSummary || (commercialFaa[0]?.detail) || `${riskLabelPlain(effectiveRisk)} disruption risk`
  };
}

/**
 * Resolve any 3-letter IATA or 4-letter ICAO airport code to live station metadata
 * (name, icao, lat, lon) using local profiles + AviationWeather.gov stationinfo via proxy.
 */
export async function resolveAirportStation(rawCode, feedConfig = {}) {
  const cleaned = String(rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z]{3,4}$/.test(cleaned)) {
    return {
      ok: false,
      error: 'Enter a valid 3-letter IATA or 4-letter ICAO airport code (e.g. SFO, DEN, HND, EGLL).'
    };
  }

  // 1. Direct match in built-in airport profiles (IATA or ICAO)
  if (AIRPORTS[cleaned]) {
    return { ok: true, code: cleaned, stationMeta: AIRPORTS[cleaned], viaApi: false };
  }
  const byBuiltInIcao = Object.values(AIRPORTS).find((a) => a.icao === cleaned);
  if (byBuiltInIcao) {
    return { ok: true, code: byBuiltInIcao.code, stationMeta: byBuiltInIcao, viaApi: false };
  }

  const candidates = resolveIcaoCandidates(cleaned);
  if (!candidates.length) {
    return { ok: false, error: `Invalid airport code "${cleaned}".` };
  }

  // 2. Query AviationWeather.gov stationinfo endpoint (proxy first, direct fallback)
  const idsParam = encodeURIComponent(candidates.join(','));
  const targetUrl = `${AWC_STATIONINFO_URL}?ids=${idsParam}&format=json`;
  const proxyCfg = {
    useProxy: true,
    proxyUrl: feedConfig?.proxyUrl || '/api/proxy?url='
  };
  const urls = [buildFeedUrl(targetUrl, proxyCfg)];
  if (!feedConfig?.useProxy) urls.push(targetUrl);

  let apiResponded = false;

  for (const url of urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
      clearTimeout(timer);
      if (res.status === 204) {
        apiResponded = true;
        continue;
      }
      if (!res.ok) continue;
      apiResponded = true;
      const list = await res.json();
      if (Array.isArray(list) && list.length > 0) {
        // Prefer candidate order (e.g. Kxxx over Pxxx/Cxxx for US codes)
        const rank = new Map(candidates.map((c, idx) => [c, idx]));
        const sorted = [...list]
          .filter((s) => s && (s.icaoId || s.id))
          .sort((a, b) => {
            const ra = rank.get(String(a.icaoId || a.id || '').toUpperCase()) ?? 99;
            const rb = rank.get(String(b.icaoId || b.id || '').toUpperCase()) ?? 99;
            return ra - rb;
          });
        const best = sorted[0];
        if (best) {
          const icao = String(best.icaoId || best.id || candidates[0]).trim().toUpperCase();
          const iataRaw = String(best.iataId || '').trim().toUpperCase();
          const code = cleaned.length === 3
            ? cleaned
            : (iataRaw.length === 3 ? iataRaw : resolveDisplayCodeFromIcao(icao));
          const cityParts = [best.state, best.country].filter(Boolean).join(', ');
          const meta = registerDynamicAirport({
            code,
            icao,
            name: String(best.site || `${code} Airport`).trim(),
            city: cityParts || 'Station',
            lat: best.lat !== undefined && best.lat !== null ? Number(best.lat) : null,
            lon: best.lon !== undefined && best.lon !== null ? Number(best.lon) : null,
            role: 'CUSTOM STATION'
          });
          return { ok: true, code, stationMeta: meta, viaApi: true };
        }
      }
    } catch {
      clearTimeout(timer);
    }
  }

  // If AviationWeather responded cleanly with zero stations, reject unknown code
  if (apiResponded) {
    return {
      ok: false,
      error: `Airport "${cleaned}" not found on AviationWeather.gov — check IATA/ICAO code.`
    };
  }

  // Offline / proxy unreachable fallback: accept known international mappings or 4-letter ICAO codes
  if (INTL_IATA_TO_ICAO[cleaned] || cleaned.length === 4) {
    const icao = INTL_IATA_TO_ICAO[cleaned] || cleaned;
    const code = cleaned.length === 3 ? cleaned : resolveDisplayCodeFromIcao(icao);
    const meta = registerDynamicAirport({ code, icao, name: `${code} Airport` });
    return { ok: true, code, stationMeta: meta, viaApi: false };
  }

  return {
    ok: false,
    error: `Unable to verify station "${cleaned}" while offline — check connection or enter 4-letter ICAO.`
  };
}

/**
 * Fetch AviationWeather.gov METAR + TAF (direct or via proxy).
 */
async function fetchAwcMetarTaf(iataCodes, feedConfig = {}) {
  const icaoToIata = new Map();
  const icaoList = [];

  for (const code of iataCodes) {
    const prof = getAirportProfile(code);
    if (prof.icao) {
      icaoToIata.set(prof.icao.toUpperCase(), code);
      icaoList.push(prof.icao.toUpperCase());
    }
  }
  if (!icaoList.length) return { ok: false, metars: {}, tafs: {} };

  const idsParam = encodeURIComponent(icaoList.join(','));
  const metarUrl = buildFeedUrl(`${AWC_METAR_URL}?ids=${idsParam}&format=json`, feedConfig);
  const tafUrl = buildFeedUrl(`${AWC_TAF_URL}?ids=${idsParam}&format=json`, feedConfig);

  const metars = {};
  const tafs = {};

  async function fetchJsonWithTimeout(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
      clearTimeout(timer);
      if (!res.ok) return null;
      return await res.json();
    } catch {
      clearTimeout(timer);
      return null;
    }
  }

  const [metarData, tafData] = await Promise.all([
    fetchJsonWithTimeout(metarUrl),
    fetchJsonWithTimeout(tafUrl)
  ]);

  if (Array.isArray(metarData)) {
    for (const item of metarData) {
      const icao = (item.icaoId || '').toUpperCase();
      const iata = icaoToIata.get(icao);
      if (!iata) continue;
      metars[iata] = {
        rawOb: item.rawOb || item.raw_text || '',
        fltCat: (item.fltCat || item.flight_category || '').toUpperCase(),
        ceilingFt: extractCeilingFt(item),
        visSm: parseVisMiles(item.visib),
        windDir: item.wdir ?? null,
        windKt: item.wspd !== undefined && item.wspd !== null ? Number(item.wspd) : null,
        gustKt: item.wgst !== undefined && item.wgst !== null ? Number(item.wgst) : null,
        tempC: item.temp !== undefined && item.temp !== null ? Number(item.temp) : null,
        dewpointC: item.dewp !== undefined && item.dewp !== null ? Number(item.dewp) : null,
        wxString: item.wxString || ''
      };
    }
  }

  if (Array.isArray(tafData)) {
    for (const item of tafData) {
      const icao = (item.icaoId || '').toUpperCase();
      const iata = icaoToIata.get(icao);
      if (!iata) continue;
      tafs[iata] = {
        rawTaf: item.rawTAF || item.rawTaf || item.raw_text || ''
      };
    }
  }

  return {
    ok: Object.keys(metars).length > 0 || Object.keys(tafs).length > 0,
    metars,
    tafs
  };
}

/**
 * Fetch Open-Meteo current + 24h hourly weather (direct browser CORS, no API key required).
 */
async function fetchOpenMeteoBatch(iataCodes) {
  const withCoords = iataCodes
    .map((code) => ({ code, prof: getAirportProfile(code) }))
    .filter((x) => typeof x.prof.lat === 'number' && typeof x.prof.lon === 'number');

  if (!withCoords.length) return { ok: false, results: {} };

  const lats = withCoords.map((x) => x.prof.lat).join(',');
  const lons = withCoords.map((x) => x.prof.lon).join(',');
  const url = `${OPEN_METEO_URL}?latitude=${lats}&longitude=${lons}&current=temperature_2m,dew_point_2m,precipitation,snowfall,weather_code,cloud_cover,wind_speed_10m,wind_gusts_10m,wind_direction_10m,visibility&hourly=temperature_2m,dew_point_2m,precipitation,snowfall,weather_code,wind_speed_10m,wind_gusts_10m,visibility&daily=weather_code,wind_gusts_10m_max,snowfall_sum,precipitation_sum&wind_speed_unit=kn&forecast_days=16&forecast_hours=24&timezone=auto`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, results: {} };
    const data = await res.json();
    const list = Array.isArray(data) ? data : [data];
    const results = {};

    list.forEach((entry, idx) => {
      const code = withCoords[idx]?.code;
      if (!code || !entry?.current) return;
      const cur = entry.current;
      const visSm = cur.visibility !== undefined && cur.visibility !== null
        ? Number((cur.visibility / 1609.34).toFixed(1))
        : null;

      // Keep only the first 24 hours for tactical departure/arrival window evaluation
      const hourly = [];
      if (entry.hourly?.time?.length) {
        const limit = Math.min(24, entry.hourly.time.length);
        for (let i = 0; i < limit; i += 1) {
          const t = entry.hourly.time[i];
          const hour = parseInt(String(t).slice(11, 13), 10);
          const hVis = entry.hourly.visibility?.[i];
          hourly.push({
            hour,
            tempC: entry.hourly.temperature_2m?.[i] ?? null,
            dewpointC: entry.hourly.dew_point_2m?.[i] ?? null,
            precipMm: entry.hourly.precipitation?.[i] ?? 0,
            snowCm: entry.hourly.snowfall?.[i] ?? 0,
            wmoCode: entry.hourly.weather_code?.[i] ?? null,
            windKt: entry.hourly.wind_speed_10m?.[i] ?? null,
            gustKt: entry.hourly.wind_gusts_10m?.[i] ?? null,
            visSm: hVis !== undefined && hVis !== null ? Number((hVis / 1609.34).toFixed(1)) : null
          });
        }
      }

      // Compact 16-day daily forecast map keyed by YYYY-MM-DD for extended (>36h to 14d) trips
      const daily = {};
      if (entry.daily?.time?.length) {
        entry.daily.time.forEach((dateStr, i) => {
          const cleanD = String(dateStr || '').slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanD)) return;
          daily[cleanD] = {
            wmoCode: entry.daily.weather_code?.[i] ?? null,
            gustMaxKt: entry.daily.wind_gusts_10m_max?.[i] ?? null,
            snowCm: entry.daily.snowfall_sum?.[i] ?? 0,
            precipMm: entry.daily.precipitation_sum?.[i] ?? 0
          };
        });
      }

      results[code] = {
        tempC: cur.temperature_2m ?? null,
        dewpointC: cur.dew_point_2m ?? null,
        precipMm: cur.precipitation ?? 0,
        snowCm: cur.snowfall ?? 0,
        wmoCode: cur.weather_code ?? null,
        wmoDesc: describeWmoCode(cur.weather_code),
        cloudCover: cur.cloud_cover ?? null,
        windKt: cur.wind_speed_10m ?? null,
        gustKt: cur.wind_gusts_10m ?? null,
        windDir: cur.wind_direction_10m ?? null,
        visSm,
        hourly,
        daily
      };
    });

    return { ok: Object.keys(results).length > 0, results };
  } catch {
    clearTimeout(timer);
    return { ok: false, results: {} };
  }
}

/**
 * Combined live weather fetcher: pulls AviationWeather.gov METAR/TAF + Open-Meteo in parallel,
 * merges them with any FAA NAS alerts, and produces full Hub Disruption Risk assessments.
 */
export async function fetchCombinedAviationWeather(iataCodes = [], { feedConfig = {}, faaByAirport = {}, faaPromise = null } = {}) {
  const unique = [...new Set(iataCodes.map((c) => (c || '').trim().toUpperCase()).filter(Boolean))];
  if (!unique.length) return { ok: true, results: {}, sources: [] };

  const [awc, om, resolvedFaa] = await Promise.all([
    fetchAwcMetarTaf(unique, feedConfig),
    fetchOpenMeteoBatch(unique),
    faaPromise ? Promise.resolve(faaPromise).catch(() => null) : Promise.resolve(null)
  ]);

  const effectiveFaaByAirport = resolvedFaa?.byAirport || faaByAirport || {};

  const sources = [];
  if (awc.ok) sources.push('AviationWeather.gov');
  if (om.ok) sources.push('Open-Meteo');

  const results = {};
  const nowIso = new Date().toISOString();

  for (const code of unique) {
    const prof = getAirportProfile(code);
    const m = awc.metars[code] || null;
    const t = awc.tafs[code] || null;
    const o = om.results[code] || null;
    const faa = lookupFaaForAirport(effectiveFaaByAirport, code, prof?.icao) || null;

    if (!m && !t && !o && !faa) continue;

    const merged = {
      rawOb: m?.rawOb || '',
      rawTaf: t?.rawTaf || '',
      fltCat: m?.fltCat || (o?.visSm !== null && o?.visSm < 1 ? 'LIFR' : o?.visSm !== null && o?.visSm < 3 ? 'IFR' : o?.visSm !== null && o?.visSm < 5 ? 'MVFR' : 'VFR'),
      ceilingFt: m?.ceilingFt ?? null,
      visSm: m?.visSm ?? o?.visSm ?? null,
      windDir: m?.windDir ?? o?.windDir ?? null,
      windKt: m?.windKt ?? o?.windKt ?? null,
      gustKt: m?.gustKt ?? o?.gustKt ?? null,
      tempC: m?.tempC ?? o?.tempC ?? null,
      dewpointC: m?.dewpointC ?? o?.dewpointC ?? null,
      precipMm: o?.precipMm ?? null,
      snowCm: o?.snowCm ?? null,
      wxString: m?.wxString || '',
      wmoCode: o?.wmoCode ?? null,
      wmoDesc: o?.wmoDesc || '',
      hourly: o?.hourly || [],
      daily: o?.daily || {},
      fetchedAt: nowIso,
      sources: [
        ...(m ? ['METAR'] : []),
        ...(t ? ['TAF'] : []),
        ...(o ? ['Open-Meteo'] : [])
      ]
    };

    const assessment = assessDisruptionRisk({ ...merged, faa });

    results[code] = {
      ...merged,
      risk: assessment.risk,
      riskLabel: assessment.label,
      shortTag: assessment.shortTag,
      spreadC: assessment.spreadC,
      flags: assessment.flags,
      plainSummary: assessment.plainSummary
    };
  }

  return {
    ok: sources.length > 0,
    sources,
    results,
    error: sources.length === 0 ? 'Weather feeds unavailable (offline or blocked). Manual WX toggles remain active.' : null
  };
}
