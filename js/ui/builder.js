/**
 * Left / Top Panel: Trip & Leg Builder
 * Home Base selector (SEA primary / PAE secondary), quick-load presets, trip settings, and quick leg builder.
 */

import { HOME_BASES } from '../data/airports.js';
import { ROUTE_PRESETS } from '../data/presets.js';
import { PLAN_SLOTS, PRIORITY_OPTIONS } from '../data/zedCarriers.js';
import { normalizeDateISO } from './datePicker.js';
import { normalizeStandbyPosition } from '../engine/scoring.js';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderBuilderPanel(container, state, activeTrip, handlers) {
  const domesticPresets = ROUTE_PRESETS.filter((p) => p.category === 'domestic');
  const intlPresets = ROUTE_PRESETS.filter((p) => p.category === 'international');
  const baseBadge = document.getElementById('builder-base-badge');
  if (baseBadge) baseBadge.textContent = `BASE: ${state.homeBase}`;

  const existingBranches = [...new Set((activeTrip?.legs || []).map((l) => l.branch).filter(Boolean))];
  const defaultBranch = existingBranches[0] || 'Plan A: Primary Metal';

  container.innerHTML = `
    <!-- HOME BASE SELECTOR -->
    <section class="section-card" aria-label="Home base configuration">
      <h3 class="section-card__title">
        <span>Home Base Origin</span>
        <span class="mono muted">PNW OPS</span>
      </h3>
      <div class="base-switcher">
        ${HOME_BASES.map((base) => `
          <button
            type="button"
            class="base-card ${state.homeBase === base.code ? 'is-active' : ''}"
            data-action="select-base"
            data-base="${base.code}"
          >
            <span class="base-card__code">
              ${base.code}
              <span class="base-card__tag">${base.code === 'SEA' ? 'PRIMARY' : 'ALT'}</span>
            </span>
            <span class="base-card__name">${escapeHtml(base.name)}</span>
          </button>
        `).join('')}
      </div>
    </section>

    <!-- QUICK-LOAD ROUTE TEMPLATES -->
    <section class="section-card" aria-label="Quick-load route templates">
      <h3 class="section-card__title">
        <span>Quick-Load Route Templates</span>
        <span class="mono muted">PLAN A–D</span>
      </h3>

      <div class="preset-group-label">Domestic Hops (SEA / PAE)</div>
      <div class="preset-grid">
        ${domesticPresets.map((p) => `
          <button type="button" class="preset-btn" data-action="load-preset" data-preset-id="${p.id}">
            <span class="preset-btn__route">${escapeHtml(p.label)}</span>
            <span class="preset-btn__meta">${escapeHtml(p.shortMeta)}</span>
          </button>
        `).join('')}
      </div>

      <div class="preset-group-label">International Gateways (Tokyo)</div>
      <div class="preset-grid">
        ${intlPresets.map((p) => `
          <button type="button" class="preset-btn ${p.wide ? 'preset-btn--wide' : ''}" data-action="load-preset" data-preset-id="${p.id}">
            <span class="preset-btn__route">${escapeHtml(p.label)}</span>
            <span class="preset-btn__meta">${escapeHtml(p.shortMeta)}</span>
          </button>
        `).join('')}
      </div>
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
            <label class="field__label" for="trip-date-input">Travel Date</label>
            <input id="trip-date-input" class="input input--mono input--date" type="date" value="${escapeHtml(normalizeDateISO(activeTrip.date))}" data-trip-field="date" />
          </div>
          <div class="field">
            <label class="field__label" for="trip-party-input">Party Size</label>
            <input id="trip-party-input" class="input input--mono" type="number" min="1" max="8" value="${Number(activeTrip.partySize) || 1}" data-trip-field="partySize" />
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
          <div class="field">
            <label class="field__label" for="ql-flight">Flight #</label>
            <input id="ql-flight" name="flight" class="input input--mono" type="text" required placeholder="AS 622" />
          </div>
          <div class="field">
            <label class="field__label" for="ql-aircraft">Aircraft</label>
            <input id="ql-aircraft" name="aircraft" class="input input--mono" type="text" placeholder="B739" />
          </div>
          <div class="field">
            <label class="field__label" for="ql-origin">Origin</label>
            <input id="ql-origin" name="origin" class="input input--mono" type="text" required maxlength="4" value="${escapeHtml(state.homeBase)}" />
          </div>
          <div class="field">
            <label class="field__label" for="ql-dest">Dest</label>
            <input id="ql-dest" name="dest" class="input input--mono" type="text" required maxlength="4" placeholder="HND" />
          </div>
          <div class="field">
            <label class="field__label" for="ql-dep-date">Dep Date</label>
            <input id="ql-dep-date" name="depDate" class="input input--mono input--date" type="date" value="${escapeHtml(normalizeDateISO(activeTrip.date))}" />
          </div>
          <div class="field">
            <label class="field__label" for="ql-arr-date">Arr Date</label>
            <input id="ql-arr-date" name="arrDate" class="input input--mono input--date" type="date" value="${escapeHtml(normalizeDateISO(activeTrip.date))}" />
          </div>
          <div class="field">
            <label class="field__label" for="ql-dep">Dep (LCL)</label>
            <input id="ql-dep" name="dep" class="input input--mono" type="time" value="09:00" required />
          </div>
          <div class="field">
            <label class="field__label" for="ql-arr">Arr (LCL)</label>
            <input id="ql-arr" name="arr" class="input input--mono" type="time" value="13:00" required />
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
              <input id="ql-openY" name="openY" class="input input--mono" type="number" min="0" max="400" value="18" />
            </div>
            <div class="field">
              <label class="field__label" for="ql-standby">Standbys</label>
              <input id="ql-standby" name="standby" class="input input--mono" type="number" min="0" max="200" value="4" />
            </div>
            <div class="field">
              <label class="field__label" for="ql-standby-pos">My Stby Pos</label>
              <input id="ql-standby-pos" name="standbyPosition" class="input input--mono" type="number" min="1" step="1" placeholder="Optional" />
            </div>
          </div>
          <div class="field field--full">
            <button type="submit" class="btn btn--primary" style="width:100%;">+ Add Leg to Route Tree</button>
          </div>
        </form>
      </section>
    ` : ''}
  `;

  // Wire home base buttons
  container.querySelectorAll('[data-action="select-base"]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onSelectBase(btn.dataset.base));
  });

  // Wire preset template buttons
  container.querySelectorAll('[data-action="load-preset"]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onLoadPreset(btn.dataset.presetId));
  });

  // Wire full leg modal trigger
  const fullModalBtn = container.querySelector('[data-action="open-full-leg-modal"]');
  if (fullModalBtn) {
    fullModalBtn.addEventListener('click', () => handlers.onOpenAddLegModal());
  }

  // Wire trip metadata inputs
  container.querySelectorAll('[data-trip-field]').forEach((input) => {
    const field = input.dataset.tripField;
    const evt = field === 'partySize' || field === 'date' ? 'change' : 'blur';
    input.addEventListener(evt, () => {
      const value = field === 'partySize'
        ? Math.max(1, parseInt(input.value, 10) || 1)
        : field === 'date'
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

  // Wire quick add leg form
  const quickForm = container.querySelector('#quick-leg-form');
  if (quickForm) {
    quickForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(quickForm);
      const flight = String(fd.get('flight') || '').trim().toUpperCase();
      const carrier = flight.split(/\s+/)[0].replace(/[^A-Z0-9]/g, '').slice(0, 3) || 'AS';
      const origin = String(fd.get('origin') || state.homeBase).trim().toUpperCase();
      const dest = String(fd.get('dest') || '').trim().toUpperCase();
      const isIntl = ['HND', 'NRT', 'YVR'].includes(origin) || ['HND', 'NRT', 'YVR'].includes(dest);
      const depDate = normalizeDateISO(fd.get('depDate')) || normalizeDateISO(activeTrip?.date);
      const arrDate = normalizeDateISO(fd.get('arrDate')) || depDate;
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
        openJ: 1,
        openW: 2,
        openY: Math.max(0, Number(fd.get('openY')) || 0),
        standby: Math.max(0, Number(fd.get('standby')) || 0),
        standbyPosition: normalizeStandbyPosition(fd.get('standbyPosition')),
        connectMin: Number(fd.get('seq')) > 1 ? (isIntl ? 165 : 105) : null,
        terminalNote: '',
        isLastFlightOut: false,
        isInternational: isIntl,
        status: 'SCHEDULED',
        notes: ''
      });
    });
  }
}
