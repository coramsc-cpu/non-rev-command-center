/**
 * Dynamic Airport-Aware ZED Carrier Reference Drawer
 * Shows airlines operating at the airport you're currently at (live via AeroDataBox or hub directory),
 * floats airlines from your active Trip Plans (Plans A–D) & Auto-Build results to the top,
 * and surfaces dress code, check-in cutoffs, baggage policies, and gate tips for quick problem solving.
 */

import {
  AIRPORT_KNOWN_CARRIERS,
  ZED_PORTAL_OPTIONS,
  DEFAULT_ZED_PORTAL_URLS,
  normalizeZedPortalUrls,
  normalizeZedPortal,
  getCarrierReference,
  getAllKnownReferenceCarriers
} from '../data/zedCarriers.js';
import { escapeHtml } from './builder.js';

const AGREEMENT_OPTIONS = [
  'myIDTravel',
  'ID90 Travel',
  'ID90 / myIDTravel',
  'ZED Low',
  'ZED Medium',
  'ZED High',
  'Own Metal / JV',
  'ID90 / Interline',
  'Check myIDTravel',
  'No Agreement'
];

const ALASKA_CODES = new Set(['AS', 'QX', 'HA']);

function agreementBadgeClass(status) {
  const s = String(status || '').toLowerCase();
  if (s.includes('low') || s.includes('own metal')) return 'badge--go';
  if (s.includes('med') || s.includes('myid')) return 'badge--cyan';
  if (s.includes('high') || s.includes('id90')) return 'badge--caution';
  if (s.includes('check')) return 'badge--neutral';
  return 'badge--nogo';
}

export function collectContextAirports(state, activeTrip, discoveryState = null, selectedAirport = '') {
  const ordered = [];
  const add = (raw) => {
    const clean = String(raw || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
    if (clean.length === 3 && !ordered.includes(clean)) ordered.push(clean);
  };

  if (selectedAirport) add(selectedAirport);
  for (const leg of activeTrip?.legs || []) {
    if (leg.origin) add(leg.origin);
    if (leg.dest) add(leg.dest);
  }
  if (discoveryState?.origin) add(discoveryState.origin);
  if (discoveryState?.dest) add(discoveryState.dest);
  add(state?.homeBase || 'SEA');
  for (const c of state?.customWxAirports || []) add(c);

  return ordered;
}

export function collectActivePlanCarriers(activeTrip, discoveryState = null) {
  const map = new Map();
  const addTag = (rawCode, tag) => {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) return;
    if (!map.has(code)) map.set(code, new Set());
    map.get(code).add(tag);
  };

  for (const leg of activeTrip?.legs || []) {
    const slot = leg.planSlot || 'A';
    addTag(leg.carrier, `PLAN ${slot}`);
  }

  const res = discoveryState?.result;
  if (res?.ok) {
    for (const opt of [...(res.direct || []), ...(res.oneStops || [])]) {
      for (const l of opt.legs || []) {
        addTag(l.carrier, 'AUTO-BUILD');
      }
    }
  }

  return map;
}

export function buildAirportCarrierCards({
  airport,
  savedCarriers = [],
  portalUrls = null,
  liveScan = null,
  planCarrierMap = new Map(),
  scope = 'airport',
  filter = 'all',
  search = ''
} = {}) {
  const codeSet = new Map(); // code -> { code, fallbackName, flightCount, sampleDests, source }

  if (scope === 'all') {
    for (const ref of getAllKnownReferenceCarriers(savedCarriers, portalUrls)) {
      codeSet.set(ref.code, {
        code: ref.code,
        fallbackName: ref.name,
        flightCount: null,
        sampleDests: [],
        source: 'library'
      });
    }
  } else {
    // 1. Always include carriers actively in the user's Trip Plans / Auto-Build results
    for (const code of planCarrierMap.keys()) {
      codeSet.set(code, {
        code,
        fallbackName: '',
        flightCount: null,
        sampleDests: [],
        source: 'plan'
      });
    }

    // 2. Live AeroDataBox operating airlines at this airport (when scanned)
    if (liveScan && Array.isArray(liveScan.carriers) && liveScan.carriers.length > 0) {
      for (const c of liveScan.carriers) {
        const existing = codeSet.get(c.code);
        codeSet.set(c.code, {
          code: c.code,
          fallbackName: c.name || existing?.fallbackName || '',
          flightCount: c.flightCount,
          sampleDests: c.sampleDests || [],
          source: 'live'
        });
      }
    } else {
      // 3. Curated hub directory fallback
      const known = AIRPORT_KNOWN_CARRIERS[airport] || [];
      for (const code of known) {
        if (!codeSet.has(code)) {
          codeSet.set(code, {
            code,
            fallbackName: '',
            flightCount: null,
            sampleDests: [],
            source: 'directory'
          });
        }
      }
    }
  }

  const query = String(search || '').trim().toLowerCase();
  const cards = [];

  for (const item of codeSet.values()) {
    const ref = getCarrierReference(item.code, savedCarriers, item.fallbackName, portalUrls);
    const planTags = planCarrierMap.has(item.code) ? [...planCarrierMap.get(item.code)] : [];
    const inPlans = planTags.length > 0;
    const isAlaska = ALASKA_CODES.has(item.code);

    if (filter === 'myid' && ref.portal !== 'MYID' && ref.portal !== 'BOTH') continue;
    if (filter === 'id90' && ref.portal !== 'ID90' && ref.portal !== 'BOTH') continue;
    if (filter === 'jzed' && !ref.jZed) continue;
    if (filter === 'plans' && !inPlans) continue;
    if (filter === 'oneworld' && ref.alliance !== 'oneworld') continue;
    if (scope === 'airport' && filter === 'backups' && isAlaska && !inPlans) continue;

    if (query) {
      const hay = [
        ref.code,
        ref.name,
        ref.alliance,
        ref.agreement,
        ref.portal,
        ref.baggageRules,
        ref.dressCode,
        ref.nonRevTip,
        ref.warning,
        ...(item.sampleDests || [])
      ].join(' ').toLowerCase();
      if (!hay.includes(query)) continue;
    }

    cards.push({
      ...ref,
      planTags,
      inPlans,
      isAlaska,
      flightCount: item.flightCount,
      sampleDests: item.sampleDests || [],
      source: item.source
    });
  }

  // Sort: Active Plan / Auto-Build carriers first, then non-AS backups by live flight count / directory order
  cards.sort((a, b) => {
    if (a.inPlans !== b.inPlans) return a.inPlans ? -1 : 1;
    if (scope === 'airport' && filter === 'backups' && a.isAlaska !== b.isAlaska) {
      return a.isAlaska ? 1 : -1;
    }
    if ((b.flightCount ?? -1) !== (a.flightCount ?? -1)) {
      return (b.flightCount ?? -1) - (a.flightCount ?? -1);
    }
    return a.code.localeCompare(b.code);
  });

  return cards;
}

function renderDrawerPortalActions(c) {
  const btns = [];
  if (c.portal === 'OWN_METAL') {
    btns.push(`<span class="zed-portal-pill zed-portal-pill--own">AS Group Own Metal • No ZED Required</span>`);
  } else {
    if (c.portal === 'ID90' || c.portal === 'BOTH') {
      btns.push(`
        <a
          class="zed-ticket-btn zed-ticket-btn--id90"
          href="${escapeHtml(c.portalUrls?.id90 || DEFAULT_ZED_PORTAL_URLS.id90)}"
          target="_blank"
          rel="noopener noreferrer"
          data-zed-ticket-portal="id90"
          data-zed-portal-name="ID90 Travel"
          data-zed-copy=""
        >Ticket on ID90 ↗</a>
      `);
    }
    if (c.portal === 'MYID' || c.portal === 'BOTH') {
      btns.push(`
        <a
          class="zed-ticket-btn zed-ticket-btn--myid"
          href="${escapeHtml(c.portalUrls?.myid || DEFAULT_ZED_PORTAL_URLS.myid)}"
          target="_blank"
          rel="noopener noreferrer"
          data-zed-ticket-portal="myid"
          data-zed-portal-name="myIDTravel"
          data-zed-copy=""
        >Ticket on myIDTravel ↗</a>
      `);
    }
    if (c.portal === 'NONE') {
      btns.push(`<span class="zed-portal-pill zed-portal-pill--none">No AS ZED Agreement</span>`);
    }
  }

  if (c.portalUrls?.flyzed) {
    btns.push(`
      <a
        class="zed-flyzed-link"
        href="${escapeHtml(c.portalUrls.flyzed)}"
        target="_blank"
        rel="noopener noreferrer"
        title="Open FlyZED station & dress code reference for ${escapeHtml(c.code)}"
      >FlyZED ↗</a>
    `);
  }
  return `<div class="zed-card__actions">${btns.join('')}</div>`;
}

function renderZedCardsHtml(cards, selectedAirport) {
  if (!cards.length) {
    return `
      <div class="empty-state">
        <p><strong>No airlines matched at ${escapeHtml(selectedAirport)}.</strong></p>
        <p class="muted">Tap <strong>↻ Scan ${escapeHtml(selectedAirport)}</strong> to fetch live AeroDataBox departures, or switch to <strong>All Reference</strong>.</p>
      </div>
    `;
  }
  return cards.map((c) => `
    <article class="zed-card ${c.inPlans ? 'zed-card--in-plan' : ''}">
      <div class="zed-card__header">
        <div class="zed-card__title">
          <span class="zed-code">${escapeHtml(c.code)}</span>
          <strong>${escapeHtml(c.name)}</strong>
          ${c.planTags.map((t) => `<span class="badge badge--cyan">${escapeHtml(t)}</span>`).join('')}
          ${c.alliance === 'oneworld' ? '<span class="zed-alliance-pill">oneworld</span>' : ''}
          ${c.agreement ? `<span class="badge ${agreementBadgeClass(c.agreement)}">${escapeHtml(c.agreement)}</span>` : ''}
          ${c.flightCount !== null ? `<span class="zed-deps-pill mono" title="Live non-codeshare departures in 12h window">${c.flightCount} dep${c.flightCount === 1 ? '' : 's'}</span>` : ''}
          ${c.isCustom ? '<span class="badge badge--neutral">CUSTOM</span>' : ''}
        </div>
        <div class="btn-row">
          <button
            type="button"
            class="btn btn--subtle btn--xs"
            data-action="edit-zed-code"
            data-code="${escapeHtml(c.code)}"
            data-name="${escapeHtml(c.name)}"
          >Edit Tips</button>
          ${c.isCustom && c.id ? `<button type="button" class="btn btn--danger-ghost btn--xs" data-action="delete-zed" data-id="${escapeHtml(c.id)}" title="Reset to default reference">Reset</button>` : ''}
        </div>
      </div>

      <div class="zed-card__portal-bar">
        ${renderDrawerPortalActions(c)}
        <div class="zed-card__caps">
          ${c.jZed && c.portal !== 'OWN_METAL' && c.portal !== 'NONE' ? '<span class="zed-j-tag" title="Business/First (J-Class) ZED eligible">J-ZED</span>' : ''}
          ${c.r1Eligible ? '<span class="zed-r1-tag" title="R1 boarding priority eligible">R1</span>' : ''}
          ${c.partnerEligible === false && c.portal !== 'OWN_METAL' && c.portal !== 'NONE' ? '<span class="zed-nopartner-tag" title="Employee/eligible dependents only — no companion/buddy pass ZED">No Companion</span>' : ''}
        </div>
      </div>

      ${c.warning ? `
        <div class="zed-card__warning">
          <strong>⚠ Ops Notice:</strong> ${escapeHtml(c.warning)}
        </div>
      ` : ''}

      ${c.dressCode ? `
        <div class="zed-card__row zed-card__row--dress">
          <span class="zed-field-lbl">Dress Code:</span>
          <span>${escapeHtml(c.dressCode)}</span>
        </div>
      ` : ''}

      ${c.baggageRules ? `
        <div class="zed-card__row">
          <span class="zed-field-lbl">Check-In &amp; Bags:</span>
          <span>${escapeHtml(c.baggageRules)}</span>
        </div>
      ` : ''}

      ${c.nonRevTip ? `
        <div class="zed-card__row">
          <span class="zed-field-lbl">Gate Tip:</span>
          <span>${escapeHtml(c.nonRevTip)}</span>
        </div>
      ` : ''}

      ${c.sampleDests && c.sampleDests.length ? `
        <div class="zed-card__dests mono">
          <span>Departing ${escapeHtml(selectedAirport)} → ${escapeHtml(c.sampleDests.join(', '))}</span>
        </div>
      ` : ''}
    </article>
  `).join('');
}

export function renderZedDrawer(container, state, activeTrip, drawerState, handlers) {
  const discoveryState = drawerState.discoveryState || null;
  const selectedAirport = String(
    drawerState.airport ||
    activeTrip?.legs?.[0]?.origin ||
    discoveryState?.origin ||
    state?.homeBase ||
    'SEA'
  ).trim().toUpperCase();

  const contextAirports = collectContextAirports(state, activeTrip, discoveryState, selectedAirport);
  const planCarrierMap = collectActivePlanCarriers(activeTrip, discoveryState);
  const liveScan = drawerState.airportCarriers?.[selectedAirport] || null;
  const scope = drawerState.scope === 'all' ? 'all' : 'airport';
  const filter = drawerState.filter || 'all';
  const portalUrls = normalizeZedPortalUrls(state.zedPortalUrls);

  const cards = buildAirportCarrierCards({
    airport: selectedAirport,
    savedCarriers: state.zedCarriers || [],
    portalUrls,
    liveScan,
    planCarrierMap,
    scope,
    filter,
    search: drawerState.search || ''
  });

  const editingCode = String(drawerState.editingCarrierCode || '').trim().toUpperCase();
  const editingCarrier = editingCode
    ? getCarrierReference(editingCode, state.zedCarriers || [], drawerState.editingCarrierName || '', portalUrls)
    : (drawerState.editingCarrierId
      ? (state.zedCarriers || []).find((c) => c.id === drawerState.editingCarrierId) || null
      : null);

  const hasPlanCarriers = planCarrierMap.size > 0;
  const isKnownHub = Boolean(AIRPORT_KNOWN_CARRIERS[selectedAirport]);

  const sourceStatusHtml = drawerState.scanLoading
    ? `<span class="zed-source-pill zed-source-pill--busy">⟳ Scanning live departures at ${escapeHtml(selectedAirport)}…</span>`
    : liveScan
      ? `<span class="zed-source-pill zed-source-pill--live">✓ Live AeroDataBox • ${liveScan.carriers.length} airlines at ${escapeHtml(selectedAirport)}</span>`
      : isKnownHub
        ? `<span class="zed-source-pill">Hub Directory • ${escapeHtml(selectedAirport)} (tap Scan Live for today's departures)</span>`
        : `<span class="zed-source-pill zed-source-pill--warn">No offline list for ${escapeHtml(selectedAirport)} — tap Scan Live</span>`;

  container.innerHTML = `
    <div class="drawer__header">
      <div>
        <h3 class="drawer__title">ZED &amp; BACKUP AIRLINES</h3>
        <p class="drawer__subtitle">Airlines at ${escapeHtml(selectedAirport)} • Dress code, check-in cutoffs &amp; gate tips</p>
      </div>
      <button type="button" class="btn btn--ghost btn--icon" data-action="close-drawer" aria-label="Close drawer">✕</button>
    </div>

    <div class="drawer__body">
      <!-- AIRPORT CONTEXT SELECTOR -->
      <section class="zed-airport-bar" aria-label="Select airport for operating airlines">
        <div class="zed-airport-bar__top">
          <span class="zed-airport-bar__label">AIRPORT YOU ARE AT</span>
          <form id="zed-airport-form" class="zed-airport-form" autocomplete="off">
            <input
              id="zed-airport-input"
              type="text"
              class="input input--mono zed-airport-input"
              maxlength="3"
              placeholder="e.g. DTW"
              aria-label="Enter 3-letter airport IATA code"
            />
            <button type="submit" class="btn btn--subtle btn--xs">Go</button>
          </form>
        </div>

        <div class="zed-airport-chips" role="group" aria-label="Quick switch airport">
          ${contextAirports.map((code) => `
            <button
              type="button"
              class="zed-airport-chip ${code === selectedAirport ? 'is-active' : ''}"
              data-action="select-zed-airport"
              data-airport="${escapeHtml(code)}"
            >${escapeHtml(code)}</button>
          `).join('')}
        </div>

        <div class="zed-airport-bar__status">
          ${sourceStatusHtml}
          <button
            type="button"
            class="btn btn--primary btn--xs"
            data-action="scan-zed-airport"
            data-airport="${escapeHtml(selectedAirport)}"
            ${drawerState.scanLoading ? 'disabled' : ''}
            title="Scan live AeroDataBox departures from ${escapeHtml(selectedAirport)} to list every airline operating today"
          >${drawerState.scanLoading ? 'Scanning…' : `↻ Scan ${escapeHtml(selectedAirport)}`}</button>
        </div>
        ${drawerState.scanError ? `
          <div class="lookup-status lookup-status--miss">${escapeHtml(drawerState.scanError)}</div>
        ` : ''}
      </section>

      <!-- SCOPE & QUICK FILTERS -->
      <div class="zed-controls-row">
        <div class="segmented" role="group" aria-label="Carrier list scope">
          <button type="button" class="segmented__btn ${scope === 'airport' ? 'is-active' : ''}" data-zed-scope="airport">
            At ${escapeHtml(selectedAirport)}
          </button>
          <button type="button" class="segmented__btn ${scope === 'all' ? 'is-active' : ''}" data-zed-scope="all">
            All Reference
          </button>
        </div>
        <button type="button" class="btn btn--subtle btn--xs" data-action="toggle-zed-form">
          ${drawerState.showForm ? 'Cancel' : '+ Add Carrier'}
        </button>
      </div>

      <div class="chip-row zed-filter-chips" role="group" aria-label="Filter ZED partners by ticketing portal and eligibility">
        <button type="button" class="filter-chip ${filter === 'all' ? 'is-active' : ''}" data-zed-filter="all">All</button>
        <button type="button" class="filter-chip ${filter === 'myid' ? 'is-active' : ''}" data-zed-filter="myid">myIDTravel</button>
        <button type="button" class="filter-chip ${filter === 'id90' ? 'is-active' : ''}" data-zed-filter="id90">ID90 Travel</button>
        <button type="button" class="filter-chip ${filter === 'jzed' ? 'is-active' : ''}" data-zed-filter="jzed">J-Class ZED</button>
        ${hasPlanCarriers ? `<button type="button" class="filter-chip ${filter === 'plans' ? 'is-active' : ''}" data-zed-filter="plans">In My Plans (${planCarrierMap.size})</button>` : ''}
        ${scope === 'airport' ? `<button type="button" class="filter-chip ${filter === 'backups' ? 'is-active' : ''}" data-zed-filter="backups">Non-AS Backups</button>` : ''}
      </div>

      <div class="drawer-toolbar">
        <input
          id="zed-search-input"
          class="input"
          type="search"
          value="${escapeHtml(drawerState.search || '')}"
          placeholder="Filter airline, portal, dress code, destination (e.g. DL, ID90, Tokyo)..."
        />
      </div>

      <details class="zed-urls-details">
        <summary class="zed-urls-summary">⚙ Portal Base URLs (SSO / Custom Links)</summary>
        <form id="zed-portal-urls-form" class="zed-urls-form">
          <div class="field">
            <label class="field__label" for="drawer-url-myid">myIDTravel Base URL</label>
            <input id="drawer-url-myid" name="myid" class="input input--mono" type="url" value="${escapeHtml(portalUrls.myid)}" required />
          </div>
          <div class="field">
            <label class="field__label" for="drawer-url-id90">ID90 Travel Base URL</label>
            <input id="drawer-url-id90" name="id90" class="input input--mono" type="url" value="${escapeHtml(portalUrls.id90)}" required />
          </div>
          <div class="field">
            <label class="field__label" for="drawer-url-flyzed">FlyZED Reference URL (<code>{IATA}</code>)</label>
            <input id="drawer-url-flyzed" name="flyzed" class="input input--mono" type="url" value="${escapeHtml(portalUrls.flyzed)}" required />
          </div>
          <div class="btn-row" style="justify-content:space-between;">
            <button type="button" class="btn btn--ghost btn--xs" data-action="reset-zed-urls">Reset Defaults</button>
            <button type="submit" class="btn btn--primary btn--xs">Save URLs (Gist Synced)</button>
          </div>
        </form>
      </details>

      ${drawerState.showForm ? `
        <form id="zed-carrier-form" class="section-card">
          <div class="section-card__title">
            <span>${editingCarrier?.code ? `Edit ${escapeHtml(editingCarrier.code)} (${escapeHtml(editingCarrier.name)})` : 'Add Custom ZED Carrier'}</span>
          </div>
          <input type="hidden" name="id" value="${escapeHtml(editingCarrier?.id || '')}" />
          <div class="form-grid form-grid--2">
            <div class="field">
              <label class="field__label" for="zed-code">Carrier Code</label>
              <input id="zed-code" name="code" class="input input--mono" type="text" maxlength="4" required placeholder="DL" value="${escapeHtml(editingCarrier?.code || '')}" />
            </div>
            <div class="field">
              <label class="field__label" for="zed-portal">Ticketing Portal</label>
              <select id="zed-portal" name="portal" class="input-select">
                ${editingCarrier?.portal === 'OWN_METAL' ? '<option value="OWN_METAL" selected>Alaska Group Own Metal</option>' : ''}
                ${ZED_PORTAL_OPTIONS.map((opt) => `
                  <option value="${opt.value}" ${(editingCarrier?.portal || 'MYID') === opt.value ? 'selected' : ''}>${escapeHtml(opt.label)}</option>
                `).join('')}
              </select>
            </div>
            <div class="field">
              <label class="field__label" for="zed-name">Airline Name</label>
              <input id="zed-name" name="name" class="input" type="text" required placeholder="Delta Air Lines" value="${escapeHtml(editingCarrier?.name || '')}" />
            </div>
            <div class="field">
              <label class="field__label" for="zed-agreement">ZED Agreement Tier</label>
              <select id="zed-agreement" name="agreement" class="input-select">
                ${AGREEMENT_OPTIONS.map((opt) => `
                  <option value="${opt}" ${(editingCarrier?.agreement || 'myIDTravel') === opt ? 'selected' : ''}>${opt}</option>
                `).join('')}
              </select>
            </div>
            <div class="field field--full">
              <div class="zed-flag-checks">
                <label class="zed-flag-check"><input type="checkbox" name="jZed" ${editingCarrier?.jZed ? 'checked' : ''} /> <span>J-Class ZED</span></label>
                <label class="zed-flag-check"><input type="checkbox" name="r1Eligible" ${editingCarrier?.r1Eligible ? 'checked' : ''} /> <span>R1 Eligible</span></label>
                <label class="zed-flag-check"><input type="checkbox" name="partnerEligible" ${editingCarrier?.partnerEligible !== false ? 'checked' : ''} /> <span>Companion Eligible</span></label>
              </div>
            </div>
            <div class="field field--full">
              <label class="field__label" for="zed-dress">Dress Code &amp; Cabin Attire</label>
              <textarea id="zed-dress" name="dressCode" class="input textarea" rows="2" placeholder="Smart casual, closed-toe shoes, premium cabin rules...">${escapeHtml(editingCarrier?.dressCode || '')}</textarea>
            </div>
            <div class="field field--full">
              <label class="field__label" for="zed-baggage">Check-In Cutoff, Listing &amp; Baggage</label>
              <textarea id="zed-baggage" name="baggageRules" class="input textarea" rows="2" placeholder="myIDTravel listing, T-45/T-60 cutoff, bag allowance...">${escapeHtml(editingCarrier?.baggageRules || '')}</textarea>
            </div>
            <div class="field field--full">
              <label class="field__label" for="zed-tip">Gate / Non-Rev Tip</label>
              <textarea id="zed-tip" name="nonRevTip" class="input textarea" rows="2" placeholder="Terminal tips, clearing timing, payload notes...">${escapeHtml(editingCarrier?.nonRevTip || '')}</textarea>
            </div>
            <div class="field field--full">
              <button type="submit" class="btn btn--primary" style="width:100%;">
                Save Carrier Tips (Gist Synced)
              </button>
            </div>
          </div>
        </form>
      ` : ''}

      <div class="zed-list">
        ${renderZedCardsHtml(cards, selectedAirport)}
      </div>
    </div>
  `;

  container.querySelector('[data-action="close-drawer"]')?.addEventListener('click', handlers.onClose);

  container.querySelectorAll('[data-action="select-zed-airport"]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onSelectAirport?.(btn.dataset.airport));
  });

  const airportInput = container.querySelector('#zed-airport-input');
  airportInput?.addEventListener('input', (e) => {
    const upper = String(e.target.value || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
    if (e.target.value !== upper) e.target.value = upper;
  });

  container.querySelector('#zed-airport-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const code = String(airportInput?.value || '').trim().toUpperCase();
    if (code.length === 3) {
      handlers.onSelectAirport?.(code, { scanNow: true });
    }
  });

  container.querySelector('[data-action="scan-zed-airport"]')?.addEventListener('click', (e) => {
    handlers.onScanAirport?.(e.currentTarget.dataset.airport, { forceRefresh: true });
  });

  container.querySelectorAll('[data-zed-scope]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onChangeScope?.(btn.dataset.zedScope));
  });

  container.querySelectorAll('[data-zed-filter]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onChangeFilter?.(btn.dataset.zedFilter));
  });

  const zedListEl = container.querySelector('.zed-list');
  zedListEl?.addEventListener('click', (e) => {
    const editBtn = e.target?.closest?.('[data-action="edit-zed-code"]');
    if (editBtn) {
      handlers.onEditCarrierByCode?.(editBtn.dataset.code, editBtn.dataset.name);
      return;
    }
    const delBtn = e.target?.closest?.('[data-action="delete-zed"]');
    if (delBtn) {
      handlers.onDeleteCarrier?.(delBtn.dataset.id);
    }
  });

  const searchInput = container.querySelector('#zed-search-input');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      const q = searchInput.value;
      handlers.onSearchCarriers?.(q);
      if (zedListEl) {
        const filtered = buildAirportCarrierCards({
          airport: selectedAirport,
          savedCarriers: state.zedCarriers || [],
          portalUrls,
          liveScan,
          planCarrierMap,
          scope,
          filter,
          search: q
        });
        zedListEl.innerHTML = renderZedCardsHtml(filtered, selectedAirport);
      }
    });
  }

  const urlsForm = container.querySelector('#zed-portal-urls-form');
  if (urlsForm) {
    urlsForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(urlsForm);
      handlers.onSavePortalUrls?.({
        myid: String(fd.get('myid') || '').trim(),
        id90: String(fd.get('id90') || '').trim(),
        flyzed: String(fd.get('flyzed') || '').trim()
      });
    });
  }

  container.querySelector('[data-action="reset-zed-urls"]')?.addEventListener('click', () => {
    handlers.onSavePortalUrls?.({ ...DEFAULT_ZED_PORTAL_URLS });
  });

  container.querySelector('[data-action="toggle-zed-form"]')?.addEventListener('click', handlers.onToggleCarrierForm);

  const carrierForm = container.querySelector('#zed-carrier-form');
  if (carrierForm) {
    carrierForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(carrierForm);
      handlers.onSaveCarrier?.({
        id: String(fd.get('id') || '').trim(),
        code: String(fd.get('code') || '').trim().toUpperCase(),
        name: String(fd.get('name') || '').trim(),
        portal: normalizeZedPortal(fd.get('portal')),
        agreement: String(fd.get('agreement') || 'myIDTravel').trim(),
        jZed: carrierForm.querySelector('[name="jZed"]')?.checked || false,
        r1Eligible: carrierForm.querySelector('[name="r1Eligible"]')?.checked || false,
        partnerEligible: carrierForm.querySelector('[name="partnerEligible"]')?.checked ?? true,
        baggageRules: String(fd.get('baggageRules') || '').trim(),
        dressCode: String(fd.get('dressCode') || '').trim(),
        nonRevTip: String(fd.get('nonRevTip') || '').trim()
      });
    });
  }
}
