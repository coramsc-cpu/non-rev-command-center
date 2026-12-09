/**
 * Cloudflare Pages Function / Worker Proxy for public aviation feeds & zero-key flight schedule lookup.
 * Modes:
 *   1) Generic allowlisted feed proxy:  GET /api/proxy?url=<encoded_url>
 *   2) Zero-key public flight schedule: GET /api/proxy?flight=AS313&date=2026-12-14
 */

const ALLOWED_HOSTS = new Set([
  'nasstatus.faa.gov',
  'soa.smext.faa.gov',
  'aviationweather.gov',
  'api.open-meteo.com',
  'airlabs.co',
  'api.aviationstack.com',
  'aerodatabox.p.rapidapi.com'
]);

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-RapidAPI-Key, X-RapidAPI-Host'
};

function jsonResponse(body, status = 200, cacheSeconds = 0) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    ...CORS_HEADERS
  };
  if (cacheSeconds > 0) {
    headers['Cache-Control'] = `public, max-age=${cacheSeconds}`;
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function parseFlightParts(raw) {
  const cleaned = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const m = cleaned.match(/^([A-Z]{2}|[A-Z]\d|\d[A-Z])(\d{1,4})[A-Z]?$/);
  if (!m) return null;
  const carrier = m[1];
  const number = String(parseInt(m[2], 10));
  return { carrier, number, compact: `${carrier}${number}`, display: `${carrier} ${number}` };
}

function extractHHMM(val) {
  if (!val) return '';
  const m = String(val).match(/(\d{2}:\d{2})/);
  return m ? m[1] : '';
}

function extractDatePart(val) {
  if (!val) return '';
  const m = String(val).match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}

function diffDays(d1, d2) {
  if (!d1 || !d2) return null;
  const [y1, m1, day1] = d1.split('-').map(Number);
  const [y2, m2, day2] = d2.split('-').map(Number);
  if ([y1, m1, day1, y2, m2, day2].some(Number.isNaN)) return null;
  return Math.round((Date.UTC(y2, m2 - 1, day2) - Date.UTC(y1, m1 - 1, day1)) / 86400000);
}

/**
 * Pure parser for public FlightStats / FlightAware HTML pages containing embedded JSON schedule metadata.
 * Exported for deterministic unit testing.
 */
export function parsePublicScheduleHtml(htmlText, flightDisplay = '') {
  const html = String(htmlText || '');
  if (!html) return null;

  // Strategy 1: FlightStats __NEXT_DATA__ or embedded ticket/flight JSON
  const nextDataMatch = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (nextDataMatch) {
    try {
      const nextJson = JSON.parse(nextDataMatch[1]);
      const found = findScheduleInObject(nextJson, flightDisplay);
      if (found) return found;
    } catch {
      // continue to fallback regex/JSON-LD extraction
    }
  }

  // Strategy 2: JSON-LD Flight schema (<script type="application/ld+json">)
  for (const m of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const ld = JSON.parse(m[1]);
      const found = findScheduleInObject(ld, flightDisplay);
      if (found) return found;
    } catch {
      // ignore malformed block
    }
  }

  // Strategy 3: Embedded state JSON keys (FlightStats / FlightAware inline JS objects)
  const originMatch = html.match(/"(?:departureAirport|origin|dep_iata|fs|iata)"\s*:\s*\{?[^{}]{0,120}?"(?:iata|fs|code)"\s*:\s*"([A-Z]{3})"/i)
    || html.match(/"departureAirportCode"\s*:\s*"([A-Z]{3})"/i)
    || html.match(/"origin"\s*:\s*\{[^}]*"iata"\s*:\s*"([A-Z]{3})"/i);
  const destMatch = html.match(/"(?:arrivalAirport|destination|arr_iata)"\s*:\s*\{?[^{}]{0,120}?"(?:iata|fs|code)"\s*:\s*"([A-Z]{3})"/i)
    || html.match(/"arrivalAirportCode"\s*:\s*"([A-Z]{3})"/i)
    || html.match(/"destination"\s*:\s*\{[^}]*"iata"\s*:\s*"([A-Z]{3})"/i);

  const depTimeMatch = html.match(/"(?:scheduledDeparture|departureTime|depTimeLocal|gateDeparture|dateLocal)"\s*:\s*"([^"]*\d{2}:\d{2}[^"]*)"/i);
  const arrTimeMatch = html.match(/"(?:scheduledArrival|arrivalTime|arrTimeLocal|gateArrival)"\s*:\s*"([^"]*\d{2}:\d{2}[^"]*)"/i);
  const equipMatch = html.match(/"(?:aircraftType|equipment|aircraft_icao|aircraftCode|iataCode)"\s*:\s*"([A-Z0-9-]{3,10})"/i);

  if (originMatch && destMatch && depTimeMatch && arrTimeMatch) {
    const depTime = extractHHMM(depTimeMatch[1]);
    const arrTime = extractHHMM(arrTimeMatch[1]);
    if (depTime && arrTime) {
      const depDatePart = extractDatePart(depTimeMatch[1]);
      const arrDatePart = extractDatePart(arrTimeMatch[1]);
      const dayOffset = diffDays(depDatePart, arrDatePart);
      return {
        flight: flightDisplay,
        origin: originMatch[1].toUpperCase(),
        dest: destMatch[1].toUpperCase(),
        aircraft: equipMatch ? equipMatch[1].toUpperCase() : '',
        depTime,
        arrTime,
        dayOffset: dayOffset !== null ? dayOffset : null
      };
    }
  }

  return null;
}

function findScheduleInObject(root, flightDisplay) {
  const stack = [root];
  const visited = new Set();

  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object' || visited.has(node)) continue;
    visited.add(node);

    // Check schema.org Flight JSON-LD shape
    if (node['@type'] === 'Flight' && node.departureAirport && node.arrivalAirport) {
      const origin = String(node.departureAirport.iataCode || node.departureAirport.identifier || '').toUpperCase();
      const dest = String(node.arrivalAirport.iataCode || node.arrivalAirport.identifier || '').toUpperCase();
      const depTime = extractHHMM(node.departureTime);
      const arrTime = extractHHMM(node.arrivalTime);
      if (origin.length === 3 && dest.length === 3 && depTime && arrTime) {
        const dOff = diffDays(extractDatePart(node.departureTime), extractDatePart(node.arrivalTime));
        return {
          flight: flightDisplay,
          origin,
          dest,
          aircraft: String(node.aircraft?.iataCode || node.aircraft || '').toUpperCase().slice(0, 10),
          depTime,
          arrTime,
          dayOffset: dOff
        };
      }
    }

    // Check FlightStats ticket / flight object shape
    const depAp = node.departureAirport || node.origin;
    const arrAp = node.arrivalAirport || node.destination;
    const sched = node.schedule || node.operationalTimes || node;

    if (depAp && arrAp && typeof depAp === 'object' && typeof arrAp === 'object') {
      const origin = String(depAp.iata || depAp.fs || depAp.code || '').toUpperCase();
      const dest = String(arrAp.iata || arrAp.fs || arrAp.code || '').toUpperCase();
      const depRaw = sched.scheduledDeparture || sched.scheduledGateDeparture?.dateLocal || depAp.time || node.depTime;
      const arrRaw = sched.scheduledArrival || sched.scheduledGateArrival?.dateLocal || arrAp.time || node.arrTime;
      const depTime = extractHHMM(depRaw);
      const arrTime = extractHHMM(arrRaw);

      if (origin.length === 3 && dest.length === 3 && depTime && arrTime) {
        const dOff = diffDays(extractDatePart(depRaw), extractDatePart(arrRaw));
        const equip = node.flightEquipment?.scheduledEquipmentIataCode
          || node.equipment?.iata
          || node.equipment?.code
          || node.aircraftType
          || node.aircraft
          || '';
        return {
          flight: flightDisplay,
          origin,
          dest,
          aircraft: typeof equip === 'string' ? equip.toUpperCase().slice(0, 10) : '',
          depTime,
          arrTime,
          dayOffset: dOff
        };
      }
    }

    if (Array.isArray(node)) {
      for (const item of node) stack.push(item);
    } else {
      for (const val of Object.values(node)) {
        if (val && typeof val === 'object') stack.push(val);
      }
    }
  }
  return null;
}

/**
 * Zero-key public flight schedule resolver (FlightStats + FlightAware public schedule pages).
 */
export async function resolvePublicFlightSchedule(flightRaw, dateStr = '') {
  const parts = parseFlightParts(flightRaw);
  if (!parts) {
    return { found: false, reason: 'Invalid flight code' };
  }

  const cleanDate = extractDatePart(dateStr) || new Date().toISOString().slice(0, 10);
  const [yyyy, mm, dd] = cleanDate.split('-').map((n) => parseInt(n, 10));

  const sources = [
    {
      name: 'FlightStats',
      url: `https://www.flightstats.com/v2/flight-tracker/${encodeURIComponent(parts.carrier)}/${encodeURIComponent(parts.number)}?year=${yyyy}&month=${mm}&date=${dd}`
    },
    {
      name: 'FlightAware',
      url: `https://www.flightaware.com/live/flight/${encodeURIComponent(parts.compact)}`
    }
  ];

  const controllers = [];
  const attempts = sources.map((src) => {
    const controller = new AbortController();
    controllers.push(controller);
    const timer = setTimeout(() => controller.abort(), 6500);
    return fetch(src.url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; NonRevFlightCommandCenter/1.9; +https://pages.cloudflare.com)',
        Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8'
      }
    })
      .then(async (res) => {
        clearTimeout(timer);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const html = await res.text();
        const parsed = parsePublicScheduleHtml(html, parts.display);
        if (parsed && parsed.origin && parsed.dest && parsed.depTime && parsed.arrTime) {
          return {
            found: true,
            source: src.name,
            ...parsed
          };
        }
        throw new Error('No schedule in HTML');
      })
      .catch((err) => {
        clearTimeout(timer);
        throw err;
      });
  });

  try {
    const winner = await Promise.any(attempts);
    for (const c of controllers) {
      try { c.abort(); } catch { /* ignore */ }
    }
    return winner;
  } catch {
    return {
      found: false,
      reason: 'No public schedule found for this flight/date'
    };
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet(context) {
  const reqUrl = new URL(context.request.url);

  // Mode 2: Zero-key public flight schedule resolver (?flight=AS313&date=2026-12-14)
  const flightParam = reqUrl.searchParams.get('flight');
  if (flightParam) {
    const dateParam = reqUrl.searchParams.get('date') || '';
    const resolved = await resolvePublicFlightSchedule(flightParam, dateParam);
    return jsonResponse(resolved, 200, resolved.found ? 300 : 30);
  }

  // Mode 1: Allowlisted aviation feed proxy (?url=...)
  const target = reqUrl.searchParams.get('url');
  if (!target) {
    return jsonResponse({ error: 'Missing url or flight parameter' }, 400);
  }

  let parsedTarget;
  try {
    parsedTarget = new URL(target);
  } catch {
    return jsonResponse({ error: 'Invalid target URL' }, 400);
  }

  const allowedProtocol = parsedTarget.protocol === 'https:' ||
    (parsedTarget.protocol === 'http:' && parsedTarget.hostname === 'api.aviationstack.com');

  if (!allowedProtocol || !ALLOWED_HOSTS.has(parsedTarget.hostname)) {
    return jsonResponse({ error: 'Host not permitted by aviation feed proxy' }, 403);
  }

  try {
    const upstreamHeaders = {
      'User-Agent': 'NonRevFlightCommandCenter/2.0 (CloudflarePages)',
      Accept: 'application/json, application/xml, text/xml, text/plain, */*'
    };

    // Forward RapidAPI auth headers cleanly for AeroDataBox requests
    const rapidKey = context.request.headers.get('X-RapidAPI-Key');
    const rapidHost = context.request.headers.get('X-RapidAPI-Host');
    if (rapidKey) {
      upstreamHeaders['X-RapidAPI-Key'] = rapidKey;
    }
    if (parsedTarget.hostname === 'aerodatabox.p.rapidapi.com') {
      upstreamHeaders['X-RapidAPI-Host'] = rapidHost || 'aerodatabox.p.rapidapi.com';
    } else if (rapidHost) {
      upstreamHeaders['X-RapidAPI-Host'] = rapidHost;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const isPrivateUpstream = parsedTarget.hostname === 'aerodatabox.p.rapidapi.com';
    let upstream;
    try {
      upstream = await fetch(parsedTarget.toString(), {
        signal: controller.signal,
        headers: upstreamHeaders,
        cf: isPrivateUpstream
          ? { cacheTtl: 0, cacheEverything: false }
          : { cacheTtl: 60, cacheEverything: true }
      });
    } finally {
      clearTimeout(timer);
    }

    const body = await upstream.text();
    const contentType = upstream.headers.get('Content-Type') || 'text/plain; charset=utf-8';

    return new Response(body, {
      status: upstream.status,
      headers: {
        'Content-Type': contentType,
        ...CORS_HEADERS,
        'Cache-Control': parsedTarget.hostname === 'aerodatabox.p.rapidapi.com' ? 'private, max-age=120' : 'public, max-age=60'
      }
    });
  } catch (err) {
    return jsonResponse({ error: `Upstream fetch failed: ${err.message}` }, 502);
  }
}
