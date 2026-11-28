/**
 * Optional Cloudflare Pages Function / Worker CORS Proxy for public aviation feeds.
 * Automatically activates at `/api/proxy?url=<encoded_url>` when deployed on Cloudflare Pages.
 * Strictly allowlists public, no-API-key FAA & Aviation Weather endpoints.
 */

const ALLOWED_HOSTS = new Set([
  'nasstatus.faa.gov',
  'soa.smext.faa.gov',
  'aviationweather.gov',
  'api.open-meteo.com',
  'airlabs.co',
  'api.aviationstack.com'
]);

export async function onRequestGet(context) {
  const reqUrl = new URL(context.request.url);
  const target = reqUrl.searchParams.get('url');

  if (!target) {
    return new Response(JSON.stringify({ error: 'Missing url parameter' }), {
      status: 400,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      }
    });
  }

  let parsedTarget;
  try {
    parsedTarget = new URL(target);
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid target URL' }), {
      status: 400,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      }
    });
  }

  if (parsedTarget.protocol !== 'https:' || !ALLOWED_HOSTS.has(parsedTarget.hostname)) {
    return new Response(JSON.stringify({ error: 'Host not permitted by aviation feed proxy' }), {
      status: 403,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      }
    });
  }

  try {
    const upstream = await fetch(parsedTarget.toString(), {
      headers: {
        'User-Agent': 'NonRevFlightCommandCenter/1.2 (CloudflarePages)',
        Accept: 'application/json, application/xml, text/xml, text/plain, */*'
      }
    });

    const body = await upstream.text();
    const contentType = upstream.headers.get('Content-Type') || 'text/plain; charset=utf-8';

    return new Response(body, {
      status: upstream.status,
      headers: {
        'Content-Type': contentType,
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=60'
      }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: `Upstream fetch failed: ${err.message}` }), {
      status: 502,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      }
    });
  }
}
