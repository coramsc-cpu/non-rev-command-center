/**
 * Modals & Toast Notifications:
 * - GitHub Gist Sync Settings Modal
 * - Full Leg Editor Modal (Plan A-D slot, priority code, layover, terminal notes, Last Flight Out)
 * - Trip Manager & JSON Backup Modal
 */

import { formatSyncTimestamp, isSyncConfigured } from '../services/gistSync.js';
import { ROUTE_PRESETS } from '../data/presets.js';
import { evaluateTripBranches, verdictClass } from '../engine/scoring.js';
import { escapeHtml } from './builder.js';
import { normalizeDateISO } from './datePicker.js';

export function showToast(message, variant = 'info') {
  const region = document.getElementById('toast-region');
  if (!region) return;
  const el = document.createElement('div');
  el.className = `toast ${variant === 'go' ? 'toast--go' : variant === 'caution' ? 'toast--caution' : variant === 'nogo' ? 'toast--nogo' : ''}`;
  el.textContent = message;
  region.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3600);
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

export function openFeedSettingsModal(feedConfig, feedRuntime) {
  const dialog = document.getElementById('modal-feeds');
  if (!dialog) return;

  document.getElementById('feed-use-proxy').checked = Boolean(feedConfig.useProxy);
  document.getElementById('feed-proxy-url').value = feedConfig.proxyUrl || '/api/proxy?url=';
  document.getElementById('feed-autofetch').checked = Boolean(feedConfig.autoFetchOnLoad);

  const statusBox = document.getElementById('feed-modal-status');
  if (statusBox) {
    const srcText = feedRuntime?.sources?.length ? feedRuntime.sources.join(', ') : 'Not fetched yet';
    const faaText = feedRuntime?.faaOk ? 'FAA NAS OK' : (feedRuntime?.faaNotice || 'FAA NAS pending');
    statusBox.textContent = `SOURCES: ${srcText} • ${faaText}`;
  }
  dialog.showModal();
}

export function openScheduleApiModal(scheduleApiConfig, learnedCount = 0) {
  const dialog = document.getElementById('modal-schedule-api');
  if (!dialog) return;

  document.getElementById('sched-provider').value = scheduleApiConfig?.provider || 'airlabs';
  document.getElementById('sched-api-key').value = scheduleApiConfig?.apiKey || '';
  document.getElementById('sched-api-key').type = 'password';
  const toggleBtn = document.getElementById('btn-toggle-sched-key');
  if (toggleBtn) toggleBtn.textContent = 'Show';

  const statusBox = document.getElementById('sched-modal-status');
  if (statusBox) {
    const hasKey = Boolean(scheduleApiConfig?.apiKey?.trim());
    const providerLabel = scheduleApiConfig?.provider === 'aviationstack' ? 'AviationStack' : 'AirLabs';
    statusBox.textContent = hasKey
      ? `LIVE API: ${providerLabel} key configured (via /api/proxy) • ${learnedCount} flight(s) in learned schedule cache.`
      : `MODE: Zero-config learned schedule cache active (${learnedCount} flight(s) cached). Add an optional key for live lookup.`;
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
  existingBranches = []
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
  document.getElementById('leg-carrier').value = leg?.carrier || 'AS';
  document.getElementById('leg-flight').value = leg?.flight || '';
  document.getElementById('leg-origin').value = leg?.origin || defaultOrigin;
  document.getElementById('leg-dest').value = leg?.dest || '';
  document.getElementById('leg-dep-date').value = resolvedDepDate;
  document.getElementById('leg-arr-date').value = resolvedArrDate;
  document.getElementById('leg-dep').value = leg?.dep || '09:00';
  document.getElementById('leg-arr').value = leg?.arr || '13:00';
  document.getElementById('leg-aircraft').value = leg?.aircraft || 'B737-900';
  document.getElementById('leg-priority-code').value = leg?.priorityCode || (defaultSlot === 'C' ? 'ZED_LOW' : 'EMP_METAL_HIGH');
  document.getElementById('leg-open-j').value = leg?.openJ ?? 2;
  document.getElementById('leg-open-w').value = leg?.openW ?? 4;
  document.getElementById('leg-open-y').value = leg?.openY ?? 18;
  document.getElementById('leg-standby').value = leg?.standby ?? 4;
  document.getElementById('leg-standby-pos').value = leg?.standbyPosition ?? '';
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

  dialog.showModal();
}

export function openNewTripModal(defaultHomeBase = 'SEA') {
  const dialog = document.getElementById('modal-new-trip');
  if (!dialog) return;

  const d = new Date();
  d.setDate(d.getDate() + 3);
  const defaultDate = d.toISOString().slice(0, 10);

  document.getElementById('new-trip-name').value = '';
  document.getElementById('new-trip-status').value = 'firm';
  document.getElementById('new-trip-start-date').value = defaultDate;
  document.getElementById('new-trip-party').value = '1';
  document.getElementById('new-trip-base').value = defaultHomeBase === 'PAE' ? 'PAE' : 'SEA';
  document.getElementById('new-trip-window').value = '';
  document.getElementById('new-trip-notes').value = '';

  const tmplSelect = document.getElementById('new-trip-template');
  if (tmplSelect) {
    tmplSelect.innerHTML = [
      '<option value="blank">Blank Custom Trip (1 Starter Leg)</option>',
      ...ROUTE_PRESETS.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)} — ${escapeHtml(p.shortMeta)}</option>`)
    ].join('');
    tmplSelect.value = 'blank';
  }

  dialog.showModal();
}

export function sortTripsByDate(trips = []) {
  return [...trips].sort((a, b) => {
    const da = normalizeDateISO(a.startDate || a.date) || '9999-12-31';
    const db = normalizeDateISO(b.startDate || b.date) || '9999-12-31';
    if (da !== db) return da.localeCompare(db);
    return (a.name || '').localeCompare(b.name || '');
  });
}

export function openTripManagerModal(state, handlers, filterStatus = 'ALL') {
  const dialog = document.getElementById('modal-trips');
  const listEl = document.getElementById('trip-manager-list');
  const summaryEl = document.getElementById('trip-portfolio-summary');
  if (!dialog || !listEl) return;

  const sorted = sortTripsByDate(state.trips);
  const firmCount = sorted.filter((t) => (t.status || 'firm') === 'firm').length;
  const looseCount = sorted.filter((t) => t.status === 'loose').length;

  const visibleTrips = filterStatus === 'firm'
    ? sorted.filter((t) => (t.status || 'firm') === 'firm')
    : filterStatus === 'loose'
      ? sorted.filter((t) => t.status === 'loose')
      : sorted;

  if (summaryEl) {
    summaryEl.innerHTML = `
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
      <span class="muted mono" style="font-size:11px;">Sorted chronologically by Start Date</span>
    `;
    summaryEl.querySelectorAll('[data-portfolio-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openTripManagerModal(handlers.getState(), handlers, btn.dataset.portfolioFilter);
      });
    });
  }

  listEl.innerHTML = visibleTrips.map((trip) => {
    const isCurrent = trip.id === state.activeTripId;
    const isLoose = trip.status === 'loose';
    const normalizedDate = normalizeDateISO(trip.startDate || trip.date);
    const ev = evaluateTripBranches(trip, state.airportStates);
    const vCls = verdictClass(ev.overallVerdict);
    const bestLabel = ev.bestBranch ? `Plan ${ev.bestBranch.planSlot}: ${ev.bestBranch.path}` : 'No legs';

    return `
      <article class="portfolio-card ${isCurrent ? 'is-current' : ''}">
        <div class="portfolio-card__top">
          <div class="portfolio-card__title-group">
            <strong class="portfolio-card__name">${escapeHtml(trip.name)}</strong>
            <div class="trip-card__badges">
              ${isCurrent ? '<span class="badge badge--cyan">ACTIVE</span>' : ''}
              <span class="trip-status-pill ${isLoose ? 'trip-status-pill--loose' : 'trip-status-pill--firm'}">
                ${isLoose ? 'LOOSE' : 'FIRM'}
              </span>
              <span class="badge badge--${vCls}" title="Strongest branch survivability (${escapeHtml(bestLabel)})">
                ${ev.overallVerdict} ${ev.overallScore}%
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
            <span class="muted mono" style="font-size:11px;">
              Party ${Number(trip.partySize) || 1} • Base ${escapeHtml(trip.homeBase || 'SEA')} • ${trip.legs.length} leg(s)
              ${trip.targetWindow ? `• ${escapeHtml(trip.targetWindow)}` : ''}
            </span>
          </div>
          <div class="muted" style="font-size:11.5px;">Best path: ${escapeHtml(bestLabel)}</div>
        </div>

        <div class="portfolio-card__actions">
          ${!isCurrent ? `<button type="button" class="btn btn--primary btn--sm" data-trip-action="select" data-trip-id="${trip.id}">Switch</button>` : ''}
          <button type="button" class="btn btn--subtle btn--sm" data-trip-action="toggle-status" data-trip-id="${trip.id}">
            ${isLoose ? 'Mark Firm' : 'Mark Loose'}
          </button>
          <button type="button" class="btn btn--subtle btn--sm" data-trip-action="duplicate" data-trip-id="${trip.id}">Duplicate</button>
          ${state.trips.length > 1 ? `<button type="button" class="btn btn--danger-ghost btn--sm" data-trip-action="delete" data-trip-id="${trip.id}">Delete</button>` : ''}
        </div>
      </article>
    `;
  }).join('') || '<div class="empty-state">No trips match this status filter.</div>';

  listEl.querySelectorAll('[data-trip-date-id]').forEach((input) => {
    input.addEventListener('change', () => {
      if (handlers.onUpdateTripDate) {
        handlers.onUpdateTripDate(input.dataset.tripDateId, normalizeDateISO(input.value));
        openTripManagerModal(handlers.getState(), handlers, filterStatus);
      }
    });
  });

  listEl.querySelectorAll('[data-trip-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.tripAction;
      const tripId = btn.dataset.tripId;
      if (action === 'select') {
        handlers.onSelectTrip(tripId);
        dialog.close();
      } else if (action === 'toggle-status') {
        handlers.onToggleTripStatus(tripId);
        openTripManagerModal(handlers.getState(), handlers, filterStatus);
      } else if (action === 'duplicate') {
        handlers.onDuplicateTrip(tripId);
        openTripManagerModal(handlers.getState(), handlers, filterStatus);
      } else if (action === 'delete') {
        handlers.onDeleteTrip(tripId);
        openTripManagerModal(handlers.getState(), handlers, filterStatus);
      }
    });
  });

  if (!dialog.open) dialog.showModal();
}
