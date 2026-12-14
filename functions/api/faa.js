/**
 * Cloudflare Pages Function: Same-Origin Live FAA NAS Status API
 * Endpoint:
 *   - GET /api/faa              → Live nationwide FAA NAS Ground Stops, GDPs, Delays & Closures (keyed by IATA)
 *   - GET /api/faa?airport=SFO  → Single-airport live FAA status (queries FAA ASWS with NAS XML fallback)
 *
 * Served automatically by Cloudflare Pages at /api/faa with CORS headers and 120s edge caching.
 */

export const FAA_NAS_XML_URL = 'https://nasstatus.faa.gov/api/airport-status-information';
export const FAA_ASWS_URL_BASE = 'https://soa.smext.faa.gov/asws/api/airport/status/';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

function jsonResponse(body, status = 200, cacheSeconds = 0) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    ...CORS_HEADERS,
    'Cache-Control': cacheSeconds > 0
      ? `public, max-age=${cacheSeconds}`
      : 'no-store'
  };
  return new Response(JSON.stringify(body), { status, headers });
}

/**
 * Extract minutes from FAA strings like "45 minutes", "1 hour and 15 minutes", "30 min".
 */
export function parseFaaMinutes(str) {
  if (str === null || str === undefined || str === '') return null;
  if (typeof str === 'number' && !Number.isNaN(str)) return Math.round(str);
  const s = String(str).toLowerCase();
  let total = 0;
  let matched = false;
  const hrMatch = s.match(/(\d+)\s*(?:hr|hour)/);
  const minMatch = s.match(/(\d+)\s*(?:min|minute)/);
  if (hrMatch) {
    total += parseInt(hrMatch[1], 10) * 60;
    matched = true;
  }
  if (minMatch) {
    total += parseInt(minMatch[1], 10);
    matched = true;
  }
  if (!matched) {
    const bare = s.match(/(\d+)/);
    if (bare) return parseInt(bare[1], 10);
  }
  return matched ? total : null;
}

function extractTagText(block, tag) {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = String(block || '').match(re);
  if (!m) return '';
  return m[1]
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function extractAllBlocks(xml, tag) {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi');
  const results = [];
  let m;
  while ((m = re.exec(String(xml || ''))) !== null) {
    results.push(m[1]);
  }
  return results;
}

/**
 * Ignore routine General Aviation (GA) / Non-Scheduled / PPR ramp notices that do not affect
 * commercial Part 121 airline operations.
 */
export function isNonCommercialClosureReason(reasonText) {
  const normalized = String(reasonText || '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return false;

  const hasGaOrPprPattern = /\b(?:NON[\s-]*SKED|NON[\s-]*SK|NON[\s-]*SCHED(?:ULED)?|TRANSIENT\s+GA|GA\s+ACFT|GENERAL\s+AVIATION|GEN\s+AV|PRIVATE\s+RAMP|UNSCHEDULED\s+GA|PPR)\b/i.test(normalized);
  if (!hasGaOrPprPattern) return false;

  const isCommercialShutdown = /\b(?:ALL\s+COMMERCIAL|COMMERCIAL\s+(?:OPS|OPERATIONS|AIRLINES|FLIGHTS|TRAFFIC)?\s*(?:CLSD|CLOSED|SUSPENDED|SHUTDOWN)|AIR\s*CARRIER\s*(?:OPS|OPERATIONS)?\s*(?:CLSD|CLOSED|SUSPENDED|SHUTDOWN)|PART\s*121\s*(?:CLSD|CLOSED|SUSPENDED)|(?:CLSD|CLOSED)\s+TO\s+ALL\s+(?:ACFT|AIRCRAFT|OPS|TRAFFIC|COMMERCIAL))\b/i.test(normalized);
  return !isCommercialShutdown;
}

function normalizeIataCode(raw) {
  const clean = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length === 4 && clean.startsWith('K')) return clean.slice(1);
  return clean.length === 3 ? clean : '';
}

function rollupAirportRecords(byAirport) {
  for (const [code, arpt] of Object.entries(byAirport)) {
    const commercial = (arpt.events || []).filter((ev) => {
      if (!ev || ev.gaOnly) return false;
      if (ev.type === 'CLSD' && isNonCommercialClosureReason(ev.reason || ev.detail)) {
        return false;
      }
      return true;
    });

    if (commercial.length === 0) {
      delete byAirport[code];
      continue;
    }

    arpt.events = commercial;

    const hasGS = commercial.find((e) => e.type === 'GS');
    const hasClsd = commercial.find((e) => e.type === 'CLSD' && !e.gaOnly);
    const hasGDP = commercial.find((e) => e.type === 'GDP');
    const hasRwy = commercial.find((e) => e.type === 'RWY');
    const hasDly = commercial.find((e) => e.type === 'DLY');

    if (commercial.some((e) => e.severity === 'HIGH')) {
      arpt.severity = 'HIGH';
    } else if (commercial.some((e) => e.severity === 'MOD')) {
      arpt.severity = 'MOD';
    } else {
      arpt.severity = 'LOW';
    }

    if (hasGS) {
      arpt.shortTag = 'GS';
    } else if (hasClsd) {
      arpt.shortTag = 'CLSD';
    } else if (hasGDP) {
      arpt.shortTag = hasGDP.avgMin ? `GDP ${hasGDP.avgMin}m` : 'GDP';
    } else if (hasDly) {
      arpt.shortTag = hasDly.avgMin ? `DLY ${hasDly.avgMin}m` : 'DLY';
    } else if (hasRwy) {
      arpt.shortTag = 'RWY CLSD';
    } else {
      arpt.shortTag = 'FAA';
    }
  }
  return byAirport;
}

function createAirportBucket(byAirport, rawCode) {
  const iata = normalizeIataCode(rawCode);
  if (!iata) return null;
  if (!byAirport[iata]) {
    byAirport[iata] = {
      code: iata,
      severity: 'LOW',
      shortTag: 'NORMAL',
      events: []
    };
  }
  return byAirport[iata];
}

/**
 * Pure parser for FAA NAS XML (`https://nasstatus.faa.gov/api/airport-status-information`).
 */
export function parseFaaNasXml(xmlText) {
  const xml = String(xmlText || '');
  const updateTime = extractTagText(xml, 'Update_Time') || new Date().toISOString();
  const byAirport = {};

  // 1. Ground Stops (GS)
  for (const gsSection of extractAllBlocks(xml, 'Ground_Stop_List')) {
    for (const prog of extractAllBlocks(gsSection, 'Program')) {
      const arpt = createAirportBucket(byAirport, extractTagText(prog, 'ARPT'));
      if (!arpt) continue;
      const reason = extractTagText(prog, 'Reason') || 'FAA Ground Stop';
      const endTime = extractTagText(prog, 'End_Time');
      arpt.events.push({
        type: 'GS',
        label: 'Ground Stop',
        reason,
        avgMin: null,
        maxMin: null,
        detail: `GROUND STOP${endTime ? ` until ${endTime}` : ''} — ${reason}`,
        severity: 'HIGH',
        gaOnly: false
      });
    }
  }

  // 2. Ground Delay Programs (GDP)
  for (const gdpSection of extractAllBlocks(xml, 'Ground_Delay_List')) {
    for (const gd of extractAllBlocks(gdpSection, 'Ground_Delay')) {
      const arpt = createAirportBucket(byAirport, extractTagText(gd, 'ARPT'));
      if (!arpt) continue;
      const reason = extractTagText(gd, 'Reason') || 'Traffic / WX';
      const avgStr = extractTagText(gd, 'Avg');
      const maxStr = extractTagText(gd, 'Max');
      const avgMin = parseFaaMinutes(avgStr);
      const maxMin = parseFaaMinutes(maxStr);
      const sev = avgMin !== null && avgMin >= 45 ? 'HIGH' : 'MOD';
      arpt.events.push({
        type: 'GDP',
        label: 'Ground Delay Program',
        reason,
        avgMin,
        maxMin,
        detail: `GDP avg ${avgStr || 'active'}${maxStr ? ` (max ${maxStr})` : ''} — ${reason}`,
        severity: sev,
        gaOnly: false
      });
    }
  }

  // 3. Airport / Runway Closures (commercial airline impacting only)
  const closureSections = [
    ...extractAllBlocks(xml, 'Airport_Closure_List'),
    ...extractAllBlocks(xml, 'Airport_Closure_Information')
  ];
  for (const closeSection of closureSections) {
    for (const ap of extractAllBlocks(closeSection, 'Airport')) {
      const reason = extractTagText(ap, 'Reason') || 'Runway / Airport Closure';
      if (isNonCommercialClosureReason(reason)) continue;
      const arpt = createAirportBucket(byAirport, extractTagText(ap, 'ARPT'));
      if (!arpt) continue;
      const reopen = extractTagText(ap, 'Reopen');
      const isRunwayOnly = /rwy|runway/i.test(reason);
      arpt.events.push({
        type: isRunwayOnly ? 'RWY' : 'CLSD',
        label: isRunwayOnly ? 'Runway Closure' : 'Airport Closure',
        reason,
        avgMin: null,
        maxMin: null,
        detail: `${isRunwayOnly ? 'RUNWAY CLOSED' : 'AIRPORT CLOSED'}${reopen ? ` (reopen ${reopen})` : ''} — ${reason}`,
        severity: isRunwayOnly ? 'MOD' : 'HIGH',
        gaOnly: false
      });
    }
  }

  // 4. Arrival / Departure Delays
  for (const delaySection of extractAllBlocks(xml, 'Arrival_Departure_Delay_List')) {
    for (const d of extractAllBlocks(delaySection, 'Delay')) {
      const arpt = createAirportBucket(byAirport, extractTagText(d, 'ARPT'));
      if (!arpt) continue;
      const reason = extractTagText(d, 'Reason') || 'Volume / Weather';
      const arrDepBlock = extractAllBlocks(d, 'Arrival_Departure')[0] || d;
      const typeAttr = (d.match(/Arrival_Departure[^>]*Type="([^"]+)"/i) || [])[1] || 'Arr/Dep';
      const minStr = extractTagText(arrDepBlock, 'Min');
      const maxStr = extractTagText(arrDepBlock, 'Max');
      const trend = extractTagText(arrDepBlock, 'Trend');
      const minMin = parseFaaMinutes(minStr);
      const maxMin = parseFaaMinutes(maxStr) ?? minMin;
      const sev = maxMin !== null && maxMin >= 45 ? 'HIGH' : 'MOD';
      arpt.events.push({
        type: 'DLY',
        label: `${typeAttr} Delay`,
        reason,
        avgMin: maxMin,
        maxMin,
        detail: `${typeAttr} Delay ${minStr || ''}${maxStr ? `–${maxStr}` : ''}${trend ? ` (${trend})` : ''} — ${reason}`,
        severity: sev,
        gaOnly: false
      });
    }
  }

  return {
    updateTime,
    byAirport: rollupAirportRecords(byAirport)
  };
}

/**
 * Fallback parser in case FAA NAS returns JSON (either pre-normalized or NAS JSON object/array shape).
 */
export function parseFaaNasJson(json) {
  if (!json || typeof json !== 'object') {
    return { updateTime: new Date().toISOString(), byAirport: {} };
  }

  // Already normalized shape
  if (json.byAirport && typeof json.byAirport === 'object') {
    const cloned = JSON.parse(JSON.stringify(json.byAirport));
    return {
      updateTime: json.updateTime || new Date().toISOString(),
      byAirport: rollupAirportRecords(cloned)
    };
  }

  const root = json.AIRPORT_STATUS_INFORMATION || json;
  const updateTime = root.Update_Time || root.updateTime || new Date().toISOString();
  const byAirport = {};
  const asArr = (v) => (Array.isArray(v) ? v : (v ? [v] : []));

  const delayTypes = asArr(root.Delay_type || root.delayTypes || root);
  for (const dt of delayTypes) {
    if (!dt || typeof dt !== 'object') continue;

    for (const prog of asArr(dt.Ground_Stop_List?.Program || dt.groundStops)) {
      const arpt = createAirportBucket(byAirport, prog.ARPT || prog.airport || prog.IATA);
      if (!arpt) continue;
      const reason = prog.Reason || prog.reason || 'FAA Ground Stop';
      const endTime = prog.End_Time || prog.endTime || '';
      arpt.events.push({
        type: 'GS',
        label: 'Ground Stop',
        reason,
        avgMin: null,
        maxMin: null,
        detail: `GROUND STOP${endTime ? ` until ${endTime}` : ''} — ${reason}`,
        severity: 'HIGH',
        gaOnly: false
      });
    }

    for (const gd of asArr(dt.Ground_Delay_List?.Ground_Delay || dt.groundDelays)) {
      const arpt = createAirportBucket(byAirport, gd.ARPT || gd.airport || gd.IATA);
      if (!arpt) continue;
      const reason = gd.Reason || gd.reason || 'Traffic / WX';
      const avgStr = gd.Avg || gd.avg || '';
      const maxStr = gd.Max || gd.max || '';
      const avgMin = parseFaaMinutes(avgStr);
      const maxMin = parseFaaMinutes(maxStr);
      arpt.events.push({
        type: 'GDP',
        label: 'Ground Delay Program',
        reason,
        avgMin,
        maxMin,
        detail: `GDP avg ${avgStr || 'active'}${maxStr ? ` (max ${maxStr})` : ''} — ${reason}`,
        severity: avgMin !== null && avgMin >= 45 ? 'HIGH' : 'MOD',
        gaOnly: false
      });
    }

    const closureEntries = [
      ...asArr(dt.Airport_Closure_List?.Airport),
      ...asArr(dt.Airport_Closure_Information?.Airport),
      ...asArr(dt.closures)
    ];
    for (const ap of closureEntries) {
      const reason = ap.Reason || ap.reason || 'Runway / Airport Closure';
      if (isNonCommercialClosureReason(reason)) continue;
      const arpt = createAirportBucket(byAirport, ap.ARPT || ap.airport || ap.IATA);
      if (!arpt) continue;
      const reopen = ap.Reopen || ap.reopen || '';
      const isRunwayOnly = /rwy|runway/i.test(reason);
      arpt.events.push({
        type: isRunwayOnly ? 'RWY' : 'CLSD',
        label: isRunwayOnly ? 'Runway Closure' : 'Airport Closure',
        reason,
        avgMin: null,
        maxMin: null,
        detail: `${isRunwayOnly ? 'RUNWAY CLOSED' : 'AIRPORT CLOSED'}${reopen ? ` (reopen ${reopen})` : ''} — ${reason}`,
        severity: isRunwayOnly ? 'MOD' : 'HIGH',
        gaOnly: false
      });
    }

    for (const d of asArr(dt.Arrival_Departure_Delay_List?.Delay || dt.delays)) {
      const arpt = createAirportBucket(byAirport, d.ARPT || d.airport || d.IATA);
      if (!arpt) continue;
      const reason = d.Reason || d.reason || 'Volume / Weather';
      const arrDep = d.Arrival_Departure || d;
      const typeAttr = arrDep.Type || d.type || 'Arr/Dep';
      const minStr = arrDep.Min || d.minDelay || '';
      const maxStr = arrDep.Max || d.maxDelay || '';
      const trend = arrDep.Trend || d.trend || '';
      const maxMin = parseFaaMinutes(maxStr) ?? parseFaaMinutes(minStr);
      arpt.events.push({
        type: 'DLY',
        label: `${typeAttr} Delay`,
        reason,
        avgMin: maxMin,
        maxMin,
        detail: `${typeAttr} Delay ${minStr || ''}${maxStr ? `–${maxStr}` : ''}${trend ? ` (${trend})` : ''} — ${reason}`,
        severity: maxMin !== null && maxMin >= 45 ? 'HIGH' : 'MOD',
        gaOnly: false
      });
    }
  }

  return {
    updateTime,
    byAirport: rollupAirportRecords(byAirport)
  };
}

/**
 * Pure parser for FAA ASWS single-airport JSON (`https://soa.smext.faa.gov/asws/api/airport/status/{IATA}`).
 */
export function parseFaaAswsJson(json, fallbackCode = '') {
  const byAirport = {};
  const iata = normalizeIataCode(json?.IATA || fallbackCode);
  const updateTime = json?.Weather?.Meta?.[0]?.Updated || new Date().toISOString();
  if (!iata || !json || typeof json !== 'object') {
    return { updateTime, byAirport };
  }

  const hasDelayFlag = json.Delay === true || String(json.Delay || '').toLowerCase() === 'true';
  const statuses = Array.isArray(json.Status) ? json.Status : (json.Status ? [json.Status] : []);

  for (const st of statuses) {
    if (!st || typeof st !== 'object') continue;
    const reason = String(st.Reason || '').trim();
    const type = String(st.Type || '').trim();
    const avgDelay = String(st.AvgDelay || '').trim();
    const minDelay = String(st.MinDelay || '').trim();
    const maxDelay = String(st.MaxDelay || '').trim();
    const trend = String(st.Trend || '').trim();
    const closureBegin = String(st.ClosureBegin || '').trim();
    const closureEnd = String(st.ClosureEnd || '').trim();
    const endTime = String(st.EndTime || '').trim();

    const isNoDelay = !hasDelayFlag &&
      !closureBegin &&
      (!reason || /no known delays/i.test(reason)) &&
      !avgDelay &&
      !minDelay &&
      !maxDelay;
    if (isNoDelay) continue;

    if (closureBegin || /closure/i.test(type)) {
      if (isNonCommercialClosureReason(reason)) continue;
      const arpt = createAirportBucket(byAirport, iata);
      if (!arpt) continue;
      const isRunwayOnly = /rwy|runway/i.test(reason);
      arpt.events.push({
        type: isRunwayOnly ? 'RWY' : 'CLSD',
        label: isRunwayOnly ? 'Runway Closure' : 'Airport Closure',
        reason: reason || 'Airport Closure',
        avgMin: null,
        maxMin: null,
        detail: `${isRunwayOnly ? 'RUNWAY CLOSED' : 'AIRPORT CLOSED'}${closureEnd ? ` (reopen ${closureEnd})` : ''} — ${reason || 'Closure active'}`,
        severity: isRunwayOnly ? 'MOD' : 'HIGH',
        gaOnly: false
      });
      continue;
    }

    const arpt = createAirportBucket(byAirport, iata);
    if (!arpt) continue;

    if (/ground\s*stop/i.test(type) || /ground\s*stop/i.test(reason)) {
      arpt.events.push({
        type: 'GS',
        label: 'Ground Stop',
        reason: reason || 'FAA Ground Stop',
        avgMin: null,
        maxMin: null,
        detail: `GROUND STOP${endTime ? ` until ${endTime}` : ''} — ${reason || 'FAA Ground Stop'}`,
        severity: 'HIGH',
        gaOnly: false
      });
    } else if (/ground\s*delay/i.test(type) || avgDelay) {
      const avgMin = parseFaaMinutes(avgDelay);
      const maxMin = parseFaaMinutes(maxDelay);
      arpt.events.push({
        type: 'GDP',
        label: 'Ground Delay Program',
        reason: reason || 'Traffic / WX',
        avgMin,
        maxMin,
        detail: `GDP avg ${avgDelay || 'active'}${maxDelay ? ` (max ${maxDelay})` : ''} — ${reason || 'Traffic / WX'}`,
        severity: avgMin !== null && avgMin >= 45 ? 'HIGH' : 'MOD',
        gaOnly: false
      });
    } else {
      const maxMin = parseFaaMinutes(maxDelay) ?? parseFaaMinutes(minDelay);
      arpt.events.push({
        type: 'DLY',
        label: type ? `${type} Delay` : 'Arr/Dep Delay',
        reason: reason || 'Volume / Weather',
        avgMin: maxMin,
        maxMin,
        detail: `${type || 'Arr/Dep'} Delay ${minDelay || ''}${maxDelay ? `–${maxDelay}` : ''}${trend ? ` (${trend})` : ''} — ${reason || 'Volume / Weather'}`,
        severity: maxMin !== null && maxMin >= 45 ? 'HIGH' : 'MOD',
        gaOnly: false
      });
    }
  }

  return {
    updateTime,
    byAirport: rollupAirportRecords(byAirport)
  };
}

async function fetchWithTimeout(url, { accept = 'application/xml, application/json;q=0.9, */*;q=0.8', timeoutMs = 8000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'NonRevFlightCommandCenter/2.32 (+https://pages.cloudflare.com)',
        Accept: accept
      }
    });
    clearTimeout(timer);
    return res;
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

async function fetchNationwideFaaNas() {
  const res = await fetchWithTimeout(FAA_NAS_XML_URL);
  if (!res.ok) {
    const err = new Error(`FAA NAS upstream returned HTTP ${res.status}`);
    err.upstreamStatus = res.status;
    throw err;
  }

  const rawText = await res.text();
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('FAA NAS upstream returned an empty response');
  }

  if (trimmed.startsWith('<')) {
    return {
      source: 'faa-nasstatus-xml',
      ...parseFaaNasXml(trimmed)
    };
  }

  try {
    const json = JSON.parse(trimmed);
    return {
      source: 'faa-nasstatus-json',
      ...parseFaaNasJson(json)
    };
  } catch {
    throw new Error('FAA NAS upstream returned unrecognized non-XML/non-JSON payload');
  }
}

async function fetchSingleAirportAsws(iata) {
  const res = await fetchWithTimeout(`${FAA_ASWS_URL_BASE}${encodeURIComponent(iata)}`, {
    accept: 'application/json, text/plain;q=0.8, */*;q=0.5',
    timeoutMs: 7000
  });
  if (!res.ok) {
    const err = new Error(`FAA ASWS upstream returned HTTP ${res.status}`);
    err.upstreamStatus = res.status;
    throw err;
  }

  const rawText = await res.text();
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('FAA ASWS upstream returned an empty response');
  }

  const json = JSON.parse(trimmed);
  return {
    source: 'faa-asws-json',
    ...parseFaaAswsJson(json, iata)
  };
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet(context) {
  const reqUrl = new URL(context.request.url);
  const rawAirport = reqUrl.searchParams.get('airport');
  const fetchedAt = new Date().toISOString();

  // Optional single-airport mode: /api/faa?airport=SFO
  if (rawAirport !== null && rawAirport.trim() !== '') {
    const iata = normalizeIataCode(rawAirport);
    if (!iata) {
      return jsonResponse({
        ok: false,
        error: 'Invalid airport code. Provide a 3-letter IATA code (e.g. ?airport=SFO).',
        byAirport: {}
      }, 400);
    }

    try {
      const asws = await fetchSingleAirportAsws(iata);
      return jsonResponse({
        ok: true,
        source: asws.source,
        airport: iata,
        updateTime: asws.updateTime,
        fetchedAt,
        airportCount: Object.keys(asws.byAirport).length,
        byAirport: asws.byAirport
      }, 200, 120);
    } catch (aswsErr) {
      // Fallback to nationwide FAA NAS XML filtered to the requested IATA
      try {
        const nas = await fetchNationwideFaaNas();
        const filtered = nas.byAirport[iata] ? { [iata]: nas.byAirport[iata] } : {};
        return jsonResponse({
          ok: true,
          source: nas.source,
          airport: iata,
          updateTime: nas.updateTime,
          fetchedAt,
          airportCount: Object.keys(filtered).length,
          byAirport: filtered
        }, 200, 120);
      } catch (nasErr) {
        const isTimeout = aswsErr?.name === 'AbortError' || nasErr?.name === 'AbortError';
        return jsonResponse({
          ok: false,
          airport: iata,
          error: isTimeout
            ? 'FAA upstream status timed out'
            : `FAA upstream fetch failed (${nasErr?.message || aswsErr?.message || 'unknown error'})`,
          upstreamStatus: nasErr?.upstreamStatus || aswsErr?.upstreamStatus || null,
          fetchedAt,
          byAirport: {}
        }, isTimeout ? 504 : 502);
      }
    }
  }

  // Primary nationwide NAS mode: /api/faa
  try {
    const nas = await fetchNationwideFaaNas();
    return jsonResponse({
      ok: true,
      source: nas.source,
      updateTime: nas.updateTime,
      fetchedAt,
      airportCount: Object.keys(nas.byAirport).length,
      byAirport: nas.byAirport
    }, 200, 120);
  } catch (err) {
    const isTimeout = err?.name === 'AbortError';
    return jsonResponse({
      ok: false,
      error: isTimeout
        ? 'FAA NAS status request timed out'
        : `FAA NAS upstream fetch failed (${err?.message || 'unknown error'})`,
      upstreamStatus: err?.upstreamStatus || null,
      fetchedAt,
      byAirport: {}
    }, isTimeout ? 504 : 502);
  }
}
