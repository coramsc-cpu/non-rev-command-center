/**
 * Aviation Weather & Hub Disruption Risk Engine
 * Combines:
 * 1) AviationWeather.gov public METAR & TAF APIs (direct or via optional Cloudflare Worker proxy)
 * 2) Open-Meteo public no-API-key CORS-friendly weather API (visibility, gusts, precip, temp/dewpoint spread, hourly windows)
 * Produces plain-English "Hub Disruption Risk" (Low / Moderate / High) for airports and per-leg departure/arrival windows.
 */

import { getAirportProfile } from '../data/airports.js';
import { buildFeedUrl, getCommercialFaaEvents } from './faaNas.js';

const AWC_METAR_URL = 'https://aviationweather.gov/api/data/metar';
const AWC_TAF_URL = 'https://aviationweather.gov/api/data/taf';
const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast';

const RISK_RANK = { LOW: 0, MOD: 1, HIGH: 2 };

export function riskLabelPlain(level) {
  if (level === 'HIGH') return 'High';
  if (level === 'MOD') return 'Moderate';
  return 'Low';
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
    flags.push(`Low IFR ceiling/vis (${ceilingFt !== null ? `${ceilingFt} ft` : 'low'}, vis ${visSm !== null ? `${visSm} SM` : '<1 SM'})`);
  } else if (cat === 'IFR' || (ceilingFt !== null && ceilingFt < 1000) || (visSm !== null && visSm < 3)) {
    risk = maxRisk(risk, 'HIGH');
    highTags.push('IFR');
    flags.push(`IFR conditions (${ceilingFt !== null ? `ceil ${ceilingFt} ft` : ''}${visSm !== null ? ` vis ${visSm} SM` : ''})`.trim());
  } else if (cat === 'MVFR' || (ceilingFt !== null && ceilingFt < 3000) || (visSm !== null && visSm < 5)) {
    risk = maxRisk(risk, 'MOD');
    modTags.push('MVFR');
    flags.push(`Marginal VFR ceilings/vis (${ceilingFt !== null ? `${ceilingFt} ft` : `${visSm} SM`})`);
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
    flags.push(`Winter de-icing / freezing precip (${tempC !== null ? `${tempC}°C` : 'freezing'})`);
  } else if (coldWithMoisture) {
    risk = maxRisk(risk, 'MOD');
    modTags.push('ICING');
    flags.push(`Frost / de-icing queue watch (${tempC}°C, spread ${spreadC ?? '?'}°C)`);
  }

  // 5. Fog / Stratus Spread Risk
  if (spreadC !== null && spreadC <= 2 && !freezingWx) {
    risk = maxRisk(risk, 'MOD');
    modTags.push('FOG');
    flags.push(`Fog / marine stratus risk (temp/dewpoint spread ${spreadC}°C)`);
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
 * Evaluate a specific flight leg's Departure or Arrival window using airport live weather + Open-Meteo hourly forecast.
 */
export function evaluateWindowDisruption(airportCode, hhmm, airportState = {}) {
  const code = (airportCode || '').toUpperCase();
  const wx = airportState?.wx || null;
  const faa = airportState?.faa || null;

  if (!wx && !faa && !airportState?.risk) {
    return {
      risk: 'LOW',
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
    label: riskLabelPlain(effectiveRisk),
    shortTag: tag,
    summary: wx?.plainSummary || (commercialFaa[0]?.detail) || `${riskLabelPlain(effectiveRisk)} disruption risk`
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
  const url = `${OPEN_METEO_URL}?latitude=${lats}&longitude=${lons}&current=temperature_2m,dew_point_2m,precipitation,snowfall,weather_code,cloud_cover,wind_speed_10m,wind_gusts_10m,wind_direction_10m,visibility&hourly=temperature_2m,dew_point_2m,precipitation,snowfall,weather_code,wind_speed_10m,wind_gusts_10m,visibility&wind_speed_unit=kn&forecast_days=1&timezone=auto`;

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

      const hourly = [];
      if (entry.hourly?.time?.length) {
        entry.hourly.time.forEach((t, i) => {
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
        hourly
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
export async function fetchCombinedAviationWeather(iataCodes = [], { feedConfig = {}, faaByAirport = {} } = {}) {
  const unique = [...new Set(iataCodes.map((c) => (c || '').trim().toUpperCase()).filter(Boolean))];
  if (!unique.length) return { ok: true, results: {}, sources: [] };

  const [awc, om] = await Promise.all([
    fetchAwcMetarTaf(unique, feedConfig),
    fetchOpenMeteoBatch(unique)
  ]);

  const sources = [];
  if (awc.ok) sources.push('AviationWeather.gov');
  if (om.ok) sources.push('Open-Meteo');

  const results = {};
  const nowIso = new Date().toISOString();

  for (const code of unique) {
    const m = awc.metars[code] || null;
    const t = awc.tafs[code] || null;
    const o = om.results[code] || null;
    const faa = faaByAirport[code] || null;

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
