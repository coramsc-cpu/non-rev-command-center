/**
 * Left / Top Panel: Trip Builder
 * Auto-Build Routes discovery and Active Trip Profile management.
 */

import { normalizeDateISO } from './datePicker.js';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderBuilderPanel(container, state, activeTrip, handlers, discoveryState = null) {
  const defaultDiscOrigin = discoveryState?.origin || state.homeBase || 'SEA';
  const defaultDiscDest = discoveryState?.dest || '';
  const defaultDiscDate = discoveryState?.depDate || normalizeDateISO(activeTrip?.startDate || activeTrip?.date);
  const defaultDiscFilter = discoveryState?.carrierFilter || 'oneworld_zed';
  const hasDiscResults = Boolean(discoveryState?.result?.ok);
  const discDirect = discoveryState?.result?.direct || [];
  const discOneStops = discoveryState?.result?.oneStops || [];

  // Default pre-selected options: best nonstop + top 3 distinct-hub 1-stops (up to 4 total for Plans A-D)
  const defaultSelectedIds = new Set();
  if (discDirect.length) defaultSelectedIds.add(discDirect[0].id);
  const seenHubs = new Set();
  for (const opt of discOneStops) {
    if (defaultSelectedIds.size >= 4) break;
    if (seenHubs.has(opt.hub)) continue;
    seenHubs.add(opt.hub);
    defaultSelectedIds.add(opt.id);
  }
  if (defaultSelectedIds.size < 4) {
    for (const opt of [...discDirect, ...discOneStops]) {
      if (defaultSelectedIds.size >= 4) break;
      defaultSelectedIds.add(opt.id);
    }
  }

  container.innerHTML = `
    <!-- AUTO-BUILD ROUTES (AERODATABOX ROUTE DISCOVERY) -->
    <section class="section-card section-card--discover" aria-label="Auto-Build Routes Discovery">
      <h3 class="section-card__title">
        <span>Auto-Build Routes (Origin → Dest)</span>
        <span class="badge ${state.rapidApiKey ? 'badge--go' : 'badge--neutral'}">${state.rapidApiKey ? 'AERODATABOX' : 'ADD KEY'}</span>
      </h3>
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
            <option value="alaska" ${defaultDiscFilter === 'alaska' ? 'selected' : ''}>Alaska Metal Only</option>
            <option value="oneworld_zed" ${defaultDiscFilter === 'oneworld_zed' ? 'selected' : ''}>Alaska + OneWorld/ZED</option>
            <option value="all" ${defaultDiscFilter === 'all' ? 'selected' : ''}>All Airlines</option>
          </select>
        </div>
        <div class="field field--full">
          <button id="btn-rf-discover" type="submit" class="btn btn--primary" style="width:100%;" ${discoveryState?.loading ? 'disabled' : ''}>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7"/>
              <path d="M21 21l-4.35-4.35"/>
            </svg>
            <span>${discoveryState?.loading ? 'Scanning Live Flights...' : 'Find Direct & Connecting Flights'}</span>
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
          ${discDirect.length === 0 && discOneStops.length === 0 ? `
            <div class="muted" style="font-size:12px;">No matching flights found for that carrier filter. Try "All Airlines".</div>
          ` : `
            ${discDirect.length ? `
              <div class="rf-group-title">NONSTOP OPTIONS (${discDirect.length}) — PLAN A</div>
              ${discDirect.slice(0, 6).map((opt) => `
                <label class="rf-option">
                  <input type="checkbox" class="rf-checkbox" data-rf-opt-id="${escapeHtml(opt.id)}" ${defaultSelectedIds.has(opt.id) ? 'checked' : ''} />
                  <div class="rf-option__body">
                    <div class="rf-option__top">
                      <strong>${escapeHtml(opt.label)}</strong>
                      <span class="badge badge--go">DIRECT</span>
                    </div>
                    <div class="rf-option__meta mono">${escapeHtml(opt.summary)}</div>
                  </div>
                </label>
              `).join('')}
            ` : ''}

            ${discOneStops.length ? `
              <div class="rf-group-title">1-STOP CONNECTIONS (${discOneStops.length}) — PLANS B / C / D</div>
              ${discOneStops.slice(0, 8).map((opt) => `
                <label class="rf-option">
                  <input type="checkbox" class="rf-checkbox" data-rf-opt-id="${escapeHtml(opt.id)}" ${defaultSelectedIds.has(opt.id) ? 'checked' : ''} />
                  <div class="rf-option__body">
                    <div class="rf-option__top">
                      <strong>${escapeHtml(opt.label)}</strong>
                      <span class="badge badge--cyan">via ${escapeHtml(opt.hub)}</span>
                    </div>
                    <div class="rf-option__meta mono">${escapeHtml(opt.summary)}</div>
                  </div>
                </label>
              `).join('')}
            ` : ''}

            <div class="rf-apply-bar">
              <button id="btn-rf-apply" type="button" class="btn btn--accent" style="width:100%;" data-action="apply-discovered-routes">
                Load Selected into Plans A–D (max 4)
              </button>
            </div>
          `}
        </div>
      ` : ''}
    </section>

    <!-- ACTIVE TRIP PARAMETERS -->
    ${activeTrip ? `
      <section class="section-card" aria-label="Active trip parameters">
        <h3 class="section-card__title">
          <span>Active Trip Profile</span>
          <span class="mono muted">${activeTrip.legs.length} LEG${activeTrip.legs.length === 1 ? '' : 'S'}</span>
        </h3>
        <div class="form-grid form-grid--2">
          <div class="field field--full">
            <label class="field__label" for="trip-name-input">Trip Title</label>
            <input id="trip-name-input" class="input" type="text" value="${escapeHtml(activeTrip.name)}" data-trip-field="name" />
          </div>
          <div class="field">
            <label class="field__label" for="trip-type-input">Trip Structure</label>
            <select id="trip-type-input" class="input-select" data-trip-field="tripType">
              <option value="direct" ${(activeTrip.tripType || 'direct') === 'direct' ? 'selected' : ''}>Direct (1-Way)</option>
              <option value="multileg" ${activeTrip.tripType === 'multileg' ? 'selected' : ''}>Multi-Leg / Connecting</option>
              <option value="roundtrip" ${activeTrip.tripType === 'roundtrip' ? 'selected' : ''}>Round-Trip ⇄</option>
            </select>
          </div>
          <div class="field">
            <label class="field__label" for="trip-status-input">Planning Status</label>
            <select id="trip-status-input" class="input-select" data-trip-field="status">
              <option value="firm" ${(activeTrip.status || 'firm') === 'firm' ? 'selected' : ''}>Firm / Listed</option>
              <option value="loose" ${activeTrip.status === 'loose' ? 'selected' : ''}>Loose / Watchlist</option>
            </select>
          </div>
          <div class="field">
            <label class="field__label" for="trip-party-input">Party Size</label>
            <input id="trip-party-input" class="input input--mono" type="number" min="1" max="8" value="${Number(activeTrip.partySize) || 1}" data-trip-field="partySize" />
          </div>
          <div class="field">
            <label class="field__label" for="trip-date-input">Start Date</label>
            <input id="trip-date-input" class="input input--mono input--date" type="date" value="${escapeHtml(normalizeDateISO(activeTrip.startDate || activeTrip.date))}" data-trip-field="startDate" />
          </div>
          ${activeTrip.tripType === 'roundtrip' ? `
            <div class="field">
              <label class="field__label" for="trip-return-date-input">Return Date</label>
              <input id="trip-return-date-input" class="input input--mono input--date" type="date" value="${escapeHtml(normalizeDateISO(activeTrip.returnDate))}" data-trip-field="returnDate" />
            </div>
          ` : ''}
          <div class="field ${activeTrip.tripType === 'roundtrip' ? '' : 'field--full'}">
            <label class="field__label" for="trip-window-input">Target Window</label>
            <input id="trip-window-input" class="input" type="text" value="${escapeHtml(activeTrip.targetWindow || '')}" placeholder="e.g. Spring Break" data-trip-field="targetWindow" />
          </div>
          <div class="field field--full">
            <label class="field__label" for="trip-notes-input">Trip Strategy &amp; Backup Notes</label>
            <textarea id="trip-notes-input" class="input textarea" rows="2" data-trip-field="notes" placeholder="Hotel cancel cutoff, alternate dates, parking at PAE vs SEA...">${escapeHtml(activeTrip.notes || '')}</textarea>
          </div>
        </div>
        <div class="trip-profile-footer">
          <button type="button" class="btn btn--subtle btn--xs" data-action="open-new-trip-from-builder">
            + New Trip
          </button>
          <button type="button" class="btn btn--danger-ghost btn--xs" data-action="delete-active-trip" data-trip-id="${escapeHtml(activeTrip.id)}" title="Delete this trip">
            Delete Trip
          </button>
        </div>
      </section>
    ` : ''}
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

  container.querySelector('[data-action="apply-discovered-routes"]')?.addEventListener('click', () => {
    const checkedIds = [...container.querySelectorAll('.rf-checkbox:checked')].map((cb) => cb.dataset.rfOptId);
    if (handlers.onApplyDiscoveredRoutes) {
      handlers.onApplyDiscoveredRoutes(checkedIds);
    }
  });

  container.querySelector('[data-action="open-new-trip-from-builder"]')?.addEventListener('click', () => {
    if (handlers.onOpenNewTrip) handlers.onOpenNewTrip();
  });

  // 2-tap safe Delete Trip button in Active Trip Profile
  const deleteTripBtn = container.querySelector('[data-action="delete-active-trip"]');
  if (deleteTripBtn && handlers.onDeleteTrip) {
    deleteTripBtn.addEventListener('click', () => {
      if (deleteTripBtn.dataset.confirmArmed === '1') {
        handlers.onDeleteTrip(deleteTripBtn.dataset.tripId);
        return;
      }
      deleteTripBtn.dataset.confirmArmed = '1';
      deleteTripBtn.textContent = 'Confirm Delete?';
      deleteTripBtn.classList.add('is-armed');
      setTimeout(() => {
        if (deleteTripBtn.dataset.confirmArmed === '1') {
          deleteTripBtn.dataset.confirmArmed = '0';
          deleteTripBtn.textContent = 'Delete Trip';
          deleteTripBtn.classList.remove('is-armed');
        }
      }, 4000);
    });
  }

  // Wire trip metadata inputs
  container.querySelectorAll('[data-trip-field]').forEach((input) => {
    const field = input.dataset.tripField;
    const evt = ['partySize', 'date', 'startDate', 'returnDate', 'status', 'tripType'].includes(field) ? 'change' : 'blur';
    input.addEventListener(evt, () => {
      const value = field === 'partySize'
        ? Math.max(1, parseInt(input.value, 10) || 1)
        : (field === 'date' || field === 'startDate' || field === 'returnDate')
          ? normalizeDateISO(input.value)
          : input.value;
      handlers.onUpdateTripField(field, value);
    });
  });
}
