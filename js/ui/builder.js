/**
 * Left / Top Panel: Trip & Leg Builder
 * Auto-Build Routes discovery, active trip profile, and quick leg entry.
 */

import { PLAN_SLOTS, PRIORITY_OPTIONS } from '../data/zedCarriers.js';
import { normalizeDateISO } from './datePicker.js';
import { normalizeStandbyPosition, normalizeNullableCount } from '../engine/scoring.js';
import {
  findPreferredSegmentIndex,
  formatScheduleSuccessSummary
} from '../services/flightSchedule.js';
import {
  isDefaultBranchPlaceholder,
  renderLookupSegmentPicker
} from './modals.js';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderBuilderPanel(container, state, activeTrip, handlers, discoveryState = null) {
  const existingBranches = [...new Set((activeTrip?.legs || []).map((l) => l.branch).filter(Boolean))];
  const defaultBranch = existingBranches[0] || 'Plan A: Primary Metal';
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
          <div class="field">
            <label class="field__label" for="trip-window-input">Target Window</label>
            <input id="trip-window-input" class="input" type="text" value="${escapeHtml(activeTrip.targetWindow || '')}" placeholder="e.g. Spring Break" data-trip-field="targetWindow" />
          </div>
          <div class="field field--full">
            <label class="field__label" for="trip-notes-input">Trip Strategy &amp; Backup Notes</label>
            <textarea id="trip-notes-input" class="input textarea" rows="2" data-trip-field="notes" placeholder="Hotel cancel cutoff, alternate dates, parking at PAE vs SEA...">${escapeHtml(activeTrip.notes || '')}</textarea>
          </div>
        </div>
      </section>

      <!-- QUICK ADD LEG FORM -->
      <section class="section-card" aria-label="Quick add flight leg">
        <h3 class="section-card__title">
          <span>Quick Add Flight Leg</span>
          <button type="button" class="btn btn--ghost btn--sm" data-action="open-full-leg-modal">Full Form</button>
        </h3>
        <form id="quick-leg-form" class="form-grid form-grid--2">
          <div class="field">
            <label class="field__label" for="ql-slot">Plan Slot</label>
            <select id="ql-slot" name="planSlot" class="input-select">
              ${PLAN_SLOTS.map((s) => `<option value="${s.code}">Plan ${s.code}: ${s.roleLabel}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field__label" for="ql-seq">Leg Order</label>
            <select id="ql-seq" name="seq" class="input-select">
              <option value="1">Leg 1</option>
              <option value="2">Leg 2 (Conn)</option>
              <option value="3">Leg 3</option>
            </select>
          </div>
          <div class="field field--full">
            <label class="field__label" for="ql-branch">Branch Label</label>
            <input id="ql-branch" name="branch" class="input" type="text" required value="${escapeHtml(defaultBranch)}" placeholder="e.g. Plan B: Alternate Gateway (via SFO)" />
          </div>
          <div class="field field--full">
            <label class="field__label" for="ql-flight">1. Flight #</label>
            <input id="ql-flight" name="flight" class="input input--mono" type="text" required placeholder="e.g. AS 313, AS 622, DL 167" />
          </div>
          <div class="field field--full">
            <label class="field__label" for="ql-dep-date">2. Dep Date &amp; Schedule Lookup</label>
            <div class="lookup-date-row">
              <input id="ql-dep-date" name="depDate" class="input input--mono input--date" type="date" value="${escapeHtml(normalizeDateISO(activeTrip.startDate || activeTrip.date))}" />
              <button id="btn-ql-lookup" class="btn btn--primary btn--sm lookup-btn" type="button" title="Look up departure/arrival times, date rollover, route, and aircraft">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <circle cx="11" cy="11" r="7"/>
                  <path d="M21 21l-4.35-4.35"/>
                </svg>
                <span>Lookup</span>
              </button>
            </div>
            <div id="ql-lookup-status" class="lookup-status" aria-live="polite"></div>
            <div id="ql-lookup-choices" class="lookup-choices hidden" aria-live="polite"></div>
          </div>

          <div class="field">
            <label class="field__label" for="ql-origin">Origin</label>
            <input id="ql-origin" name="origin" class="input input--mono" type="text" required maxlength="4" placeholder="Auto (${escapeHtml(state.homeBase)})" />
          </div>
          <div class="field">
            <label class="field__label" for="ql-dest">Dest</label>
            <input id="ql-dest" name="dest" class="input input--mono" type="text" required maxlength="4" placeholder="Auto (DTW / HND)" />
          </div>
          <div class="field">
            <label class="field__label" for="ql-aircraft">Aircraft</label>
            <input id="ql-aircraft" name="aircraft" class="input input--mono" type="text" placeholder="Auto (B739)" />
          </div>
          <div class="field">
            <label class="field__label" for="ql-arr-date">Arr Date</label>
            <input id="ql-arr-date" name="arrDate" class="input input--mono input--date" type="date" value="${escapeHtml(normalizeDateISO(activeTrip.startDate || activeTrip.date))}" />
          </div>
          <div class="field">
            <label class="field__label" for="ql-dep">Dep (LCL)</label>
            <input id="ql-dep" name="dep" class="input input--mono" type="time" required />
          </div>
          <div class="field">
            <label class="field__label" for="ql-arr">Arr (LCL)</label>
            <input id="ql-arr" name="arr" class="input input--mono" type="time" required />
          </div>
          <div class="field field--full">
            <label class="field__label" for="ql-priority">Priority / Boarding Code</label>
            <select id="ql-priority" name="priorityCode" class="input-select">
              ${PRIORITY_OPTIONS.map((p) => `<option value="${p.value}">${escapeHtml(p.label)}</option>`).join('')}
            </select>
          </div>
          <div class="quick-load-row">
            <div class="field">
              <label class="field__label" for="ql-openY">Open Main Y</label>
              <input id="ql-openY" name="openY" class="input input--mono" type="number" min="0" max="400" placeholder="Y" />
            </div>
            <div class="field">
              <label class="field__label" for="ql-standby">Standbys</label>
              <input id="ql-standby" name="standby" class="input input--mono" type="number" min="0" max="200" placeholder="SB" />
            </div>
            <div class="field">
              <label class="field__label" for="ql-standby-pos">My Stby Pos</label>
              <input id="ql-standby-pos" name="standbyPosition" class="input input--mono" type="number" min="1" step="1" placeholder="Pos" />
            </div>
          </div>
          <div class="field field--full">
            <button type="submit" class="btn btn--primary" style="width:100%;">+ Add Leg to Route Tree</button>
          </div>
        </form>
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

  // Wire full leg modal trigger
  const fullModalBtn = container.querySelector('[data-action="open-full-leg-modal"]');
  if (fullModalBtn) {
    fullModalBtn.addEventListener('click', () => handlers.onOpenAddLegModal());
  }

  // Wire trip metadata inputs
  container.querySelectorAll('[data-trip-field]').forEach((input) => {
    const field = input.dataset.tripField;
    const evt = ['partySize', 'date', 'startDate', 'status'].includes(field) ? 'change' : 'blur';
    input.addEventListener(evt, () => {
      const value = field === 'partySize'
        ? Math.max(1, parseInt(input.value, 10) || 1)
        : (field === 'date' || field === 'startDate')
          ? normalizeDateISO(input.value)
          : input.value;
      handlers.onUpdateTripField(field, value);
    });
  });

  // Auto-update branch label when slot changes in quick form
  const slotSelect = container.querySelector('#ql-slot');
  const branchInput = container.querySelector('#ql-branch');
  if (slotSelect && branchInput) {
    slotSelect.addEventListener('change', () => {
      const slot = slotSelect.value;
      const existing = (activeTrip?.legs || []).find((l) => l.planSlot === slot);
      const slotMeta = PLAN_SLOTS.find((s) => s.code === slot);
      branchInput.value = existing ? existing.branch : (slotMeta?.defaultName || `Plan ${slot}`);
    });
  }

  // Keep quick-add Arr Date synced if Dep Date moves ahead
  const qlDepDate = container.querySelector('#ql-dep-date');
  const qlArrDate = container.querySelector('#ql-arr-date');
  if (qlDepDate && qlArrDate) {
    qlDepDate.addEventListener('change', () => {
      const d = normalizeDateISO(qlDepDate.value);
      if (d && (!qlArrDate.value || qlArrDate.value < d)) {
        qlArrDate.value = d;
      }
    });
  }

  // Wire quick-add schedule auto-fill lookup & provenance tracking
  const qlFlight = container.querySelector('#ql-flight');
  const qlOrigin = container.querySelector('#ql-origin');
  const qlDest = container.querySelector('#ql-dest');
  const qlAircraft = container.querySelector('#ql-aircraft');
  const qlDep = container.querySelector('#ql-dep');
  const qlArr = container.querySelector('#ql-arr');
  const qlLookupBtn = container.querySelector('#btn-ql-lookup');
  const qlStatus = container.querySelector('#ql-lookup-status');
  const qlChoices = container.querySelector('#ql-lookup-choices');

  let qlProvenance = {
    scheduleSource: 'manual',
    verifiedAt: null,
    snapshot: null
  };

  function applyQuickSegment(seg, { overwrite = true, resultSource = 'aerodatabox', resultVerifiedAt = null, updateBranch = true } = {}) {
    if (!seg) return;
    if (seg.flight) qlFlight.value = seg.flight;
    if (qlDep && (seg.dep || seg.depTime)) qlDep.value = seg.dep || seg.depTime;
    if (qlArr && (seg.arr || seg.arrTime)) qlArr.value = seg.arr || seg.arrTime;
    if (qlArrDate && seg.arrDate) qlArrDate.value = seg.arrDate;
    if (qlOrigin && seg.origin && (overwrite || !qlOrigin.value.trim())) qlOrigin.value = seg.origin;
    if (qlDest && seg.dest && (overwrite || !qlDest.value.trim())) qlDest.value = seg.dest;
    if (qlAircraft && (overwrite || !qlAircraft.value.trim())) qlAircraft.value = seg.aircraft || '';

    if (updateBranch && branchInput && seg.origin && seg.dest && isDefaultBranchPlaceholder(branchInput.value)) {
      const slot = slotSelect?.value || 'A';
      branchInput.value = `Plan ${slot}: ${seg.flight} (${seg.origin} → ${seg.dest})`;
    }

    const nextSource = (seg.scheduleSource === 'aerodatabox' || seg.scheduleSource === 'cached')
      ? seg.scheduleSource
      : (resultSource === 'aerodatabox' || resultSource === 'cached' ? resultSource : 'manual');
    qlProvenance = {
      scheduleSource: nextSource,
      verifiedAt: nextSource !== 'manual' ? (seg.verifiedAt || resultVerifiedAt || new Date().toISOString()) : null,
      snapshot: nextSource !== 'manual' ? captureQuickScheduleSnapshot() : null
    };
  }

  function captureQuickScheduleSnapshot() {
    return {
      flight: String(qlFlight?.value || '').trim().toUpperCase(),
      origin: String(qlOrigin?.value || '').trim().toUpperCase(),
      dest: String(qlDest?.value || '').trim().toUpperCase(),
      depDate: normalizeDateISO(qlDepDate?.value),
      arrDate: normalizeDateISO(qlArrDate?.value),
      dep: String(qlDep?.value || '').trim(),
      arr: String(qlArr?.value || '').trim()
    };
  }

  function snapshotsMatch(a, b) {
    if (!a || !b) return false;
    return a.flight === b.flight &&
      a.origin === b.origin &&
      a.dest === b.dest &&
      a.depDate === b.depDate &&
      a.arrDate === b.arrDate &&
      a.dep === b.dep &&
      a.arr === b.arr;
  }

  function invalidateQuickProvenanceIfEdited() {
    if (qlProvenance.scheduleSource === 'manual') return;
    if (!snapshotsMatch(captureQuickScheduleSnapshot(), qlProvenance.snapshot)) {
      qlProvenance = { scheduleSource: 'manual', verifiedAt: null, snapshot: null };
    }
  }

  [qlFlight, qlOrigin, qlDest, qlDepDate, qlArrDate, qlDep, qlArr].forEach((el) => {
    el?.addEventListener('input', invalidateQuickProvenanceIfEdited);
    el?.addEventListener('change', invalidateQuickProvenanceIfEdited);
  });

  async function runQuickLookup({ overwrite = false } = {}) {
    if (!qlFlight || !handlers.onLookupSchedule) return;
    const flightVal = qlFlight.value.trim();
    const depDateVal = normalizeDateISO(qlDepDate?.value);
    if (!flightVal) {
      if (overwrite && qlStatus) {
        qlStatus.className = 'lookup-status lookup-status--miss';
        qlStatus.textContent = 'Enter a Flight # first (e.g. AS 313, AS 622, or DL 167)';
      }
      renderLookupSegmentPicker(qlChoices, []);
      return;
    }
    if (!overwrite && !depDateVal) return;

    if (qlStatus) {
      qlStatus.className = 'lookup-status lookup-status--busy';
      qlStatus.textContent = `Looking up ${flightVal.toUpperCase()}...`;
    }
    if (qlLookupBtn) qlLookupBtn.disabled = true;

    const result = await handlers.onLookupSchedule(flightVal, depDateVal);
    if (qlLookupBtn) qlLookupBtn.disabled = false;

    const segments = Array.isArray(result?.schedules) && result.schedules.length
      ? result.schedules
      : (result?.schedule ? [result.schedule] : []);

    if (result?.found && segments.length === 1) {
      renderLookupSegmentPicker(qlChoices, []);
      applyQuickSegment(segments[0], {
        overwrite,
        resultSource: result.scheduleSource,
        resultVerifiedAt: result.verifiedAt,
        updateBranch: false
      });
      if (qlStatus) {
        qlStatus.className = 'lookup-status lookup-status--ok';
        qlStatus.textContent = result.message;
      }
    } else if (result?.found && segments.length > 1) {
      const tripOrigins = (activeTrip?.legs || []).map((l) => l.origin);
      const tripDests = (activeTrip?.legs || []).map((l) => l.dest);
      const preferredIdx = findPreferredSegmentIndex(segments, {
        typedOrigin: qlOrigin?.value || '',
        typedDest: qlDest?.value || '',
        tripOrigins,
        tripDests
      });

      const handlePick = (seg, idx) => {
        applyQuickSegment(seg, {
          overwrite: true,
          resultSource: result.scheduleSource,
          resultVerifiedAt: result.verifiedAt,
          updateBranch: true
        });
        renderLookupSegmentPicker(qlChoices, segments, {
          selectedIdx: idx,
          flightLabel: seg.flight,
          onSelect: handlePick
        });
        if (qlStatus) {
          qlStatus.className = 'lookup-status lookup-status--ok';
          qlStatus.textContent = `${formatScheduleSuccessSummary(seg)} (click another segment to switch)`;
        }
      };

      if (preferredIdx >= 0) {
        applyQuickSegment(segments[preferredIdx], {
          overwrite: true,
          resultSource: result.scheduleSource,
          resultVerifiedAt: result.verifiedAt,
          updateBranch: true
        });
        if (qlStatus) {
          qlStatus.className = 'lookup-status lookup-status--ok';
          qlStatus.textContent = `${formatScheduleSuccessSummary(segments[preferredIdx])} — ${segments.length} segments found`;
        }
      } else {
        qlProvenance = { scheduleSource: 'manual', verifiedAt: null, snapshot: null };
        if (qlStatus) {
          qlStatus.className = 'lookup-status lookup-status--ok';
          qlStatus.textContent = result.message || `Multiple flights found for ${segments[0].flight} — click a segment to select:`;
        }
      }

      renderLookupSegmentPicker(qlChoices, segments, {
        selectedIdx: preferredIdx,
        flightLabel: segments[0].flight,
        onSelect: handlePick
      });
    } else {
      qlProvenance = { scheduleSource: 'manual', verifiedAt: null, snapshot: null };
      renderLookupSegmentPicker(qlChoices, []);
      if (qlStatus) {
        qlStatus.className = 'lookup-status lookup-status--miss';
        qlStatus.textContent = result?.message || 'No live flights returned from AeroDataBox — verify RapidAPI key or date';
      }
    }
  }

  qlLookupBtn?.addEventListener('click', () => runQuickLookup({ overwrite: true }));
  qlFlight?.addEventListener('change', () => runQuickLookup({ overwrite: false }));
  qlFlight?.addEventListener('blur', () => runQuickLookup({ overwrite: false }));
  qlDepDate?.addEventListener('change', () => {
    if (qlFlight?.value.trim()) runQuickLookup({ overwrite: false });
  });

  // Wire quick add leg form
  const quickForm = container.querySelector('#quick-leg-form');
  if (quickForm) {
    quickForm.addEventListener('submit', (e) => {
      e.preventDefault();
      invalidateQuickProvenanceIfEdited();
      const fd = new FormData(quickForm);
      const flight = String(fd.get('flight') || '').trim().toUpperCase();
      const carrier = flight.split(/\s+/)[0].replace(/[^A-Z0-9]/g, '').slice(0, 3) || 'AS';
      const origin = String(fd.get('origin') || state.homeBase).trim().toUpperCase();
      const dest = String(fd.get('dest') || '').trim().toUpperCase();
      const isIntl = ['HND', 'NRT', 'YVR'].includes(origin) || ['HND', 'NRT', 'YVR'].includes(dest);
      const depDate = normalizeDateISO(fd.get('depDate')) || normalizeDateISO(activeTrip?.date);
      const arrDate = normalizeDateISO(fd.get('arrDate')) || depDate;
      const openY = normalizeNullableCount(fd.get('openY'));
      const standby = normalizeNullableCount(fd.get('standby'));
      const verifiedMatch = qlProvenance.scheduleSource !== 'manual' &&
        snapshotsMatch(captureQuickScheduleSnapshot(), qlProvenance.snapshot);
      const scheduleSource = verifiedMatch ? qlProvenance.scheduleSource : 'manual';
      const verifiedAt = verifiedMatch ? qlProvenance.verifiedAt : null;

      handlers.onQuickAddLeg({
        planSlot: String(fd.get('planSlot') || 'A'),
        branch: String(fd.get('branch') || 'Plan A: Primary Metal').trim(),
        seq: Number(fd.get('seq')) || 1,
        carrier,
        flight: flight || `${carrier} 100`,
        origin,
        dest,
        depDate,
        arrDate,
        dep: String(fd.get('dep') || '09:00'),
        arr: String(fd.get('arr') || '13:00'),
        aircraft: String(fd.get('aircraft') || 'TBD').trim().toUpperCase(),
        priorityCode: String(fd.get('priorityCode') || 'EMP_METAL_HIGH'),
        passType: 'Own Metal',
        openJ: null,
        openW: null,
        openY,
        standby,
        standbyPosition: normalizeStandbyPosition(fd.get('standbyPosition')),
        connectMin: Number(fd.get('seq')) > 1 ? (isIntl ? 165 : 105) : null,
        terminalNote: '',
        isLastFlightOut: false,
        isInternational: isIntl,
        status: 'SCHEDULED',
        scheduleSource,
        verifiedAt,
        notes: ''
      });
    });
  }
}
