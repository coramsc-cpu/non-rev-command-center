/**
 * On-Demand Auto-Build Routes Modal Renderer (AeroDataBox Origin → Dest Discovery).
 * Works identically on desktop and mobile inside #modal-auto-build.
 */

import { normalizeDateISO } from './datePicker.js';
import { resolveZedPortal } from '../data/zedCarriers.js';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildZedCopyRef(flight = '', origin = '', dest = '', depDate = '') {
  const flt = String(flight || '').trim().toUpperCase();
  const o = String(origin || '').trim().toUpperCase();
  const d = String(dest || '').trim().toUpperCase();
  const dt = normalizeDateISO(depDate);
  return [flt, o && d ? `${o}-${d}` : '', dt].filter(Boolean).join(' ');
}

/**
 * Render clickable ZED ticketing portal pills (`myIDTravel ↗`, `ID90 Travel ↗`, `AS Metal`, `No AS ZED`, `J-ZED`)
 * for any flight leg or candidate flight option.
 */
export function renderZedPortalPills(
  flightOrCarrier,
  {
    savedCarriers = [],
    portalUrls = null,
    copyText = '',
    origin = '',
    planSlot = 'A',
    showOwnMetal = false,
    ownMetalOnFallbackOnly = true,
    compact = false,
    showJZed = true
  } = {}
) {
  const info = resolveZedPortal(flightOrCarrier, { savedCarriers, portalUrls });
  if (!info.code) return '';

  const warnSuffix = info.warning ? ` • ⚠ ${info.warning}` : '';
  const jZedTag = showJZed && info.jZed && info.portal !== 'OWN_METAL' && info.portal !== 'NONE'
    ? `<span class="zed-j-tag" title="Business/First (J-Class) ZED eligible on ${escapeHtml(info.name)}">J-ZED</span>`
    : '';
  const warnTag = info.warning
    ? `<span class="zed-warn-tag" title="${escapeHtml(info.warning)}">⚠</span>`
    : '';

  if (info.portal === 'OWN_METAL') {
    const isFallbackSlot = planSlot && planSlot !== 'A';
    if (!showOwnMetal && !(ownMetalOnFallbackOnly && isFallbackSlot)) {
      return '';
    }
    return `<span class="zed-portal-pills"><span class="zed-portal-pill zed-portal-pill--own" title="${escapeHtml(info.name)} — Alaska Group Own Metal (no ZED ticket required)">AS Metal</span></span>`;
  }

  if (info.portal === 'NONE') {
    return `
      <span class="zed-portal-pills">
        <button
          type="button"
          class="zed-portal-pill zed-portal-pill--none"
          data-action="open-zed-for-carrier"
          data-carrier-code="${escapeHtml(info.code)}"
          data-carrier-name="${escapeHtml(info.name)}"
          data-airport="${escapeHtml(origin)}"
          title="${escapeHtml(info.code)} is not in Alaska's ZED directory — click to verify or assign a portal manually"
        >No AS ZED</button>
      </span>
    `;
  }

  const parts = [];
  if (info.portal === 'ID90' || info.portal === 'BOTH') {
    const label = info.portal === 'BOTH' || compact ? 'ID90 ↗' : 'ID90 Travel ↗';
    parts.push(`
      <a
        class="zed-portal-pill zed-portal-pill--id90"
        href="${escapeHtml(info.portalUrls.id90)}"
        target="_blank"
        rel="noopener noreferrer"
        data-zed-ticket-portal="id90"
        data-zed-portal-name="ID90 Travel"
        data-zed-copy="${escapeHtml(copyText)}"
        title="Open ID90 Travel to ticket ${escapeHtml(info.name)} (${escapeHtml(info.code)})${copyText ? ` & copy ${escapeHtml(copyText)}` : ''}${escapeHtml(warnSuffix)}"
      >${label}</a>
    `);
  }

  if (info.portal === 'MYID' || info.portal === 'BOTH') {
    const label = 'myIDTravel ↗';
    parts.push(`
      <a
        class="zed-portal-pill zed-portal-pill--myid"
        href="${escapeHtml(info.portalUrls.myid)}"
        target="_blank"
        rel="noopener noreferrer"
        data-zed-ticket-portal="myid"
        data-zed-portal-name="myIDTravel"
        data-zed-copy="${escapeHtml(copyText)}"
        title="Open myIDTravel to ticket ${escapeHtml(info.name)} (${escapeHtml(info.code)})${copyText ? ` & copy ${escapeHtml(copyText)}` : ''}${escapeHtml(warnSuffix)}"
      >${label}</a>
    `);
  }

  if (jZedTag) parts.push(jZedTag);
  if (warnTag) parts.push(warnTag);

  return `<span class="zed-portal-pills">${parts.join('')}</span>`;
}

function isOptionZedOrOwnMetal(opt, savedCarriers, portalUrls) {
  const legs = Array.isArray(opt?.legs) ? opt.legs : [];
  if (!legs.length) return false;
  return legs.every((leg) => {
    const info = resolveZedPortal(leg.carrier || leg.flight, { savedCarriers, portalUrls });
    return info.portal !== 'NONE';
  });
}

function renderCandidatePortalBadges(opt, savedCarriers, portalUrls) {
  const legs = Array.isArray(opt?.legs) ? opt.legs : [];
  if (!legs.length) return '';

  // For multi-leg routes, show pills for non-own-metal legs (or AS Metal if all own metal)
  const partnerLegs = legs.filter((l) => resolveZedPortal(l.carrier || l.flight, { savedCarriers, portalUrls }).portal !== 'OWN_METAL');
  const targetLegs = partnerLegs.length > 0 ? partnerLegs : [legs[0]];
  const seenKey = new Set();

  return targetLegs
    .map((l) => {
      const info = resolveZedPortal(l.carrier || l.flight, { savedCarriers, portalUrls });
      const dedupe = `${info.code}|${info.portal}`;
      if (seenKey.has(dedupe)) return '';
      seenKey.add(dedupe);
      const copyText = buildZedCopyRef(l.flight, l.origin, l.dest, l.depDate);
      return renderZedPortalPills(l.carrier || l.flight, {
        savedCarriers,
        portalUrls,
        copyText,
        origin: l.origin,
        showOwnMetal: true,
        compact: true,
        showJZed: true
      });
    })
    .filter(Boolean)
    .join('');
}

function normalizeFlightKey(raw = '') {
  return String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
}

export function extractPlanAAnchor(activeTrip, fallbackBase = 'SEA') {
  const legs = Array.isArray(activeTrip?.legs) ? activeTrip.legs : [];
  const planAAll = legs
    .filter((l) => (l.planSlot || 'A') === 'A')
    .sort((a, b) => (Number(a.seq) || 1) - (Number(b.seq) || 1));

  // For round-trip Plan A, anchor to outbound segments when marked so origin → dest doesn't collapse to origin → origin
  const outboundPlanA = activeTrip?.tripType === 'roundtrip'
    ? planAAll.filter((l, idx) => l.legRole !== 'return' && (l.legRole === 'outbound' || idx === 0))
    : planAAll;
  const anchorLegs = outboundPlanA.length ? outboundPlanA : (planAAll.length ? planAAll : legs.slice(0, 1));

  const first = anchorLegs[0] || null;
  const last = anchorLegs[anchorLegs.length - 1] || first;
  const origin = String(first?.origin || fallbackBase || 'SEA').trim().toUpperCase();
  const dest = String(last?.dest || '').trim().toUpperCase();
  const depDate = normalizeDateISO(first?.depDate) || normalizeDateISO(activeTrip?.startDate || activeTrip?.date);
  const flightLabels = anchorLegs.map((l) => String(l.flight || '').trim()).filter(Boolean);
  const flightKeySet = new Set(planAAll.map((l) => normalizeFlightKey(l.flight)).filter(Boolean));

  return {
    hasPlanA: planAAll.length > 0,
    origin,
    dest,
    depDate,
    flightLabels,
    flightKeySet
  };
}

function renderAutoBuildOptionRow(opt, { isDirect = false, checked = false, isInPlanA = false, savedCarriers = [], portalUrls = null } = {}) {
  const legs = Array.isArray(opt?.legs) ? opt.legs : [];
  const first = legs[0] || null;
  const last = legs[legs.length - 1] || first;
  const flightsHeadline = legs.length
    ? legs.map((l) => l.flight).filter(Boolean).join(' → ')
    : (opt.label || 'Candidate Route');
  const routeChain = legs.length
    ? [first?.origin, ...(legs.slice(0, -1).map((l) => l.dest)), last?.dest].filter(Boolean).join(' → ')
    : '';
  const timesHeadline = first?.dep && last?.arr
    ? `${first.dep} – ${last.arr}`
    : '';
  const aircraftNotes = legs
    .map((l) => l.aircraft)
    .filter(Boolean)
    .join(' · ');

  return `
    <div class="rf-option rf-option--clean ${isInPlanA ? 'rf-option--in-plan-a' : ''}" data-rf-row>
      <input
        type="checkbox"
        class="rf-checkbox"
        id="rf-chk-${escapeHtml(opt.id)}"
        data-rf-opt-id="${escapeHtml(opt.id)}"
        ${checked ? 'checked' : ''}
      />
      <div class="rf-option__body">
        <div class="rf-option__top">
          <label class="rf-option__label" for="rf-chk-${escapeHtml(opt.id)}">
            <strong class="rf-option__flights mono">${escapeHtml(flightsHeadline)}</strong>
            ${timesHeadline ? `<span class="rf-option__times mono">${escapeHtml(timesHeadline)}</span>` : ''}
            ${routeChain ? `<span class="rf-option__chain mono">${escapeHtml(routeChain)}</span>` : ''}
          </label>
          <div class="rf-option__badges">
            ${isInPlanA ? '<span class="rf-plan-a-tag mono" title="Already staged in Plan A">IN PLAN A</span>' : ''}
            <span class="rf-stop-tag mono">${isDirect ? 'Nonstop' : `via ${escapeHtml(opt.hub || 'Hub')}`}</span>
            ${renderCandidatePortalBadges(opt, savedCarriers, portalUrls)}
          </div>
        </div>
        <div class="rf-option__meta">
          <span>${escapeHtml(opt.summary || aircraftNotes)}</span>
        </div>
      </div>
    </div>
  `;
}

export function renderBuilderPanel(container, state, activeTrip, handlers, discoveryState = null) {
  const planAAnchor = extractPlanAAnchor(activeTrip, state.homeBase || 'SEA');
  const hasPlanA = planAAnchor.hasPlanA;
  const keepPlanA = hasPlanA && discoveryState?.keepPlanA !== false;
  const maxSlots = keepPlanA ? 3 : 4;

  const defaultDiscOrigin = discoveryState?.origin || planAAnchor.origin || state.homeBase || 'SEA';
  const defaultDiscDest = discoveryState?.dest || planAAnchor.dest || '';
  const defaultDiscDate = discoveryState?.depDate || planAAnchor.depDate || normalizeDateISO(activeTrip?.startDate || activeTrip?.date);
  const defaultDiscFilter = discoveryState?.carrierFilter || 'oneworld_zed';
  const zedOnlyActive = Boolean(discoveryState?.zedOnlyFilter);
  const hasDiscResults = Boolean(discoveryState?.result?.ok);
  const rawDirect = discoveryState?.result?.direct || [];
  const rawOneStops = discoveryState?.result?.oneStops || [];
  const savedCarriers = state.zedCarriers || [];
  const portalUrls = state.zedPortalUrls || null;

  const discDirect = zedOnlyActive
    ? rawDirect.filter((opt) => isOptionZedOrOwnMetal(opt, savedCarriers, portalUrls))
    : rawDirect;
  const discOneStops = zedOnlyActive
    ? rawOneStops.filter((opt) => isOptionZedOrOwnMetal(opt, savedCarriers, portalUrls))
    : rawOneStops;

  const isOptionInPlanA = (opt) => {
    if (!hasPlanA || !opt?.legs?.length) return false;
    return opt.legs.every((l) => planAAnchor.flightKeySet.has(normalizeFlightKey(l.flight)));
  };

  // Default pre-selected options: when Plan A exists, skip flights already in Plan A and pick top 3 backups (Plans B-D)
  const defaultSelectedIds = new Set();
  const pickDirect = discDirect.filter((opt) => !keepPlanA || !isOptionInPlanA(opt));
  const pickOneStops = discOneStops.filter((opt) => !keepPlanA || !isOptionInPlanA(opt));

  if (pickDirect.length) defaultSelectedIds.add(pickDirect[0].id);
  const seenHubs = new Set();
  for (const opt of pickOneStops) {
    if (defaultSelectedIds.size >= maxSlots) break;
    if (seenHubs.has(opt.hub)) continue;
    seenHubs.add(opt.hub);
    defaultSelectedIds.add(opt.id);
  }
  if (defaultSelectedIds.size < maxSlots) {
    for (const opt of [...pickDirect, ...pickOneStops]) {
      if (defaultSelectedIds.size >= maxSlots) break;
      defaultSelectedIds.add(opt.id);
    }
  }

  const anchorSummaryHtml = hasPlanA && planAAnchor.origin && planAAnchor.dest ? `
    <div class="rf-plan-a-anchor">
      <span class="rf-plan-a-anchor__pill mono">PLAN A ANCHOR</span>
      <span class="rf-plan-a-anchor__text">
        Auto-filled from Plan A: <strong class="mono">${escapeHtml(planAAnchor.origin)} → ${escapeHtml(planAAnchor.dest)}</strong>
        ${planAAnchor.depDate ? ` · <span class="mono">${escapeHtml(planAAnchor.depDate)}</span>` : ''}
        ${planAAnchor.flightLabels.length ? ` (${escapeHtml(planAAnchor.flightLabels.join(' · '))})` : ''}
      </span>
    </div>
  ` : '';

  container.innerHTML = `
    <!-- AUTO-BUILD ROUTES (AERODATABOX ROUTE DISCOVERY) -->
    <section class="section-card section-card--discover" aria-label="Auto-Build Routes Discovery">
      <h3 class="section-card__title">
        <span>${hasPlanA ? 'Auto-Build Backup Plans (B – D) from Plan A' : 'Route & Schedule Parameters'}</span>
        <span class="ops-status-tag mono ${state.rapidApiKey ? 'is-ready' : ''}">${state.rapidApiKey ? 'ADB Ready' : 'Key Required'}</span>
      </h3>
      ${anchorSummaryHtml}
      <form id="route-finder-form" class="form-grid form-grid--2">
        <div class="field">
          <label class="field__label" for="rf-origin">Origin</label>
          <input id="rf-origin" name="origin" class="input input--mono" type="text" required maxlength="4" value="${escapeHtml(defaultDiscOrigin)}" placeholder="HNL / SEA" />
        </div>
        <div class="field">
          <label class="field__label" for="rf-dest">Dest</label>
          <input id="rf-dest" name="dest" class="input input--mono" type="text" required maxlength="4" value="${escapeHtml(defaultDiscDest)}" placeholder="SEA / HND" />
        </div>
        <div class="field">
          <label class="field__label" for="rf-date">Dep Date</label>
          <input id="rf-date" name="depDate" class="input input--mono input--date" type="date" value="${escapeHtml(defaultDiscDate)}" required />
        </div>
        <div class="field">
          <label class="field__label" for="rf-filter">Carrier Filter</label>
          <select id="rf-filter" name="carrierFilter" class="input-select">
            <option value="alaska" ${defaultDiscFilter === 'alaska' ? 'selected' : ''}>Alaska Metal Only (AS/QX/HA)</option>
            <option value="oneworld_zed" ${defaultDiscFilter === 'oneworld_zed' ? 'selected' : ''}>AS Metal + ZED Partners</option>
            <option value="all" ${defaultDiscFilter === 'all' ? 'selected' : ''}>All Airlines</option>
          </select>
        </div>
        <div class="field field--full">
          <button id="btn-rf-discover" type="submit" class="btn btn--primary" style="width:100%;" ${discoveryState?.loading ? 'disabled' : ''}>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7"/>
              <path d="M21 21l-4.35-4.35"/>
            </svg>
            <span>${discoveryState?.loading ? 'Scanning Live Flights...' : (hasPlanA ? 'Find Backup Flights (Plans B–D)' : 'Find Direct & Connecting Flights')}</span>
          </button>
        </div>
      </form>

      ${discoveryState?.statusMessage ? `
        <div id="rf-status" class="lookup-status ${discoveryState.statusKind === 'ok' ? 'lookup-status--ok' : discoveryState.statusKind === 'busy' ? 'lookup-status--busy' : 'lookup-status--miss'}">
          ${escapeHtml(discoveryState.statusMessage)}
          ${discoveryState.needsKey ? '<button type="button" class="btn btn--ghost btn--xs" data-action="open-sched-api" style="margin-left:6px;">⚙ Add RapidAPI Key</button>' : ''}
        </div>
      ` : '<div id="rf-status" class="lookup-status"></div>'}

      ${hasDiscResults ? `
        <div id="rf-results" class="rf-results">
          <div class="rf-filter-bar">
            <button
              type="button"
              class="filter-chip rf-zed-toggle ${zedOnlyActive ? 'is-active' : ''}"
              data-action="toggle-rf-zed-only"
              aria-pressed="${String(zedOnlyActive)}"
              title="Hide carriers with no Alaska Airlines ZED agreement"
            >
              ${zedOnlyActive ? '✓ ' : ''}AS Metal + ZED Only
            </button>
            <span class="muted mono" style="font-size:10.5px;">Click any portal badge to launch ticketing &amp; copy flight</span>
          </div>

          ${discDirect.length === 0 && discOneStops.length === 0 ? `
            <div class="muted" style="font-size:12px;">No matching flights found for that filter. Try toggling off "AS Metal + ZED Only" or switching to "All Airlines".</div>
          ` : `
            ${discDirect.length ? `
              <div class="rf-group-title">NONSTOP (${discDirect.length}) · ${keepPlanA ? 'PLANS B – D' : 'PLAN A'}</div>
              ${discDirect.slice(0, 6).map((opt) => renderAutoBuildOptionRow(opt, {
                isDirect: true,
                checked: defaultSelectedIds.has(opt.id),
                isInPlanA: isOptionInPlanA(opt),
                savedCarriers,
                portalUrls
              })).join('')}
            ` : ''}

            ${discOneStops.length ? `
              <div class="rf-group-title">1-STOP CONNECTIONS (${discOneStops.length}) · PLANS B – D</div>
              ${discOneStops.slice(0, 8).map((opt) => renderAutoBuildOptionRow(opt, {
                isDirect: false,
                checked: defaultSelectedIds.has(opt.id),
                isInPlanA: isOptionInPlanA(opt),
                savedCarriers,
                portalUrls
              })).join('')}
            ` : ''}

            <div class="rf-apply-bar">
              ${hasPlanA ? `
                <label class="rf-keep-plana-toggle">
                  <input id="rf-keep-plan-a" type="checkbox" ${keepPlanA ? 'checked' : ''} />
                  <span>Keep Plan A intact &amp; fill selected into <strong>Plans B – D</strong> (max 3 backups)</span>
                </label>
              ` : ''}
              <button id="btn-rf-apply" type="button" class="btn btn--primary" style="width:100%;" data-action="apply-discovered-routes">
                ${keepPlanA ? 'Build Plans B – D Backups (Keep Plan A)' : 'Load Selected into Plans A – D (max 4)'}
              </button>
            </div>
          `}
        </div>
      ` : ''}
    </section>
  `;

  // Wire Auto-Build Routes Discovery form & apply button
  const rfForm = container.querySelector('#route-finder-form');
  if (rfForm && handlers.onDiscoverRoutes) {
    rfForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(rfForm);
      handlers.onDiscoverRoutes({
        origin: String(fd.get('origin') || '').trim().toUpperCase(),
        dest: String(fd.get('dest') || '').trim().toUpperCase(),
        depDate: normalizeDateISO(fd.get('depDate')),
        carrierFilter: String(fd.get('carrierFilter') || 'oneworld_zed')
      });
    });
  }

  container.querySelector('[data-action="open-sched-api"]')?.addEventListener('click', () => {
    if (handlers.onOpenScheduleApi) handlers.onOpenScheduleApi();
  });

  container.querySelector('[data-action="toggle-rf-zed-only"]')?.addEventListener('click', () => {
    if (handlers.onToggleZedOnly) handlers.onToggleZedOnly();
  });

  container.querySelector('#rf-keep-plan-a')?.addEventListener('change', (e) => {
    if (handlers.onToggleKeepPlanA) {
      handlers.onToggleKeepPlanA(Boolean(e.target.checked));
    }
  });

  container.querySelectorAll('[data-rf-row]').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target?.closest?.('a, button, input, label')) return;
      const cb = row.querySelector('.rf-checkbox');
      if (cb) cb.checked = !cb.checked;
    });
  });

  container.querySelector('[data-action="apply-discovered-routes"]')?.addEventListener('click', () => {
    const checkedIds = [...container.querySelectorAll('.rf-checkbox:checked')].map((cb) => cb.dataset.rfOptId);
    const keepToggle = container.querySelector('#rf-keep-plan-a');
    const keepFlag = keepToggle ? Boolean(keepToggle.checked) : false;
    if (handlers.onApplyDiscoveredRoutes) {
      handlers.onApplyDiscoveredRoutes(checkedIds, { keepPlanA: keepFlag });
    }
  });
}
