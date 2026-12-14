/**
 * Right / Bottom Panel: Airport & Weather Risk Intelligence
 * + Top Hub Ripple-Effect Status Strip (SEA, PAE, SFO, LAX, ANC, PDX, YVR, DTW, HND, NRT).
 */

import { getAirportProfile, HOME_BASES, RIPPLE_HUBS } from '../data/airports.js';
import { getCommercialFaaEvents } from '../services/faaNas.js';
import {
  riskLabelPlain,
  celsiusToFahrenheit,
  celsiusDeltaToFahrenheit,
  cmToInches,
  mmToInches,
  METAR_STALE_MINUTES,
  parseMetarTimestamp,
  formatRelativeAge,
  formatAirportLocalAndZulu,
  formatPageUpdatedTimestamp,
  formatForecastTimestamp,
  computeWeatherHorizon,
  evaluateExtendedDateForecast
} from '../services/weather.js';
import { formatSyncTimestamp } from '../services/gistSync.js';
import { escapeHtml } from './builder.js';

export function getActiveTripAirports(state, activeTrip, focusedHub = null) {
  const ordered = [];
  const add = (raw) => {
    const clean = String(raw || '').trim().toUpperCase();
    if (clean && !ordered.includes(clean)) ordered.push(clean);
  };

  // 1. User-pinned custom airports appear at the very top of the station list
  for (const code of state?.customWxAirports || []) {
    add(code);
  }

  // 2. Active trip leg airports
  for (const leg of activeTrip?.legs || []) {
    if (leg.origin) add(leg.origin);
    if (leg.dest) add(leg.dest);
  }

  // 3. Primary home base (only include alternate PAE/SEA when active in trip or selected as primary)
  const primaryBase = state?.homeBase === 'PAE' ? 'PAE' : 'SEA';
  add(primaryBase);

  // 4. Focused hub (e.g., clicked from Hub Ripple Monitor when not already shown)
  if (focusedHub) add(focusedHub);

  return ordered;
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

export function isNetworkHubDisrupted(hub) {
  if (!hub || hub.risk === 'LOW') return false;
  if (hub.hasFaa || hub.risk === 'HIGH') return true;
  const tag = String(hub.tag || '').toUpperCase();
  return /(IFR|LIFR|FOG|GUST|WIND|DE-ICE|ICING|TS|SNOW|FZ|GS|GDP|DLY|CLSD)/.test(tag);
}

function getOrderedTripRippleCodes(state, activeTrip) {
  const ordered = [];
  const add = (raw) => {
    const clean = String(raw || '').trim().toUpperCase();
    if (clean.length === 3 && !ordered.includes(clean)) ordered.push(clean);
  };

  const legs = Array.isArray(activeTrip?.legs) ? activeTrip.legs : [];
  const primaryLegs = legs.filter((l) => (l.planSlot || 'A') === 'A');
  const backupLegs = legs.filter((l) => (l.planSlot || 'A') !== 'A');

  // 1. Primary Plan A origin, gateways, and destination
  for (const leg of primaryLegs) {
    add(leg.origin);
    add(leg.dest);
  }
  // 2. Alternate gateways & backup co-terminals across Plans B–D
  for (const leg of backupLegs) {
    add(leg.origin);
    add(leg.dest);
  }

  if (ordered.length === 0) {
    add(state?.homeBase === 'PAE' ? 'PAE' : 'SEA');
  }

  return ordered;
}

/**
 * Render the Trip-First Hub Ripple-Effect Status Strip:
 * - Prioritizes active trip origin, destination, and alternate gateways first.
 * - Surfaces non-trip network hubs ONLY when experiencing active disruption (IFR, FOG, GUST, GDP/GS, etc.).
 * - Provides a clean "All Hubs (N) ▾" expander for the full network view.
 */
export function renderHubRippleStrip(container, state, feedRuntime, handlers = {}) {
  const activeTrip = handlers.activeTrip ||
    state?.trips?.find((t) => t.id === state.activeTripId) ||
    state?.trips?.[0] ||
    null;

  const tripCodes = getOrderedTripRippleCodes(state, activeTrip);
  const tripSet = new Set(tripCodes);

  const tripStatuses = tripCodes.map((code) => ({
    ...getHubQuickStatus(code, state),
    isTripStation: true
  }));

  const nonTripCodes = RIPPLE_HUBS.filter((code) => !tripSet.has(code));
  const nonTripStatuses = nonTripCodes.map((code) => ({
    ...getHubQuickStatus(code, state),
    isTripStation: false
  }));

  const disruptedNetwork = nonTripStatuses.filter((s) => isNetworkHubDisrupted(s));
  const quietNetwork = nonTripStatuses.filter((s) => !isNetworkHubDisrupted(s));

  const totalUniqueHubs = tripStatuses.length + nonTripStatuses.length;
  const showAll = Boolean(feedRuntime.rippleShowAllHubs);
  const isMobileCollapsed = Boolean(feedRuntime.rippleMobileCollapsed);

  const allRelevantAlerts = [
    ...tripStatuses.filter((s) => s.risk !== 'LOW'),
    ...disruptedNetwork
  ];
  const meltdowns = allRelevantAlerts.filter((s) => s.risk === 'HIGH');
  const elevated = allRelevantAlerts.filter((s) => s.risk === 'MOD');

  const nasDot = typeof document !== 'undefined' ? document.getElementById('mobile-nav-nas-dot') : null;
  if (nasDot) {
    const worst = meltdowns.length > 0 ? 'HIGH' : elevated.length > 0 ? 'MOD' : 'LOW';
    nasDot.className = `mobile-nav__nas-dot mobile-nav__nas-dot--${worst}`;
  }

  container.classList.toggle('is-mobile-collapsed', isMobileCollapsed);

  const renderPill = (hub) => {
    const isDisrupted = hub.risk === 'HIGH' || (hub.risk === 'MOD' && (hub.isTripStation || isNetworkHubDisrupted(hub)));
    const toneCls = hub.risk === 'HIGH'
      ? 'ripple-pill--HIGH'
      : isDisrupted
        ? 'ripple-pill--MOD'
        : 'ripple-pill--LOW';
    return `
      <button
        type="button"
        class="ripple-pill ${toneCls} ${hub.isTripStation ? 'ripple-pill--trip' : 'ripple-pill--net'}"
        data-ripple-hub="${escapeHtml(hub.code)}"
        title="${escapeHtml(hub.tooltip)}"
      >
        <span class="ripple-dot ripple-dot--${isDisrupted ? hub.risk : 'LOW'}" aria-hidden="true"></span>
        <span class="ripple-code">${escapeHtml(hub.code)}</span>
        <span class="ripple-tag">${escapeHtml(hub.tag)}</span>
      </button>
    `;
  };

  const visibleNetwork = showAll ? [...disruptedNetwork, ...quietNetwork] : disruptedNetwork;
  const mobileAlertSummary = meltdowns.length > 0
    ? `<span class="ripple-mobile-summary ripple-mobile-summary--HIGH mono">${escapeHtml(meltdowns.slice(0, 2).map((m) => `${m.code} ${m.tag}`).join(' · '))}</span>`
    : elevated.length > 0
      ? `<span class="ripple-mobile-summary ripple-mobile-summary--MOD mono">${escapeHtml(elevated.slice(0, 2).map((m) => `${m.code} ${m.tag}`).join(' · '))}</span>`
      : `<span class="ripple-mobile-summary ripple-mobile-summary--LOW mono">● Clear</span>`;

  container.innerHTML = `
    <div class="ripple-bar__meta">
      <span class="ripple-bar__title">TRIP &amp; NAS</span>
      ${mobileAlertSummary}
    </div>
    <div class="ripple-pills" role="list" aria-label="Trip stations and active network hub disruptions">
      ${tripStatuses.map(renderPill).join('')}
      ${visibleNetwork.length > 0 ? `
        <span class="ripple-divider" aria-hidden="true"></span>
        <span class="ripple-group-lbl mono">${showAll ? 'NETWORK' : 'NAS ALERTS'}</span>
        ${visibleNetwork.map(renderPill).join('')}
      ` : ''}
      ${quietNetwork.length > 0 ? `
        <button
          type="button"
          class="ripple-expand-btn mono ${showAll ? 'is-expanded' : ''}"
          data-action="toggle-all-ripple-hubs"
          aria-expanded="${String(showAll)}"
          title="${showAll ? 'Hide nominal non-trip network hubs' : `Show all ${totalUniqueHubs} monitored hubs including nominal stations`}"
        >
          ${showAll ? `Hide Nominal ▴` : `All Hubs (${totalUniqueHubs}) ▾`}
        </button>
      ` : ''}
    </div>
    <div class="ripple-bar__right">
      <span class="ripple-bar__ts muted mono">
        ${feedRuntime.loading ? 'Updating…' : feedRuntime.lastFetchedAt ? `WX ${formatSyncTimestamp(feedRuntime.lastFetchedAt)}` : 'Live WX'}
      </span>
      <button type="button" class="btn btn--ghost btn--xs ripple-refresh-btn" data-action="ripple-refresh" ${feedRuntime.loading ? 'disabled' : ''} title="Refresh live FAA NAS &amp; aviation weather">
        <span aria-hidden="true">↻</span>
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
    btn.addEventListener('click', () => handlers.onSelectRippleHub?.(btn.dataset.rippleHub));
  });
  container.querySelector('[data-action="toggle-all-ripple-hubs"]')?.addEventListener('click', () => {
    feedRuntime.rippleShowAllHubs = !feedRuntime.rippleShowAllHubs;
    renderHubRippleStrip(container, state, feedRuntime, handlers);
  });
  container.querySelector('[data-action="ripple-refresh"]')?.addEventListener('click', () => {
    if (handlers.onRefreshFeeds) handlers.onRefreshFeeds();
  });
  container.querySelector('[data-action="toggle-ripple-mobile"]')?.addEventListener('click', () => {
    feedRuntime.rippleMobileCollapsed = !feedRuntime.rippleMobileCollapsed;
    renderHubRippleStrip(container, state, feedRuntime, handlers);
  });
}

function formatMetric(val, unit = '') {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) return '—';
  return `${val}${unit}`;
}

function buildStationThreatHeadline({ wx, wxCat, commercialFaa, faa, risk, manualOverride }) {
  if (commercialFaa.length > 0) {
    return `FAA ${faa?.shortTag || 'Alert'} • ${commercialFaa[0].detail}`;
  }
  if (Array.isArray(wx?.flags) && wx.flags.length > 0) {
    return wx.flags.slice(0, 2).join(' • ');
  }
  if (manualOverride && risk !== 'LOW') {
    return `Manual ${riskLabelPlain(risk)} disruption watch active`;
  }
  if (wx) {
    const cat = wxCat || 'VFR';
    const wind = wx.gustKt >= 18
      ? ` • Gusts ${Math.round(wx.gustKt)} kt`
      : '';
    return `${cat} • No active FAA delays${wind}`;
  }
  return 'No active FAA or weather alerts loaded';
}

function renderRiskSignalMeter(risk, isManual = false) {
  const levelNum = risk === 'HIGH' ? 3 : risk === 'MOD' ? 2 : 1;
  const label = risk === 'HIGH' ? 'HIGH' : risk === 'MOD' ? 'MOD' : 'LOW';
  const tip = `${riskLabelPlain(risk)} disruption risk${isManual ? ' (manual override)' : ''}`;
  return `
    <span class="risk-meter risk-meter--${escapeHtml(risk)}" title="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}">
      <span class="risk-meter__bars" aria-hidden="true">
        <span class="risk-meter__bar ${levelNum >= 1 ? 'is-lit' : ''}"></span>
        <span class="risk-meter__bar ${levelNum >= 2 ? 'is-lit' : ''}"></span>
        <span class="risk-meter__bar ${levelNum >= 3 ? 'is-lit' : ''}"></span>
      </span>
      <span class="risk-meter__lbl mono">${label}${isManual ? '*' : ''}</span>
    </span>
  `;
}

function findFutureForecastLegForAirport(code, activeTrip, nowMs) {
  const legs = Array.isArray(activeTrip?.legs) ? activeTrip.legs : [];
  if (!legs.length) return null;
  const touching = [];
  for (const leg of legs) {
    const o = String(leg.origin || '').trim().toUpperCase();
    const d = String(leg.dest || '').trim().toUpperCase();
    if (o === code) {
      touching.push({ date: leg.depDate || activeTrip.startDate || activeTrip.date || '', time: leg.dep || leg.depTime || '' });
    }
    if (d === code) {
      touching.push({ date: leg.arrDate || leg.depDate || activeTrip.startDate || activeTrip.date || '', time: leg.arr || leg.arrTime || '' });
    }
  }
  if (!touching.length) return null;

  // Only switch the card into Forecast mode when ALL active-trip legs at this airport are in the >36h..14d extended forecast window
  const horizons = touching.map((t) => ({ ...t, horizon: computeWeatherHorizon(t.date, t.time, nowMs) }));
  if (!horizons.every((h) => h.horizon.window === 'extended')) return null;
  horizons.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.time).localeCompare(String(b.time)));
  return horizons[0];
}

function buildStationTimingBadgeHtml({ wx, metar, profile, futureLeg = null, nowMs = Date.now() }) {
  const tzOpts = {
    tz: wx?.timezone || profile?.tz || '',
    utcOffsetSeconds: wx?.utcOffsetSeconds ?? null,
    lon: typeof profile?.lon === 'number' ? profile.lon : null
  };

  const metarInfo = parseMetarTimestamp(metar, nowMs);
  const fetchedMs = wx?.fetchedAt ? Date.parse(wx.fetchedAt) : NaN;
  const fetchAgeMin = !Number.isNaN(fetchedMs) ? Math.max(0, Math.round((nowMs - fetchedMs) / 60000)) : null;
  const hasFreshOpenMeteo = Boolean(
    wx &&
    (wx.primarySource === 'Open-Meteo' || (Array.isArray(wx.sources) && wx.sources.some((s) => /open-meteo/i.test(s)))) &&
    fetchAgeMin !== null &&
    fetchAgeMin <= METAR_STALE_MINUTES
  );

  // Future-trip forecast context (>36h to 14d with Open-Meteo daily forecast available)
  if (futureLeg && wx?.daily?.[futureLeg.date]) {
    const fcstLabel = formatForecastTimestamp(futureLeg.date, futureLeg.time, tzOpts);
    return {
      metarInfo,
      isForecastMode: true,
      hasFreshOpenMeteo,
      html: `<div class="station-timing-row mono"><span class="station-timing-text station-timing-text--forecast">${escapeHtml(fcstLabel)}</span></div>`
    };
  }

  if (!wx && !metarInfo.valid) {
    return { metarInfo, isForecastMode: false, hasFreshOpenMeteo: false, html: '' };
  }

  // Stale METAR (>90 min old or day-of-month mismatch): flag explicitly with amber badge, never call "Current"
  if (metarInfo.valid && metarInfo.isStale) {
    const metarFmt = formatAirportLocalAndZulu(metarInfo.obsMs, tzOpts);
    const staleBadge = `<span class="stale-metar-badge mono" title="Raw METAR ${escapeHtml(metarInfo.rawToken)} observed ${escapeHtml(metarFmt.localLabel)} (${escapeHtml(metarInfo.zuluLabel)}) — ${escapeHtml(metarInfo.ageLabel)}">Stale METAR (${escapeHtml(metarInfo.ageLabel)})</span>`;

    if (hasFreshOpenMeteo) {
      const omFmt = formatAirportLocalAndZulu(fetchedMs, tzOpts);
      const omAge = formatRelativeAge(fetchAgeMin);
      return {
        metarInfo,
        isForecastMode: false,
        hasFreshOpenMeteo: true,
        html: `
          <div class="station-timing-row mono">
            <span class="station-timing-text">Live Obs • ${escapeHtml(omFmt.localLabel)} (${escapeHtml(omFmt.zuluLabel)}) • ${escapeHtml(omAge)}</span>
            ${staleBadge}
          </div>
        `
      };
    }

    return {
      metarInfo,
      isForecastMode: false,
      hasFreshOpenMeteo: false,
      html: `
        <div class="station-timing-row mono">
          ${staleBadge}
          <span class="station-timing-text">${escapeHtml(metarFmt.localLabel)} (${escapeHtml(metarInfo.zuluLabel)})</span>
        </div>
      `
    };
  }

  // Fresh live METAR observation
  if (metarInfo.valid) {
    const metarFmt = formatAirportLocalAndZulu(metarInfo.obsMs, tzOpts);
    return {
      metarInfo,
      isForecastMode: false,
      hasFreshOpenMeteo,
      html: `
        <div class="station-timing-row mono">
          <span class="station-timing-text">Live Obs • ${escapeHtml(metarFmt.localLabel)} (${escapeHtml(metarInfo.zuluLabel)}) • ${escapeHtml(metarInfo.ageLabel)}</span>
        </div>
      `
    };
  }

  // Open-Meteo / live observation without METAR string
  if (!Number.isNaN(fetchedMs)) {
    const omFmt = formatAirportLocalAndZulu(fetchedMs, tzOpts);
    const omAge = formatRelativeAge(fetchAgeMin);
    if (fetchAgeMin > METAR_STALE_MINUTES) {
      return {
        metarInfo,
        isForecastMode: false,
        hasFreshOpenMeteo: false,
        html: `
          <div class="station-timing-row mono">
            <span class="stale-metar-badge mono">Stale Obs (${escapeHtml(omAge)})</span>
            <span class="station-timing-text">${escapeHtml(omFmt.localLabel)} (${escapeHtml(omFmt.zuluLabel)})</span>
          </div>
        `
      };
    }
    return {
      metarInfo,
      isForecastMode: false,
      hasFreshOpenMeteo: true,
      html: `
        <div class="station-timing-row mono">
          <span class="station-timing-text">Live Obs • ${escapeHtml(omFmt.localLabel)} (${escapeHtml(omFmt.zuluLabel)}) • ${escapeHtml(omAge)}</span>
        </div>
      `
    };
  }

  return { metarInfo, isForecastMode: false, hasFreshOpenMeteo: false, html: '' };
}

export function renderAirportRiskPanel(container, state, activeTrip, feedRuntime, handlers, { nowMs = Date.now() } = {}) {
  const riskSubEl = typeof document !== 'undefined' ? document.getElementById('risk-conditions-sub') : null;
  if (riskSubEl) {
    const subLabel = feedRuntime?.loading
      ? 'Updating live conditions…'
      : feedRuntime?.lastFetchedAt
        ? (formatPageUpdatedTimestamp(feedRuntime.lastFetchedAt) || `Page Updated • ${formatSyncTimestamp(feedRuntime.lastFetchedAt)}`)
        : 'Live Obs & FAA NAS';
    riskSubEl.innerHTML = `<span class="panel-conditions-dot ${feedRuntime?.loading ? 'is-busy' : ''}" aria-hidden="true"></span><span>${escapeHtml(subLabel)}</span>`;
  }

  const codes = getActiveTripAirports(state, activeTrip, feedRuntime.focusedHub);
  const customSet = new Set(
    (state.customWxAirports || []).map((c) => String(c || '').trim().toUpperCase()).filter(Boolean)
  );

  if (feedRuntime.focusedHub && !customSet.has(feedRuntime.focusedHub)) {
    const baseAndTrip = new Set([state.homeBase === 'PAE' ? 'PAE' : 'SEA']);
    for (const leg of activeTrip?.legs || []) {
      if (leg.origin) baseAndTrip.add(leg.origin.trim().toUpperCase());
      if (leg.dest) baseAndTrip.add(leg.dest.trim().toUpperCase());
    }
    if (!baseAndTrip.has(feedRuntime.focusedHub) && codes.includes(feedRuntime.focusedHub)) {
      const idx = codes.indexOf(feedRuntime.focusedHub);
      codes.splice(idx, 1);
      const insertAt = [...customSet].filter((c) => codes.includes(c)).length;
      codes.splice(insertAt, 0, feedRuntime.focusedHub);
    }
  }

  const manualLookupBar = `
    <form id="manual-wx-form" class="manual-wx-bar" autocomplete="off">
      <div class="manual-wx-bar__header">
        <span class="manual-wx-bar__label">MANUAL AIRPORT CHECK</span>
        <span class="muted mono" style="font-size:10px;">IATA / ICAO</span>
      </div>
      <div class="manual-wx-bar__row">
        <input
          id="manual-wx-airport-input"
          type="text"
          class="input manual-wx-bar__input"
          maxlength="4"
          placeholder="Airport code (e.g. SFO, DEN, HND)"
          value="${escapeHtml(feedRuntime.manualLookupDraft || '')}"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          aria-label="Check any airport code (IATA or ICAO)"
          ${feedRuntime.manualLookupLoading ? 'disabled' : ''}
        />
        <button
          type="submit"
          id="btn-manual-wx-check"
          class="btn btn--primary btn--sm manual-wx-bar__btn"
          ${feedRuntime.manualLookupLoading ? 'disabled' : ''}
        >${feedRuntime.manualLookupLoading ? 'Checking…' : 'Check WX/FAA'}</button>
      </div>
      ${feedRuntime.manualLookupStatus ? `
        <div id="manual-wx-status" class="lookup-status lookup-status--${escapeHtml(feedRuntime.manualLookupKind || 'idle')}">
          ${escapeHtml(feedRuntime.manualLookupStatus)}
        </div>
      ` : ''}
    </form>
  `;

  const noticeBanner = feedRuntime.faaNotice ? `
    <div class="feed-status-card">
      <div class="feed-notice">
        ${escapeHtml(feedRuntime.faaNotice)}
      </div>
    </div>
  ` : '';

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
    const wxCat = (wx?.fltCat || saved.wxCat || '').toUpperCase();
    const metar = wx?.rawOb || saved.metar || '';
    const taf = wx?.rawTaf || '';
    const userNote = saved.note || '';
    const isFocused = feedRuntime.focusedHub === code;
    const isCustom = customSet.has(code);
    const hasManualOverride = Boolean(saved.manualRiskOverride);
    const autoOpenDetails = risk === 'MOD' || risk === 'HIGH' || isFocused;

    const futureLeg = findFutureForecastLegForAirport(code, activeTrip, nowMs);
    const timing = buildStationTimingBadgeHtml({ wx, metar, profile, futureLeg, nowMs });
    const futureFcst = timing.isForecastMode && futureLeg
      ? evaluateExtendedDateForecast(code, futureLeg.date, saved)
      : null;

    const threatHeadline = futureFcst && !hasManualOverride
      ? futureFcst.summary
      : buildStationThreatHeadline({
        wx,
        wxCat,
        commercialFaa,
        faa,
        risk,
        manualOverride: saved.manualRiskOverride
      });

    const tempF = celsiusToFahrenheit(wx?.tempC);
    const dewpointF = celsiusToFahrenheit(wx?.dewpointC);
    const spreadF = tempF !== null && dewpointF !== null
      ? tempF - dewpointF
      : celsiusDeltaToFahrenheit(wx?.spreadC);
    const snowIn = wx?.snowCm > 0 ? cmToInches(wx.snowCm) : 0;
    const precipIn = wx?.precipMm > 0 ? mmToInches(wx.precipMm) : 0;

    const windText = wx?.windKt !== null && wx?.windKt !== undefined
      ? `${Math.round(wx.windKt)}${wx.gustKt ? `G${Math.round(wx.gustKt)}` : ''} kt`
      : '—';

    const catClass = !wxCat
      ? 'flt-cat--none'
      : wxCat === 'VFR'
        ? 'flt-cat--vfr'
        : wxCat === 'MVFR'
          ? 'flt-cat--mvfr'
          : 'flt-cat--ifr';

    return `
      <article id="airport-card-${escapeHtml(code)}" class="airport-card airport-card--clean airport-card--${risk} ${isFocused ? 'airport-card--focused' : ''} ${isCustom ? 'airport-card--custom' : ''}">
        <div class="station-head">
          <div class="station-head__left">
            <span class="station-code mono">${escapeHtml(code)}</span>
            ${wxCat ? `<span class="flt-cat ${catClass} mono">${escapeHtml(wxCat)}</span>` : ''}
            ${profile.commuter && ['EXTREME', 'HIGH'].includes(profile.commuter.commuterTier)
              ? `<span class="station-commuter-tag" title="${escapeHtml(profile.commuter.note || 'High employee/crew commuter hub')}">Commuter</span>`
              : ''
            }
          </div>
          <div class="station-head__right">
            ${renderRiskSignalMeter(risk, hasManualOverride)}
            ${isCustom ? `
              <button
                type="button"
                class="airport-remove-btn"
                data-action="remove-custom-wx"
                data-code="${escapeHtml(code)}"
                title="Remove ${escapeHtml(code)} from pinned stations"
                aria-label="Remove ${escapeHtml(code)}"
              >&times;</button>
            ` : ''}
          </div>
        </div>

        <div class="station-subname">
          <span>${escapeHtml(profile.name)} · <span class="mono">${escapeHtml(profile.icao)}</span></span>
        </div>
        ${timing.html}

        <div class="station-threat-line station-threat-line--${risk}">
          ${escapeHtml(threatHeadline)}
        </div>

        ${userNote && !autoOpenDetails ? `
          <div class="station-note-preview" title="${escapeHtml(userNote)}">✎ ${escapeHtml(userNote)}</div>
        ` : ''}

        <details class="station-details" ${autoOpenDetails ? 'open' : ''}>
          <summary class="station-details__summary">
            <span>Raw METAR &amp; Details</span>
            <span class="station-details__chev" aria-hidden="true">▾</span>
          </summary>

          <div class="station-details__body">
            ${commercialFaa.length ? `
              <div class="faa-alert-box faa-alert-box--${faa.severity || 'MOD'}">
                <div class="faa-alert-box__title">FAA NAS ACTIVE (${escapeHtml(faa.shortTag)})</div>
                ${commercialFaa.map((ev) => `<div>• ${escapeHtml(ev.detail)}</div>`).join('')}
              </div>
            ` : `
              <div class="faa-normal-row">
                <span class="mono quiet">FAA NAS:</span>
                <span class="muted">${feedRuntime.faaOk
                  ? 'Normal ops — no active Ground Stops or GDPs'
                  : feedRuntime.loading
                    ? 'Checking live FAA NAS…'
                    : feedRuntime.faaNotice
                      ? 'Unavailable (offline or upstream FAA timeout)'
                      : 'Pending live refresh'
                }</span>
              </div>
            `}

            ${wx ? `
              <div class="wx-block-eyebrow mono">${timing.metarInfo?.isStale && timing.hasFreshOpenMeteo ? 'LIVE OBSERVATION (OPEN-METEO)' : 'LIVE OBSERVATION'}</div>
              <div class="wx-metrics-grid" aria-label="Current aviation weather metrics">
                <div class="wx-metric">
                  <span class="wx-metric__lbl">CEILING</span>
                  <span class="wx-metric__val">${wx.ceilingFt !== null && wx.ceilingFt !== undefined ? `${wx.ceilingFt} ft` : 'Unl / CLR'}</span>
                </div>
                <div class="wx-metric">
                  <span class="wx-metric__lbl">VISIBILITY</span>
                  <span class="wx-metric__val">${formatMetric(wx.visSm, ' mi')}</span>
                </div>
                <div class="wx-metric">
                  <span class="wx-metric__lbl">WIND / GUST</span>
                  <span class="wx-metric__val">${escapeHtml(windText)}</span>
                </div>
                <div class="wx-metric">
                  <span class="wx-metric__lbl">T / DP (SPRD)</span>
                  <span class="wx-metric__val">${tempF !== null ? `${tempF}°F/${dewpointF !== null ? `${dewpointF}°F` : '—'}${spreadF !== null ? ` (${spreadF}°F)` : ''}` : '—'}</span>
                </div>
                <div class="wx-metric">
                  <span class="wx-metric__lbl">PRECIP / WX</span>
                  <span class="wx-metric__val">${snowIn > 0 ? `Snow ${snowIn} in` : precipIn > 0 ? `Rain ${precipIn} in` : escapeHtml(wx.wmoDesc || 'Dry')}</span>
                </div>
                <div class="wx-metric">
                  <span class="wx-metric__lbl">SOURCE</span>
                  <span class="wx-metric__val">${escapeHtml((wx.sources || []).join('+') || 'Live')}</span>
                </div>
              </div>
            ` : ''}

            ${metar || taf ? `
              <div class="metar-stack">
                ${metar ? `
                  ${timing.metarInfo?.isStale ? `<div class="wx-block-eyebrow wx-block-eyebrow--warn mono">RAW METAR (STALE • ${escapeHtml(timing.metarInfo.ageLabel)})</div>` : ''}
                  <div class="metar-box">${escapeHtml(metar)}</div>
                ` : ''}
                ${taf ? `
                  <div class="wx-block-eyebrow mono">TAF TERMINAL FORECAST</div>
                  <div class="metar-box metar-box--taf">${escapeHtml(taf)}</div>
                ` : ''}
              </div>
            ` : ''}

            <div class="airport-intel">
              <div><strong>Ops:</strong> ${escapeHtml(profile.bottlenecks)}</div>
              ${profile.commuter ? `
                <div class="airport-commuter-intel">
                  <strong>Commuter${profile.commuter.crewBases?.length ? ` (${escapeHtml(profile.commuter.crewBases.join(', '))})` : ''}:</strong> ${escapeHtml(profile.commuter.note)}
                </div>
              ` : ''}
              <div><strong>Non-Rev Tip:</strong> ${escapeHtml(profile.nonRevTip)}</div>
            </div>

            <div class="station-override-row">
              <span class="station-override-lbl mono">Risk Override</span>
              <div class="segmented segmented--xs" role="group" aria-label="Manual risk override for ${escapeHtml(code)}">
                <button
                  type="button"
                  class="segmented__btn ${!hasManualOverride ? 'is-active' : ''}"
                  data-action="set-risk"
                  data-code="${escapeHtml(code)}"
                  data-risk="AUTO"
                >Auto</button>
                ${['LOW', 'MOD', 'HIGH'].map((lvl) => `
                  <button
                    type="button"
                    class="segmented__btn ${hasManualOverride && risk === lvl ? 'is-active' : ''}"
                    data-action="set-risk"
                    data-code="${escapeHtml(code)}"
                    data-risk="${lvl}"
                  >${lvl}</button>
                `).join('')}
              </div>
            </div>

            <div class="field">
              <label class="field__label" for="note-${escapeHtml(code)}">Station / Gate Notes (Synced)</label>
              <textarea
                id="note-${escapeHtml(code)}"
                class="input textarea airport-note-input"
                rows="2"
                data-airport-note="${escapeHtml(code)}"
                placeholder="Gate agent notes, lounge, parking or hotel backup..."
              >${escapeHtml(userNote)}</textarea>
            </div>
          </div>
        </details>
      </article>
    `;
  }).join('');

  container.innerHTML = manualLookupBar + noticeBanner + cardsHtml;

  const manualInput = container.querySelector('#manual-wx-airport-input');
  manualInput?.addEventListener('input', (e) => {
    const upper = String(e.target.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    if (e.target.value !== upper) e.target.value = upper;
    feedRuntime.manualLookupDraft = upper;
  });

  container.querySelector('#manual-wx-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = manualInput?.value || feedRuntime.manualLookupDraft || '';
    if (handlers.onCheckManualAirport) handlers.onCheckManualAirport(raw);
  });

  container.querySelectorAll('[data-action="remove-custom-wx"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (handlers.onRemoveCustomAirport) handlers.onRemoveCustomAirport(btn.dataset.code);
    });
  });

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
