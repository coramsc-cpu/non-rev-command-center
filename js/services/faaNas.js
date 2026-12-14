/**
 * FAA National Airspace System (NAS) Status Client & Parser
 * Fetches the public no-API-key FAA NAS XML feed (Ground Stops, GDPs, Runway/Airport Closures,
 * Arrival/Departure Delays) with optional Cloudflare Worker / Pages Function proxy support
 * and graceful CORS fallback.
 */

export const FAA_NAS_XML_URL = 'https://nasstatus.faa.gov/api/airport-status-information';
export const SAME_ORIGIN_FAA_ENDPOINT = '/api/faa';
export const DEFAULT_HOSTED_FAA_ENDPOINT = 'https://non-rev-command-center-5wq.pages.dev/api/faa';
export const DEFAULT_LOCAL_PROXY_URL = '/api/proxy?url=';

export function isLocalDevLocation(locationObj = (typeof window !== 'undefined' ? window.location : null)) {
  if (!locationObj) return false;
  const proto = String(locationObj.protocol || '').toLowerCase();
  if (proto === 'file:') return true;
  const host = String(locationObj.hostname || '').toLowerCase();
  return !host ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local');
}

export function hasCustomProxyOverride(feedConfig = {}) {
  if (!feedConfig?.useProxy) return false;
  const raw = String(feedConfig.proxyUrl || '').trim();
  if (!raw) return false;
  // Built-in relative defaults should defer to the dedicated same-origin /api/faa endpoint
  if (raw === DEFAULT_LOCAL_PROXY_URL || raw === '/api/proxy' || raw === SAME_ORIGIN_FAA_ENDPOINT) {
    return false;
  }
  return true;
}

/**
 * Determine ordered FAA NAS fetch candidates so live FAA status works automatically
 * on Cloudflare Pages (*.pages.dev / HTTPS) and localhost previews without manual config,
 * while respecting an explicit custom proxy URL override in Feed Settings.
 */
export function resolveFaaEndpoints(
  feedConfig = {},
  locationObj = (typeof window !== 'undefined' ? window.location : null)
) {
  const candidates = [];
  const pushUnique = (entry) => {
    if (!entry?.url || candidates.some((c) => c.url === entry.url)) return;
    candidates.push(entry);
  };

  const isLocal = isLocalDevLocation(locationObj);
  const proto = String(locationObj?.protocol || '').toLowerCase();
  const customOverride = hasCustomProxyOverride(feedConfig);

  if (customOverride) {
    pushUnique({
      url: buildFeedUrl(FAA_NAS_XML_URL, feedConfig),
      via: 'custom-proxy',
      timeoutMs: 8500
    });
  }

  if (!isLocal && (proto === 'https:' || proto === 'http:')) {
    // Hosted on Cloudflare Pages (*.pages.dev) or non-localhost web origin: same-origin /api/faa first
    pushUnique({
      url: SAME_ORIGIN_FAA_ENDPOINT,
      via: 'pages-faa',
      timeoutMs: 8000
    });
    pushUnique({
      url: `${DEFAULT_LOCAL_PROXY_URL}${encodeURIComponent(FAA_NAS_XML_URL)}`,
      via: 'pages-proxy',
      timeoutMs: 8000
    });
  } else {
    // Local preview (localhost / 127.0.0.1 / file:): try local /api/faa if running wrangler pages dev,
    // then automatically fall back to the deployed Cloudflare Pages /api/faa endpoint.
    if (proto === 'http:' || proto === 'https:') {
      pushUnique({
        url: SAME_ORIGIN_FAA_ENDPOINT,
        via: 'local-faa',
        timeoutMs: 3000
      });
    }
    pushUnique({
      url: DEFAULT_HOSTED_FAA_ENDPOINT,
      via: 'hosted-faa',
      timeoutMs: 8000
    });
  }

  return candidates;
}

export function buildFeedUrl(targetUrl, feedConfig = {}) {
  if (feedConfig?.useProxy && feedConfig?.proxyUrl?.trim()) {
    const base = feedConfig.proxyUrl.trim();
    if (base.includes('{url}')) {
      return base.replace('{url}', encodeURIComponent(targetUrl));
    }
    if (base.endsWith('=') || base.endsWith('?url') || base.includes('?')) {
      const sep = base.endsWith('=') ? '' : (base.endsWith('?') ? 'url=' : '&url=');
      return `${base}${sep}${encodeURIComponent(targetUrl)}`;
    }
    return `${base}?url=${encodeURIComponent(targetUrl)}`;
  }
  return targetUrl;
}

/**
 * Extract minutes from FAA strings like "45 minutes", "1 hour and 15 minutes", "30 min".
 */
export function parseFaaMinutes(str) {
  if (!str) return null;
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
  const m = block.match(re);
  if (!m) return '';
  return m[1]
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .trim();
}

function extractAllBlocks(xml, tag) {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi');
  const results = [];
  let m;
  while ((m = re.exec(xml)) !== null) {
    results.push(m[1]);
  }
  return results;
}

/**
 * Detect whether an FAA NAS Airport Closure NOTAM/reason is a routine General Aviation (GA)
 * or Prior Permission Required (PPR) ramp restriction that does NOT affect commercial airline flights.
 * Examples ignored:
 *   "!LAS 11/245 LAS AD AP CLSD TO NON SKED TRANSIENT GA ACFT EXC PPR"
 *   "!SEA 11/102 SEA AD AP CLSD TO NON SK GA ACFT EXC 24HR PPR"
 * Genuine commercial/all-aircraft/runway closures remain active.
 */
export function isNonCommercialClosureReason(reasonText) {
  const normalized = String(reasonText || '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return false;

  const hasGaOrPprPattern = /\b(?:NON[\s-]*SKED|NON[\s-]*SK|NON[\s-]*SCHED(?:ULED)?|TRANSIENT\s+GA|GA\s+ACFT|GENERAL\s+AVIATION|GEN\s+AV|PRIVATE\s+RAMP|UNSCHEDULED\s+GA|PPR)\b/i.test(normalized);
  if (!hasGaOrPprPattern) return false;

  // Keep ONLY if it explicitly states all commercial / air-carrier operations are closed
  const isCommercialShutdown = /\b(?:ALL\s+COMMERCIAL|COMMERCIAL\s+(?:OPS|OPERATIONS|AIRLINES|FLIGHTS|TRAFFIC)?\s*(?:CLSD|CLOSED|SUSPENDED|SHUTDOWN)|AIR\s*CARRIER\s*(?:OPS|OPERATIONS)?\s*(?:CLSD|CLOSED|SUSPENDED|SHUTDOWN)|PART\s*121\s*(?:CLSD|CLOSED|SUSPENDED)|(?:CLSD|CLOSED)\s+TO\s+ALL\s+(?:ACFT|AIRCRAFT|OPS|TRAFFIC|COMMERCIAL))\b/i.test(normalized);
  return !isCommercialShutdown;
}

/**
 * Filter an airport's FAA NAS event list down to verified commercial-impacting events only
 * (excludes gaOnly: true events and any legacy cached GA/PPR closure notices).
 */
export function getCommercialFaaEvents(faa) {
  const raw = Array.isArray(faa?.events) ? faa.events : [];
  return raw.filter((ev) => {
    if (!ev || ev.gaOnly) return false;
    if (ev.type === 'CLSD' && isNonCommercialClosureReason(ev.reason || ev.detail)) {
      return false;
    }
    return true;
  });
}

/**
 * Look up FAA NAS airport status by IATA or US 4-letter ICAO (e.g., DEN or KDEN).
 */
export function lookupFaaForAirport(byAirport = {}, code = '', icao = '') {
  if (!byAirport || typeof byAirport !== 'object') return null;
  const upper = String(code || '').trim().toUpperCase();
  if (upper && byAirport[upper]) return byAirport[upper];
  if (upper.length === 4 && upper.startsWith('K') && byAirport[upper.slice(1)]) {
    return byAirport[upper.slice(1)];
  }
  const icaoUp = String(icao || '').trim().toUpperCase();
  if (icaoUp && byAirport[icaoUp]) return byAirport[icaoUp];
  if (icaoUp.length === 4 && icaoUp.startsWith('K') && byAirport[icaoUp.slice(1)]) {
    return byAirport[icaoUp.slice(1)];
  }
  return null;
}

/**
 * Pure parser for FAA NAS XML (`airport-status-information`).
 * Works identically in browser and Node without external DOM libraries.
 * Returns { updateTime, byAirport: { [IATA]: { severity, shortTag, events: [...] } } }
 */
export function parseFaaNasXml(xmlText) {
  const xml = String(xmlText || '');
  const updateTime = extractTagText(xml, 'Update_Time') || new Date().toISOString();
  const byAirport = {};

  function ensureAirport(code) {
    const iata = (code || '').trim().toUpperCase();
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

  // 1. Ground Stops (highest severity)
  for (const gsSection of extractAllBlocks(xml, 'Ground_Stop_List')) {
    for (const prog of extractAllBlocks(gsSection, 'Program')) {
      const arpt = ensureAirport(extractTagText(prog, 'ARPT'));
      if (!arpt) continue;
      const reason = extractTagText(prog, 'Reason') || 'FAA Ground Stop';
      const endTime = extractTagText(prog, 'End_Time');
      arpt.events.push({
        type: 'GS',
        label: 'Ground Stop',
        reason,
        avgMin: null,
        detail: `GROUND STOP${endTime ? ` until ${endTime}` : ''} — ${reason}`,
        severity: 'HIGH',
        gaOnly: false
      });
    }
  }

  // 2. Ground Delay Programs (GDPs)
  for (const gdpSection of extractAllBlocks(xml, 'Ground_Delay_List')) {
    for (const gd of extractAllBlocks(gdpSection, 'Ground_Delay')) {
      const arpt = ensureAirport(extractTagText(gd, 'ARPT'));
      if (!arpt) continue;
      const reason = extractTagText(gd, 'Reason') || 'Traffic / WX';
      const avgStr = extractTagText(gd, 'Avg');
      const maxStr = extractTagText(gd, 'Max');
      const avgMin = parseFaaMinutes(avgStr);
      const sev = avgMin !== null && avgMin >= 45 ? 'HIGH' : 'MOD';
      arpt.events.push({
        type: 'GDP',
        label: 'Ground Delay Program',
        reason,
        avgMin,
        detail: `GDP avg ${avgStr || 'active'}${maxStr ? ` (max ${maxStr})` : ''} — ${reason}`,
        severity: sev,
        gaOnly: false
      });
    }
  }

  // 3. Airport / Runway Closures (excluding routine GA / Non-Sked / PPR ramp NOTAMs)
  const closureSections = [
    ...extractAllBlocks(xml, 'Airport_Closure_List'),
    ...extractAllBlocks(xml, 'Airport_Closure_Information')
  ];
  for (const closeSection of closureSections) {
    for (const ap of extractAllBlocks(closeSection, 'Airport')) {
      const iata = (extractTagText(ap, 'ARPT') || '').trim().toUpperCase();
      if (!iata) continue;
      const reason = extractTagText(ap, 'Reason') || 'Runway / Airport Closure';
      // Ignore routine GA / Non-Scheduled / PPR ramp notices for commercial airline non-rev flights
      if (isNonCommercialClosureReason(reason)) {
        continue;
      }
      const arpt = ensureAirport(iata);
      if (!arpt) continue;
      const reopen = extractTagText(ap, 'Reopen');
      const isRunwayOnly = /rwy|runway/i.test(reason);
      arpt.events.push({
        type: isRunwayOnly ? 'RWY' : 'CLSD',
        label: isRunwayOnly ? 'Runway Closure' : 'Airport Closure',
        reason,
        avgMin: null,
        detail: `${isRunwayOnly ? 'RUNWAY CLOSED' : 'AIRPORT CLOSED'}${reopen ? ` (reopen ${reopen})` : ''} — ${reason}`,
        severity: isRunwayOnly ? 'MOD' : 'HIGH',
        gaOnly: false
      });
    }
  }

  // 4. Arrival / Departure Delays
  for (const delaySection of extractAllBlocks(xml, 'Arrival_Departure_Delay_List')) {
    for (const d of extractAllBlocks(delaySection, 'Delay')) {
      const arpt = ensureAirport(extractTagText(d, 'ARPT'));
      if (!arpt) continue;
      const reason = extractTagText(d, 'Reason') || 'Volume / Weather';
      const arrDepBlock = extractAllBlocks(d, 'Arrival_Departure')[0] || d;
      const typeAttr = (d.match(/Arrival_Departure[^>]*Type="([^"]+)"/i) || [])[1] || 'Arr/Dep';
      const minStr = extractTagText(arrDepBlock, 'Min');
      const maxStr = extractTagText(arrDepBlock, 'Max');
      const trend = extractTagText(arrDepBlock, 'Trend');
      const maxMin = parseFaaMinutes(maxStr) || parseFaaMinutes(minStr);
      const sev = maxMin !== null && maxMin >= 45 ? 'HIGH' : 'MOD';
      arpt.events.push({
        type: 'DLY',
        label: `${typeAttr} Delay`,
        reason,
        avgMin: maxMin,
        detail: `${typeAttr} Delay ${minStr || ''}${maxStr ? `–${maxStr}` : ''}${trend ? ` (${trend})` : ''} — ${reason}`,
        severity: sev,
        gaOnly: false
      });
    }
  }

  // Compute rolled-up severity and crisp short tag for route nodes & hub strip (commercial events only)
  for (const [code, arpt] of Object.entries(byAirport)) {
    const commercial = getCommercialFaaEvents(arpt);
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
    }
  }

  return { updateTime, byAirport };
}

const FAA_CACHE_TTL_MS = 120000;
let faaNasCache = { key: '', fetchedAt: 0, result: null };

function sanitizeByAirportMap(rawMap = {}) {
  const out = {};
  if (!rawMap || typeof rawMap !== 'object') return out;
  for (const [code, entry] of Object.entries(rawMap)) {
    if (!entry || typeof entry !== 'object') continue;
    const commercial = getCommercialFaaEvents(entry);
    if (!commercial.length) continue;
    const iata = String(entry.code || code || '').trim().toUpperCase();
    if (!iata) continue;
    out[iata] = {
      ...entry,
      code: iata,
      events: commercial
    };
  }
  return out;
}

/**
 * Fetch live FAA NAS Status automatically via same-origin /api/faa on Cloudflare Pages
 * (with hosted Pages fallback for localhost previews and optional custom proxy override).
 * Caches successful responses for 2 minutes unless forceRefresh is true.
 */
export async function fetchFaaNasStatus(
  feedConfig = {},
  { forceRefresh = false, locationObj = (typeof window !== 'undefined' ? window.location : null) } = {}
) {
  const candidates = resolveFaaEndpoints(feedConfig, locationObj);
  const cacheKey = candidates.map((c) => c.url).join('|');
  const now = Date.now();
  if (
    !forceRefresh &&
    faaNasCache.result &&
    faaNasCache.key === cacheKey &&
    now - faaNasCache.fetchedAt < FAA_CACHE_TTL_MS
  ) {
    return { ...faaNasCache.result, cached: true };
  }

  let lastError = '';

  for (const candidate of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), candidate.timeoutMs || 8000);

    try {
      const res = await fetch(candidate.url, {
        method: 'GET',
        signal: controller.signal,
        cache: 'no-store'
      });
      clearTimeout(timer);

      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        continue;
      }

      const text = await res.text();
      const trimmed = text.trim();
      if (!trimmed) {
        lastError = 'empty response';
        continue;
      }

      // Reject HTML 404/fallback pages (e.g., python3 -m http.server returning index/error HTML for /api/faa)
      if (/^<!doctype\s+html\b|^<html\b/i.test(trimmed)) {
        lastError = 'non-API HTML response';
        continue;
      }

      let result;
      if (trimmed.startsWith('<')) {
        const parsed = parseFaaNasXml(trimmed);
        result = {
          ok: true,
          via: candidate.via,
          viaProxy: candidate.via === 'custom-proxy' || candidate.via === 'pages-proxy',
          source: 'faa-xml',
          updateTime: parsed.updateTime,
          byAirport: parsed.byAirport
        };
      } else {
        const json = JSON.parse(trimmed);
        if (!json || typeof json !== 'object' || json.ok === false) {
          lastError = json?.error || 'FAA endpoint reported error';
          continue;
        }
        result = {
          ok: true,
          via: candidate.via,
          viaProxy: candidate.via === 'custom-proxy' || candidate.via === 'pages-proxy',
          source: json.source || 'faa-api',
          updateTime: json.updateTime || new Date().toISOString(),
          byAirport: sanitizeByAirportMap(json.byAirport || {})
        };
      }

      faaNasCache = { key: cacheKey, fetchedAt: Date.now(), result };
      return result;
    } catch (err) {
      clearTimeout(timer);
      lastError = err?.name === 'AbortError' ? 'request timed out' : (err?.message || 'network error');
    }
  }

  const customOverride = hasCustomProxyOverride(feedConfig);
  return {
    ok: false,
    corsBlocked: false,
    byAirport: {},
    error: customOverride
      ? `Live FAA NAS unavailable via custom proxy or /api/faa (${lastError || 'offline'}). Verify proxy URL or connection.`
      : `Live FAA NAS unavailable (${lastError || 'offline or FAA timeout'}). Weather & manual risk overrides remain active.`
  };
}
