/**
 * Modals & Toast Notifications:
 * - GitHub Gist Sync Settings Modal
 * - Full Leg Editor Modal (Plan A-D slot, priority code, layover, terminal notes, Last Flight Out)
 * - Trip Manager & JSON Backup Modal
 */

import { formatSyncTimestamp, isSyncConfigured } from '../services/gistSync.js';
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

export function openTripManagerModal(state, handlers) {
  const dialog = document.getElementById('modal-trips');
  const listEl = document.getElementById('trip-manager-list');
  if (!dialog || !listEl) return;

  listEl.innerHTML = state.trips.map((trip) => {
    const isCurrent = trip.id === state.activeTripId;
    const normalizedDate = normalizeDateISO(trip.date);
    return `
      <div class="trip-row ${isCurrent ? 'is-current' : ''}">
        <div class="trip-row__info">
          <strong>${escapeHtml(trip.name)}</strong>
          <div class="trip-row__date-wrap">
            <label class="sr-only" for="tm-date-${escapeHtml(trip.id)}">Travel date for ${escapeHtml(trip.name)}</label>
            <input
              id="tm-date-${escapeHtml(trip.id)}"
              type="date"
              class="input input--mono input--date trip-row__date-input"
              value="${escapeHtml(normalizedDate)}"
              data-trip-date-id="${escapeHtml(trip.id)}"
              title="Click to pick trip date"
            />
            <span class="muted mono" style="font-size:11px;">
              Base ${escapeHtml(trip.homeBase || 'SEA')} • ${trip.legs.length} leg(s)
            </span>
          </div>
        </div>
        <div class="btn-row">
          ${!isCurrent ? `<button type="button" class="btn btn--primary btn--sm" data-trip-action="select" data-trip-id="${trip.id}">Open</button>` : '<span class="badge badge--cyan">ACTIVE</span>'}
          <button type="button" class="btn btn--subtle btn--sm" data-trip-action="duplicate" data-trip-id="${trip.id}">Clone</button>
          ${state.trips.length > 1 ? `<button type="button" class="btn btn--danger-ghost btn--sm" data-trip-action="delete" data-trip-id="${trip.id}">Delete</button>` : ''}
        </div>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('[data-trip-date-id]').forEach((input) => {
    input.addEventListener('change', () => {
      if (handlers.onUpdateTripDate) {
        handlers.onUpdateTripDate(input.dataset.tripDateId, normalizeDateISO(input.value));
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
      } else if (action === 'duplicate') {
        handlers.onDuplicateTrip(tripId);
        openTripManagerModal(handlers.getState(), handlers);
      } else if (action === 'delete') {
        handlers.onDeleteTrip(tripId);
        openTripManagerModal(handlers.getState(), handlers);
      }
    });
  });

  if (!dialog.open) dialog.showModal();
}
