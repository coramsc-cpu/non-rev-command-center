/**
 * FAA National Airspace System (NAS) Status Client & Parser
 * Fetches the public no-API-key FAA NAS XML feed (Ground Stops, GDPs, Runway/Airport Closures,
 * Arrival/Departure Delays) with optional Cloudflare Worker / Pages Function proxy support
 * and graceful CORS fallback.
 */

export const FAA_NAS_XML_URL = 'https://nasstatus.faa.gov/api/airport-status-information';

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
        severity: 'HIGH'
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
        severity: sev
      });
    }
  }

  // 3. Airport / Runway Closures
  for (const closeSection of extractAllBlocks(xml, 'Airport_Closure_List')) {
    for (const ap of extractAllBlocks(closeSection, 'Airport')) {
      const arpt = ensureAirport(extractTagText(ap, 'ARPT'));
      if (!arpt) continue;
      const reason = extractTagText(ap, 'Reason') || 'Runway / Airport Closure';
      const reopen = extractTagText(ap, 'Reopen');
      const isRunwayOnly = /rwy|runway/i.test(reason);
      arpt.events.push({
        type: isRunwayOnly ? 'RWY' : 'CLSD',
        label: isRunwayOnly ? 'Runway Closure' : 'Airport Closure',
        reason,
        avgMin: null,
        detail: `${isRunwayOnly ? 'RUNWAY CLOSED' : 'AIRPORT CLOSED'}${reopen ? ` (reopen ${reopen})` : ''} — ${reason}`,
        severity: isRunwayOnly ? 'MOD' : 'HIGH'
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
        severity: sev
      });
    }
  }

  // Compute rolled-up severity and crisp short tag for route nodes & hub strip
  for (const arpt of Object.values(byAirport)) {
    const hasGS = arpt.events.find((e) => e.type === 'GS');
    const hasClsd = arpt.events.find((e) => e.type === 'CLSD');
    const hasGDP = arpt.events.find((e) => e.type === 'GDP');
    const hasRwy = arpt.events.find((e) => e.type === 'RWY');
    const hasDly = arpt.events.find((e) => e.type === 'DLY');

    if (arpt.events.some((e) => e.severity === 'HIGH')) {
      arpt.severity = 'HIGH';
    } else if (arpt.events.some((e) => e.severity === 'MOD')) {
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

/**
 * Fetch live FAA NAS Status with graceful fallback if CORS blocks direct browser request.
 */
export async function fetchFaaNasStatus(feedConfig = {}) {
  const url = buildFeedUrl(FAA_NAS_XML_URL, feedConfig);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      cache: 'no-store'
    });
    clearTimeout(timer);

    if (!res.ok) {
      throw new Error(`FAA feed returned HTTP ${res.status}`);
    }

    const text = await res.text();
    // Handle either XML or JSON responses gracefully
    if (text.trim().startsWith('<')) {
      const parsed = parseFaaNasXml(text);
      return {
        ok: true,
        viaProxy: Boolean(feedConfig?.useProxy && feedConfig?.proxyUrl),
        updateTime: parsed.updateTime,
        byAirport: parsed.byAirport
      };
    }

    // Fallback JSON parse if a custom worker pre-parses JSON
    const json = JSON.parse(text);
    return {
      ok: true,
      viaProxy: Boolean(feedConfig?.useProxy && feedConfig?.proxyUrl),
      updateTime: json.updateTime || new Date().toISOString(),
      byAirport: json.byAirport || {}
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      ok: false,
      corsBlocked: true,
      byAirport: {},
      error: feedConfig?.useProxy
        ? `FAA NAS proxy fetch failed (${err.message}). Verify Worker proxy URL.`
        : 'Direct FAA NAS fetch blocked by browser CORS or offline. Enable Cloudflare Worker Proxy in Feed Settings for live FAA NAS status.'
    };
  }
}
