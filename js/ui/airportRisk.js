/**
 * Right / Bottom Panel: Airport & Weather Risk Intelligence
 * + Top Hub Ripple-Effect Status Strip (SEA, PAE, SFO, LAX, ANC, PDX, YVR, DTW, HND, NRT).
 */

import { getAirportProfile, HOME_BASES, RIPPLE_HUBS } from '../data/airports.js';
import { getCommercialFaaEvents } from '../services/faaNas.js';
import { riskLabelPlain } from '../services/weather.js';
import { formatSyncTimestamp } from '../services/gistSync.js';
import { escapeHtml } from './builder.js';

export function getActiveTripAirports(state, activeTrip, focusedHub = null) {
  const set = new Set([state.homeBase || 'SEA', state.homeBase === 'PAE' ? 'SEA' : 'PAE']);
  for (const leg of activeTrip?.legs || []) {
    if (leg.origin) set.add(leg.origin.trim().toUpperCase());
    if (leg.dest) set.add(leg.dest.trim().toUpperCase());
  }
  if (focusedHub) set.add(focusedHub.trim().toUpperCase());
  return [...set];
}

export function getHubQuickStatus(code, state) {
  const profile = getAirportProfile(code);
  const st = state.airportStates?.[code] || {};
  const faa = st.faa || null;
  const wx = st.wx || null;
  const commercialFaa = getCommercialFaaEvents(faa);
  const hadOnlyGaFaa = Array.isArray(faa?.events) && faa.events.length > 0 && commercialFaa.length === 0;
  const risk = (hadOnlyGaFaa && !st.manualRiskOverride)
    ? (wx?.risk || profile.defaultRisk || 'LOW')
    : (st.risk || profile.defaultRisk || 'LOW');

  let tag = 'OK';
  if (commercialFaa.length > 0) {
    tag = faa.shortTag || 'FAA';
  } else if (wx?.shortTag && wx.shortTag !== 'OK') {
    tag = wx.shortTag;
  } else if (risk === 'HIGH') {
    tag = 'HIGH';
  } else if (risk === 'MOD') {
    tag = 'MOD';
  }

  return {
    code,
    risk,
    tag,
    hasFaa: commercialFaa.length > 0,
    tooltip: commercialFaa[0]?.detail || wx?.plainSummary || `${code} — ${riskLabelPlain(risk)} disruption risk`
  };
}

/**
 * Render the at-a-glance Hub Ripple-Effect Status Strip covering:
 * SEA, PAE, SFO, LAX, ANC, PDX, YVR, DTW, HND, NRT
 */
export function renderHubRippleStrip(container, state, feedRuntime, handlers) {
  const statuses = RIPPLE_HUBS.map((code) => getHubQuickStatus(code, state));
  const meltdowns = statuses.filter((s) => s.risk === 'HIGH');
  const elevated = statuses.filter((s) => s.risk === 'MOD');
  const isMobileCollapsed = Boolean(feedRuntime.rippleMobileCollapsed);

  let rippleBadge = `<span class="badge badge--go ripple-status-badge">NAS NOMINAL</span>`;
  if (meltdowns.length > 0) {
    rippleBadge = `<span class="badge badge--nogo ripple-status-badge">⚠ RIPPLE: ${meltdowns.map((m) => m.code).join(', ')}</span>`;
  } else if (elevated.length > 0) {
    rippleBadge = `<span class="badge badge--caution ripple-status-badge">WATCH: ${elevated.map((m) => m.code).join(', ')}</span>`;
  }

  container.classList.toggle('is-mobile-collapsed', isMobileCollapsed);

  container.innerHTML = `
    <div class="ripple-bar__meta">
      <span class="ripple-bar__title">HUB RIPPLE MONITOR</span>
      ${rippleBadge}
    </div>
    <div class="ripple-pills" role="list" aria-label="Major West Coast and partner hub statuses">
      ${statuses.map((hub) => `
        <button
          type="button"
          class="ripple-pill ripple-pill--${hub.risk}"
          data-ripple-hub="${hub.code}"
          title="${escapeHtml(hub.tooltip)}"
        >
          <span class="ripple-dot ripple-dot--${hub.risk}" aria-hidden="true"></span>
          <span class="ripple-code">${hub.code}</span>
          <span class="ripple-tag">${escapeHtml(hub.tag)}</span>
        </button>
      `).join('')}
    </div>
    <div class="ripple-bar__right">
      <span class="ripple-bar__ts muted mono">
        ${feedRuntime.loading ? 'Updating...' : feedRuntime.lastFetchedAt ? `WX ${formatSyncTimestamp(feedRuntime.lastFetchedAt)}` : 'Tap Refresh'}
      </span>
      <button type="button" class="btn btn--ghost btn--xs ripple-refresh-btn" data-action="ripple-refresh" ${feedRuntime.loading ? 'disabled' : ''} title="Refresh live FAA NAS & aviation weather">
        <span aria-hidden="true">↻</span>
        <span class="ripple-refresh-btn__lbl">Refresh</span>
      </button>
      <button
        type="button"
        class="btn btn--ghost btn--xs ripple-toggle-btn"
        data-action="toggle-ripple-mobile"
        aria-expanded="${String(!isMobileCollapsed)}"
        title="${isMobileCollapsed ? 'Show hub status strip' : 'Collapse hub status strip'}"
      >
        ${isMobileCollapsed ? 'Hubs ▾' : 'Hide ▴'}
      </button>
    </div>
  `;

  container.querySelectorAll('[data-ripple-hub]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onSelectRippleHub(btn.dataset.rippleHub));
  });
  container.querySelector('[data-action="ripple-refresh"]')?.addEventListener('click', handlers.onRefreshFeeds);
  container.querySelector('[data-action="toggle-ripple-mobile"]')?.addEventListener('click', () => {
    feedRuntime.rippleMobileCollapsed = !feedRuntime.rippleMobileCollapsed;
    renderHubRippleStrip(container, state, feedRuntime, handlers);
  });
}

function formatMetric(val, unit = '') {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) return '—';
  return `${val}${unit}`;
}

export function renderAirportRiskPanel(container, state, activeTrip, feedRuntime, handlers) {
  const codes = getActiveTripAirports(state, activeTrip, feedRuntime.focusedHub);
  // Put focused hub at top if user clicked a ripple hub
  if (feedRuntime.focusedHub && codes.includes(feedRuntime.focusedHub)) {
    const idx = codes.indexOf(feedRuntime.focusedHub);
    codes.splice(idx, 1);
    codes.unshift(feedRuntime.focusedHub);
  }

  const homeBaseToggleBar = `
    <div class="home-base-bar" role="group" aria-label="Home Base Origin">
      <div class="home-base-bar__header">
        <span class="home-base-bar__label">HOME BASE ORIGIN</span>
        <span class="mono muted" style="font-size:10px;">PNW OPS</span>
      </div>
      <div class="home-base-bar__pills">
        ${HOME_BASES.map((base) => `
          <button
            type="button"
            class="home-base-pill ${state.homeBase === base.code ? 'is-active' : ''}"
            data-action="select-base"
            data-base="${base.code}"
            title="${escapeHtml(base.name)}"
          >
            <span class="home-base-pill__code">${base.code}</span>
            <span class="home-base-pill__tag">${base.code === 'SEA' ? 'PRIMARY' : 'ALT'}</span>
          </button>
        `).join('')}
      </div>
    </div>
  `;

  const statusBanner = `
    <div class="feed-status-card">
      <div class="feed-status-card__row">
        <span class="mono"><strong>LIVE FEEDS:</strong> ${feedRuntime.loading ? 'Fetching FAA NAS + METAR/TAF + Open-Meteo...' : (feedRuntime.sources.length ? feedRuntime.sources.join(' • ') : 'Ready')}</span>
      </div>
      ${feedRuntime.faaNotice ? `
        <div class="feed-notice">
          ${escapeHtml(feedRuntime.faaNotice)}
        </div>
      ` : ''}
    </div>
  `;

  const cardsHtml = codes.map((code) => {
    const profile = getAirportProfile(code);
    const saved = state.airportStates[code] || {};
    const wx = saved.wx || null;
    const faa = saved.faa || null;
    const commercialFaa = getCommercialFaaEvents(faa);
    const hadOnlyGaFaa = Array.isArray(faa?.events) && faa.events.length > 0 && commercialFaa.length === 0;
    const risk = (hadOnlyGaFaa && !saved.manualRiskOverride)
      ? (wx?.risk || profile.defaultRisk || 'LOW')
      : (saved.risk || profile.defaultRisk || 'LOW');
    const wxCat = wx?.fltCat || saved.wxCat || '';
    const metar = wx?.rawOb || saved.metar || '';
    const taf = wx?.rawTaf || '';
    const userNote = saved.note || '';
    const isFocused = feedRuntime.focusedHub === code;

    const plainRiskText = wx?.plainSummary || (commercialFaa[0]?.detail
      ? `${riskLabelPlain(risk)} — FAA ${commercialFaa[0].detail}`
      : `${riskLabelPlain(risk)} — No active weather or FAA disruptions loaded`);

    const spreadVal = wx?.spreadC ?? (wx?.tempC !== null && wx?.tempC !== undefined && wx?.dewpointC !== null && wx?.dewpointC !== undefined
      ? Number((wx.tempC - wx.dewpointC).toFixed(1))
      : null);

    const windText = wx?.windKt !== null && wx?.windKt !== undefined
      ? `${Math.round(wx.windKt)}${wx.gustKt ? `G${Math.round(wx.gustKt)}` : ''} kt`
      : '—';

    return `
      <article id="airport-card-${escapeHtml(code)}" class="airport-card airport-card--${risk} ${isFocused ? 'airport-card--focused' : ''}">
        <div class="airport-card__header">
          <div>
            <div class="airport-code">
              <span>${escapeHtml(code)}</span>
              <span class="airport-role">${escapeHtml(profile.role)}</span>
              ${wxCat ? `<span class="badge badge--${wxCat === 'VFR' ? 'go' : wxCat === 'MVFR' ? 'caution' : 'nogo'}">${escapeHtml(wxCat)}</span>` : ''}
            </div>
            <div class="airport-name">${escapeHtml(profile.name)} • ${escapeHtml(profile.icao)}</div>
          </div>

          <div class="risk-toggle" role="group" aria-label="Operational risk for ${escapeHtml(code)}">
            ${['LOW', 'MOD', 'HIGH'].map((lvl) => `
              <button
                type="button"
                class="risk-toggle__btn ${risk === lvl ? 'is-active' : ''}"
                data-action="set-risk"
                data-code="${escapeHtml(code)}"
                data-risk="${lvl}"
              >${lvl}</button>
            `).join('')}
          </div>
        </div>

        <!-- PLAIN-ENGLISH HUB DISRUPTION RISK -->
        <div class="disruption-banner disruption-banner--${risk}">
          <strong>Hub Disruption Risk:</strong> ${escapeHtml(plainRiskText)}
        </div>

        <!-- FAA NAS STATUS BANNER -->
        ${commercialFaa.length ? `
          <div class="faa-alert-box faa-alert-box--${faa.severity || 'MOD'}">
            <div class="faa-alert-box__title">FAA NAS ACTIVE (${escapeHtml(faa.shortTag)})</div>
            ${commercialFaa.map((ev) => `<div>• ${escapeHtml(ev.detail)}</div>`).join('')}
          </div>
        ` : `
          <div class="faa-normal-row">
            <span class="mono muted">FAA NAS:</span>
            <span>${feedRuntime.faaOk ? 'No active Ground Stops, GDPs, or closures' : 'Not loaded (enable proxy if CORS blocked)'}</span>
          </div>
        `}

        <!-- AVIATION WEATHER METRICS GRID -->
        ${wx ? `
          <div class="wx-metrics-grid" aria-label="Current aviation weather metrics">
            <div class="wx-metric">
              <span class="wx-metric__lbl">CEILING</span>
              <span class="wx-metric__val">${wx.ceilingFt !== null && wx.ceilingFt !== undefined ? `${wx.ceilingFt} ft` : 'Unl / CLR'}</span>
            </div>
            <div class="wx-metric">
              <span class="wx-metric__lbl">VISIBILITY</span>
              <span class="wx-metric__val">${formatMetric(wx.visSm, ' SM')}</span>
            </div>
            <div class="wx-metric">
              <span class="wx-metric__lbl">WIND / GUST</span>
              <span class="wx-metric__val">${escapeHtml(windText)}</span>
            </div>
            <div class="wx-metric">
              <span class="wx-metric__lbl">T / DP (SPRD)</span>
              <span class="wx-metric__val">${wx.tempC !== null && wx.tempC !== undefined ? `${Math.round(wx.tempC)}°/${wx.dewpointC !== null && wx.dewpointC !== undefined ? `${Math.round(wx.dewpointC)}°` : '—'}${spreadVal !== null ? ` (${spreadVal}°)` : ''}` : '—'}</span>
            </div>
            <div class="wx-metric">
              <span class="wx-metric__lbl">PRECIP / WX</span>
              <span class="wx-metric__val">${wx.snowCm > 0 ? `Snow ${wx.snowCm}cm` : wx.precipMm > 0 ? `Rain ${wx.precipMm}mm` : escapeHtml(wx.wmoDesc || 'Dry')}</span>
            </div>
            <div class="wx-metric">
              <span class="wx-metric__lbl">SOURCE</span>
              <span class="wx-metric__val">${escapeHtml((wx.sources || []).join('+') || 'Live')}</span>
            </div>
          </div>
        ` : ''}

        <!-- RAW METAR / TAF -->
        ${metar || taf ? `
          <details class="metar-details" ${metar ? 'open' : ''}>
            <summary class="metar-summary">Raw METAR ${taf ? '& TAF' : ''}</summary>
            ${metar ? `<div class="metar-box">${escapeHtml(metar)}</div>` : ''}
            ${taf ? `<div class="metar-box metar-box--taf">${escapeHtml(taf)}</div>` : ''}
          </details>
        ` : ''}

        <div class="airport-intel">
          <div><strong>Ops / Bottlenecks:</strong> ${escapeHtml(profile.bottlenecks)}</div>
          <div style="margin-top:4px;"><strong>Non-Rev Intel:</strong> ${escapeHtml(profile.nonRevTip)}</div>
        </div>

        <div class="field">
          <label class="field__label" for="note-${escapeHtml(code)}">Station / Gate / Lounge Notes (Synced)</label>
          <textarea
            id="note-${escapeHtml(code)}"
            class="input textarea airport-note-input"
            rows="2"
            data-airport-note="${escapeHtml(code)}"
            placeholder="Add gate agent notes, GDP delays, parking or hotel backup..."
          >${escapeHtml(userNote)}</textarea>
        </div>
      </article>
    `;
  }).join('');

  container.innerHTML = homeBaseToggleBar + statusBanner + cardsHtml;

  container.querySelectorAll('[data-action="select-base"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (handlers.onSelectBase) handlers.onSelectBase(btn.dataset.base);
    });
  });

  container.querySelectorAll('[data-action="set-risk"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handlers.onSetAirportRisk(btn.dataset.code, btn.dataset.risk);
    });
  });

  container.querySelectorAll('[data-airport-note]').forEach((textarea) => {
    textarea.addEventListener('blur', () => {
      handlers.onSetAirportNote(textarea.dataset.airportNote, textarea.value);
    });
  });
}
