/**
 * Modals & Toast Notifications:
 * - GitHub Gist Sync Settings Modal
 * - Full Leg Editor Modal (Plan A-D slot, priority code, layover, terminal notes, Last Flight Out)
 * - Trip Manager & JSON Backup Modal
 */

import { formatSyncTimestamp, isSyncConfigured } from '../services/gistSync.js';
import {
  evaluateTripBranches,
  verdictClass,
  normalizeStandbyPosition,
  normalizeStandbyPositions
} from '../engine/scoring.js';
import { formatSegmentChoiceText, addDaysISO } from '../services/flightSchedule.js';
import { matchesCarrierFilter } from '../services/routeFinder.js';
import { normalizeTripType } from '../data/presets.js';
import { normalizeZedPortalUrls } from '../data/zedCarriers.js';
import { escapeHtml, buildZedCopyRef, renderZedPortalPills } from './builder.js';
import { normalizeDateISO } from './datePicker.js';
import { formatRelativeAge } from '../services/weather.js';

export const TRIP_TYPE_META = {
  direct: { code: 'direct', label: 'DIRECT 1-WAY', shortLabel: 'Direct (1-Way)', cls: 'trip-type-pill--direct' },
  multileg: { code: 'multileg', label: 'MULTI-LEG', shortLabel: 'Multi-Leg / Connecting', cls: 'trip-type-pill--multileg' },
  roundtrip: { code: 'roundtrip', label: 'ROUND-TRIP ⇄', shortLabel: 'Round-Trip ⇄', cls: 'trip-type-pill--roundtrip' }
};

export function getTripTypeMeta(tripType) {
  const key = normalizeTripType(tripType);
  return TRIP_TYPE_META[key] || TRIP_TYPE_META.direct;
}

export function nextTripType(current) {
  const key = normalizeTripType(current);
  if (key === 'direct') return 'multileg';
  if (key === 'multileg') return 'roundtrip';
  return 'direct';
}

export function buildSequentialPreview(firstVal, partySize = 1) {
  const party = Math.max(1, parseInt(partySize, 10) || 1);
  if (party <= 1) return '';
  const start = normalizeStandbyPosition(firstVal);
  if (start === null) return '';
  return Array.from({ length: party }, (_, idx) => start + idx).join(', ');
}

export function renderGroupStandbyPosHtml({
  partySize = 1,
  positions = [],
  idPrefix = 'leg-standby-pos'
} = {}) {
  const party = Math.max(1, Math.min(8, parseInt(partySize, 10) || 1));
  const vals = Array.isArray(positions) ? positions : [];
  if (party <= 1) {
    const val0 = vals[0] !== undefined && vals[0] !== null ? String(vals[0]) : '';
    const idAttr = idPrefix ? `id="${escapeHtml(idPrefix)}"` : '';
    const forAttr = idPrefix ? `for="${escapeHtml(idPrefix)}"` : '';
    return `
      <label class="field__label" ${forAttr}>My Stby Pos</label>
      <input ${idAttr} class="input input--mono" type="number" min="1" step="1" data-stby-pos-slot="0" value="${escapeHtml(val0)}" placeholder="Optional" />
    `;
  }

  const seqPreview = buildSequentialPreview(vals[0], party);
  return `
    <div class="group-pos-head">
      <span class="field__label">Group Stby Positions <span class="muted">(Party of ${party})</span></span>
      <button
        type="button"
        class="seq-fill-pill ${seqPreview ? '' : 'hidden'}"
        data-action="fill-sequential-pos"
        data-party-size="${party}"
        title="Auto-fill sequential standby positions starting from P1"
      >${seqPreview ? `Fill ${escapeHtml(seqPreview)}` : ''}</button>
    </div>
    <div class="group-pos-grid" data-group-pos-grid data-party-size="${party}">
      ${Array.from({ length: party }, (_, idx) => {
        const raw = vals[idx] !== undefined && vals[idx] !== null ? String(vals[idx]) : '';
        const slotId = idPrefix ? `id="${escapeHtml(idPrefix)}-${idx + 1}"` : '';
        return `
          <label class="group-pos-slot">
            <span class="group-pos-slot__lbl">P${idx + 1}</span>
            <input
              ${slotId}
              class="input input--mono group-pos-slot__input"
              type="number"
              min="1"
              step="1"
              data-stby-pos-slot="${idx}"
              value="${escapeHtml(raw)}"
              placeholder="—"
              aria-label="Passenger ${idx + 1} standby position"
            />
          </label>
        `;
      }).join('')}
    </div>
  `;
}

export function readGroupStandbyPosSlots(containerEl) {
  if (!containerEl) return [];
  const inputs = [...containerEl.querySelectorAll('[data-stby-pos-slot]')];
  inputs.sort((a, b) => (Number(a.dataset.stbyPosSlot) || 0) - (Number(b.dataset.stbyPosSlot) || 0));
  return inputs.map((el) => String(el.value || '').trim());
}

export function readGroupStandbyPositions(containerEl) {
  return normalizeStandbyPositions(readGroupStandbyPosSlots(containerEl));
}

export function renderGroupStandbyPosField(
  containerEl,
  { partySize = 1, positions = [], idPrefix = 'leg-standby-pos' } = {}
) {
  if (!containerEl) return;
  const party = Math.max(1, Math.min(8, parseInt(partySize, 10) || 1));
  containerEl.innerHTML = renderGroupStandbyPosHtml({ partySize: party, positions, idPrefix });
  containerEl.classList?.toggle('field--group-pos', party > 1);
  const parentRow = containerEl.closest?.('.cabin-inputs, .quick-load-row');
  if (parentRow) {
    parentRow.classList?.toggle('cabin-inputs--group-pos', party > 1);
  }
}

export function syncNewTripModalPartyPositions(partySizeRaw) {
  const party = Math.max(1, Math.min(8, parseInt(partySizeRaw, 10) || 1));
  const mainWrap = document.getElementById('new-trip-standby-pos-wrap');
  if (mainWrap) {
    const existing = readGroupStandbyPosSlots(mainWrap);
    renderGroupStandbyPosField(mainWrap, {
      partySize: party,
      positions: existing,
      idPrefix: 'new-trip-standby-pos'
    });
  }
  document.querySelectorAll('#new-trip-extra-legs [data-extra-pos-wrap]').forEach((wrap) => {
    const existing = readGroupStandbyPosSlots(wrap);
    renderGroupStandbyPosField(wrap, {
      partySize: party,
      positions: existing,
      idPrefix: ''
    });
  });
}

export function createExtraLegCardHtml({
  legNumber = 2,
  role = 'connecting',
  heading = '3. LEG 2 (CONNECTING FLIGHT)',
  defaultDepDate = '',
  defaultOrigin = '',
  defaultDest = '',
  removable = false,
  partySize = 1
} = {}) {
  const party = Math.max(1, Math.min(8, parseInt(partySize, 10) || 1));
  return `
    <div class="extra-leg-card" data-extra-leg-card data-extra-role="${escapeHtml(role)}" data-schedule-source="manual" data-verified-at="" data-verified-snapshot="">
      <div class="extra-leg-card__head">
        <span class="modal-section-label" style="margin-bottom:0;">${escapeHtml(heading)}</span>
        ${removable ? '<button type="button" class="btn btn--danger-ghost btn--xs" data-extra-action="remove-leg">Remove</button>' : ''}
      </div>
      <div class="form-grid form-grid--2">
        <div class="field">
          <label class="field__label">Origin (IATA)</label>
          <input class="input input--mono" type="text" maxlength="4" data-extra-field="origin" value="${escapeHtml(defaultOrigin)}" placeholder="${role === 'return' ? 'Auto (Outbound Dest)' : 'Auto (Leg ' + (legNumber - 1) + ' Dest)'}" />
        </div>
        <div class="field">
          <label class="field__label">Destination (IATA)</label>
          <input class="input input--mono" type="text" maxlength="4" data-extra-field="dest" value="${escapeHtml(defaultDest)}" placeholder="${role === 'return' ? 'Auto (Outbound Origin)' : 'Auto (Final Dest)'}" />
        </div>
        <div class="field">
          <label class="field__label">Flight # <span class="muted">(optional)</span></label>
          <input class="input input--mono" type="text" data-extra-field="flight" placeholder="${role === 'return' ? 'e.g. AS 313, DL 813' : 'e.g. AS 622, JL 1'}" />
        </div>
        <div class="field">
          <label class="field__label">Carrier</label>
          <input class="input input--mono" type="text" maxlength="6" data-extra-field="carrier" placeholder="Auto (AS / DL / JL)" />
        </div>
        <div class="field field--full">
          <label class="field__label">Dep Date &amp; AeroDataBox Search</label>
          <div class="lookup-action-row">
            <input class="input input--mono input--date" type="date" data-extra-field="depDate" value="${escapeHtml(defaultDepDate)}" />
            <button class="btn btn--accent btn--sm lookup-btn" type="button" data-extra-action="route-search" title="Find all AeroDataBox flights matching Origin → Dest on this date">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7"/>
                <path d="M21 21l-4.35-4.35"/>
              </svg>
              <span>Find Flights</span>
            </button>
            <button class="btn btn--primary btn--sm lookup-btn" type="button" data-extra-action="lookup" title="Look up exact Flight # on this date">
              <span>Flight #</span>
            </button>
          </div>
          <div class="lookup-status" data-extra-status aria-live="polite"></div>
          <div class="lookup-choices hidden" data-extra-choices aria-live="polite"></div>
        </div>
        <div class="field">
          <label class="field__label">Aircraft Type</label>
          <input class="input input--mono" type="text" data-extra-field="aircraft" placeholder="Auto (B739 / A321)" />
        </div>
        <div class="field">
          <label class="field__label">Arr Date</label>
          <input class="input input--mono input--date" type="date" data-extra-field="arrDate" value="${escapeHtml(defaultDepDate)}" />
        </div>
        <div class="field">
          <label class="field__label">Dep Time (Local)</label>
          <input class="input input--mono" type="time" data-extra-field="dep" />
        </div>
        <div class="field">
          <label class="field__label">Arr Time (Local)</label>
          <input class="input input--mono" type="time" data-extra-field="arr" />
        </div>
      </div>
      <div class="quick-load-row ${party > 1 ? 'cabin-inputs--group-pos' : ''}" style="margin-top:8px;">
        <div class="field">
          <label class="field__label">Open Main Y</label>
          <input class="input input--mono" type="number" min="0" max="400" data-extra-field="openY" placeholder="Y" />
        </div>
        <div class="field">
          <label class="field__label">Listed Stby</label>
          <input class="input input--mono" type="number" min="0" max="200" data-extra-field="standby" placeholder="SB" />
        </div>
        <div class="field ${party > 1 ? 'field--group-pos' : ''}" data-extra-pos-wrap data-group-pos-container>
          ${renderGroupStandbyPosHtml({ partySize: party, positions: [], idPrefix: '' })}
        </div>
      </div>
    </div>
  `;
}

export function setNewTripModalType(tripType = 'direct') {
  const norm = normalizeTripType(tripType);
  const hiddenInput = document.getElementById('new-trip-type');
  if (hiddenInput) hiddenInput.value = norm;

  document.querySelectorAll('[data-new-trip-type]').forEach((btn) => {
    const active = btn.dataset.newTripType === norm;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-checked', String(active));
  });

  const returnDateWrap = document.getElementById('new-trip-return-date-wrap');
  const returnDateInput = document.getElementById('new-trip-return-date');
  const startDateVal = normalizeDateISO(document.getElementById('new-trip-start-date')?.value);
  if (returnDateWrap) {
    returnDateWrap.style.display = norm === 'roundtrip' ? '' : 'none';
  }
  if (norm === 'roundtrip' && returnDateInput && (!returnDateInput.value || (startDateVal && returnDateInput.value < startDateVal))) {
    returnDateInput.value = startDateVal ? addDaysISO(startDateVal, 3) : '';
  }

  const leg1Heading = document.getElementById('new-trip-leg1-heading');
  if (leg1Heading) {
    if (norm === 'multileg') {
      leg1Heading.textContent = '2. LEG 1 (OUTBOUND — AERODATABOX LOOKUP)';
    } else if (norm === 'roundtrip') {
      leg1Heading.textContent = '2. OUTBOUND FLIGHT LEG (PLAN A — AERODATABOX LOOKUP)';
    } else {
      leg1Heading.textContent = '2. FIRST FLIGHT LEG (PLAN A — AERODATABOX LOOKUP) [OUTBOUND]';
    }
  }

  const extraWrap = document.getElementById('new-trip-extra-legs');
  const addBar = document.getElementById('new-trip-add-leg-bar');
  if (!extraWrap) return;

  const leg1Origin = String(document.getElementById('new-trip-origin')?.value || '').trim().toUpperCase();
  const leg1Dest = String(document.getElementById('new-trip-dest')?.value || '').trim().toUpperCase();
  const leg1ArrDate = normalizeDateISO(document.getElementById('new-trip-arr-date')?.value) || startDateVal;
  const partySize = Math.max(1, Math.min(8, parseInt(document.getElementById('new-trip-party')?.value, 10) || 1));

  if (norm === 'direct') {
    extraWrap.innerHTML = '';
    extraWrap.classList.add('hidden');
    if (addBar) addBar.classList.add('hidden');
  } else if (norm === 'multileg') {
    extraWrap.classList.remove('hidden');
    if (addBar) addBar.classList.remove('hidden');
    extraWrap.innerHTML = createExtraLegCardHtml({
      legNumber: 2,
      role: 'connecting',
      heading: '3. LEG 2 (CONNECTING FLIGHT)',
      defaultDepDate: leg1ArrDate,
      defaultOrigin: leg1Dest,
      defaultDest: '',
      removable: false,
      partySize
    });
  } else if (norm === 'roundtrip') {
    extraWrap.classList.remove('hidden');
    if (addBar) addBar.classList.add('hidden');
    const retDate = normalizeDateISO(returnDateInput?.value) || (startDateVal ? addDaysISO(startDateVal, 3) : '');
    extraWrap.innerHTML = createExtraLegCardHtml({
      legNumber: 2,
      role: 'return',
      heading: '3. RETURN FLIGHT LEG (PLAN A — AERODATABOX LOOKUP)',
      defaultDepDate: retDate,
      defaultOrigin: leg1Dest,
      defaultDest: leg1Origin,
      removable: false,
      partySize
    });
  }
}

const DEFAULT_BRANCH_PATTERNS = [
  /^Plan [A-D]$/i,
  /^Plan A:\s*Primary Metal$/i,
  /^Plan B:\s*Alternate Gateway$/i,
  /^Plan C:\s*ZED Partner$/i,
  /^Plan D:\s*Next-Day \/ Co-Terminal$/i,
  /^Plan [A-D]:\s*[A-Z0-9]{2,3}\s*\d{1,4}\s*\([A-Z]{3}\s*→\s*[A-Z]{3}\)$/i
];

export function isDefaultBranchPlaceholder(branchName) {
  const clean = String(branchName || '').trim();
  if (!clean) return true;
  return DEFAULT_BRANCH_PATTERNS.some((re) => re.test(clean));
}

/**
 * Render interactive "Matching Flights Found" segment selector cards when AeroDataBox
 * returns 2+ segments for the same flight number & date (e.g. round-trip turnarounds).
 */
export function renderLookupSegmentPicker(
  containerEl,
  segments = [],
  { selectedIdx = -1, flightLabel = '', onSelect = null } = {}
) {
  if (!containerEl) return;
  if (!Array.isArray(segments) || segments.length < 2) {
    containerEl.innerHTML = '';
    containerEl.classList.add('hidden');
    return;
  }

  const label = flightLabel || segments[0]?.flight || 'Flight';
  containerEl.classList.remove('hidden');
  containerEl.innerHTML = `
    <div class="lookup-choices__header">
      <span class="lookup-choices__title">MATCHING FLIGHTS FOUND (${segments.length})</span>
      <span class="lookup-choices__hint">${selectedIdx >= 0 ? 'Click to switch direction' : `Select ${escapeHtml(label)} segment`}</span>
    </div>
    <div class="lookup-choices__list" role="listbox" aria-label="Matching flight segments for ${escapeHtml(label)}">
      ${segments.map((seg, idx) => {
        const isSel = idx === selectedIdx;
        const summary = formatSegmentChoiceText(seg);
        return `
          <button
            type="button"
            class="lookup-choice-btn ${isSel ? 'is-selected' : ''}"
            data-segment-idx="${idx}"
            role="option"
            aria-selected="${isSel}"
          >
            <span class="lookup-choice-btn__main mono">${escapeHtml(summary)}</span>
            <span class="lookup-choice-btn__tag">${isSel ? '✓ SELECTED' : 'SELECT'}</span>
          </button>
        `;
      }).join('')}
    </div>
  `;

  if (typeof onSelect === 'function') {
    containerEl.querySelectorAll('[data-segment-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.segmentIdx);
        if (!Number.isNaN(idx) && segments[idx]) {
          onSelect(segments[idx], idx);
        }
      });
    });
  }
}

/**
 * Render filterable AeroDataBox Origin -> Dest flight picker inside + New Trip
 * (shows all matching flights for Origin, Dest & Date with instant carrier filter chips).
 */
export function renderRouteFlightPicker(
  containerEl,
  flights = [],
  {
    selectedKey = '',
    origin = '',
    dest = '',
    depDate = '',
    activeFilter = 'all',
    savedCarriers = [],
    portalUrls = null,
    onFilterChange = null,
    onSelect = null
  } = {}
) {
  if (!containerEl) return;
  if (!Array.isArray(flights) || flights.length === 0) {
    containerEl.innerHTML = '';
    containerEl.classList.add('hidden');
    return;
  }

  const allCount = flights.length;
  const alaskaCount = flights.filter((f) => matchesCarrierFilter(f.carrier, 'alaska')).length;
  const owCount = flights.filter((f) => matchesCarrierFilter(f.carrier, 'oneworld_zed')).length;
  const visible = flights.filter((f) => matchesCarrierFilter(f.carrier, activeFilter));

  containerEl.classList.remove('hidden');
  containerEl.innerHTML = `
    <div class="lookup-choices__header">
      <span class="lookup-choices__title">MATCHING FLIGHTS: ${escapeHtml(origin)} → ${escapeHtml(dest)} (${visible.length}/${allCount})</span>
      <span class="lookup-choices__hint">${escapeHtml(depDate)} • Click any flight to fill</span>
    </div>
    <div class="lookup-choices__filters" role="group" aria-label="Filter flights by airline">
      <button type="button" class="lookup-filter-chip ${activeFilter === 'all' ? 'is-active' : ''}" data-rf-filter="all">All (${allCount})</button>
      <button type="button" class="lookup-filter-chip ${activeFilter === 'alaska' ? 'is-active' : ''}" data-rf-filter="alaska">Alaska (${alaskaCount})</button>
      <button type="button" class="lookup-filter-chip ${activeFilter === 'oneworld_zed' ? 'is-active' : ''}" data-rf-filter="oneworld_zed">AS + ZED (${owCount})</button>
    </div>
    <div class="lookup-choices__list lookup-choices__list--scroll" role="listbox" aria-label="AeroDataBox flights for ${escapeHtml(origin)} to ${escapeHtml(dest)}">
      ${visible.length === 0
        ? '<div class="muted" style="font-size:11.5px;padding:6px 4px;">No flights match this airline filter — click "All" above to see every carrier.</div>'
        : visible.map((seg) => {
          const key = `${seg.compact}|${seg.depDate}|${seg.dep}`;
          const isSel = selectedKey && key === selectedKey;
          const summary = formatSegmentChoiceText(seg);
          const portalHtml = renderZedPortalPills(seg.carrier || seg.flight, {
            savedCarriers,
            portalUrls,
            copyText: buildZedCopyRef(seg.flight, seg.origin, seg.dest, seg.depDate || depDate),
            origin: seg.origin,
            showOwnMetal: true,
            compact: true,
            showJZed: true
          });
          return `
            <div class="lookup-choice-row ${isSel ? 'is-selected' : ''}">
              <button
                type="button"
                class="lookup-choice-btn ${isSel ? 'is-selected' : ''}"
                data-route-flight-key="${escapeHtml(key)}"
                role="option"
                aria-selected="${isSel}"
              >
                <span class="lookup-choice-btn__main mono">${escapeHtml(summary)}</span>
                <span class="lookup-choice-btn__tag">${isSel ? '✓ SELECTED' : 'SELECT'}</span>
              </button>
              ${portalHtml ? `<div class="lookup-choice-row__portals">${portalHtml}</div>` : ''}
            </div>
          `;
        }).join('')}
    </div>
  `;

  if (typeof onFilterChange === 'function') {
    containerEl.querySelectorAll('[data-rf-filter]').forEach((btn) => {
      btn.addEventListener('click', () => onFilterChange(btn.dataset.rfFilter));
    });
  }

  if (typeof onSelect === 'function') {
    const byKey = new Map(visible.map((s) => [`${s.compact}|${s.depDate}|${s.dep}`, s]));
    containerEl.querySelectorAll('[data-route-flight-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.routeFlightKey;
        const seg = byKey.get(key);
        if (seg) onSelect(seg, key);
      });
    });
  }
}

export function showToast(message, variant = 'info', { actionLabel = '', onAction = null, durationMs = 0 } = {}) {
  const region = document.getElementById('toast-region');
  if (!region) return;
  const el = document.createElement('div');
  el.className = `toast ${variant === 'go' ? 'toast--go' : variant === 'caution' ? 'toast--caution' : variant === 'nogo' ? 'toast--nogo' : ''}`;

  const msgSpan = document.createElement('span');
  msgSpan.className = 'toast__msg';
  msgSpan.textContent = message;
  el.appendChild(msgSpan);

  let timer = null;
  if (actionLabel && typeof onAction === 'function') {
    const actBtn = document.createElement('button');
    actBtn.type = 'button';
    actBtn.className = 'toast__action';
    actBtn.textContent = actionLabel;
    actBtn.addEventListener('click', () => {
      if (timer) clearTimeout(timer);
      el.remove();
      onAction();
    });
    el.appendChild(actBtn);
  }

  region.appendChild(el);
  const ttl = durationMs > 0 ? durationMs : (actionLabel ? 8000 : 3600);
  timer = setTimeout(() => {
    el.remove();
  }, ttl);
}

export function wireModalClosers() {
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dialog = document.getElementById(btn.dataset.closeModal);
      if (dialog && dialog.open) dialog.close();
    });
  });

  document.querySelectorAll('dialog.modal').forEach((dialog) => {
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) dialog.close();
    });
  });

  // Live "Fill 3, 4, 5" sequential helper delegation for group standby position fields in modals
  ['modal-new-trip', 'modal-leg'].forEach((modalId) => {
    const dialog = document.getElementById(modalId);
    if (!dialog) return;

    dialog.addEventListener('input', (e) => {
      const slot = e.target?.closest?.('[data-stby-pos-slot="0"]');
      if (!slot) return;
      const container = slot.closest('[data-group-pos-container]');
      const pill = container?.querySelector('[data-action="fill-sequential-pos"]');
      if (!pill) return;
      const party = Math.max(1, parseInt(pill.dataset.partySize, 10) || 1);
      const preview = buildSequentialPreview(slot.value, party);
      if (preview) {
        pill.textContent = `Fill ${preview}`;
        pill.classList.remove('hidden');
      } else {
        pill.textContent = '';
        pill.classList.add('hidden');
      }
    });

    dialog.addEventListener('click', (e) => {
      const pill = e.target?.closest?.('[data-action="fill-sequential-pos"]');
      if (!pill) return;
      const container = pill.closest('[data-group-pos-container]');
      if (!container) return;
      const slots = [...container.querySelectorAll('[data-stby-pos-slot]')].sort(
        (a, b) => (Number(a.dataset.stbyPosSlot) || 0) - (Number(b.dataset.stbyPosSlot) || 0)
      );
      const start = normalizeStandbyPosition(slots[0]?.value);
      if (start === null) return;
      slots.forEach((input, idx) => {
        input.value = String(start + idx);
      });
    });
  });
}

export function openSyncModal(syncConfig) {
  const dialog = document.getElementById('modal-sync');
  if (!dialog) return;

  document.getElementById('gist-pat').value = syncConfig.pat || '';
  document.getElementById('gist-id').value = syncConfig.gistId || '';
  document.getElementById('gist-filename').value = syncConfig.filename || 'nonrev-command-center.json';
  document.getElementById('gist-autosync').checked = Boolean(syncConfig.autoSync);

  updateSyncModalDiagnostic(syncConfig);
  dialog.showModal();
}

export function openFeedSettingsModal(feedConfig, feedRuntime, rapidApiKey = '') {
  const dialog = document.getElementById('modal-feeds');
  if (!dialog) return;

  document.getElementById('feed-use-proxy').checked = Boolean(feedConfig.useProxy);
  document.getElementById('feed-proxy-url').value = feedConfig.proxyUrl || '/api/proxy?url=';
  document.getElementById('feed-autofetch').checked = Boolean(feedConfig.autoFetchOnLoad);
  const autoRemoveEl = document.getElementById('feed-auto-remove-departed');
  if (autoRemoveEl) autoRemoveEl.checked = feedConfig.autoRemoveDeparted !== false;
  const graceEl = document.getElementById('feed-departure-grace');
  if (graceEl) graceEl.value = String([30, 60, 90].includes(Number(feedConfig.departureGraceMinutes)) ? Number(feedConfig.departureGraceMinutes) : 60);

  const rapidInput = document.getElementById('feed-rapidapi-key');
  if (rapidInput) {
    rapidInput.value = rapidApiKey || '';
    rapidInput.type = 'password';
  }
  const toggleBtn = document.getElementById('btn-toggle-feed-rapid-key');
  if (toggleBtn) toggleBtn.textContent = 'Show';

  const statusBox = document.getElementById('feed-modal-status');
  if (statusBox) {
    const srcText = feedRuntime?.sources?.length ? feedRuntime.sources.join(', ') : 'Not fetched yet';
    const faaText = feedRuntime?.faaOk ? 'FAA NAS Live (/api/faa)' : (feedRuntime?.faaNotice || 'FAA NAS pending');
    const adbText = rapidApiKey?.trim() ? 'AeroDataBox RapidAPI READY' : 'AeroDataBox key not set';
    statusBox.textContent = `SOURCES: ${srcText} • ${faaText} • ${adbText}`;
  }
  dialog.showModal();
}

export function openScheduleApiModal(scheduleApiConfig, learnedCount = 0, zedPortalUrls = null) {
  const dialog = document.getElementById('modal-schedule-api');
  if (!dialog) return;

  const rapidInput = document.getElementById('sched-rapidapi-key');
  if (rapidInput) {
    rapidInput.value = scheduleApiConfig?.rapidApiKey || '';
    rapidInput.type = 'password';
  }
  const toggleRapid = document.getElementById('btn-toggle-rapid-key');
  if (toggleRapid) toggleRapid.textContent = 'Show';

  document.getElementById('sched-provider').value = scheduleApiConfig?.provider || 'airlabs';
  document.getElementById('sched-api-key').value = scheduleApiConfig?.apiKey || '';
  document.getElementById('sched-api-key').type = 'password';
  const toggleBtn = document.getElementById('btn-toggle-sched-key');
  if (toggleBtn) toggleBtn.textContent = 'Show';

  const urls = normalizeZedPortalUrls(zedPortalUrls);
  const myidUrlEl = document.getElementById('zed-url-myid');
  const id90UrlEl = document.getElementById('zed-url-id90');
  const flyzedUrlEl = document.getElementById('zed-url-flyzed');
  if (myidUrlEl) myidUrlEl.value = urls.myid;
  if (id90UrlEl) id90UrlEl.value = urls.id90;
  if (flyzedUrlEl) flyzedUrlEl.value = urls.flyzed;

  const statusBox = document.getElementById('sched-modal-status');
  if (statusBox) {
    const hasRapid = Boolean(scheduleApiConfig?.rapidApiKey?.trim());
    const hasAlt = Boolean(scheduleApiConfig?.apiKey?.trim());
    const parts = [];
    parts.push(hasRapid ? 'AeroDataBox RapidAPI: READY (synced via Gist)' : 'AeroDataBox RapidAPI: not set');
    if (hasAlt) parts.push(`Fallback: ${scheduleApiConfig.provider === 'aviationstack' ? 'AviationStack' : 'AirLabs'}`);
    parts.push(`${learnedCount} flight(s) in learned cache`);
    statusBox.textContent = parts.join(' • ');
  }

  dialog.showModal();
}

export function updateSyncModalDiagnostic(syncConfig, customMessage = null) {
  const box = document.getElementById('sync-modal-status');
  if (!box) return;
  if (customMessage) {
    box.textContent = customMessage;
    return;
  }
  const configured = isSyncConfigured(syncConfig);
  const ts = formatSyncTimestamp(syncConfig.lastSyncedAt);
  const dirtyText = syncConfig.dirty ? 'UNSYNCED LOCAL CHANGES' : 'UP TO DATE';
  box.textContent = configured
    ? `STATUS: Configured • Gist ${syncConfig.gistId.slice(0, 10)}… • Last sync: ${ts} (${syncConfig.lastSyncAction || 'none'}) • ${dirtyText}`
    : 'STATUS: Local-only mode. Enter a GitHub PAT (gist scope) and click "Create New Gist" or paste an existing Gist ID.';
}

export function openLegModal({
  leg = null,
  defaultBranch = 'Plan A: Primary Metal',
  defaultSlot = 'A',
  defaultSeq = 1,
  defaultOrigin = 'SEA',
  defaultDate = '',
  existingBranches = [],
  partySize = 1
}) {
  const dialog = document.getElementById('modal-leg');
  const titleEl = document.getElementById('modal-leg-title');
  const delBtn = document.getElementById('btn-leg-delete');
  const datalist = document.getElementById('branch-suggestions');

  if (datalist) {
    datalist.innerHTML = existingBranches.map((b) => `<option value="${escapeHtml(b)}"></option>`).join('');
  }

  const isEdit = Boolean(leg);
  const resolvedDepDate = normalizeDateISO(leg?.depDate) || normalizeDateISO(defaultDate);
  const resolvedArrDate = normalizeDateISO(leg?.arrDate) || resolvedDepDate;

  titleEl.textContent = isEdit ? `Edit Leg: ${leg.flight}` : 'Add Flight Leg';
  delBtn.classList.toggle('hidden', !isEdit);

  document.getElementById('leg-id').value = leg?.id || '';
  document.getElementById('leg-plan-slot').value = leg?.planSlot || defaultSlot;
  document.getElementById('leg-branch').value = leg?.branch || defaultBranch;
  document.getElementById('leg-seq').value = String(leg?.seq || defaultSeq || 1);
  document.getElementById('leg-carrier').value = leg?.carrier || '';
  document.getElementById('leg-flight').value = leg?.flight || '';
  document.getElementById('leg-origin').value = leg?.origin || '';
  document.getElementById('leg-dest').value = leg?.dest || '';
  document.getElementById('leg-dep-date').value = resolvedDepDate;
  document.getElementById('leg-arr-date').value = resolvedArrDate;
  document.getElementById('leg-dep').value = leg?.dep || '';
  document.getElementById('leg-arr').value = leg?.arr || '';
  document.getElementById('leg-aircraft').value = leg?.aircraft || '';
  document.getElementById('leg-priority-code').value = leg?.priorityCode || (defaultSlot === 'C' ? 'ZED_LOW' : 'EMP_METAL_HIGH');
  document.getElementById('leg-open-j').value = leg?.openJ ?? '';
  document.getElementById('leg-open-w').value = leg?.openW ?? '';
  document.getElementById('leg-open-y').value = leg?.openY ?? '';
  document.getElementById('leg-standby').value = leg?.standby ?? '';
  renderGroupStandbyPosField(document.getElementById('leg-standby-pos-wrap'), {
    partySize: Math.max(1, Number(partySize) || 1),
    positions: normalizeStandbyPositions(leg?.standbyPositions, leg?.standbyPosition),
    idPrefix: 'leg-standby-pos'
  });
  document.getElementById('leg-connect-min').value = leg?.connectMin ?? '';
  document.getElementById('leg-status').value = leg?.status || 'SCHEDULED';
  document.getElementById('leg-terminal-note').value = leg?.terminalNote || '';
  document.getElementById('leg-last-flight').checked = Boolean(leg?.isLastFlightOut);
  document.getElementById('leg-intl').checked = Boolean(leg?.isInternational);
  document.getElementById('leg-notes').value = leg?.notes || '';
  const lookupStatus = document.getElementById('leg-lookup-status');
  if (lookupStatus) {
    lookupStatus.className = 'lookup-status';
    lookupStatus.textContent = '';
  }
  const lookupChoices = document.getElementById('leg-lookup-choices');
  if (lookupChoices) {
    lookupChoices.innerHTML = '';
    lookupChoices.classList.add('hidden');
  }

  // Track schedule provenance on the form so editing seats/notes preserves verification,
  // while manually editing flight/airports/dates/times downgrades to 'manual'.
  const legForm = document.getElementById('leg-editor-form');
  if (legForm) {
    const src = leg?.scheduleSource === 'aerodatabox' || leg?.scheduleSource === 'cached'
      ? leg.scheduleSource
      : 'manual';
    legForm.dataset.scheduleSource = src;
    legForm.dataset.verifiedAt = src !== 'manual' ? (leg?.verifiedAt || '') : '';
    legForm.dataset.verifiedSnapshot = src !== 'manual'
      ? JSON.stringify({
        flight: String(leg?.flight || '').trim().toUpperCase(),
        origin: String(leg?.origin || '').trim().toUpperCase(),
        dest: String(leg?.dest || '').trim().toUpperCase(),
        depDate: resolvedDepDate,
        arrDate: resolvedArrDate,
        dep: String(leg?.dep || '').trim(),
        arr: String(leg?.arr || '').trim()
      })
      : '';
  }

  dialog.showModal();
}

export function openNewTripModal(defaultHomeBase = 'SEA') {
  const dialog = document.getElementById('modal-new-trip');
  if (!dialog) return;

  const d = new Date();
  d.setDate(d.getDate() + 3);
  const defaultDate = d.toISOString().slice(0, 10);

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
  };

  setVal('new-trip-name', '');
  setVal('new-trip-status', 'firm');
  setVal('new-trip-start-date', defaultDate);
  setVal('new-trip-return-date', addDaysISO(defaultDate, 3));
  setVal('new-trip-arr-date', defaultDate);
  setVal('new-trip-party', '1');
  setVal('new-trip-base', defaultHomeBase === 'PAE' ? 'PAE' : 'SEA');
  setVal('new-trip-window', '');
  setVal('new-trip-flight', '');
  setVal('new-trip-carrier', '');
  setVal('new-trip-origin', '');
  setVal('new-trip-dest', '');
  setVal('new-trip-aircraft', '');
  setVal('new-trip-dep', '');
  setVal('new-trip-arr', '');
  setVal('new-trip-slot', 'A');
  setVal('new-trip-priority', 'EMP_METAL_HIGH');
  setVal('new-trip-open-j', '');
  setVal('new-trip-open-w', '');
  setVal('new-trip-open-y', '');
  setVal('new-trip-standby', '');
  renderGroupStandbyPosField(document.getElementById('new-trip-standby-pos-wrap'), {
    partySize: 1,
    positions: [],
    idPrefix: 'new-trip-standby-pos'
  });
  setVal('new-trip-notes', '');

  setNewTripModalType('direct');

  const statusEl = document.getElementById('new-trip-lookup-status');
  if (statusEl) {
    statusEl.className = 'lookup-status';
    statusEl.textContent = '';
  }
  const choicesEl = document.getElementById('new-trip-lookup-choices');
  if (choicesEl) {
    choicesEl.innerHTML = '';
    choicesEl.classList.add('hidden');
  }

  const form = document.getElementById('new-trip-form');
  if (form) {
    form.dataset.scheduleSource = 'manual';
    form.dataset.verifiedAt = '';
    form.dataset.verifiedSnapshot = '';
  }

  dialog.showModal();
  const originEl = document.getElementById('new-trip-origin');
  if (originEl) {
    if (!originEl.value) originEl.value = defaultHomeBase === 'PAE' ? 'PAE' : 'SEA';
  }
  const destEl = document.getElementById('new-trip-dest');
  if (destEl && typeof destEl.focus === 'function') {
    destEl.focus();
  }
}

export function sortTripsByDate(trips = []) {
  return [...trips].sort((a, b) => {
    const da = normalizeDateISO(a.startDate || a.date) || '9999-12-31';
    const db = normalizeDateISO(b.startDate || b.date) || '9999-12-31';
    if (da !== db) return da.localeCompare(db);
    return (a.name || '').localeCompare(b.name || '');
  });
}

let portfolioHandlersRef = null;
let portfolioFilterState = 'ALL';
let portfolioShowNewForm = false;
let portfolioBulkMode = true;
let portfolioDelegationBound = false;

const PLAN_SLOT_ORDER = { A: 0, B: 1, C: 2, D: 3 };

function sortTripLegsForBulk(legs = []) {
  return [...legs].sort((a, b) => {
    const sa = PLAN_SLOT_ORDER[a.planSlot || 'A'] ?? 9;
    const sb = PLAN_SLOT_ORDER[b.planSlot || 'A'] ?? 9;
    if (sa !== sb) return sa - sb;
    return (Number(a.seq) || 1) - (Number(b.seq) || 1);
  });
}

function formatBulkLegVerdict(ev) {
  if (!ev || ev.awaitingLoads || ev.score === null || ev.score === undefined) {
    return { label: 'Awaiting', cls: 'neutral', tip: 'Enter Main Y and Standbys to evaluate' };
  }
  const marginTxt = ev.cushion !== null && ev.cushion !== undefined
    ? (ev.cushion >= 0 ? `+${ev.cushion} buf` : `${Math.abs(ev.cushion)} short`)
    : (ev.netMargin !== null && ev.netMargin !== undefined
      ? (ev.netMargin >= 0 ? `+${ev.netMargin} buf` : `${Math.abs(ev.netMargin)} short`)
      : '');
  const ratioTxt = ev.ratio !== null && ev.ratio !== undefined ? ` · ${ev.ratio.toFixed(1)}x` : '';
  return {
    label: `${ev.verdict} ${ev.score}%`,
    cls: verdictClass(ev.verdict),
    tip: `${ev.verdict} ${ev.score}%${marginTxt ? ` (${marginTxt}${ratioTxt})` : ''}`
  };
}

function updatePortfolioLiveBadges(dialog, state, tripId, legId) {
  const trip = state.trips.find((t) => t.id === tripId);
  if (!trip || !dialog) return;

  const ev = evaluateTripBranches(trip, state.airportStates, {
    savedCarriers: state.zedCarriers || []
  });
  const vCls = verdictClass(ev.overallVerdict);
  const bestLabel = ev.bestBranch ? `Plan ${ev.bestBranch.planSlot}: ${ev.bestBranch.path}` : 'No legs yet';

  const tripVerdictEl = dialog.querySelector(`[data-portfolio-trip-verdict="${tripId}"]`);
  if (tripVerdictEl) {
    tripVerdictEl.className = `verdict-chip verdict-chip--${vCls} mono`;
    tripVerdictEl.textContent = ev.overallVerdict === 'AWAITING'
      ? 'Awaiting'
      : `${ev.overallVerdict} ${ev.overallScore}%`;
    tripVerdictEl.title = `Strongest branch survivability (${bestLabel})`;
  }

  const tripBestEl = dialog.querySelector(`[data-portfolio-trip-best="${tripId}"]`);
  if (tripBestEl) {
    tripBestEl.textContent = bestLabel;
  }

  const cardEl = dialog.querySelector(`[data-select-trip-card="${tripId}"]`);
  if (cardEl && !cardEl.classList.contains('is-current') && !cardEl.classList.contains('portfolio-card--loose')) {
    cardEl.classList.remove('portfolio-card--go', 'portfolio-card--caution', 'portfolio-card--nogo', 'portfolio-card--neutral');
    cardEl.classList.add(`portfolio-card--${vCls}`);
  }

  // Update all evaluated leg badges inside this trip (multi-leg branch scores can shift together)
  const legEvalMap = new Map();
  for (const branch of ev.branches || []) {
    for (const item of branch.legs || []) {
      if (item?.leg?.id) legEvalMap.set(item.leg.id, item.eval);
    }
  }
  const targetLegIds = legId ? [legId, ...legEvalMap.keys()] : [...legEvalMap.keys()];
  const seen = new Set();
  for (const id of targetLegIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const legBadgeEl = dialog.querySelector(`[data-portfolio-leg-verdict="${id}"]`);
    if (!legBadgeEl) continue;
    const info = formatBulkLegVerdict(legEvalMap.get(id));
    legBadgeEl.className = `verdict-chip verdict-chip--${info.cls} mono bulk-verdict-chip`;
    legBadgeEl.textContent = info.label;
    legBadgeEl.title = info.tip;
  }
}

function renderBulkTripLegsHtml(trip, ev) {
  const legs = sortTripLegsForBulk(trip.legs || []);
  if (!legs.length) {
    return `<div class="bulk-loads-empty muted">No flights staged in this trip yet.</div>`;
  }

  const legEvalMap = new Map();
  for (const branch of ev?.branches || []) {
    for (const item of branch.legs || []) {
      if (item?.leg?.id) legEvalMap.set(item.leg.id, item.eval);
    }
  }

  const party = Math.max(1, Number(trip.partySize) || 1);
  const tripStartDate = normalizeDateISO(trip.startDate || trip.date);

  return `
    <div class="bulk-loads-wrap" aria-label="Bulk edit flight loads for ${escapeHtml(trip.name)}">
      <table class="bulk-loads-table">
        <thead>
          <tr>
            <th>Plan</th>
            <th>Flight &amp; Route</th>
            <th>Verdict</th>
            <th class="bulk-num-col">J</th>
            <th class="bulk-num-col">W</th>
            <th class="bulk-num-col">Y</th>
            <th class="bulk-num-col">SB</th>
            <th class="bulk-pos-col">${party > 1 ? `Pos (P1–P${party})` : 'Pos'}</th>
            <th class="bulk-del-col" aria-label="Delete leg"></th>
          </tr>
        </thead>
        <tbody>
          ${legs.map((leg) => {
            const slot = leg.planSlot || 'A';
            const legEv = legEvalMap.get(leg.id);
            const vInfo = formatBulkLegVerdict(legEv);
            const legDate = normalizeDateISO(leg.depDate);
            const dateTag = legDate && legDate !== tripStartDate ? ` · ${legDate.slice(5)}` : '';
            const positions = normalizeStandbyPositions(leg.standbyPositions, leg.standbyPosition);

            const posInputsHtml = party > 1
              ? `
                <div class="bulk-pos-group">
                  ${Array.from({ length: party }, (_, pIdx) => `
                    <input
                      type="number"
                      min="1"
                      max="200"
                      step="1"
                      class="bulk-num-input bulk-num-input--pos mono"
                      value="${positions[pIdx] ?? ''}"
                      placeholder="P${pIdx + 1}"
                      data-bulk-trip-id="${escapeHtml(trip.id)}"
                      data-bulk-leg-id="${escapeHtml(leg.id)}"
                      data-bulk-field="standbyPositions"
                      data-pos-index="${pIdx}"
                      aria-label="${escapeHtml(leg.flight)} passenger ${pIdx + 1} standby position"
                    />
                  `).join('')}
                </div>
              `
              : `
                <input
                  type="number"
                  min="1"
                  max="200"
                  step="1"
                  class="bulk-num-input bulk-num-input--pos mono"
                  value="${leg.standbyPosition ?? ''}"
                  placeholder="—"
                  data-bulk-trip-id="${escapeHtml(trip.id)}"
                  data-bulk-leg-id="${escapeHtml(leg.id)}"
                  data-bulk-field="standbyPosition"
                  aria-label="${escapeHtml(leg.flight)} standby position"
                />
              `;

            return `
              <tr class="bulk-leg-row bulk-leg-row--slot-${escapeHtml(slot)}">
                <td>
                  <span class="bulk-plan-chip bulk-plan-chip--${escapeHtml(slot)} mono">Plan ${escapeHtml(slot)}</span>
                </td>
                <td>
                  <div class="bulk-flight-cell">
                    <strong class="mono">${escapeHtml(leg.flight || 'TBD')}</strong>
                    <span class="bulk-route mono">${escapeHtml(leg.origin || '---')} → ${escapeHtml(leg.dest || '---')}</span>
                    ${leg.dep ? `<span class="bulk-time mono">${escapeHtml(leg.dep)}${leg.arr ? `–${escapeHtml(leg.arr)}` : ''}${escapeHtml(dateTag)}</span>` : ''}
                  </div>
                </td>
                <td>
                  <span
                    class="verdict-chip verdict-chip--${vInfo.cls} mono bulk-verdict-chip"
                    data-portfolio-leg-verdict="${escapeHtml(leg.id)}"
                    title="${escapeHtml(vInfo.tip)}"
                  >${escapeHtml(vInfo.label)}</span>
                </td>
                <td class="bulk-num-col">
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    class="bulk-num-input mono"
                    value="${leg.openJ ?? ''}"
                    placeholder="—"
                    data-bulk-trip-id="${escapeHtml(trip.id)}"
                    data-bulk-leg-id="${escapeHtml(leg.id)}"
                    data-bulk-field="openJ"
                    aria-label="${escapeHtml(leg.flight)} open First/J seats"
                  />
                </td>
                <td class="bulk-num-col">
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    class="bulk-num-input mono"
                    value="${leg.openW ?? ''}"
                    placeholder="—"
                    data-bulk-trip-id="${escapeHtml(trip.id)}"
                    data-bulk-leg-id="${escapeHtml(leg.id)}"
                    data-bulk-field="openW"
                    aria-label="${escapeHtml(leg.flight)} open Premium W seats"
                  />
                </td>
                <td class="bulk-num-col">
                  <input
                    type="number"
                    min="0"
                    max="400"
                    step="1"
                    class="bulk-num-input bulk-num-input--primary mono"
                    value="${leg.openY ?? ''}"
                    placeholder="Y"
                    data-bulk-trip-id="${escapeHtml(trip.id)}"
                    data-bulk-leg-id="${escapeHtml(leg.id)}"
                    data-bulk-field="openY"
                    aria-label="${escapeHtml(leg.flight)} open Main Y seats"
                  />
                </td>
                <td class="bulk-num-col">
                  <input
                    type="number"
                    min="0"
                    max="200"
                    step="1"
                    class="bulk-num-input bulk-num-input--primary mono"
                    value="${leg.standby ?? ''}"
                    placeholder="SB"
                    data-bulk-trip-id="${escapeHtml(trip.id)}"
                    data-bulk-leg-id="${escapeHtml(leg.id)}"
                    data-bulk-field="standby"
                    aria-label="${escapeHtml(leg.flight)} listed standbys"
                  />
                </td>
                <td class="bulk-pos-col">
                  ${posInputsHtml}
                </td>
                <td class="bulk-del-col">
                  <button
                    type="button"
                    class="bulk-leg-del-btn"
                    data-bulk-action="delete-leg"
                    data-trip-id="${escapeHtml(trip.id)}"
                    data-leg-id="${escapeHtml(leg.id)}"
                    title="Delete ${escapeHtml(leg.flight)} (click twice to confirm)"
                    aria-label="Delete leg ${escapeHtml(leg.flight)}"
                  >&times;</button>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderPortfolioNewTripForm(defaultHomeBase = 'SEA') {
  const panel = document.getElementById('portfolio-new-trip-panel');
  const toggleBtn = document.getElementById('btn-portfolio-new-trip');
  if (!panel) return;

  panel.classList.toggle('hidden', !portfolioShowNewForm);
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-expanded', String(portfolioShowNewForm));
    toggleBtn.textContent = portfolioShowNewForm ? '✕ Cancel New' : '+ New Trip';
  }

  if (!portfolioShowNewForm) {
    panel.innerHTML = '';
    return;
  }

  const d = new Date();
  d.setDate(d.getDate() + 3);
  const defaultDate = d.toISOString().slice(0, 10);

  panel.innerHTML = `
    <form id="portfolio-new-trip-form" class="portfolio-create-form">
      <div class="section-card__title">
        <span>CREATE NEW NON-REV TRIP</span>
        <span class="mono muted">INLINE QUICK ADD</span>
      </div>
      <div class="form-grid form-grid--2">
        <div class="field field--full">
          <label class="field__label" for="pt-new-name">Trip Name</label>
          <input id="pt-new-name" name="name" class="input" type="text" required placeholder="e.g. Japan Spring Non-Rev, Ann Arbor Visit" />
        </div>
        <div class="field">
          <label class="field__label" for="pt-new-status">Planning Status</label>
          <select id="pt-new-status" name="status" class="input-select">
            <option value="firm">Firm / Listed</option>
            <option value="loose">Loosely Planned / Watchlist</option>
          </select>
        </div>
        <div class="field">
          <label class="field__label" for="pt-new-date">Start Date</label>
          <input id="pt-new-date" name="startDate" class="input input--mono input--date" type="date" value="${escapeHtml(defaultDate)}" />
        </div>
        <div class="field">
          <label class="field__label" for="pt-new-base">Home Base</label>
          <select id="pt-new-base" name="homeBase" class="input-select">
            <option value="SEA" ${defaultHomeBase !== 'PAE' ? 'selected' : ''}>SEA — Seattle-Tacoma (Primary)</option>
            <option value="PAE" ${defaultHomeBase === 'PAE' ? 'selected' : ''}>PAE — Paine Field (Secondary)</option>
          </select>
        </div>
        <div class="field">
          <label class="field__label" for="pt-new-party">Party Size</label>
          <input id="pt-new-party" name="partySize" class="input input--mono" type="number" min="1" max="8" value="1" />
        </div>
      </div>
      <div class="portfolio-create-actions">
        <button type="button" class="btn btn--subtle btn--sm" data-portfolio-action="cancel-new-trip">Cancel</button>
        <button type="submit" class="btn btn--primary btn--sm">Create &amp; Open Trip</button>
      </div>
    </form>
  `;

  const nameInput = panel.querySelector('#pt-new-name');
  if (nameInput && typeof nameInput.focus === 'function') {
    nameInput.focus();
  }
}

function bindTripPortfolioDelegation(dialog) {
  if (portfolioDelegationBound || !dialog) return;
  portfolioDelegationBound = true;

  dialog.addEventListener('click', (e) => {
    const handlers = portfolioHandlersRef;
    if (!handlers) return;

    const actionBtn = e.target?.closest?.('[data-portfolio-action]');
    if (actionBtn) {
      const pAction = actionBtn.dataset.portfolioAction;
      if (pAction === 'toggle-new-trip') {
        if (handlers.onOpenNewTripModal) {
          portfolioShowNewForm = false;
          dialog.close();
          handlers.onOpenNewTripModal();
        } else {
          portfolioShowNewForm = !portfolioShowNewForm;
          renderPortfolioNewTripForm(handlers.getState().homeBase);
        }
      } else if (pAction === 'cancel-new-trip') {
        portfolioShowNewForm = false;
        renderPortfolioNewTripForm(handlers.getState().homeBase);
      } else if (pAction === 'restore-departed') {
        const restoreId = actionBtn.dataset.tripId;
        if (restoreId && handlers.onRestoreDepartedTrip) {
          handlers.onRestoreDepartedTrip(restoreId);
          renderTripPortfolioContents(handlers.getState(), portfolioFilterState);
        }
      }
      return;
    }

    const bulkModeBtn = e.target?.closest?.('[data-portfolio-mode]');
    if (bulkModeBtn) {
      portfolioBulkMode = bulkModeBtn.dataset.portfolioMode === 'bulk';
      renderTripPortfolioContents(handlers.getState(), portfolioFilterState);
      return;
    }

    const bulkActionBtn = e.target?.closest?.('[data-bulk-action]');
    if (bulkActionBtn) {
      const bAction = bulkActionBtn.dataset.bulkAction;
      if (bAction === 'delete-leg') {
        const tId = bulkActionBtn.dataset.tripId;
        const lId = bulkActionBtn.dataset.legId;
        if (bulkActionBtn.dataset.confirmArmed === '1') {
          if (handlers.onDeleteTripLeg) {
            handlers.onDeleteTripLeg(tId, lId);
            renderTripPortfolioContents(handlers.getState(), portfolioFilterState);
          }
        } else {
          dialog.querySelectorAll('[data-bulk-action="delete-leg"]').forEach((b) => {
            b.dataset.confirmArmed = '0';
            b.textContent = '×';
            b.classList.remove('is-armed');
          });
          bulkActionBtn.dataset.confirmArmed = '1';
          bulkActionBtn.textContent = 'Del?';
          bulkActionBtn.classList.add('is-armed');
          setTimeout(() => {
            if (bulkActionBtn.dataset.confirmArmed === '1') {
              bulkActionBtn.dataset.confirmArmed = '0';
              bulkActionBtn.textContent = '×';
              bulkActionBtn.classList.remove('is-armed');
            }
          }, 4000);
        }
      }
      return;
    }

    const filterBtn = e.target?.closest?.('[data-portfolio-filter]');
    if (filterBtn) {
      portfolioFilterState = filterBtn.dataset.portfolioFilter || 'ALL';
      renderTripPortfolioContents(handlers.getState(), portfolioFilterState);
      return;
    }

    const tripBtn = e.target?.closest?.('[data-trip-action]');
    if (tripBtn) {
      const action = tripBtn.dataset.tripAction;
      const tripId = tripBtn.dataset.tripId;
      if (action === 'select') {
        handlers.onSelectTrip(tripId);
        portfolioShowNewForm = false;
        dialog.close();
      } else if (action === 'toggle-status') {
        handlers.onToggleTripStatus(tripId);
        renderTripPortfolioContents(handlers.getState(), portfolioFilterState);
      } else if (action === 'cycle-type') {
        if (handlers.onCycleTripType) {
          handlers.onCycleTripType(tripId);
          renderTripPortfolioContents(handlers.getState(), portfolioFilterState);
        }
      } else if (action === 'duplicate') {
        handlers.onDuplicateTrip(tripId);
        renderTripPortfolioContents(handlers.getState(), portfolioFilterState);
      } else if (action === 'delete') {
        if (tripBtn.dataset.confirmArmed === '1') {
          handlers.onDeleteTrip(tripId);
          renderTripPortfolioContents(handlers.getState(), portfolioFilterState);
        } else {
          // Disarm any other delete buttons in the list
          dialog.querySelectorAll('[data-trip-action="delete"]').forEach((b) => {
            b.dataset.confirmArmed = '0';
            b.textContent = 'Delete';
            b.classList.remove('is-armed');
          });
          tripBtn.dataset.confirmArmed = '1';
          tripBtn.textContent = 'Confirm Delete?';
          tripBtn.classList.add('is-armed');
          setTimeout(() => {
            if (tripBtn.dataset.confirmArmed === '1') {
              tripBtn.dataset.confirmArmed = '0';
              tripBtn.textContent = 'Delete';
              tripBtn.classList.remove('is-armed');
            }
          }, 4000);
        }
      }
      return;
    }

    // Click anywhere on a trip card header (outside inputs/buttons/bulk editor) to select & open that trip
    if (e.target?.closest?.('button, input, select, textarea, label, a, .bulk-loads-wrap')) return;
    const cardEl = e.target?.closest?.('[data-select-trip-card]');
    if (cardEl && cardEl.dataset.selectTripCard) {
      handlers.onSelectTrip(cardEl.dataset.selectTripCard);
      portfolioShowNewForm = false;
      dialog.close();
    }
  });

  dialog.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const cardEl = e.target?.closest?.('[data-select-trip-card]');
    if (!cardEl || e.target !== cardEl) return;
    e.preventDefault();
    const handlers = portfolioHandlersRef;
    if (!handlers) return;
    handlers.onSelectTrip(cardEl.dataset.selectTripCard);
    portfolioShowNewForm = false;
    dialog.close();
  });

  const handleBulkLoadEdit = (e) => {
    const handlers = portfolioHandlersRef;
    if (!handlers?.onUpdateTripLegLoad) return;
    const bulkInput = e.target?.closest?.('[data-bulk-leg-id]');
    if (!bulkInput) return;
    const tripId = bulkInput.dataset.bulkTripId;
    const legId = bulkInput.dataset.bulkLegId;
    const field = bulkInput.dataset.bulkField;
    if (!tripId || !legId || !field) return;

    let valueToSend = bulkInput.value;
    if (field === 'standbyPositions') {
      const slotInputs = [...dialog.querySelectorAll(
        `[data-bulk-trip-id="${tripId}"][data-bulk-leg-id="${legId}"][data-bulk-field="standbyPositions"]`
      )].sort((a, b) => (Number(a.dataset.posIndex) || 0) - (Number(b.dataset.posIndex) || 0));
      valueToSend = slotInputs.map((el) => el.value);
    }

    handlers.onUpdateTripLegLoad(tripId, legId, field, valueToSend);
    updatePortfolioLiveBadges(dialog, handlers.getState(), tripId, legId);
  };

  dialog.addEventListener('input', handleBulkLoadEdit);

  dialog.addEventListener('change', (e) => {
    const handlers = portfolioHandlersRef;
    if (!handlers) return;
    if (e.target?.closest?.('[data-bulk-leg-id]')) {
      handleBulkLoadEdit(e);
      return;
    }
    const dateInput = e.target?.closest?.('[data-trip-date-id]');
    if (dateInput && handlers.onUpdateTripDate) {
      handlers.onUpdateTripDate(dateInput.dataset.tripDateId, normalizeDateISO(dateInput.value));
      renderTripPortfolioContents(handlers.getState(), portfolioFilterState);
    }
  });

  dialog.addEventListener('submit', (e) => {
    const form = e.target;
    if (!form || form.id !== 'portfolio-new-trip-form') return;
    e.preventDefault();
    const handlers = portfolioHandlersRef;
    if (!handlers?.onCreateTrip) return;

    const getVal = (id) => {
      const el = form.querySelector?.(`#${id}`) || document.getElementById(id);
      return el ? el.value : '';
    };

    handlers.onCreateTrip({
      name: String(getVal('pt-new-name') || '').trim(),
      status: getVal('pt-new-status') === 'loose' ? 'loose' : 'firm',
      startDate: normalizeDateISO(getVal('pt-new-date')),
      homeBase: getVal('pt-new-base') === 'PAE' ? 'PAE' : 'SEA',
      partySize: Math.max(1, Number(getVal('pt-new-party')) || 1),
      templateId: getVal('pt-new-template') || 'blank',
      targetWindow: '',
      notes: ''
    });

    portfolioShowNewForm = false;
    renderPortfolioNewTripForm(handlers.getState().homeBase);
    dialog.close();
  });
}

function formatPortfolioCalendarBadge(isoDate, returnIso = '') {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    return { month: 'FLEX', day: '—', sub: '' };
  }
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const [, m, d] = isoDate.split('-').map(Number);
  let sub = '';
  if (returnIso && /^\d{4}-\d{2}-\d{2}$/.test(returnIso)) {
    const [, rm, rd] = returnIso.split('-').map(Number);
    sub = `⇄ ${months[(rm || 1) - 1]} ${rd}`;
  }
  return { month: months[(m || 1) - 1] || '—', day: String(d).padStart(2, '0'), sub };
}

function deriveTripRouteHeadline(trip, ev) {
  const legs = Array.isArray(trip?.legs) ? trip.legs : [];
  if (legs.length === 0) return `${trip?.homeBase || 'SEA'} • No flights yet`;
  const first = legs[0];
  if (trip.tripType === 'roundtrip' && first.origin && first.dest) {
    return `${first.origin} ⇄ ${first.dest}`;
  }
  if (ev?.bestBranch?.path) return ev.bestBranch.path;
  if (ev?.primaryBranch?.path) return ev.primaryBranch.path;
  return first.origin && first.dest ? `${first.origin} → ${first.dest}` : `${trip.homeBase || 'SEA'}`;
}

function renderTripPortfolioContents(state, filterStatus = 'ALL') {
  const listEl = document.getElementById('trip-manager-list');
  const summaryEl = document.getElementById('trip-portfolio-summary');
  if (!listEl) return;

  const sorted = sortTripsByDate(state.trips);
  const firmCount = sorted.filter((t) => (t.status || 'firm') === 'firm').length;
  const looseCount = sorted.filter((t) => t.status === 'loose').length;

  const visibleTrips = filterStatus === 'firm'
    ? sorted.filter((t) => (t.status || 'firm') === 'firm')
    : filterStatus === 'loose'
      ? sorted.filter((t) => t.status === 'loose')
      : sorted;

  if (summaryEl) {
    const quickJumpHtml = sorted.length >= 2 ? `
      <div class="portfolio-quick-jump" aria-label="Quick switch trips">
        <span class="portfolio-quick-jump__lbl">QUICK JUMP:</span>
        <div class="portfolio-quick-jump__pills">
          ${sorted.map((t) => {
            const active = t.id === state.activeTripId;
            const dt = normalizeDateISO(t.startDate || t.date);
            const cal = formatPortfolioCalendarBadge(dt);
            return `
              <button
                type="button"
                class="quick-trip-pill ${active ? 'is-current' : ''} ${t.status === 'loose' ? 'is-loose' : ''}"
                data-trip-action="select"
                data-trip-id="${escapeHtml(t.id)}"
                title="Click to switch directly to ${escapeHtml(t.name)}"
              >
                <span class="quick-trip-pill__dot" aria-hidden="true"></span>
                <span class="quick-trip-pill__name">${escapeHtml(t.name)}</span>
                <span class="quick-trip-pill__date mono">${escapeHtml(cal.month)} ${escapeHtml(cal.day)}</span>
              </button>
            `;
          }).join('')}
        </div>
      </div>
    ` : '';

    summaryEl.innerHTML = `
      <div class="portfolio-summary__row">
        <div class="chip-row" role="group" aria-label="Filter portfolio by status">
          <button type="button" class="filter-chip ${filterStatus === 'ALL' ? 'is-active' : ''}" data-portfolio-filter="ALL">
            All Trips (${sorted.length})
          </button>
          <button type="button" class="filter-chip ${filterStatus === 'firm' ? 'is-active' : ''}" data-portfolio-filter="firm">
            Firm / Listed (${firmCount})
          </button>
          <button type="button" class="filter-chip ${filterStatus === 'loose' ? 'is-active' : ''}" data-portfolio-filter="loose">
            Loose / Watchlist (${looseCount})
          </button>
        </div>
        <div class="portfolio-mode-cluster">
          <div class="segmented segmented--xs" role="group" aria-label="Trip list display mode">
            <button type="button" class="segmented__btn ${portfolioBulkMode ? 'is-active' : ''}" data-portfolio-mode="bulk">Bulk Loads</button>
            <button type="button" class="segmented__btn ${!portfolioBulkMode ? 'is-active' : ''}" data-portfolio-mode="compact">Summary</button>
          </div>
          <span class="muted mono" style="font-size:10.5px;">${portfolioBulkMode ? 'Tab across J/W/Y/SB/Pos — live Gist auto-sync' : 'Click any trip card to open'}</span>
        </div>
      </div>
      ${quickJumpHtml}
    `;
  }

  listEl.innerHTML = visibleTrips.map((trip, idx) => {
    const isCurrent = trip.id === state.activeTripId;
    const isLoose = trip.status === 'loose';
    const normalizedDate = normalizeDateISO(trip.startDate || trip.date);
    const normalizedRet = trip.tripType === 'roundtrip' ? normalizeDateISO(trip.returnDate) : '';
    const cal = formatPortfolioCalendarBadge(normalizedDate, normalizedRet);
    const ev = evaluateTripBranches(trip, state.airportStates, {
      savedCarriers: state.zedCarriers || []
    });
    const vCls = verdictClass(ev.overallVerdict);
    const bestLabel = ev.bestBranch ? `Plan ${ev.bestBranch.planSlot}: ${ev.bestBranch.path}` : 'No legs yet';
    const routeHeadline = deriveTripRouteHeadline(trip, ev);
    const typeMeta = getTripTypeMeta(trip.tripType);
    const accentCls = isCurrent
      ? 'portfolio-card--active'
      : isLoose
        ? 'portfolio-card--loose'
        : `portfolio-card--${vCls}`;

    return `
      <article
        class="portfolio-card ${accentCls} ${isCurrent ? 'is-current' : ''}"
        data-select-trip-card="${escapeHtml(trip.id)}"
        tabindex="0"
        role="button"
        aria-label="Open trip ${escapeHtml(trip.name)}"
      >
        <div class="portfolio-card__main">
          <div class="portfolio-cal-tile ${isCurrent ? 'is-current' : ''}" aria-hidden="true">
            <span class="portfolio-cal-tile__idx">#${idx + 1}</span>
            <span class="portfolio-cal-tile__mon">${escapeHtml(cal.month)}</span>
            <span class="portfolio-cal-tile__day">${escapeHtml(cal.day)}</span>
            ${cal.sub ? `<span class="portfolio-cal-tile__sub">${escapeHtml(cal.sub)}</span>` : ''}
          </div>

          <div class="portfolio-card__top">
            <div class="portfolio-card__title-group">
              <div class="portfolio-card__heading">
                <button
                  type="button"
                  class="portfolio-card__name-btn"
                  data-trip-action="select"
                  data-trip-id="${escapeHtml(trip.id)}"
                  title="Open ${escapeHtml(trip.name)}"
                >
                  <span class="portfolio-card__radio ${isCurrent ? 'is-checked' : ''}" aria-hidden="true"></span>
                  <strong class="portfolio-card__name">${escapeHtml(trip.name)}</strong>
                  <span class="portfolio-card__open-hint">${isCurrent ? 'OPEN' : 'Open →'}</span>
                </button>
                <div class="portfolio-card__corridor mono">${escapeHtml(routeHeadline)}</div>
              </div>

              <div class="trip-card__badges">
                ${isCurrent ? '<span class="zed-quiet-tag mono" style="color:var(--accent);border-color:var(--accent-border);">Active</span>' : ''}
                <span class="zed-quiet-tag mono">${isLoose ? 'Watchlist' : 'Firm'}</span>
                <button
                  type="button"
                  class="zed-quiet-tag mono"
                  style="cursor:pointer;"
                  data-trip-action="cycle-type"
                  data-trip-id="${escapeHtml(trip.id)}"
                  title="Click to cycle Trip Structure (Direct 1-Way / Multi-Leg / Round-Trip)"
                >
                  ${escapeHtml(typeMeta.shortLabel || typeMeta.label)} ⇄
                </button>
                <span
                  class="verdict-chip verdict-chip--${vCls} mono"
                  data-portfolio-trip-verdict="${escapeHtml(trip.id)}"
                  title="Strongest branch survivability (${escapeHtml(bestLabel)})"
                >
                  ${ev.overallVerdict === 'AWAITING' ? 'Awaiting' : `${ev.overallVerdict} ${ev.overallScore}%`}
                </span>
              </div>
            </div>

            <div class="portfolio-card__meta">
              <label class="sr-only" for="tm-date-${escapeHtml(trip.id)}">Start date for ${escapeHtml(trip.name)}</label>
              <input
                id="tm-date-${escapeHtml(trip.id)}"
                type="date"
                class="input input--mono input--date trip-row__date-input"
                value="${escapeHtml(normalizedDate)}"
                data-trip-date-id="${escapeHtml(trip.id)}"
                title="Click to pick trip start date"
              />
              <span class="portfolio-meta-chip mono">Party ${Number(trip.partySize) || 1}</span>
              <span class="portfolio-meta-chip mono">Base ${escapeHtml(trip.homeBase || 'SEA')}</span>
              <span class="portfolio-meta-chip mono">${trip.legs.length} leg${trip.legs.length === 1 ? '' : 's'}</span>
              ${trip.targetWindow ? `<span class="portfolio-meta-chip">${escapeHtml(trip.targetWindow)}</span>` : ''}
            </div>
            <div class="portfolio-card__path">Best path: <strong data-portfolio-trip-best="${escapeHtml(trip.id)}">${escapeHtml(bestLabel)}</strong></div>
          </div>
        </div>

        ${portfolioBulkMode ? renderBulkTripLegsHtml(trip, ev) : ''}

        <div class="portfolio-card__footer">
          <div class="portfolio-card__select-zone">
            ${isCurrent
              ? `<button type="button" class="btn btn--subtle btn--sm portfolio-current-btn" data-trip-action="select" data-trip-id="${trip.id}">✓ Currently Open</button>`
              : `<button type="button" class="btn btn--primary btn--sm portfolio-switch-btn" data-trip-action="select" data-trip-id="${trip.id}">Switch →</button>`
            }
          </div>
          <div class="portfolio-card__actions">
            <button type="button" class="btn btn--subtle btn--xs" data-trip-action="toggle-status" data-trip-id="${trip.id}">
              ${isLoose ? 'Mark Firm' : 'Mark Loose'}
            </button>
            <button type="button" class="btn btn--subtle btn--xs" data-trip-action="duplicate" data-trip-id="${trip.id}">Duplicate</button>
            <button type="button" class="btn btn--danger-ghost btn--xs" data-trip-action="delete" data-trip-id="${trip.id}" title="Delete this trip (click twice to confirm)">Delete</button>
          </div>
        </div>
      </article>
    `;
  }).join('') || '<div class="empty-state">No trips match this status filter.</div>';

  renderRecentlyDepartedSection();
}

function renderRecentlyDepartedSection() {
  const region = document.getElementById('recently-departed-region');
  if (!region) return;
  const items = portfolioHandlersRef?.getRecentlyDeparted
    ? portfolioHandlersRef.getRecentlyDeparted()
    : [];
  if (!Array.isArray(items) || items.length === 0) {
    region.innerHTML = '';
    return;
  }

  const nowMs = Date.now();
  region.innerHTML = `
    <details class="recently-departed-drawer">
      <summary class="recently-departed-drawer__summary">
        <span class="recently-departed-drawer__title">
          <span>Recently Departed (24h)</span>
          <span class="trips-count-badge">${items.length}</span>
        </span>
        <span class="muted mono" style="font-size:10.5px;">Missed flight? Restore to re-open Plan B/C ▾</span>
      </summary>
      <div class="recently-departed-list">
        ${items.map((item) => {
          const isBackup = item.kind === 'backup';
          const removedMs = item.removedAt ? Date.parse(item.removedAt) : NaN;
          const ageTxt = !Number.isNaN(removedMs)
            ? formatRelativeAge(Math.max(0, Math.round((nowMs - removedMs) / 60000)))
            : '';
          if (isBackup) {
            const firstLeg = item.legs?.[0] || {};
            const lastLeg = item.legs?.[item.legs.length - 1] || firstLeg;
            const routeTxt = item.triggerRoute || (firstLeg.origin && lastLeg.dest ? `${firstLeg.origin} → ${lastLeg.dest}` : '');
            const flightTxt = item.triggerFlight || item.legs?.map((l) => l.flight).filter(Boolean).join(' · ') || '';
            const legCount = item.legs?.length || 1;
            return `
              <div class="recently-departed-row">
                <div class="recently-departed-row__info">
                  <div class="recently-departed-row__head">
                    <span class="zed-quiet-tag mono">Plan ${escapeHtml(item.planSlot || 'B')} Backup</span>
                    <strong>${escapeHtml(flightTxt || item.branchName || 'Backup Plan')}</strong>
                    ${routeTxt ? `<span class="muted mono" style="font-size:11px;">${escapeHtml(routeTxt)}</span>` : ''}
                  </div>
                  <div class="recently-departed-row__meta mono muted">
                    ${item.tripName ? `<span>${escapeHtml(item.tripName)}</span> · ` : ''}
                    ${legCount > 1 ? `<span>${legCount} legs</span> · ` : ''}
                    <span>Pruned ${escapeHtml(ageTxt || 'recently')}</span>
                    ${item.source === 'aerodatabox' ? ' · <span>AeroDataBox</span>' : ' · <span>Schedule</span>'}
                  </div>
                </div>
                <button
                  type="button"
                  class="btn btn--subtle btn--xs"
                  data-portfolio-action="restore-departed"
                  data-trip-id="${escapeHtml(item.id)}"
                >Restore</button>
              </div>
            `;
          }

          const t = item.trip || {};
          const routeTxt = item.triggerRoute || (t.legs?.[0] ? `${t.legs[0].origin} → ${t.legs[0].dest}` : '');
          const flightTxt = item.triggerFlight || t.legs?.[0]?.flight || '';
          const dt = normalizeDateISO(t.startDate || t.date);
          return `
            <div class="recently-departed-row">
              <div class="recently-departed-row__info">
                <div class="recently-departed-row__head">
                  <strong>${escapeHtml(t.name || routeTxt || 'Departed Trip')}</strong>
                  ${flightTxt ? `<span class="zed-quiet-tag mono">${escapeHtml(flightTxt)}</span>` : ''}
                  ${routeTxt && (!t.name || !t.name.includes(routeTxt)) ? `<span class="muted mono" style="font-size:11px;">${escapeHtml(routeTxt)}</span>` : ''}
                </div>
                <div class="recently-departed-row__meta mono muted">
                  ${dt ? `<span>${escapeHtml(dt)}</span> · ` : ''}
                  <span>${item.source === 'manual-archive' ? 'Archived' : 'Auto-removed'} ${escapeHtml(ageTxt || 'recently')}</span>
                  ${item.source === 'aerodatabox' ? ' · <span>AeroDataBox</span>' : item.source === 'manual-archive' ? '' : ' · <span>Schedule</span>'}
                </div>
              </div>
              <button
                type="button"
                class="btn btn--subtle btn--xs"
                data-portfolio-action="restore-departed"
                data-trip-id="${escapeHtml(item.id || t.id)}"
              >Restore</button>
            </div>
          `;
        }).join('')}
      </div>
    </details>
  `;
}

export function openAutoBuildModal() {
  const dialog = document.getElementById('modal-auto-build');
  if (!dialog) return;
  if (!dialog.open) dialog.showModal();
  const destInput = document.getElementById('rf-dest');
  if (destInput && !destInput.value.trim() && typeof destInput.focus === 'function') {
    destInput.focus();
  }
}

export function closeAutoBuildModal() {
  const dialog = document.getElementById('modal-auto-build');
  if (dialog && dialog.open) dialog.close();
}

export function openEditTripModal(trip) {
  const dialog = document.getElementById('modal-edit-trip');
  if (!dialog || !trip) return;

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
  };
  const normType = normalizeTripType(trip.tripType);
  const startDate = normalizeDateISO(trip.startDate || trip.date);
  const retDate = normType === 'roundtrip' ? (normalizeDateISO(trip.returnDate) || (startDate ? addDaysISO(startDate, 3) : '')) : '';

  setVal('edit-trip-name', trip.name || '');
  setVal('edit-trip-type', normType);
  setVal('edit-trip-status', trip.status === 'loose' ? 'loose' : 'firm');
  setVal('edit-trip-party', String(Math.max(1, Number(trip.partySize) || 1)));
  setVal('edit-trip-start-date', startDate);
  setVal('edit-trip-return-date', retDate);
  setVal('edit-trip-window', trip.targetWindow || '');
  setVal('edit-trip-notes', trip.notes || '');

  const retWrap = document.getElementById('edit-trip-return-wrap');
  if (retWrap) retWrap.style.display = normType === 'roundtrip' ? '' : 'none';

  dialog.showModal();
}

export function openTripManagerModal(state, handlers, filterStatus = 'ALL') {
  const dialog = document.getElementById('modal-trips');
  if (!dialog) return;

  portfolioHandlersRef = handlers;
  portfolioFilterState = filterStatus;
  if (!dialog.open) {
    portfolioShowNewForm = false;
  }

  bindTripPortfolioDelegation(dialog);
  renderPortfolioNewTripForm(state.homeBase);
  renderTripPortfolioContents(state, filterStatus);

  if (!dialog.open) dialog.showModal();
}
