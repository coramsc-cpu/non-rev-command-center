/**
 * ZED Carrier & Listing Tracker Drawer
 * Lightweight slide-out reference drawer with:
 * 1) Per-trip Action Checklist (ZED ticket issued, Listed on primary, Backup listing created, Hotel cancel deadline, etc.)
 * 2) Custom ZED Carrier Partner Notes (carrier code, ticketing agreement status, baggage/check-in rules, dress code)
 */

import { escapeHtml } from './builder.js';

const AGREEMENT_OPTIONS = [
  'ZED Low',
  'ZED Medium',
  'ZED High',
  'Own Metal / JV',
  'ID90 / Interline',
  'No Agreement'
];

function agreementBadgeClass(status) {
  const s = String(status || '').toLowerCase();
  if (s.includes('low') || s.includes('own metal')) return 'badge--go';
  if (s.includes('med')) return 'badge--cyan';
  if (s.includes('high') || s.includes('id90')) return 'badge--caution';
  return 'badge--nogo';
}

export function getChecklistProgress(trip) {
  const list = trip?.checklist || [];
  const total = list.length;
  const done = list.filter((i) => i.done).length;
  return { done, total };
}

export function renderZedDrawer(container, state, activeTrip, drawerState, handlers) {
  const { done, total } = getChecklistProgress(activeTrip);
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  const query = (drawerState.search || '').trim().toLowerCase();
  const carriers = (state.zedCarriers || []).filter((c) => {
    if (!query) return true;
    return (
      (c.code || '').toLowerCase().includes(query) ||
      (c.name || '').toLowerCase().includes(query) ||
      (c.agreement || '').toLowerCase().includes(query) ||
      (c.baggageRules || '').toLowerCase().includes(query) ||
      (c.dressCode || '').toLowerCase().includes(query)
    );
  });

  const editingCarrier = drawerState.editingCarrierId
    ? (state.zedCarriers || []).find((c) => c.id === drawerState.editingCarrierId)
    : null;

  container.innerHTML = `
    <div class="drawer__header">
      <div>
        <h3 class="drawer__title">ZED &amp; LISTING TRACKER</h3>
        <p class="drawer__subtitle">Per-trip action checklist &amp; ZED partner reference (Gist synced)</p>
      </div>
      <button type="button" class="btn btn--ghost btn--icon" data-action="close-drawer" aria-label="Close drawer">✕</button>
    </div>

    <div class="drawer__tabs" role="tablist">
      <button
        type="button"
        role="tab"
        class="drawer__tab ${drawerState.tab === 'checklist' ? 'is-active' : ''}"
        aria-selected="${drawerState.tab === 'checklist'}"
        data-drawer-tab="checklist"
      >
        Trip Checklist <span class="badge ${done === total && total > 0 ? 'badge--go' : 'badge--cyan'}">${done}/${total}</span>
      </button>
      <button
        type="button"
        role="tab"
        class="drawer__tab ${drawerState.tab === 'carriers' ? 'is-active' : ''}"
        aria-selected="${drawerState.tab === 'carriers'}"
        data-drawer-tab="carriers"
      >
        ZED Partners <span class="badge badge--neutral">${(state.zedCarriers || []).length}</span>
      </button>
    </div>

    <div class="drawer__body">
      ${drawerState.tab === 'checklist' ? `
        <section class="section-card">
          <div class="section-card__title">
            <span>${escapeHtml(activeTrip?.name || 'Active Trip')}</span>
            <span class="mono">${pct}% READY</span>
          </div>
          <div class="progress-track" aria-hidden="true">
            <div class="progress-fill ${pct === 100 ? 'progress-fill--go' : ''}" style="width:${pct}%"></div>
          </div>

          <div class="checklist-items">
            ${(activeTrip?.checklist || []).map((item) => `
              <div class="checklist-row ${item.done ? 'is-done' : ''}">
                <label class="checklist-label">
                  <input
                    type="checkbox"
                    class="checklist-checkbox"
                    data-action="toggle-check"
                    data-item-id="${escapeHtml(item.id)}"
                    ${item.done ? 'checked' : ''}
                  />
                  <span>${escapeHtml(item.text)}</span>
                </label>
                <button
                  type="button"
                  class="btn btn--ghost btn--icon btn--xs"
                  data-action="delete-check"
                  data-item-id="${escapeHtml(item.id)}"
                  title="Remove item"
                  aria-label="Remove checklist item"
                >✕</button>
              </div>
            `).join('') || '<p class="muted">No checklist items yet.</p>'}
          </div>

          <form id="checklist-add-form" class="input-with-action">
            <input
              id="checklist-new-input"
              class="input"
              type="text"
              placeholder="Add action item (e.g. Confirm myIDTravel PNR)..."
              required
            />
            <button type="submit" class="btn btn--primary btn--sm">Add</button>
          </form>
        </section>

        <section class="section-card">
          <div class="section-card__title">
            <span>Quick Add Common Non-Rev Checks</span>
          </div>
          <div class="chip-row">
            ${[
              'Passport / Visa / Visit Japan Web ready',
              'Check D-24 load & cargo payload',
              'Backup airport hotel bookmark saved',
              'Lounge / gate transfer time confirmed'
            ].map((preset) => `
              <button type="button" class="filter-chip" data-action="quick-check" data-text="${escapeHtml(preset)}">
                + ${escapeHtml(preset)}
              </button>
            `).join('')}
          </div>
        </section>
      ` : `
        <!-- ZED CARRIER REFERENCE -->
        <div class="drawer-toolbar">
          <input
            id="zed-search-input"
            class="input"
            type="search"
            value="${escapeHtml(drawerState.search || '')}"
            placeholder="Search carrier code, agreement, dress code..."
          />
          <button type="button" class="btn btn--primary btn--sm" data-action="toggle-zed-form">
            ${drawerState.showForm ? 'Cancel' : '+ Carrier'}
          </button>
        </div>

        ${drawerState.showForm ? `
          <form id="zed-carrier-form" class="section-card">
            <div class="section-card__title">
              <span>${editingCarrier ? `Edit ${escapeHtml(editingCarrier.code)}` : 'Add ZED Partner Note'}</span>
            </div>
            <input type="hidden" name="id" value="${escapeHtml(editingCarrier?.id || '')}" />
            <div class="form-grid form-grid--2">
              <div class="field">
                <label class="field__label" for="zed-code">Carrier Code</label>
                <input id="zed-code" name="code" class="input input--mono" type="text" maxlength="4" required placeholder="JL" value="${escapeHtml(editingCarrier?.code || '')}" />
              </div>
              <div class="field">
                <label class="field__label" for="zed-agreement">Ticketing Agreement</label>
                <select id="zed-agreement" name="agreement" class="input-select">
                  ${AGREEMENT_OPTIONS.map((opt) => `
                    <option value="${opt}" ${(editingCarrier?.agreement || 'ZED Low') === opt ? 'selected' : ''}>${opt}</option>
                  `).join('')}
                </select>
              </div>
              <div class="field field--full">
                <label class="field__label" for="zed-name">Airline Name</label>
                <input id="zed-name" name="name" class="input" type="text" required placeholder="Japan Airlines" value="${escapeHtml(editingCarrier?.name || '')}" />
              </div>
              <div class="field field--full">
                <label class="field__label" for="zed-baggage">Baggage &amp; Check-In Rules</label>
                <textarea id="zed-baggage" name="baggageRules" class="input textarea" rows="2" placeholder="Listing portal, check-in cutoff (T-60), bag allowance...">${escapeHtml(editingCarrier?.baggageRules || '')}</textarea>
              </div>
              <div class="field field--full">
                <label class="field__label" for="zed-dress">Dress Code &amp; Cabin Notes</label>
                <textarea id="zed-dress" name="dressCode" class="input textarea" rows="2" placeholder="Smart casual, business cabin rules, footwear...">${escapeHtml(editingCarrier?.dressCode || '')}</textarea>
              </div>
              <div class="field field--full">
                <button type="submit" class="btn btn--primary" style="width:100%;">
                  ${editingCarrier ? 'Update ZED Partner' : 'Save ZED Partner'}
                </button>
              </div>
            </div>
          </form>
        ` : ''}

        <div class="zed-list">
          ${carriers.map((c) => `
            <article class="zed-card">
              <div class="zed-card__header">
                <div class="zed-card__title">
                  <span class="zed-code">${escapeHtml(c.code)}</span>
                  <strong>${escapeHtml(c.name)}</strong>
                  <span class="badge ${agreementBadgeClass(c.agreement)}">${escapeHtml(c.agreement)}</span>
                </div>
                <div class="btn-row">
                  <button type="button" class="btn btn--ghost btn--xs" data-action="edit-zed" data-id="${escapeHtml(c.id)}">Edit</button>
                  <button type="button" class="btn btn--danger-ghost btn--xs" data-action="delete-zed" data-id="${escapeHtml(c.id)}">Del</button>
                </div>
              </div>
              ${c.baggageRules ? `
                <div class="zed-card__row">
                  <span class="zed-field-lbl">Baggage / Check-In:</span>
                  <span>${escapeHtml(c.baggageRules)}</span>
                </div>
              ` : ''}
              ${c.dressCode ? `
                <div class="zed-card__row">
                  <span class="zed-field-lbl">Dress Code:</span>
                  <span>${escapeHtml(c.dressCode)}</span>
                </div>
              ` : ''}
            </article>
          `).join('') || '<div class="empty-state">No ZED partners match your search.</div>'}
        </div>
      `}
    </div>
  `;

  // Wire close & tabs
  container.querySelector('[data-action="close-drawer"]')?.addEventListener('click', handlers.onClose);
  container.querySelectorAll('[data-drawer-tab]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onSwitchTab(btn.dataset.drawerTab));
  });

  // Wire checklist events
  container.querySelectorAll('[data-action="toggle-check"]').forEach((cb) => {
    cb.addEventListener('change', () => handlers.onToggleChecklistItem(cb.dataset.itemId, cb.checked));
  });
  container.querySelectorAll('[data-action="delete-check"]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onDeleteChecklistItem(btn.dataset.itemId));
  });
  container.querySelectorAll('[data-action="quick-check"]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onAddChecklistItem(btn.dataset.text));
  });
  container.querySelector('#checklist-add-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = container.querySelector('#checklist-new-input');
    const text = input?.value.trim();
    if (!text) return;
    handlers.onAddChecklistItem(text);
  });

  // Wire ZED partner events
  const searchInput = container.querySelector('#zed-search-input');
  if (searchInput) {
    searchInput.addEventListener('input', () => handlers.onSearchCarriers(searchInput.value));
  }
  container.querySelector('[data-action="toggle-zed-form"]')?.addEventListener('click', handlers.onToggleCarrierForm);
  container.querySelectorAll('[data-action="edit-zed"]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onEditCarrier(btn.dataset.id));
  });
  container.querySelectorAll('[data-action="delete-zed"]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onDeleteCarrier(btn.dataset.id));
  });

  const carrierForm = container.querySelector('#zed-carrier-form');
  if (carrierForm) {
    carrierForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(carrierForm);
      handlers.onSaveCarrier({
        id: String(fd.get('id') || '').trim(),
        code: String(fd.get('code') || '').trim().toUpperCase(),
        name: String(fd.get('name') || '').trim(),
        agreement: String(fd.get('agreement') || 'ZED Low').trim(),
        baggageRules: String(fd.get('baggageRules') || '').trim(),
        dressCode: String(fd.get('dressCode') || '').trim()
      });
    });
  }
}
