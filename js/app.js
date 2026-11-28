/**
 * Non-Rev Flight Command Center — Main Application Controller
 * Pure modular vanilla ES Modules for static Cloudflare Pages deployment.
 */

import { getAirportProfile, registerDynamicAirport, RIPPLE_HUBS } from './data/airports.js';
import { createBlankTrip, normalizeTripType, makeId } from './data/presets.js';
import { PLAN_SLOTS, getPriorityMeta } from './data/zedCarriers.js';
import {
  normalizeStandbyPosition,
  normalizeStandbyPositions,
  syncLegacyStandbyPosition,
  normalizeNullableCount
} from './engine/scoring.js';
import {
  loadState,
  saveState,
  normalizeTrip,
  buildTripBranchesMap,
  purgeLegacySampleTrips,
  loadSyncConfig,
  saveSyncConfig,
  loadFeedConfig,
  saveFeedConfig,
  loadScheduleApiConfig,
  saveScheduleApiConfig,
  validateImportedPayload
} from './services/storage.js';
import {
  isSyncConfigured,
  createPrivateGist,
  pushToGist,
  pullFromGist,
  formatSyncTimestamp
} from './services/gistSync.js';
import { fetchFaaNasStatus, lookupFaaForAirport } from './services/faaNas.js';
import {
  lookupFlightSchedule,
  recordLearnedSchedule,
  normalizeFlightCode,
  findPreferredSegmentIndex,
  formatScheduleSuccessSummary,
  addDaysISO
} from './services/flightSchedule.js';
import {
  discoverRouteOptions,
  buildPlanLegsFromDiscovery,
  searchRouteFlights,
  fetchAirportCarriers
} from './services/routeFinder.js';
import { fetchCombinedAviationWeather, resolveAirportStation } from './services/weather.js';
import { startAviationClock } from './ui/clock.js';
import { initGlobalDatePickers, normalizeDateISO } from './ui/datePicker.js';
import { renderBuilderPanel } from './ui/builder.js';
import { renderRouteBoard } from './ui/routeTree.js';
import {
  getActiveTripAirports,
  renderHubRippleStrip,
  renderAirportRiskPanel
} from './ui/airportRisk.js';
import { renderZedDrawer } from './ui/zedDrawer.js';
import {
  showToast,
  wireModalClosers,
  openSyncModal,
  openFeedSettingsModal,
  openScheduleApiModal,
  openNewTripModal,
  sortTripsByDate,
  updateSyncModalDiagnostic,
  openLegModal,
  openTripManagerModal,
  openAutoBuildModal,
  closeAutoBuildModal,
  openEditTripModal,
  isDefaultBranchPlaceholder,
  renderLookupSegmentPicker,
  renderRouteFlightPicker,
  getTripTypeMeta,
  nextTripType,
  setNewTripModalType,
  createExtraLegCardHtml,
  readGroupStandbyPositions,
  syncNewTripModalPartyPositions
} from './ui/modals.js';

function hydrateDynamicAirportsFromState(appState) {
  if (!appState?.airportStates || typeof appState.airportStates !== 'object') return;
  for (const entry of Object.values(appState.airportStates)) {
    if (entry?.stationMeta?.icao) {
      registerDynamicAirport(entry.stationMeta);
    }
  }
}

// ===== APPLICATION STATE =====
let state = loadState();
hydrateDynamicAirportsFromState(state);
let syncConfig = loadSyncConfig();
let feedConfig = loadFeedConfig();
let scheduleApiConfig = loadScheduleApiConfig();

// Keep RapidAPI key synchronized between Gist-synced state and local scheduleApiConfig
if (state.rapidApiKey && !scheduleApiConfig.rapidApiKey) {
  scheduleApiConfig.rapidApiKey = state.rapidApiKey;
  saveScheduleApiConfig(scheduleApiConfig);
} else if (scheduleApiConfig.rapidApiKey && !state.rapidApiKey) {
  state.rapidApiKey = scheduleApiConfig.rapidApiKey;
}

const discoveryState = {
  loading: false,
  origin: state.homeBase || 'SEA',
  dest: '',
  depDate: '',
  carrierFilter: 'oneworld_zed',
  statusMessage: '',
  statusKind: 'idle',
  needsKey: false,
  result: null
};
let syncRuntimeState = isSyncConfigured(syncConfig)
  ? (syncConfig.dirty ? 'dirty' : 'synced')
  : 'local';

const feedRuntime = {
  loading: false,
  lastFetchedAt: feedConfig.lastFetchedAt || null,
  sources: [],
  faaOk: false,
  faaNotice: '',
  focusedHub: null,
  rippleMobileCollapsed: typeof window !== 'undefined' && window.innerWidth < 860,
  manualLookupLoading: false,
  manualLookupStatus: '',
  manualLookupKind: 'idle',
  manualLookupDraft: ''
};

const RATIO_KEY_SESSION_KEY = 'nrfcc_ratio_key_open';
function loadRatioKeyOpen() {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(RATIO_KEY_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

const uiState = {
  boardView: 'table',    // 'table' (default) | 'tree'
  boardFilter: 'ALL',    // 'ALL' | 'GO' | 'PRIMARY'
  mobilePanel: 'board',  // 'builder' | 'board' | 'risk'
  drawerOpen: false,
  drawerAirport: '',
  drawerScope: 'airport', // 'airport' | 'all'
  drawerFilter: 'backups', // 'backups' | 'plans' | 'oneworld' | 'all'
  drawerSearch: '',
  drawerShowForm: false,
  drawerEditingCarrierId: null,
  drawerEditingCarrierCode: '',
  drawerEditingCarrierName: '',
  drawerScanLoading: false,
  drawerScanError: '',
  drawerAirportCarriers: {},
  verifyingLegId: null,
  ratioKeyOpen: loadRatioKeyOpen(),
  expandedScoreLegId: null,
  heroBreakdownOpen: false
};

let autoSyncTimer = null;
let deferredInstallPrompt = null;

function getActiveTrip() {
  return state.trips.find((t) => t.id === state.activeTripId) || state.trips[0] || null;
}

// ===== STATE MUTATION & PERSISTENCE =====
function commitState({ markDirty = true, rerender = true } = {}) {
  const nowIso = new Date().toISOString();
  state.updatedAt = nowIso;
  const active = getActiveTrip();
  if (active && markDirty) {
    active.updatedAt = nowIso;
    active.branches = buildTripBranchesMap(active.legs || []);
  }
  saveState(state);

  if (markDirty && isSyncConfigured(syncConfig)) {
    syncConfig.dirty = true;
    saveSyncConfig(syncConfig);
    syncRuntimeState = 'dirty';
    scheduleAutoSync();
  }

  if (rerender) {
    renderAll();
  } else {
    renderSyncBar();
    renderHeaderChecklistBadge();
  }
}

function scheduleAutoSync() {
  if (!syncConfig.autoSync || !isSyncConfigured(syncConfig)) return;
  if (autoSyncTimer) clearTimeout(autoSyncTimer);
  autoSyncTimer = setTimeout(() => {
    handlePushSync({ silent: true });
  }, 3000);
}

function toggleTripStatus(tripId) {
  const target = state.trips.find((t) => t.id === tripId);
  if (!target) return;
  target.status = target.status === 'loose' ? 'firm' : 'loose';
  target.updatedAt = new Date().toISOString();
  commitState();
  showToast(
    `"${target.name}" marked ${target.status === 'loose' ? 'Loose / Watchlist' : 'Firm / Listed'}.`,
    target.status === 'loose' ? 'caution' : 'go'
  );
}

function cycleTripType(tripId) {
  const target = state.trips.find((t) => t.id === tripId);
  if (!target) return;
  const next = nextTripType(target.tripType);
  target.tripType = next;
  if (next === 'roundtrip' && !target.returnDate) {
    const baseDate = normalizeDateISO(target.startDate || target.date);
    target.returnDate = baseDate ? addDaysISO(baseDate, 3) : '';
  } else if (next !== 'roundtrip') {
    target.returnDate = '';
  }
  target.updatedAt = new Date().toISOString();
  commitState();
  const meta = getTripTypeMeta(next);
  showToast(`"${target.name}" structure set to ${meta.shortLabel}.`, 'go');
}

// Shared trip deletion helper — allows deleting ANY trip (including the last remaining one)
function deleteTripById(tripId) {
  const target = state.trips.find((t) => t.id === tripId);
  if (!target) return;
  const deletedName = target.name;
  state.trips = state.trips.filter((t) => t.id !== tripId);

  let replacedWithBlank = false;
  if (state.trips.length === 0) {
    const fresh = normalizeTrip(createBlankTrip(state.homeBase || 'SEA', {
      name: `My Non-Rev Trip (${state.homeBase || 'SEA'})`,
      status: 'firm'
    }));
    state.trips = [fresh];
    state.activeTripId = fresh.id;
    replacedWithBlank = true;
  } else if (state.activeTripId === tripId) {
    state.activeTripId = state.trips[0].id;
  }

  commitState();
  showToast(
    replacedWithBlank
      ? `Deleted "${deletedName}" — started a fresh empty trip.`
      : `Deleted trip "${deletedName}".`,
    'caution'
  );
}

// ===== RENDER PIPELINE =====
function renderTripSelector() {
  const select = document.getElementById('active-trip-select');
  const statusPill = document.getElementById('active-trip-status-pill');
  const datePill = document.getElementById('active-trip-date-pill');
  const countBadge = document.getElementById('trip-count-badge');
  const activeTrip = getActiveTrip();

  if (countBadge) {
    countBadge.textContent = String(state.trips.length);
  }

  if (statusPill && activeTrip) {
    const isLoose = activeTrip.status === 'loose';
    statusPill.textContent = isLoose ? 'LOOSE' : 'FIRM';
    statusPill.className = `trip-status-pill ${isLoose ? 'trip-status-pill--loose' : 'trip-status-pill--firm'}`;
  }

  if (datePill && activeTrip) {
    datePill.textContent = normalizeDateISO(activeTrip.startDate || activeTrip.date) || 'Flex Date';
  }

  if (!select) return;
  select.innerHTML = '';
  for (const trip of sortTripsByDate(state.trips)) {
    const opt = document.createElement('option');
    opt.value = trip.id;
    const tag = trip.status === 'loose' ? 'LOOSE' : 'FIRM';
    const dt = normalizeDateISO(trip.startDate || trip.date);
    opt.textContent = `[${tag}] ${trip.name}${dt ? ` • ${dt}` : ''}`;
    if (trip.id === state.activeTripId) opt.selected = true;
    select.appendChild(opt);
  }
}

function resolveDefaultDrawerAirport() {
  const activeTrip = getActiveTrip();
  return String(
    uiState.drawerAirport ||
    discoveryState.origin ||
    activeTrip?.legs?.[0]?.origin ||
    state.homeBase ||
    'SEA'
  ).trim().toUpperCase();
}

async function handleScanDrawerAirport(airportCode, { forceRefresh = false } = {}) {
  const code = String(airportCode || resolveDefaultDrawerAirport()).trim().toUpperCase();
  if (code.length !== 3) return;
  const rapidKey = String(scheduleApiConfig.rapidApiKey || state.rapidApiKey || '').trim();
  if (!rapidKey) {
    uiState.drawerScanError = 'Add your RapidAPI AeroDataBox key (via Schedule API) to scan live operating airlines.';
    renderDrawer();
    return;
  }

  uiState.drawerScanLoading = true;
  uiState.drawerScanError = '';
  renderDrawer();

  const res = await fetchAirportCarriers(code, {
    rapidApiKey: rapidKey,
    feedConfig,
    forceRefresh
  });

  uiState.drawerScanLoading = false;
  if (!res.ok) {
    uiState.drawerScanError = res.error || `Unable to scan departures at ${code}.`;
    renderDrawer();
    return;
  }

  uiState.drawerAirportCarriers[code] = res;
  uiState.drawerScanError = '';
  renderHeaderChecklistBadge();
  renderDrawer();
}

function renderHeaderChecklistBadge() {
  const badge = document.getElementById('header-zed-badge');
  if (!badge) return;
  const airport = resolveDefaultDrawerAirport();
  badge.textContent = airport;
}

function renderSyncBar() {
  const dot = document.getElementById('sync-dot');
  const label = document.getElementById('sync-state-label');
  const timeEl = document.getElementById('sync-timestamp');

  if (!dot || !label || !timeEl) return;

  dot.className = 'sync-dot';
  if (!isSyncConfigured(syncConfig)) {
    dot.classList.add('sync-dot--local');
    label.textContent = 'LOCAL CACHE';
    timeEl.textContent = 'Configure Gist Sync';
    return;
  }

  if (syncRuntimeState === 'syncing') {
    dot.classList.add('sync-dot--syncing');
    label.textContent = 'SYNCING...';
    timeEl.textContent = 'GitHub Gist API';
  } else if (syncRuntimeState === 'error') {
    dot.classList.add('sync-dot--error');
    label.textContent = 'SYNC ERROR';
    timeEl.textContent = formatSyncTimestamp(syncConfig.lastSyncedAt);
  } else if (syncConfig.dirty) {
    dot.classList.add('sync-dot--dirty');
    label.textContent = syncConfig.autoSync ? 'AUTO-SYNC QUEUED' : 'UNPUSHED EDITS';
    timeEl.textContent = `Last: ${formatSyncTimestamp(syncConfig.lastSyncedAt)}`;
  } else {
    dot.classList.add('sync-dot--synced');
    label.textContent = syncConfig.autoSync ? 'GIST AUTO-SYNC' : 'GIST SYNCED';
    timeEl.textContent = formatSyncTimestamp(syncConfig.lastSyncedAt);
  }
}

function renderDrawer() {
  const drawerEl = document.getElementById('zed-drawer');
  const backdropEl = document.getElementById('zed-drawer-backdrop');
  if (!drawerEl || !backdropEl) return;

  drawerEl.classList.toggle('is-open', uiState.drawerOpen);
  drawerEl.setAttribute('aria-hidden', String(!uiState.drawerOpen));
  backdropEl.classList.toggle('hidden', !uiState.drawerOpen);

  if (!uiState.drawerOpen) return;

  const activeTrip = getActiveTrip();
  const drawerAirport = resolveDefaultDrawerAirport();
  renderZedDrawer(
    drawerEl,
    state,
    activeTrip,
    {
      airport: drawerAirport,
      scope: uiState.drawerScope,
      filter: uiState.drawerFilter,
      search: uiState.drawerSearch,
      showForm: uiState.drawerShowForm,
      editingCarrierId: uiState.drawerEditingCarrierId,
      editingCarrierCode: uiState.drawerEditingCarrierCode,
      editingCarrierName: uiState.drawerEditingCarrierName,
      scanLoading: uiState.drawerScanLoading,
      scanError: uiState.drawerScanError,
      airportCarriers: uiState.drawerAirportCarriers,
      discoveryState
    },
    {
      onClose() {
        setDrawerOpen(false);
      },
      onSelectAirport(code, { scanNow = false } = {}) {
        const clean = String(code || '').trim().toUpperCase();
        if (clean.length !== 3) return;
        uiState.drawerAirport = clean;
        uiState.drawerScope = 'airport';
        uiState.drawerScanError = '';
        renderHeaderChecklistBadge();
        renderDrawer();
        const hasKey = Boolean((scheduleApiConfig.rapidApiKey || state.rapidApiKey || '').trim());
        if ((scanNow || hasKey) && !uiState.drawerAirportCarriers[clean]) {
          handleScanDrawerAirport(clean);
        }
      },
      onScanAirport(code, opts = {}) {
        handleScanDrawerAirport(code, opts);
      },
      onChangeScope(scope) {
        uiState.drawerScope = scope === 'all' ? 'all' : 'airport';
        renderDrawer();
      },
      onChangeFilter(filter) {
        uiState.drawerFilter = filter || 'backups';
        renderDrawer();
      },
      onSearchCarriers(query) {
        uiState.drawerSearch = query;
        renderDrawer();
        const input = drawerEl.querySelector('#zed-search-input');
        if (input) {
          input.focus();
          input.setSelectionRange(query.length, query.length);
        }
      },
      onToggleCarrierForm() {
        uiState.drawerShowForm = !uiState.drawerShowForm;
        uiState.drawerEditingCarrierId = null;
        uiState.drawerEditingCarrierCode = '';
        uiState.drawerEditingCarrierName = '';
        renderDrawer();
      },
      onEditCarrierByCode(code, name = '') {
        uiState.drawerShowForm = true;
        uiState.drawerEditingCarrierCode = String(code || '').trim().toUpperCase();
        uiState.drawerEditingCarrierName = name || '';
        uiState.drawerEditingCarrierId = null;
        renderDrawer();
      },
      onDeleteCarrier(id) {
        state.zedCarriers = (state.zedCarriers || []).filter((c) => c.id !== id);
        commitState({ rerender: false });
        renderDrawer();
        showToast('Reset carrier to default reference tips.', 'caution');
      },
      onSaveCarrier(carrierData) {
        if (!carrierData.code || !carrierData.name) return;
        if (!Array.isArray(state.zedCarriers)) state.zedCarriers = [];
        const codeUpper = carrierData.code.toUpperCase();
        const existingIdx = carrierData.id
          ? state.zedCarriers.findIndex((c) => c.id === carrierData.id)
          : state.zedCarriers.findIndex((c) => String(c.code || '').toUpperCase() === codeUpper);
        if (existingIdx !== -1) {
          state.zedCarriers[existingIdx] = {
            ...state.zedCarriers[existingIdx],
            ...carrierData,
            id: state.zedCarriers[existingIdx].id || makeId('zed')
          };
        } else {
          state.zedCarriers.unshift({ ...carrierData, id: makeId('zed') });
        }
        uiState.drawerShowForm = false;
        uiState.drawerEditingCarrierId = null;
        uiState.drawerEditingCarrierCode = '';
        uiState.drawerEditingCarrierName = '';
        commitState({ rerender: false });
        renderDrawer();
        showToast(`Saved custom ZED tips for ${codeUpper}.`, 'go');
      }
    }
  );
}

function setDrawerOpen(open) {
  uiState.drawerOpen = open;
  if (open) {
    const activeTrip = getActiveTrip();
    if (!uiState.drawerAirport) {
      uiState.drawerAirport = String(
        discoveryState.origin ||
        activeTrip?.legs?.[0]?.origin ||
        state.homeBase ||
        'SEA'
      ).trim().toUpperCase();
    }
    renderDrawer();
    const targetAirport = resolveDefaultDrawerAirport();
    const hasKey = Boolean((scheduleApiConfig.rapidApiKey || state.rapidApiKey || '').trim());
    if (hasKey && !uiState.drawerAirportCarriers[targetAirport] && !uiState.drawerScanLoading) {
      handleScanDrawerAirport(targetAirport);
    }
  } else {
    renderDrawer();
  }
}

function syncBoardViewButtons() {
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.view === uiState.boardView);
  });
}

function renderAll() {
  const activeTrip = getActiveTrip();
  renderTripSelector();
  renderHeaderChecklistBadge();
  renderSyncBar();
  syncBoardViewButtons();

  const rippleEl = document.getElementById('hub-ripple-bar');
  if (rippleEl) {
    renderHubRippleStrip(rippleEl, state, feedRuntime, {
      onSelectRippleHub(hubCode) {
        feedRuntime.focusedHub = hubCode;
        switchMobilePanel('risk');
        renderAll();
        const card = document.getElementById(`airport-card-${hubCode}`);
        if (card) card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      },
      onRefreshFeeds() {
        handleRefreshFeeds({ silent: false });
      }
    });
  }

  const autoBuildEl = document.getElementById('auto-build-content');
  const boardEl = document.getElementById('board-content');
  const riskEl = document.getElementById('risk-content');

  const autoBuildKeyPill = document.getElementById('autobuild-key-pill');
  if (autoBuildKeyPill) {
    const hasKey = Boolean((scheduleApiConfig.rapidApiKey || state.rapidApiKey || '').trim());
    autoBuildKeyPill.textContent = hasKey ? 'ADB' : 'KEY';
    autoBuildKeyPill.classList.toggle('autobuild-pill-tag--missing', !hasKey);
  }

  if (autoBuildEl) {
    renderBuilderPanel(autoBuildEl, state, activeTrip, {
      onDiscoverRoutes(params) {
        handleDiscoverRoutes(params);
      },
      onApplyDiscoveredRoutes(selectedIds) {
        handleApplyDiscoveredRoutes(selectedIds);
      },
      onOpenScheduleApi() {
        closeAutoBuildModal();
        openScheduleApiModal(scheduleApiConfig, Object.keys(state.learnedSchedules || {}).length);
      }
    }, discoveryState);
  }

  if (boardEl) {
    // Capture currently focused inline input so Load Table edits/tabbing never lose focus
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    const focusState = activeEl?.dataset?.inlineLeg && activeEl?.dataset?.inlineField
      ? {
        legId: activeEl.dataset.inlineLeg,
        field: activeEl.dataset.inlineField,
        posIndex: activeEl.dataset.posIndex ?? null
      }
      : null;

    const boardUiState = {
      ...uiState,
      hasRapidApiKey: Boolean((scheduleApiConfig.rapidApiKey || state.rapidApiKey || '').trim())
    };

    renderRouteBoard(boardEl, state, activeTrip, boardUiState, {
      onSwitchBoardView(view) {
        if (!view || uiState.boardView === view) return;
        uiState.boardView = view;
        renderAll();
      },
      onOpenAddLegTop() {
        openAddLeg();
      },
      onOpenAutoBuild() {
        const active = getActiveTrip();
        if (!discoveryState.origin) discoveryState.origin = state.homeBase || 'SEA';
        if (!discoveryState.depDate && active) {
          discoveryState.depDate = normalizeDateISO(active.startDate || active.date);
        }
        renderAll();
        openAutoBuildModal();
      },
      onOpenScheduleApi() {
        openScheduleApiModal(scheduleApiConfig, Object.keys(state.learnedSchedules || {}).length);
      },
      onToggleTripStatus() {
        const trip = getActiveTrip();
        if (trip) toggleTripStatus(trip.id);
      },
      onCycleTripType() {
        const trip = getActiveTrip();
        if (trip) cycleTripType(trip.id);
      },
      onOpenEditTripModal() {
        const trip = getActiveTrip();
        if (trip) openEditTripModal(trip);
      },
      onDeleteTrip(tripId) {
        deleteTripById(tripId);
      },
      onVerifyLeg(legId) {
        handleVerifyManualLeg(legId);
      },
      onToggleRatioKey() {
        uiState.ratioKeyOpen = !uiState.ratioKeyOpen;
        try {
          if (typeof sessionStorage !== 'undefined') {
            sessionStorage.setItem(RATIO_KEY_SESSION_KEY, uiState.ratioKeyOpen ? '1' : '0');
          }
        } catch {
          // ignore storage unavailability
        }
        renderAll();
      },
      onToggleHeroBreakdown() {
        uiState.heroBreakdownOpen = !uiState.heroBreakdownOpen;
        renderAll();
      },
      onToggleScoreBreakdown(legId) {
        uiState.expandedScoreLegId = uiState.expandedScoreLegId === legId ? null : legId;
        renderAll();
      },
      onChangeFilter(filter) {
        uiState.boardFilter = filter;
        renderAll();
      },
      onAddPlanSlot(slotCode) {
        const slotMeta = PLAN_SLOTS.find((s) => s.code === slotCode);
        const branchName = slotMeta ? slotMeta.defaultName : `Plan ${slotCode}`;
        openAddLeg(branchName, slotCode, 1);
      },
      onDeletePlanSlot(slotCode, branchName = '') {
        const trip = getActiveTrip();
        if (!trip || !Array.isArray(trip.legs)) return;
        const before = trip.legs.length;
        trip.legs = trip.legs.filter((l) => {
          if (slotCode && l.planSlot === slotCode) return false;
          if (!slotCode && branchName && l.branch === branchName) return false;
          return true;
        });
        const removed = before - trip.legs.length;
        if (removed <= 0) return;
        if (trip.primaryBranch && !trip.legs.some((l) => l.branch === trip.primaryBranch)) {
          trip.primaryBranch = trip.legs[0]?.branch || '';
        }
        commitState();
        showToast(`Deleted Plan ${slotCode || branchName} (${removed} leg${removed === 1 ? '' : 's'} removed).`, 'caution');
      },
      onPromoteToPlanA(branchName) {
        const trip = getActiveTrip();
        if (!trip) return;
        const targetLeg = trip.legs.find((l) => l.branch === branchName);
        if (!targetLeg) return;
        const oldSlot = targetLeg.planSlot || 'B';
        for (const leg of trip.legs) {
          if (leg.branch === branchName) {
            leg.planSlot = 'A';
          } else if (leg.planSlot === 'A') {
            leg.planSlot = oldSlot === 'A' ? 'B' : oldSlot;
          }
        }
        trip.primaryBranch = branchName;
        commitState();
        showToast(`Promoted "${branchName}" to Plan A.`, 'go');
      },
      onOpenAddLegModal(branchName, slotCode) {
        const trip = getActiveTrip();
        const existingInBranch = (trip?.legs || []).filter((l) => l.branch === branchName);
        const nextSeq = Math.min(3, existingInBranch.length + 1);
        const lastLeg = existingInBranch[existingInBranch.length - 1];
        openAddLeg(branchName, slotCode || lastLeg?.planSlot || 'A', nextSeq, lastLeg?.dest || state.homeBase);
      },
      onOpenEditLegModal(legId) {
        const trip = getActiveTrip();
        const leg = trip?.legs.find((l) => l.id === legId);
        if (!leg) return;
        const branches = [...new Set(trip.legs.map((l) => l.branch).filter(Boolean))];
        openLegModal({ leg, defaultDate: trip.date || '', existingBranches: branches, partySize: trip.partySize || 1 });
      },
      onOpenZedDrawer() {
        setDrawerOpen(true);
      },
      onToggleLastFlightOut(legId) {
        const trip = getActiveTrip();
        const leg = trip?.legs.find((l) => l.id === legId);
        if (!leg) return;
        leg.isLastFlightOut = !leg.isLastFlightOut;
        commitState();
        showToast(
          leg.isLastFlightOut
            ? `${leg.flight} flagged as Last Flight Out (stranding risk)`
            : `${leg.flight} Last Flight Out flag cleared`,
          leg.isLastFlightOut ? 'caution' : 'go'
        );
      },
      onUpdateLegInline(legId, field, rawValue) {
        const trip = getActiveTrip();
        const leg = trip?.legs.find((l) => l.id === legId);
        if (!leg) return;

        let changed = false;

        if (['openJ', 'openW', 'openY', 'standby'].includes(field)) {
          const parsed = normalizeNullableCount(rawValue);
          if (leg[field] !== parsed) {
            leg[field] = parsed;
            changed = true;
          }
        } else if (field === 'standbyPosition') {
          const parsed = normalizeStandbyPosition(rawValue);
          const nextPositions = parsed !== null ? [parsed] : [];
          const prevPositions = normalizeStandbyPositions(leg.standbyPositions, leg.standbyPosition);
          if (leg.standbyPosition !== parsed || prevPositions.join(',') !== nextPositions.join(',')) {
            leg.standbyPosition = parsed;
            leg.standbyPositions = nextPositions;
            changed = true;
          }
        } else if (field === 'standbyPositions') {
          const nextPositions = normalizeStandbyPositions(rawValue);
          const nextLegacy = syncLegacyStandbyPosition(nextPositions);
          const prevPositions = normalizeStandbyPositions(leg.standbyPositions, leg.standbyPosition);
          if (prevPositions.join(',') !== nextPositions.join(',') || leg.standbyPosition !== nextLegacy) {
            leg.standbyPositions = nextPositions;
            leg.standbyPosition = nextLegacy;
            changed = true;
          }
        } else if (field === 'connectMin') {
          const parsed = String(rawValue).trim() === '' ? null : Math.max(0, Number(rawValue));
          if (leg.connectMin !== parsed) {
            leg.connectMin = parsed;
            changed = true;
          }
        } else if (field === 'flight') {
          const clean = String(rawValue || '').trim().toUpperCase();
          if (clean) {
            const norm = normalizeFlightCode(clean);
            const nextFlight = norm.display || clean;
            if (leg.flight !== nextFlight) {
              leg.flight = nextFlight;
              if (norm.carrier) leg.carrier = norm.carrier;
              leg.scheduleSource = 'manual';
              leg.verifiedAt = null;
              if (!state.learnedSchedules) state.learnedSchedules = {};
              recordLearnedSchedule(state.learnedSchedules, leg);
              changed = true;
            }
          }
        } else if (field === 'aircraft') {
          const nextAc = String(rawValue || '').trim().toUpperCase();
          if (leg.aircraft !== nextAc) {
            leg.aircraft = nextAc;
            if (!state.learnedSchedules) state.learnedSchedules = {};
            recordLearnedSchedule(state.learnedSchedules, leg);
            changed = true;
          }
        } else if (field === 'priorityCode') {
          if (leg.priorityCode !== rawValue) {
            leg.priorityCode = rawValue;
            leg.passType = getPriorityMeta(rawValue).label;
            changed = true;
          }
        }

        if (changed) {
          commitState();
        }
      },
      onStepLegField(legId, field, delta) {
        const trip = getActiveTrip();
        const leg = trip?.legs.find((l) => l.id === legId);
        if (!leg) return;
        leg[field] = Math.max(0, (Number(leg[field]) || 0) + delta);
        commitState();
      }
    });

    // Restore focus cleanly if the user was typing/tabbing inside an inline input
    if (focusState) {
      const posSelector = focusState.posIndex !== null && focusState.posIndex !== undefined
        ? `[data-pos-index="${focusState.posIndex}"]`
        : '';
      const targetInput = boardEl.querySelector?.(
        `[data-inline-leg="${focusState.legId}"][data-inline-field="${focusState.field}"]${posSelector}`
      );
      if (targetInput && typeof targetInput.focus === 'function') {
        targetInput.focus({ preventScroll: true });
      }
    }
  }

  if (riskEl) {
    renderAirportRiskPanel(riskEl, state, activeTrip, feedRuntime, {
      onSelectBase(baseCode) {
        if (state.homeBase === baseCode) return;
        state.homeBase = baseCode;
        if (activeTrip) activeTrip.homeBase = baseCode;
        discoveryState.origin = baseCode;
        commitState();
        showToast(`Home base switched to ${baseCode}.`, 'go');
      },
      onCheckManualAirport(rawCode) {
        handleCheckManualAirport(rawCode);
      },
      onRemoveCustomAirport(code) {
        handleRemoveCustomAirport(code);
      },
      onOpenFeedSettings() {
        openFeedSettingsModal(feedConfig, feedRuntime, scheduleApiConfig.rapidApiKey || state.rapidApiKey || '');
      },
      onSetAirportRisk(code, riskLevel) {
        state.airportStates[code] = {
          ...(state.airportStates[code] || {}),
          risk: riskLevel,
          manualRiskOverride: riskLevel
        };
        commitState();
        showToast(`${code} disruption risk set to ${riskLevel}`, riskLevel === 'HIGH' ? 'nogo' : riskLevel === 'MOD' ? 'caution' : 'go');
      },
      onSetAirportNote(code, note) {
        const prev = state.airportStates[code]?.note || '';
        if (prev === note) return;
        state.airportStates[code] = {
          ...(state.airportStates[code] || {}),
          note
        };
        commitState({ rerender: false });
      }
    });
  }

  if (uiState.drawerOpen) {
    renderDrawer();
  }
}

async function handleDiscoverRoutes({ origin, dest, depDate, carrierFilter }) {
  discoveryState.origin = origin;
  discoveryState.dest = dest;
  discoveryState.depDate = depDate;
  discoveryState.carrierFilter = carrierFilter;
  discoveryState.loading = true;
  discoveryState.needsKey = false;
  discoveryState.statusKind = 'busy';
  discoveryState.statusMessage = `Scanning AeroDataBox departures from ${origin} & arrivals into ${dest} for ${depDate}...`;
  discoveryState.result = null;
  renderAll();

  const res = await discoverRouteOptions(origin, dest, depDate, carrierFilter, {
    rapidApiKey: scheduleApiConfig.rapidApiKey || state.rapidApiKey || '',
    feedConfig
  });

  discoveryState.loading = false;
  if (!res.ok) {
    discoveryState.statusKind = 'miss';
    discoveryState.statusMessage = res.error || 'Route discovery failed.';
    discoveryState.needsKey = Boolean(res.needsKey);
    renderAll();
    return;
  }

  discoveryState.result = res;
  discoveryState.statusKind = 'ok';
  discoveryState.statusMessage = `✓ Found ${res.direct.length} nonstop & ${res.oneStops.length} 1-stop option(s) (${res.origin} → ${res.dest})`;
  renderAll();
}

function handleApplyDiscoveredRoutes(selectedIds = []) {
  const trip = getActiveTrip();
  const res = discoveryState.result;
  if (!trip || !res?.ok) return;

  const allOptions = [...(res.direct || []), ...(res.oneStops || [])];
  const selected = selectedIds.length
    ? allOptions.filter((o) => selectedIds.includes(o.id))
    : allOptions.slice(0, 4);

  if (!selected.length) {
    showToast('Select at least one nonstop or 1-stop route option first.', 'caution');
    return;
  }

  const { legs, primaryBranch } = buildPlanLegsFromDiscovery(selected, res.verifiedAt);
  trip.legs = legs;
  trip.primaryBranch = primaryBranch;
  trip.startDate = res.depDate;
  trip.date = res.depDate;
  if (!state.learnedSchedules) state.learnedSchedules = {};
  for (const leg of legs) {
    recordLearnedSchedule(state.learnedSchedules, leg);
  }

  uiState.boardView = 'table';
  closeAutoBuildModal();
  commitState();
  switchMobilePanel('board');
  showToast(`Loaded ${Math.min(4, selected.length)} route plan(s) into Plans A–D (enter Open/Stby counts in Load Table).`, 'go');
}

async function handleVerifyManualLeg(legId) {
  const trip = getActiveTrip();
  const leg = trip?.legs.find((l) => l.id === legId);
  if (!leg) return;
  if (uiState.verifyingLegId) return;

  const queryDate = normalizeDateISO(leg.depDate) || normalizeDateISO(trip.startDate || trip.date);
  uiState.verifyingLegId = legId;
  renderAll();

  const result = await lookupFlightSchedule(leg.flight, queryDate, {
    learnedSchedules: state.learnedSchedules || {},
    trips: state.trips || [],
    scheduleApiConfig,
    feedConfig,
    forceLive: true
  });

  uiState.verifyingLegId = null;

  const verifiedSegments = Array.isArray(result?.schedules) && result.schedules.length
    ? result.schedules
    : (result?.schedule ? [result.schedule] : []);

  if (result?.found && verifiedSegments.length > 0) {
    const matchIdx = findPreferredSegmentIndex(verifiedSegments, {
      typedOrigin: leg.origin,
      typedDest: leg.dest
    });
    const s = verifiedSegments[matchIdx >= 0 ? matchIdx : 0];
    if (s.flight) leg.flight = s.flight;
    if (s.carrier) leg.carrier = s.carrier;
    if (s.origin) leg.origin = s.origin;
    if (s.dest) leg.dest = s.dest;
    if (s.dep) leg.dep = s.dep;
    if (s.arr) leg.arr = s.arr;
    if (s.arrDate) leg.arrDate = s.arrDate;
    if (s.aircraft) leg.aircraft = s.aircraft;
    leg.scheduleSource = 'aerodatabox';
    leg.verifiedAt = s.verifiedAt || result.verifiedAt || new Date().toISOString();
    if (!state.learnedSchedules) state.learnedSchedules = {};
    recordLearnedSchedule(state.learnedSchedules, leg);
    commitState();
    showToast(`✓ Verified ${leg.flight} via live AeroDataBox (${leg.origin}→${leg.dest} ${leg.dep}–${leg.arr})`, 'go');
  } else {
    renderAll();
    showToast(result?.message || 'No live flights returned from AeroDataBox — verify RapidAPI key or date', 'caution');
  }
}

async function handleScheduleLookup(flight, depDate) {
  if (!state.learnedSchedules) state.learnedSchedules = {};
  const result = await lookupFlightSchedule(flight, depDate, {
    learnedSchedules: state.learnedSchedules,
    trips: state.trips || [],
    scheduleApiConfig,
    feedConfig
  });
  if (result?.found && result.learnedUpdated) {
    commitState({ rerender: false });
  }
  return result;
}

function applySegmentToLegModal(seg, { overwrite = true, resultSource = 'aerodatabox', resultVerifiedAt = null, updateBranch = false } = {}) {
  const flightInput = document.getElementById('leg-flight');
  const carrierInput = document.getElementById('leg-carrier');
  const branchInput = document.getElementById('leg-branch');
  const slotInput = document.getElementById('leg-plan-slot');
  const originInput = document.getElementById('leg-origin');
  const destInput = document.getElementById('leg-dest');
  const aircraftInput = document.getElementById('leg-aircraft');
  const depDateInput = document.getElementById('leg-dep-date');
  const arrDateInput = document.getElementById('leg-arr-date');
  const depInput = document.getElementById('leg-dep');
  const arrInput = document.getElementById('leg-arr');
  const legForm = document.getElementById('leg-editor-form');

  const norm = normalizeFlightCode(seg.flight || seg.flightNumber || flightInput?.value || '');
  if (flightInput && norm.display) flightInput.value = norm.display;
  if (carrierInput && (seg.carrier || norm.carrier) && (overwrite || !carrierInput.value.trim())) {
    carrierInput.value = seg.carrier || norm.carrier;
  }
  if (depInput && (seg.dep || seg.depTime)) depInput.value = seg.dep || seg.depTime;
  if (arrInput && (seg.arr || seg.arrTime)) arrInput.value = seg.arr || seg.arrTime;
  if (arrDateInput && seg.arrDate) arrDateInput.value = seg.arrDate;
  if (originInput && seg.origin && (overwrite || !originInput.value.trim())) originInput.value = seg.origin;
  if (destInput && seg.dest && (overwrite || !destInput.value.trim())) destInput.value = seg.dest;
  if (aircraftInput && (overwrite || !aircraftInput.value.trim())) aircraftInput.value = seg.aircraft || '';

  if (updateBranch && branchInput && seg.origin && seg.dest && isDefaultBranchPlaceholder(branchInput.value)) {
    const slot = slotInput?.value || 'A';
    branchInput.value = `Plan ${slot}: ${norm.display || seg.flight} (${seg.origin} → ${seg.dest})`;
  }

  if (legForm) {
    const nextSource = (seg.scheduleSource === 'aerodatabox' || seg.scheduleSource === 'cached')
      ? seg.scheduleSource
      : (resultSource === 'aerodatabox' || resultSource === 'cached' ? resultSource : 'manual');
    legForm.dataset.scheduleSource = nextSource;
    legForm.dataset.verifiedAt = nextSource !== 'manual' ? (seg.verifiedAt || resultVerifiedAt || new Date().toISOString()) : '';
    legForm.dataset.verifiedSnapshot = nextSource !== 'manual'
      ? JSON.stringify({
        flight: String(flightInput?.value || '').trim().toUpperCase(),
        origin: String(originInput?.value || '').trim().toUpperCase(),
        dest: String(destInput?.value || '').trim().toUpperCase(),
        depDate: normalizeDateISO(depDateInput?.value),
        arrDate: normalizeDateISO(arrDateInput?.value),
        dep: String(depInput?.value || '').trim(),
        arr: String(arrInput?.value || '').trim()
      })
      : '';
  }
}

async function runLegModalLookup({ overwrite = false } = {}) {
  const flightInput = document.getElementById('leg-flight');
  const originInput = document.getElementById('leg-origin');
  const destInput = document.getElementById('leg-dest');
  const depDateInput = document.getElementById('leg-dep-date');
  const statusEl = document.getElementById('leg-lookup-status');
  const choicesEl = document.getElementById('leg-lookup-choices');
  const btn = document.getElementById('btn-leg-lookup');
  const legForm = document.getElementById('leg-editor-form');

  const flightVal = flightInput?.value.trim() || '';
  const depDateVal = normalizeDateISO(depDateInput?.value);

  if (!flightVal) {
    if (overwrite && statusEl) {
      statusEl.className = 'lookup-status lookup-status--miss';
      statusEl.textContent = 'Enter a Flight # first (e.g. AS 313, AS 622, or DL 167)';
    }
    renderLookupSegmentPicker(choicesEl, []);
    return;
  }
  if (!overwrite && !depDateVal) return;

  if (statusEl) {
    statusEl.className = 'lookup-status lookup-status--busy';
    statusEl.textContent = `Looking up ${flightVal.toUpperCase()}...`;
  }
  if (btn) btn.disabled = true;

  const result = await handleScheduleLookup(flightVal, depDateVal);
  if (btn) btn.disabled = false;

  const segments = Array.isArray(result?.schedules) && result.schedules.length
    ? result.schedules
    : (result?.schedule ? [result.schedule] : []);

  if (result?.found && segments.length === 1) {
    renderLookupSegmentPicker(choicesEl, []);
    applySegmentToLegModal(segments[0], {
      overwrite,
      resultSource: result.scheduleSource,
      resultVerifiedAt: result.verifiedAt,
      updateBranch: false
    });
    if (statusEl) {
      statusEl.className = 'lookup-status lookup-status--ok';
      statusEl.textContent = result.message;
    }
  } else if (result?.found && segments.length > 1) {
    const activeTrip = getActiveTrip();
    const tripOrigins = (activeTrip?.legs || []).map((l) => l.origin);
    const tripDests = (activeTrip?.legs || []).map((l) => l.dest);
    const preferredIdx = findPreferredSegmentIndex(segments, {
      typedOrigin: originInput?.value || '',
      typedDest: destInput?.value || '',
      tripOrigins,
      tripDests
    });

    const handlePick = (seg, idx) => {
      applySegmentToLegModal(seg, {
        overwrite: true,
        resultSource: result.scheduleSource,
        resultVerifiedAt: result.verifiedAt,
        updateBranch: true
      });
      renderLookupSegmentPicker(choicesEl, segments, {
        selectedIdx: idx,
        flightLabel: seg.flight,
        onSelect: handlePick
      });
      if (statusEl) {
        statusEl.className = 'lookup-status lookup-status--ok';
        statusEl.textContent = `${formatScheduleSuccessSummary(seg)} (click another segment to switch)`;
      }
    };

    if (preferredIdx >= 0) {
      applySegmentToLegModal(segments[preferredIdx], {
        overwrite: true,
        resultSource: result.scheduleSource,
        resultVerifiedAt: result.verifiedAt,
        updateBranch: true
      });
      if (statusEl) {
        statusEl.className = 'lookup-status lookup-status--ok';
        statusEl.textContent = `${formatScheduleSuccessSummary(segments[preferredIdx])} — ${segments.length} segments found`;
      }
    } else {
      if (legForm) {
        legForm.dataset.scheduleSource = 'manual';
        legForm.dataset.verifiedAt = '';
        legForm.dataset.verifiedSnapshot = '';
      }
      if (statusEl) {
        statusEl.className = 'lookup-status lookup-status--ok';
        statusEl.textContent = result.message || `Multiple flights found for ${segments[0].flight} — click a segment to select:`;
      }
    }

    renderLookupSegmentPicker(choicesEl, segments, {
      selectedIdx: preferredIdx,
      flightLabel: segments[0].flight,
      onSelect: handlePick
    });
  } else {
    renderLookupSegmentPicker(choicesEl, []);
    if (legForm) {
      legForm.dataset.scheduleSource = 'manual';
      legForm.dataset.verifiedAt = '';
      legForm.dataset.verifiedSnapshot = '';
    }
    if (statusEl) {
      statusEl.className = 'lookup-status lookup-status--miss';
      statusEl.textContent = result?.message || 'No live flights returned from AeroDataBox — verify RapidAPI key or date';
    }
  }
}

function openAddLeg(branchName = null, slotCode = 'A', seq = 1, originOverride = null) {
  const trip = getActiveTrip();
  if (!trip) return;
  const branches = [...new Set(trip.legs.map((l) => l.branch).filter(Boolean))];
  openLegModal({
    leg: null,
    defaultBranch: branchName || branches[0] || 'Plan A: Primary Metal',
    defaultSlot: slotCode || 'A',
    defaultSeq: seq || 1,
    defaultOrigin: originOverride || state.homeBase,
    defaultDate: trip.date || '',
    existingBranches: branches,
    partySize: trip.partySize || 1
  });
}

// ===== LIVE FAA NAS + AVIATION WEATHER (METAR/TAF + OPEN-METEO) =====
async function handleRefreshFeeds({ silent = false } = {}) {
  const btn = document.getElementById('btn-refresh-wx');
  const activeTrip = getActiveTrip();
  const tripCodes = getActiveTripAirports(state, activeTrip, feedRuntime.focusedHub);
  const allCodes = [...new Set([...RIPPLE_HUBS, ...tripCodes])];

  feedRuntime.loading = true;
  if (btn) btn.disabled = true;
  renderAll();
  if (!silent) showToast(`Fetching live FAA NAS + WX for ${allCodes.length} airports...`);

  // 1. Fetch FAA NAS Status first (or in parallel, then merge)
  const faaRes = await fetchFaaNasStatus(feedConfig);
  feedRuntime.faaOk = faaRes.ok;
  feedRuntime.faaNotice = faaRes.ok ? '' : (faaRes.error || '');

  // 2. Fetch combined AviationWeather.gov METAR/TAF + Open-Meteo
  const wxRes = await fetchCombinedAviationWeather(allCodes, {
    feedConfig,
    faaByAirport: faaRes.byAirport || {}
  });

  const activeSources = [];
  if (faaRes.ok) activeSources.push(faaRes.viaProxy ? 'FAA NAS (Proxy)' : 'FAA NAS');
  if (wxRes.sources?.length) activeSources.push(...wxRes.sources);

  feedRuntime.loading = false;
  feedRuntime.sources = activeSources;
  if (btn) btn.disabled = false;

  if (!faaRes.ok && !wxRes.ok) {
    renderAll();
    if (!silent) showToast('Live feeds unavailable (offline or blocked). Manual risk controls remain active.', 'caution');
    return;
  }

  // Merge FAA + WX data into state.airportStates (preserving user notes & manual overrides)
  for (const code of allCodes) {
    const prev = state.airportStates[code] || {};
    const profile = getAirportProfile(code);
    const faaEntry = faaRes.ok ? (lookupFaaForAirport(faaRes.byAirport, code, profile?.icao) || null) : (prev.faa || null);
    const wxEntry = wxRes.results[code] || null;
    const computedRisk = wxEntry?.risk || faaEntry?.severity || prev.risk || 'LOW';

    state.airportStates[code] = {
      ...prev,
      faa: faaEntry,
      wx: wxEntry || prev.wx || null,
      metar: wxEntry?.rawOb || prev.metar || '',
      wxCat: wxEntry?.fltCat || prev.wxCat || '',
      risk: prev.manualRiskOverride || computedRisk
    };
  }

  const nowIso = new Date().toISOString();
  feedRuntime.lastFetchedAt = nowIso;
  feedConfig.lastFetchedAt = nowIso;
  saveFeedConfig(feedConfig);

  commitState({ markDirty: false });

  if (!silent) {
    const faaCount = Object.keys(faaRes.byAirport || {}).length;
    showToast(
      `Updated ${Object.keys(wxRes.results).length} stations (${activeSources.join(' + ')})${faaRes.ok ? ` • ${faaCount} FAA NAS alert(s)` : ''}`,
      'go'
    );
  }
}

async function handleCheckManualAirport(rawInput) {
  const cleaned = String(rawInput || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleaned) {
    feedRuntime.manualLookupKind = 'miss';
    feedRuntime.manualLookupStatus = 'Enter a 3-letter IATA or 4-letter ICAO airport code (e.g. SFO, DEN, HND).';
    renderAll();
    return;
  }

  feedRuntime.manualLookupDraft = cleaned;
  feedRuntime.manualLookupLoading = true;
  feedRuntime.manualLookupKind = 'busy';
  feedRuntime.manualLookupStatus = `Resolving ${cleaned} station metadata...`;
  renderAll();

  const resolved = await resolveAirportStation(cleaned, feedConfig);
  if (!resolved.ok) {
    feedRuntime.manualLookupLoading = false;
    feedRuntime.manualLookupKind = 'miss';
    feedRuntime.manualLookupStatus = resolved.error || `Airport "${cleaned}" not found.`;
    renderAll();
    return;
  }

  const { code, stationMeta } = resolved;
  const activeTrip = getActiveTrip();
  const currentlyDisplayed = new Set(getActiveTripAirports(state, activeTrip, feedRuntime.focusedHub));
  const alreadyDisplayed = currentlyDisplayed.has(code);

  // Persist resolved station metadata so ICAO & coordinates survive reload/Gist sync
  if (stationMeta?.icao) {
    registerDynamicAirport(stationMeta);
    state.airportStates[code] = {
      ...(state.airportStates[code] || {}),
      stationMeta: {
        code: stationMeta.code || code,
        icao: stationMeta.icao,
        name: stationMeta.name || `${code} Airport`,
        city: stationMeta.city || '',
        lat: stationMeta.lat ?? null,
        lon: stationMeta.lon ?? null,
        role: stationMeta.role || 'CUSTOM STATION'
      }
    };
  }

  if (!alreadyDisplayed) {
    const existing = Array.isArray(state.customWxAirports) ? state.customWxAirports : [];
    state.customWxAirports = [code, ...existing.filter((c) => c !== code)];
  }

  feedRuntime.focusedHub = code;
  feedRuntime.manualLookupStatus = `Fetching live WX & FAA NAS for ${code} (${stationMeta?.icao || code})...`;
  renderAll();

  const faaRes = await fetchFaaNasStatus(feedConfig);
  feedRuntime.faaOk = faaRes.ok;
  if (!faaRes.ok && faaRes.error) feedRuntime.faaNotice = faaRes.error;
  else if (faaRes.ok) feedRuntime.faaNotice = '';

  const wxRes = await fetchCombinedAviationWeather([code], {
    feedConfig,
    faaByAirport: faaRes.byAirport || {}
  });

  const activeSources = [];
  if (faaRes.ok) activeSources.push(faaRes.viaProxy ? 'FAA NAS (Proxy)' : 'FAA NAS');
  if (wxRes.sources?.length) activeSources.push(...wxRes.sources);
  if (activeSources.length) {
    feedRuntime.sources = [...new Set([...(feedRuntime.sources || []), ...activeSources])];
  }

  const prev = state.airportStates[code] || {};
  const profile = getAirportProfile(code);
  const faaEntry = faaRes.ok
    ? (lookupFaaForAirport(faaRes.byAirport, code, profile?.icao) || null)
    : (prev.faa || null);
  const wxEntry = wxRes.results[code] || null;
  const computedRisk = wxEntry?.risk || faaEntry?.severity || prev.risk || 'LOW';

  state.airportStates[code] = {
    ...prev,
    faa: faaEntry,
    wx: wxEntry || prev.wx || null,
    metar: wxEntry?.rawOb || prev.metar || '',
    wxCat: wxEntry?.fltCat || prev.wxCat || '',
    risk: prev.manualRiskOverride || computedRisk
  };

  const nowIso = new Date().toISOString();
  feedRuntime.lastFetchedAt = nowIso;
  feedConfig.lastFetchedAt = nowIso;
  saveFeedConfig(feedConfig);

  feedRuntime.manualLookupLoading = false;
  feedRuntime.manualLookupDraft = '';
  const wxLabel = wxEntry?.fltCat ? ` • ${wxEntry.fltCat}` : '';
  if (!faaRes.ok && !wxRes.ok) {
    feedRuntime.manualLookupKind = 'miss';
    feedRuntime.manualLookupStatus = `${alreadyDisplayed ? 'Located' : 'Pinned'} ${code} (${profile.icao}) — live WX/FAA feeds offline`;
  } else {
    feedRuntime.manualLookupKind = 'ok';
    feedRuntime.manualLookupStatus = alreadyDisplayed
      ? `✓ Refreshed live WX/FAA for ${code} (${profile.name}${wxLabel})`
      : `✓ Pinned ${code} (${profile.icao} — ${profile.name}${wxLabel})`;
  }

  commitState({ markDirty: !alreadyDisplayed });

  const scrollToCard = () => {
    const card = document.getElementById(`airport-card-${code}`);
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(scrollToCard);
  else scrollToCard();

  showToast(
    alreadyDisplayed
      ? `Refreshed live WX & FAA NAS for ${code}.`
      : `Pinned ${code} (${profile.icao}) to Airport & WX Risk.`,
    'go'
  );
}

function handleRemoveCustomAirport(code) {
  const clean = String(code || '').trim().toUpperCase();
  if (!clean) return;
  const list = Array.isArray(state.customWxAirports) ? state.customWxAirports : [];
  if (!list.includes(clean)) return;
  state.customWxAirports = list.filter((c) => c !== clean);
  if (feedRuntime.focusedHub === clean) feedRuntime.focusedHub = null;
  if (feedRuntime.manualLookupStatus.includes(clean)) {
    feedRuntime.manualLookupStatus = '';
    feedRuntime.manualLookupKind = 'idle';
  }
  commitState();
  showToast(`Removed ${clean} from custom airport checks.`, 'caution');
}

// ===== GITHUB GIST TWO-WAY SYNC HANDLERS =====
async function handlePushSync({ silent = false } = {}) {
  if (!isSyncConfigured(syncConfig)) {
    openSyncModal(syncConfig);
    if (!silent) showToast('Configure GitHub PAT & Gist ID to sync.', 'caution');
    return;
  }

  syncRuntimeState = 'syncing';
  renderSyncBar();
  updateSyncModalDiagnostic(syncConfig, 'Pushing trips, route trees, checklists & ZED notes to GitHub Gist...');

  try {
    const payload = saveState(state);
    const result = await pushToGist(syncConfig, payload);
    syncConfig.lastSyncedAt = result.syncedAt;
    syncConfig.lastSyncAction = 'PUSH';
    syncConfig.dirty = false;
    saveSyncConfig(syncConfig);
    syncRuntimeState = 'synced';
    renderSyncBar();
    updateSyncModalDiagnostic(syncConfig);
    if (!silent) showToast(`Pushed to Gist at ${formatSyncTimestamp(result.syncedAt)}`, 'go');
  } catch (err) {
    syncRuntimeState = 'error';
    renderSyncBar();
    updateSyncModalDiagnostic(syncConfig, `ERROR: ${err.message}`);
    if (!silent) showToast(err.message, 'nogo');
  }
}

async function handlePullSync({ silent = false } = {}) {
  if (!syncConfig.gistId?.trim()) {
    openSyncModal(syncConfig);
    if (!silent) showToast('Enter a Gist ID to pull remote state.', 'caution');
    return;
  }

  syncRuntimeState = 'syncing';
  renderSyncBar();
  updateSyncModalDiagnostic(syncConfig, 'Pulling remote trip plans from GitHub Gist...');

  try {
    const result = await pullFromGist(syncConfig);
    state = result.payload;
    hydrateDynamicAirportsFromState(state);
    if (state.rapidApiKey) {
      scheduleApiConfig.rapidApiKey = state.rapidApiKey;
      saveScheduleApiConfig(scheduleApiConfig);
    }
    saveState(state);
    syncConfig.lastSyncedAt = result.syncedAt;
    syncConfig.lastSyncAction = 'PULL';
    syncConfig.dirty = false;
    saveSyncConfig(syncConfig);
    syncRuntimeState = 'synced';
    renderAll();
    updateSyncModalDiagnostic(syncConfig);
    if (!silent) showToast(`Pulled ${state.trips.length} trip(s) from GitHub Gist`, 'go');
  } catch (err) {
    syncRuntimeState = 'error';
    renderSyncBar();
    updateSyncModalDiagnostic(syncConfig, `ERROR: ${err.message}`);
    if (!silent) showToast(err.message, 'nogo');
  }
}

async function handleCreateGist() {
  const pat = document.getElementById('gist-pat').value.trim();
  const filename = document.getElementById('gist-filename').value.trim() || 'nonrev-command-center.json';

  if (!pat) {
    showToast('Paste your GitHub Personal Access Token first.', 'caution');
    return;
  }

  syncRuntimeState = 'syncing';
  renderSyncBar();
  updateSyncModalDiagnostic(syncConfig, 'Creating new secret GitHub Gist...');

  try {
    const payload = saveState(state);
    const created = await createPrivateGist({ pat, filename }, payload);
    syncConfig = {
      ...syncConfig,
      pat,
      gistId: created.gistId,
      filename,
      autoSync: document.getElementById('gist-autosync').checked,
      lastSyncedAt: created.syncedAt,
      lastSyncAction: 'CREATE+PUSH',
      dirty: false
    };
    saveSyncConfig(syncConfig);
    document.getElementById('gist-id').value = created.gistId;
    syncRuntimeState = 'synced';
    renderSyncBar();
    updateSyncModalDiagnostic(syncConfig, `Created private Gist ${created.gistId}! Copy this Gist ID to your mobile device.`);
    showToast(`Private Gist created: ${created.gistId.slice(0, 10)}…`, 'go');
  } catch (err) {
    syncRuntimeState = 'error';
    renderSyncBar();
    updateSyncModalDiagnostic(syncConfig, `ERROR: ${err.message}`);
    showToast(err.message, 'nogo');
  }
}

// ===== MOBILE PANEL SWITCHING =====
function switchMobilePanel(panel) {
  uiState.mobilePanel = panel;
  const shell = document.getElementById('app-shell');
  if (shell) shell.dataset.mobilePanel = panel;
  const grid = document.querySelector('.cockpit-grid');
  if (grid) grid.dataset.activeMobilePanel = panel;
  document.querySelectorAll('.mobile-nav__btn').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.panel === panel);
  });
}

// ===== EVENT WIRING =====
function wireEvents() {
  wireModalClosers();

  // ZED & Checklist Drawer Triggers
  document.getElementById('btn-open-zed-drawer')?.addEventListener('click', () => {
    setDrawerOpen(!uiState.drawerOpen);
  });
  document.getElementById('zed-drawer-backdrop')?.addEventListener('click', () => {
    setDrawerOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && uiState.drawerOpen) {
      setDrawerOpen(false);
    }
  });

  // Live Feeds & Proxy Settings Modal
  document.getElementById('btn-feed-settings')?.addEventListener('click', () => {
    openFeedSettingsModal(feedConfig, feedRuntime, scheduleApiConfig.rapidApiKey || state.rapidApiKey || '');
  });

  document.getElementById('btn-toggle-feed-rapid-key')?.addEventListener('click', () => {
    const keyInput = document.getElementById('feed-rapidapi-key');
    const toggleBtn = document.getElementById('btn-toggle-feed-rapid-key');
    if (!keyInput || !toggleBtn) return;
    const showing = keyInput.type === 'text';
    keyInput.type = showing ? 'password' : 'text';
    toggleBtn.textContent = showing ? 'Show' : 'Hide';
  });

  // Auto-Build Routes Modal Trigger
  document.getElementById('btn-open-auto-build')?.addEventListener('click', () => {
    const active = getActiveTrip();
    if (!discoveryState.origin) discoveryState.origin = state.homeBase || 'SEA';
    if (!discoveryState.depDate && active) {
      discoveryState.depDate = normalizeDateISO(active.startDate || active.date);
    }
    renderAll();
    openAutoBuildModal();
  });

  // Edit Active Trip Modal (Title, Structure, Dates, Party, Strategy Notes)
  document.getElementById('edit-trip-type')?.addEventListener('change', (e) => {
    const isRt = normalizeTripType(e.target.value) === 'roundtrip';
    const retWrap = document.getElementById('edit-trip-return-wrap');
    const retInput = document.getElementById('edit-trip-return-date');
    if (retWrap) retWrap.style.display = isRt ? '' : 'none';
    if (isRt && retInput && !retInput.value) {
      const startVal = normalizeDateISO(document.getElementById('edit-trip-start-date')?.value);
      if (startVal) retInput.value = addDaysISO(startVal, 3);
    }
  });

  document.getElementById('edit-trip-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const trip = getActiveTrip();
    if (!trip) return;
    const nextName = String(document.getElementById('edit-trip-name')?.value || '').trim();
    const nextType = normalizeTripType(document.getElementById('edit-trip-type')?.value);
    const nextStatus = document.getElementById('edit-trip-status')?.value === 'loose' ? 'loose' : 'firm';
    const nextParty = Math.max(1, parseInt(document.getElementById('edit-trip-party')?.value, 10) || 1);
    const nextStart = normalizeDateISO(document.getElementById('edit-trip-start-date')?.value);
    const nextReturn = nextType === 'roundtrip'
      ? normalizeDateISO(document.getElementById('edit-trip-return-date')?.value)
      : '';
    const nextWindow = String(document.getElementById('edit-trip-window')?.value || '').trim();
    const nextNotes = String(document.getElementById('edit-trip-notes')?.value || '').trim();

    if (nextName) trip.name = nextName;
    trip.tripType = nextType;
    trip.status = nextStatus;
    trip.partySize = nextParty;
    trip.startDate = nextStart;
    trip.date = nextStart;
    trip.returnDate = nextReturn;
    trip.targetWindow = nextWindow;
    trip.notes = nextNotes;
    commitState();
    document.getElementById('modal-edit-trip')?.close();
    showToast(`Saved trip "${trip.name}".`, 'go');
  });

  // Schedule API & RapidAPI Settings Modal
  document.getElementById('btn-schedule-api')?.addEventListener('click', () => {
    openScheduleApiModal(scheduleApiConfig, Object.keys(state.learnedSchedules || {}).length);
  });

  document.getElementById('btn-toggle-rapid-key')?.addEventListener('click', () => {
    const keyInput = document.getElementById('sched-rapidapi-key');
    const toggleBtn = document.getElementById('btn-toggle-rapid-key');
    const showing = keyInput.type === 'text';
    keyInput.type = showing ? 'password' : 'text';
    toggleBtn.textContent = showing ? 'Show' : 'Hide';
  });

  document.getElementById('btn-toggle-sched-key')?.addEventListener('click', () => {
    const keyInput = document.getElementById('sched-api-key');
    const toggleBtn = document.getElementById('btn-toggle-sched-key');
    const showing = keyInput.type === 'text';
    keyInput.type = showing ? 'password' : 'text';
    toggleBtn.textContent = showing ? 'Show' : 'Hide';
  });

  document.getElementById('btn-sched-clear')?.addEventListener('click', () => {
    scheduleApiConfig = { ...scheduleApiConfig, rapidApiKey: '', apiKey: '' };
    saveScheduleApiConfig(scheduleApiConfig);
    state.rapidApiKey = '';
    commitState({ rerender: true });
    const rapidEl = document.getElementById('sched-rapidapi-key');
    if (rapidEl) rapidEl.value = '';
    document.getElementById('sched-api-key').value = '';
    const statusBox = document.getElementById('sched-modal-status');
    if (statusBox) {
      statusBox.textContent = `AeroDataBox RapidAPI: not set • ${Object.keys(state.learnedSchedules || {}).length} flight(s) in learned cache`;
    }
    showToast('Cleared Schedule & RapidAPI keys.', 'caution');
  });

  document.getElementById('schedule-api-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const rapidApiKey = (document.getElementById('sched-rapidapi-key')?.value || '').trim();
    scheduleApiConfig = {
      rapidApiKey,
      provider: document.getElementById('sched-provider').value === 'aviationstack' ? 'aviationstack' : 'airlabs',
      apiKey: document.getElementById('sched-api-key').value.trim()
    };
    saveScheduleApiConfig(scheduleApiConfig);
    state.rapidApiKey = rapidApiKey;
    commitState();
    document.getElementById('modal-schedule-api')?.close();
    showToast(
      rapidApiKey
        ? 'Saved AeroDataBox RapidAPI key (synced with Gist).'
        : 'Schedule API settings saved.',
      'go'
    );
  });

  const saveFeedFormInputs = () => {
    feedConfig = {
      ...feedConfig,
      useProxy: document.getElementById('feed-use-proxy').checked,
      proxyUrl: document.getElementById('feed-proxy-url').value.trim() || '/api/proxy?url=',
      autoFetchOnLoad: document.getElementById('feed-autofetch').checked
    };
    saveFeedConfig(feedConfig);

    const rapidInput = document.getElementById('feed-rapidapi-key');
    if (rapidInput) {
      const nextRapidKey = rapidInput.value.trim();
      if (nextRapidKey !== (scheduleApiConfig.rapidApiKey || '') || nextRapidKey !== (state.rapidApiKey || '')) {
        scheduleApiConfig = { ...scheduleApiConfig, rapidApiKey: nextRapidKey };
        saveScheduleApiConfig(scheduleApiConfig);
        state.rapidApiKey = nextRapidKey;
        commitState();
      }
    }
  };

  document.getElementById('feed-settings-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    saveFeedFormInputs();
    document.getElementById('modal-feeds')?.close();
    showToast('Live feed & proxy settings saved.', 'go');
  });

  document.getElementById('btn-feed-test-refresh')?.addEventListener('click', () => {
    saveFeedFormInputs();
    document.getElementById('modal-feeds')?.close();
    handleRefreshFeeds({ silent: false });
  });

  // Active Trip Selector & Top-Bar Status Toggle
  document.getElementById('active-trip-select')?.addEventListener('change', (e) => {
    state.activeTripId = e.target.value;
    uiState.boardView = 'table';
    commitState({ markDirty: false });
  });

  document.getElementById('active-trip-status-pill')?.addEventListener('click', () => {
    const trip = getActiveTrip();
    if (trip) toggleTripStatus(trip.id);
  });

  // Shared trip creation helper — creates a clean trip with tripType, returnDate & optional initial legs
  function createAndOpenTrip({
    name = '',
    status = 'firm',
    tripType = 'direct',
    startDate = '',
    returnDate = '',
    partySize = 1,
    homeBase = state.homeBase,
    targetWindow = '',
    notes = '',
    initialLegs = []
  }) {
    const cleanBase = homeBase === 'PAE' ? 'PAE' : 'SEA';
    const cleanStatus = status === 'loose' ? 'loose' : 'firm';
    const cleanType = normalizeTripType(tripType);
    const cleanReturnDate = cleanType === 'roundtrip' ? normalizeDateISO(returnDate) : '';
    const legsArr = Array.isArray(initialLegs) ? initialLegs.filter(Boolean) : [];

    // Auto-name blank trip titles cleanly based on Trip Structure
    let autoName = `Non-Rev Trip (${cleanBase})`;
    if (legsArr.length > 0) {
      const first = legsArr[0];
      if (cleanType === 'roundtrip' && first.origin && first.dest) {
        autoName = `${first.origin} ⇄ ${first.dest}`;
      } else if (cleanType === 'multileg' && legsArr.length >= 2) {
        const chain = [];
        legsArr.forEach((l, i) => {
          if (i === 0 && l.origin) chain.push(l.origin);
          if (l.dest) chain.push(l.dest);
        });
        autoName = chain.length >= 2 ? chain.join(' → ') : `${first.origin} → ${first.dest}`;
      } else if (first.origin && first.dest) {
        autoName = `${first.origin} → ${first.dest}${first.flight ? ` (${first.flight})` : ''}`;
      } else if (first.flight) {
        autoName = `${first.flight} Trip`;
      }
    }

    const overrides = {
      name: String(name || '').trim() || autoName,
      status: cleanStatus,
      tripType: cleanType,
      startDate: normalizeDateISO(startDate),
      returnDate: cleanReturnDate,
      targetWindow: String(targetWindow || '').trim(),
      partySize: Math.max(1, Number(partySize) || 1),
      notes: String(notes || '').trim()
    };

    const blank = createBlankTrip(cleanBase, overrides);
    if (legsArr.length > 0) {
      blank.legs = legsArr;
      blank.primaryBranch = legsArr[0].branch || `Plan ${legsArr[0].planSlot || 'A'}`;
      if (!state.learnedSchedules) state.learnedSchedules = {};
      for (const leg of legsArr) {
        recordLearnedSchedule(state.learnedSchedules, leg);
      }
    }

    const trip = normalizeTrip(blank);
    state.trips.unshift(trip);
    state.activeTripId = trip.id;
    state.homeBase = cleanBase;
    uiState.boardView = 'table';
    commitState();
    switchMobilePanel('board');
    const typeMeta = getTripTypeMeta(cleanType);
    showToast(
      legsArr.length > 0
        ? `Created ${typeMeta.shortLabel} trip "${trip.name}" (${legsArr.length} leg${legsArr.length === 1 ? '' : 's'})`
        : `Created ${typeMeta.shortLabel} trip "${trip.name}"`,
      'go'
    );
    return trip;
  }

  function syncExtraLegsFromLeg1() {
    const tripType = normalizeTripType(document.getElementById('new-trip-type')?.value);
    const extraWrap = document.getElementById('new-trip-extra-legs');
    if (!extraWrap || tripType === 'direct') return;

    const leg1Origin = String(document.getElementById('new-trip-origin')?.value || '').trim().toUpperCase();
    const leg1Dest = String(document.getElementById('new-trip-dest')?.value || '').trim().toUpperCase();
    const leg1ArrDate = normalizeDateISO(document.getElementById('new-trip-arr-date')?.value) ||
      normalizeDateISO(document.getElementById('new-trip-start-date')?.value);
    const retDate = normalizeDateISO(document.getElementById('new-trip-return-date')?.value);

    const firstExtra = extraWrap.querySelector('[data-extra-leg-card]');
    if (!firstExtra) return;

    const origEl = firstExtra.querySelector('[data-extra-field="origin"]');
    const destEl = firstExtra.querySelector('[data-extra-field="dest"]');
    const depDateEl = firstExtra.querySelector('[data-extra-field="depDate"]');
    const arrDateEl = firstExtra.querySelector('[data-extra-field="arrDate"]');

    if (tripType === 'multileg') {
      if (origEl && leg1Dest && (!origEl.value.trim() || origEl.dataset.autoSynced === '1')) {
        origEl.value = leg1Dest;
        origEl.dataset.autoSynced = '1';
      }
      if (depDateEl && leg1ArrDate && (!depDateEl.value || depDateEl.dataset.autoSynced === '1')) {
        depDateEl.value = leg1ArrDate;
        depDateEl.dataset.autoSynced = '1';
        if (arrDateEl && (!arrDateEl.value || arrDateEl.value < leg1ArrDate)) {
          arrDateEl.value = leg1ArrDate;
        }
      }
    } else if (tripType === 'roundtrip') {
      if (origEl && leg1Dest && (!origEl.value.trim() || origEl.dataset.autoSynced === '1')) {
        origEl.value = leg1Dest;
        origEl.dataset.autoSynced = '1';
      }
      if (destEl && leg1Origin && (!destEl.value.trim() || destEl.dataset.autoSynced === '1')) {
        destEl.value = leg1Origin;
        destEl.dataset.autoSynced = '1';
      }
      if (depDateEl && retDate) {
        depDateEl.value = retDate;
        if (arrDateEl && (!arrDateEl.value || arrDateEl.value < retDate)) {
          arrDateEl.value = retDate;
        }
      }
    }
  }

  function applySegmentToExtraLegCard(card, seg, { overwrite = true, resultSource = 'aerodatabox', resultVerifiedAt = null } = {}) {
    if (!card || !seg) return;
    const f = (name) => card.querySelector(`[data-extra-field="${name}"]`);
    const flightInput = f('flight');
    const carrierInput = f('carrier');
    const originInput = f('origin');
    const destInput = f('dest');
    const aircraftInput = f('aircraft');
    const depDateInput = f('depDate');
    const arrDateInput = f('arrDate');
    const depInput = f('dep');
    const arrInput = f('arr');

    const norm = normalizeFlightCode(seg.flight || seg.flightNumber || flightInput?.value || '');
    if (flightInput && norm.display) flightInput.value = norm.display;
    if (carrierInput && (seg.carrier || norm.carrier) && (overwrite || !carrierInput.value.trim())) {
      carrierInput.value = seg.carrier || norm.carrier;
    }
    if (depInput && (seg.dep || seg.depTime)) depInput.value = seg.dep || seg.depTime;
    if (arrInput && (seg.arr || seg.arrTime)) arrInput.value = seg.arr || seg.arrTime;
    if (arrDateInput && seg.arrDate) arrDateInput.value = seg.arrDate;
    if (originInput && seg.origin && (overwrite || !originInput.value.trim())) {
      originInput.value = seg.origin;
      originInput.dataset.autoSynced = '0';
    }
    if (destInput && seg.dest && (overwrite || !destInput.value.trim())) {
      destInput.value = seg.dest;
      destInput.dataset.autoSynced = '0';
    }
    if (aircraftInput && (overwrite || !aircraftInput.value.trim())) aircraftInput.value = seg.aircraft || '';

    const nextSource = (seg.scheduleSource === 'aerodatabox' || seg.scheduleSource === 'cached')
      ? seg.scheduleSource
      : (resultSource === 'aerodatabox' || resultSource === 'cached' ? resultSource : 'manual');
    card.dataset.scheduleSource = nextSource;
    card.dataset.verifiedAt = nextSource !== 'manual' ? (seg.verifiedAt || resultVerifiedAt || new Date().toISOString()) : '';
    card.dataset.verifiedSnapshot = nextSource !== 'manual'
      ? JSON.stringify({
        flight: String(flightInput?.value || '').trim().toUpperCase(),
        origin: String(originInput?.value || '').trim().toUpperCase(),
        dest: String(destInput?.value || '').trim().toUpperCase(),
        depDate: normalizeDateISO(depDateInput?.value),
        arrDate: normalizeDateISO(arrDateInput?.value),
        dep: String(depInput?.value || '').trim(),
        arr: String(arrInput?.value || '').trim()
      })
      : '';
  }

  async function runExtraLegLookup(card, { overwrite = false } = {}) {
    if (!card) return;
    const flightInput = card.querySelector('[data-extra-field="flight"]');
    const originInput = card.querySelector('[data-extra-field="origin"]');
    const destInput = card.querySelector('[data-extra-field="dest"]');
    const depDateInput = card.querySelector('[data-extra-field="depDate"]');
    const statusEl = card.querySelector('[data-extra-status]');
    const choicesEl = card.querySelector('[data-extra-choices]');
    const btn = card.querySelector('[data-extra-action="lookup"]');

    const flightVal = flightInput?.value.trim() || '';
    const depDateVal = normalizeDateISO(depDateInput?.value);

    if (!flightVal) {
      const origVal = String(originInput?.value || '').trim().toUpperCase();
      const destVal = String(destInput?.value || '').trim().toUpperCase();
      if (overwrite && origVal.length === 3 && destVal.length === 3) {
        return runExtraLegRouteSearch(card);
      }
      if (overwrite && statusEl) {
        statusEl.className = 'lookup-status lookup-status--miss';
        statusEl.textContent = 'Enter Origin & Destination (click Find Flights) or enter a Flight #';
      }
      renderLookupSegmentPicker(choicesEl, []);
      return;
    }
    if (!overwrite && !depDateVal) return;

    if (statusEl) {
      statusEl.className = 'lookup-status lookup-status--busy';
      statusEl.textContent = `Looking up ${flightVal.toUpperCase()}...`;
    }
    if (btn) btn.disabled = true;

    const result = await handleScheduleLookup(flightVal, depDateVal);
    if (btn) btn.disabled = false;

    const segments = Array.isArray(result?.schedules) && result.schedules.length
      ? result.schedules
      : (result?.schedule ? [result.schedule] : []);

    if (result?.found && segments.length === 1) {
      renderLookupSegmentPicker(choicesEl, []);
      applySegmentToExtraLegCard(card, segments[0], {
        overwrite,
        resultSource: result.scheduleSource,
        resultVerifiedAt: result.verifiedAt
      });
      if (statusEl) {
        statusEl.className = 'lookup-status lookup-status--ok';
        statusEl.textContent = result.message;
      }
    } else if (result?.found && segments.length > 1) {
      const preferredIdx = findPreferredSegmentIndex(segments, {
        typedOrigin: originInput?.value || '',
        typedDest: destInput?.value || ''
      });

      const handlePick = (seg, idx) => {
        applySegmentToExtraLegCard(card, seg, {
          overwrite: true,
          resultSource: result.scheduleSource,
          resultVerifiedAt: result.verifiedAt
        });
        renderLookupSegmentPicker(choicesEl, segments, {
          selectedIdx: idx,
          flightLabel: seg.flight,
          onSelect: handlePick
        });
        if (statusEl) {
          statusEl.className = 'lookup-status lookup-status--ok';
          statusEl.textContent = `${formatScheduleSuccessSummary(seg)} (click another segment to switch)`;
        }
      };

      if (preferredIdx >= 0) {
        applySegmentToExtraLegCard(card, segments[preferredIdx], {
          overwrite: true,
          resultSource: result.scheduleSource,
          resultVerifiedAt: result.verifiedAt
        });
        if (statusEl) {
          statusEl.className = 'lookup-status lookup-status--ok';
          statusEl.textContent = `${formatScheduleSuccessSummary(segments[preferredIdx])} — ${segments.length} segments found`;
        }
      } else {
        card.dataset.scheduleSource = 'manual';
        card.dataset.verifiedAt = '';
        card.dataset.verifiedSnapshot = '';
        if (statusEl) {
          statusEl.className = 'lookup-status lookup-status--ok';
          statusEl.textContent = result.message || `Multiple flights found for ${segments[0].flight} — click a segment to select:`;
        }
      }

      renderLookupSegmentPicker(choicesEl, segments, {
        selectedIdx: preferredIdx,
        flightLabel: segments[0].flight,
        onSelect: handlePick
      });
    } else {
      renderLookupSegmentPicker(choicesEl, []);
      card.dataset.scheduleSource = 'manual';
      card.dataset.verifiedAt = '';
      card.dataset.verifiedSnapshot = '';
      if (statusEl) {
        statusEl.className = 'lookup-status lookup-status--miss';
        statusEl.textContent = result?.message || 'No live flights returned from AeroDataBox — verify RapidAPI key or date';
      }
    }
  }

  function applySegmentToNewTripModal(seg, { overwrite = true, resultSource = 'aerodatabox', resultVerifiedAt = null } = {}) {
    const flightInput = document.getElementById('new-trip-flight');
    const carrierInput = document.getElementById('new-trip-carrier');
    const originInput = document.getElementById('new-trip-origin');
    const destInput = document.getElementById('new-trip-dest');
    const aircraftInput = document.getElementById('new-trip-aircraft');
    const depDateInput = document.getElementById('new-trip-start-date');
    const arrDateInput = document.getElementById('new-trip-arr-date');
    const depInput = document.getElementById('new-trip-dep');
    const arrInput = document.getElementById('new-trip-arr');
    const nameInput = document.getElementById('new-trip-name');
    const form = document.getElementById('new-trip-form');

    const norm = normalizeFlightCode(seg.flight || seg.flightNumber || flightInput?.value || '');
    if (flightInput && norm.display) flightInput.value = norm.display;
    if (carrierInput && (seg.carrier || norm.carrier) && (overwrite || !carrierInput.value.trim())) {
      carrierInput.value = seg.carrier || norm.carrier;
    }
    if (depInput && (seg.dep || seg.depTime)) depInput.value = seg.dep || seg.depTime;
    if (arrInput && (seg.arr || seg.arrTime)) arrInput.value = seg.arr || seg.arrTime;
    if (arrDateInput && seg.arrDate) arrDateInput.value = seg.arrDate;
    if (originInput && seg.origin && (overwrite || !originInput.value.trim())) originInput.value = seg.origin;
    if (destInput && seg.dest && (overwrite || !destInput.value.trim())) destInput.value = seg.dest;
    if (aircraftInput && (overwrite || !aircraftInput.value.trim())) aircraftInput.value = seg.aircraft || '';
    if (nameInput && !nameInput.value.trim() && seg.origin && seg.dest) {
      const tType = normalizeTripType(document.getElementById('new-trip-type')?.value);
      nameInput.placeholder = tType === 'roundtrip'
        ? `${seg.origin} ⇄ ${seg.dest}`
        : `${seg.origin} → ${seg.dest} (${norm.display || seg.flight})`;
    }

    if (form) {
      const nextSource = (seg.scheduleSource === 'aerodatabox' || seg.scheduleSource === 'cached')
        ? seg.scheduleSource
        : (resultSource === 'aerodatabox' || resultSource === 'cached' ? resultSource : 'manual');
      form.dataset.scheduleSource = nextSource;
      form.dataset.verifiedAt = nextSource !== 'manual' ? (seg.verifiedAt || resultVerifiedAt || new Date().toISOString()) : '';
      form.dataset.verifiedSnapshot = nextSource !== 'manual'
        ? JSON.stringify({
          flight: String(flightInput?.value || '').trim().toUpperCase(),
          origin: String(originInput?.value || '').trim().toUpperCase(),
          dest: String(destInput?.value || '').trim().toUpperCase(),
          depDate: normalizeDateISO(depDateInput?.value),
          arrDate: normalizeDateISO(arrDateInput?.value),
          dep: String(depInput?.value || '').trim(),
          arr: String(arrInput?.value || '').trim()
        })
        : '';
    }

    syncExtraLegsFromLeg1();
  }

  async function runExtraLegRouteSearch(card) {
    if (!card) return;
    const originInput = card.querySelector('[data-extra-field="origin"]');
    const destInput = card.querySelector('[data-extra-field="dest"]');
    const depDateInput = card.querySelector('[data-extra-field="depDate"]');
    const statusEl = card.querySelector('[data-extra-status]');
    const choicesEl = card.querySelector('[data-extra-choices]');
    const searchBtn = card.querySelector('[data-extra-action="route-search"]');

    const orig = String(originInput?.value || '').trim().toUpperCase();
    const dst = String(destInput?.value || '').trim().toUpperCase();
    const depDateVal = normalizeDateISO(depDateInput?.value);

    if (orig.length !== 3 || dst.length !== 3 || orig === dst) {
      if (statusEl) {
        statusEl.className = 'lookup-status lookup-status--miss';
        statusEl.textContent = 'Enter 3-letter Origin and Destination IATA codes first (e.g. DTW and SEA).';
      }
      renderRouteFlightPicker(choicesEl, []);
      return;
    }
    if (!depDateVal) {
      if (statusEl) {
        statusEl.className = 'lookup-status lookup-status--miss';
        statusEl.textContent = 'Select a Departure Date first.';
      }
      renderRouteFlightPicker(choicesEl, []);
      return;
    }

    if (statusEl) {
      statusEl.className = 'lookup-status lookup-status--busy';
      statusEl.textContent = `Searching AeroDataBox flights for ${orig} → ${dst} on ${depDateVal}...`;
    }
    if (searchBtn) searchBtn.disabled = true;

    const res = await searchRouteFlights(orig, dst, depDateVal, {
      rapidApiKey: scheduleApiConfig.rapidApiKey || state.rapidApiKey || '',
      feedConfig
    });
    if (searchBtn) searchBtn.disabled = false;

    if (!res.ok || !res.flights.length) {
      renderRouteFlightPicker(choicesEl, []);
      if (statusEl) {
        statusEl.className = 'lookup-status lookup-status--miss';
        statusEl.textContent = res.error || 'No live flights returned from AeroDataBox — verify RapidAPI key or date';
      }
      return;
    }

    let currentFilter = 'all';
    let selectedKey = '';

    const rerenderPicker = () => {
      renderRouteFlightPicker(choicesEl, res.flights, {
        selectedKey,
        origin: res.origin,
        dest: res.dest,
        depDate: res.depDate,
        activeFilter: currentFilter,
        onFilterChange(nextFilter) {
          currentFilter = nextFilter;
          rerenderPicker();
        },
        onSelect(seg, key) {
          selectedKey = key;
          applySegmentToExtraLegCard(card, seg, {
            overwrite: true,
            resultSource: 'aerodatabox',
            resultVerifiedAt: seg.verifiedAt || res.verifiedAt
          });
          if (!state.learnedSchedules) state.learnedSchedules = {};
          recordLearnedSchedule(state.learnedSchedules, seg);
          rerenderPicker();
          if (statusEl) {
            statusEl.className = 'lookup-status lookup-status--ok';
            statusEl.textContent = `${formatScheduleSuccessSummary(seg)} (click another flight to switch)`;
          }
        }
      });
    };

    if (statusEl) {
      statusEl.className = 'lookup-status lookup-status--ok';
      statusEl.textContent = `Found ${res.flights.length} AeroDataBox flight${res.flights.length === 1 ? '' : 's'} for ${res.origin} → ${res.dest} — click one to select:`;
    }
    rerenderPicker();
  }

  async function runNewTripRouteSearch() {
    const originInput = document.getElementById('new-trip-origin');
    const destInput = document.getElementById('new-trip-dest');
    const depDateInput = document.getElementById('new-trip-start-date');
    const statusEl = document.getElementById('new-trip-lookup-status');
    const choicesEl = document.getElementById('new-trip-lookup-choices');
    const searchBtn = document.getElementById('btn-new-trip-route-search');

    const orig = String(originInput?.value || '').trim().toUpperCase();
    const dst = String(destInput?.value || '').trim().toUpperCase();
    const depDateVal = normalizeDateISO(depDateInput?.value);

    if (orig.length !== 3 || dst.length !== 3 || orig === dst) {
      if (statusEl) {
        statusEl.className = 'lookup-status lookup-status--miss';
        statusEl.textContent = 'Enter 3-letter Origin and Destination IATA codes first (e.g. SEA and DTW).';
      }
      renderRouteFlightPicker(choicesEl, []);
      return;
    }
    if (!depDateVal) {
      if (statusEl) {
        statusEl.className = 'lookup-status lookup-status--miss';
        statusEl.textContent = 'Select a Departure Date first.';
      }
      renderRouteFlightPicker(choicesEl, []);
      return;
    }

    if (statusEl) {
      statusEl.className = 'lookup-status lookup-status--busy';
      statusEl.textContent = `Searching AeroDataBox flights for ${orig} → ${dst} on ${depDateVal}...`;
    }
    if (searchBtn) searchBtn.disabled = true;

    const res = await searchRouteFlights(orig, dst, depDateVal, {
      rapidApiKey: scheduleApiConfig.rapidApiKey || state.rapidApiKey || '',
      feedConfig
    });
    if (searchBtn) searchBtn.disabled = false;

    if (!res.ok || !res.flights.length) {
      renderRouteFlightPicker(choicesEl, []);
      if (statusEl) {
        statusEl.className = 'lookup-status lookup-status--miss';
        statusEl.textContent = res.error || 'No live flights returned from AeroDataBox — verify RapidAPI key or date';
      }
      return;
    }

    let currentFilter = 'all';
    let selectedKey = '';

    const rerenderPicker = () => {
      renderRouteFlightPicker(choicesEl, res.flights, {
        selectedKey,
        origin: res.origin,
        dest: res.dest,
        depDate: res.depDate,
        activeFilter: currentFilter,
        onFilterChange(nextFilter) {
          currentFilter = nextFilter;
          rerenderPicker();
        },
        onSelect(seg, key) {
          selectedKey = key;
          applySegmentToNewTripModal(seg, {
            overwrite: true,
            resultSource: 'aerodatabox',
            resultVerifiedAt: seg.verifiedAt || res.verifiedAt
          });
          if (!state.learnedSchedules) state.learnedSchedules = {};
          recordLearnedSchedule(state.learnedSchedules, seg);
          rerenderPicker();
          if (statusEl) {
            statusEl.className = 'lookup-status lookup-status--ok';
            statusEl.textContent = `${formatScheduleSuccessSummary(seg)} (click another flight to switch)`;
          }
        }
      });
    };

    if (statusEl) {
      statusEl.className = 'lookup-status lookup-status--ok';
      statusEl.textContent = `Found ${res.flights.length} AeroDataBox flight${res.flights.length === 1 ? '' : 's'} for ${res.origin} → ${res.dest} — click one to select:`;
    }
    rerenderPicker();
  }

  async function runNewTripModalLookup({ overwrite = false } = {}) {
    const flightInput = document.getElementById('new-trip-flight');
    const originInput = document.getElementById('new-trip-origin');
    const destInput = document.getElementById('new-trip-dest');
    const depDateInput = document.getElementById('new-trip-start-date');
    const statusEl = document.getElementById('new-trip-lookup-status');
    const choicesEl = document.getElementById('new-trip-lookup-choices');
    const btn = document.getElementById('btn-new-trip-lookup');
    const form = document.getElementById('new-trip-form');

    const flightVal = flightInput?.value.trim() || '';
    const depDateVal = normalizeDateISO(depDateInput?.value);

    if (!flightVal) {
      const origVal = String(originInput?.value || '').trim().toUpperCase();
      const destVal = String(destInput?.value || '').trim().toUpperCase();
      if (overwrite && origVal.length === 3 && destVal.length === 3) {
        return runNewTripRouteSearch();
      }
      if (overwrite && statusEl) {
        statusEl.className = 'lookup-status lookup-status--miss';
        statusEl.textContent = 'Enter Origin & Destination (click Find Flights) or enter a Flight # (e.g. AS 313)';
      }
      renderLookupSegmentPicker(choicesEl, []);
      return;
    }
    if (!overwrite && !depDateVal) return;

    if (statusEl) {
      statusEl.className = 'lookup-status lookup-status--busy';
      statusEl.textContent = `Looking up ${flightVal.toUpperCase()}...`;
    }
    if (btn) btn.disabled = true;

    const result = await handleScheduleLookup(flightVal, depDateVal);
    if (btn) btn.disabled = false;

    const segments = Array.isArray(result?.schedules) && result.schedules.length
      ? result.schedules
      : (result?.schedule ? [result.schedule] : []);

    if (result?.found && segments.length === 1) {
      renderLookupSegmentPicker(choicesEl, []);
      applySegmentToNewTripModal(segments[0], {
        overwrite,
        resultSource: result.scheduleSource,
        resultVerifiedAt: result.verifiedAt
      });
      if (statusEl) {
        statusEl.className = 'lookup-status lookup-status--ok';
        statusEl.textContent = result.message;
      }
    } else if (result?.found && segments.length > 1) {
      const preferredIdx = findPreferredSegmentIndex(segments, {
        typedOrigin: originInput?.value || '',
        typedDest: destInput?.value || ''
      });

      const handlePick = (seg, idx) => {
        applySegmentToNewTripModal(seg, {
          overwrite: true,
          resultSource: result.scheduleSource,
          resultVerifiedAt: result.verifiedAt
        });
        renderLookupSegmentPicker(choicesEl, segments, {
          selectedIdx: idx,
          flightLabel: seg.flight,
          onSelect: handlePick
        });
        if (statusEl) {
          statusEl.className = 'lookup-status lookup-status--ok';
          statusEl.textContent = `${formatScheduleSuccessSummary(seg)} (click another segment to switch)`;
        }
      };

      if (preferredIdx >= 0) {
        applySegmentToNewTripModal(segments[preferredIdx], {
          overwrite: true,
          resultSource: result.scheduleSource,
          resultVerifiedAt: result.verifiedAt
        });
        if (statusEl) {
          statusEl.className = 'lookup-status lookup-status--ok';
          statusEl.textContent = `${formatScheduleSuccessSummary(segments[preferredIdx])} — ${segments.length} segments found`;
        }
      } else {
        if (form) {
          form.dataset.scheduleSource = 'manual';
          form.dataset.verifiedAt = '';
          form.dataset.verifiedSnapshot = '';
        }
        if (statusEl) {
          statusEl.className = 'lookup-status lookup-status--ok';
          statusEl.textContent = result.message || `Multiple flights found for ${segments[0].flight} — click a segment to select:`;
        }
      }

      renderLookupSegmentPicker(choicesEl, segments, {
        selectedIdx: preferredIdx,
        flightLabel: segments[0].flight,
        onSelect: handlePick
      });
    } else {
      renderLookupSegmentPicker(choicesEl, []);
      if (form) {
        form.dataset.scheduleSource = 'manual';
        form.dataset.verifiedAt = '';
        form.dataset.verifiedSnapshot = '';
      }
      if (statusEl) {
        statusEl.className = 'lookup-status lookup-status--miss';
        statusEl.textContent = result?.message || 'No live flights returned from AeroDataBox — verify RapidAPI key or date';
      }
    }
  }

  // + New Trip Modal Trigger, Lookup Wiring & Form Submission (Top Bar)
  document.getElementById('btn-new-trip')?.addEventListener('click', () => {
    openNewTripModal(state.homeBase);
  });

  // Top Bar Quick Delete Active Trip (2-tap safe confirmation)
  const topDeleteBtn = document.getElementById('btn-delete-active-trip');
  if (topDeleteBtn) {
    const defaultDeleteHtml = topDeleteBtn.innerHTML;
    topDeleteBtn.addEventListener('click', () => {
      const active = getActiveTrip();
      if (!active) return;
      if (topDeleteBtn.dataset.confirmArmed === '1') {
        topDeleteBtn.dataset.confirmArmed = '0';
        topDeleteBtn.classList.remove('is-armed');
        topDeleteBtn.innerHTML = defaultDeleteHtml;
        deleteTripById(active.id);
        return;
      }
      topDeleteBtn.dataset.confirmArmed = '1';
      topDeleteBtn.classList.add('is-armed');
      topDeleteBtn.textContent = 'Delete?';
      setTimeout(() => {
        if (topDeleteBtn.dataset.confirmArmed === '1') {
          topDeleteBtn.dataset.confirmArmed = '0';
          topDeleteBtn.classList.remove('is-armed');
          topDeleteBtn.innerHTML = defaultDeleteHtml;
        }
      }, 4000);
    });
  }

  document.getElementById('new-trip-type-group')?.addEventListener('click', (e) => {
    const btn = e.target?.closest?.('[data-new-trip-type]');
    if (!btn) return;
    setNewTripModalType(btn.dataset.newTripType);
  });

  document.getElementById('new-trip-return-date')?.addEventListener('change', () => {
    syncExtraLegsFromLeg1();
  });

  ['new-trip-origin', 'new-trip-dest', 'new-trip-arr-date'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', () => syncExtraLegsFromLeg1());
    document.getElementById(id)?.addEventListener('blur', () => syncExtraLegsFromLeg1());
  });

  document.getElementById('btn-new-trip-add-leg')?.addEventListener('click', () => {
    const extraWrap = document.getElementById('new-trip-extra-legs');
    if (!extraWrap) return;
    const existingCards = [...extraWrap.querySelectorAll('[data-extra-leg-card]')];
    const nextLegNum = existingCards.length + 2; // Leg 1 + existing extra cards + 1
    const lastCard = existingCards[existingCards.length - 1];
    const prevDest = String(
      lastCard?.querySelector('[data-extra-field="dest"]')?.value ||
      document.getElementById('new-trip-dest')?.value || ''
    ).trim().toUpperCase();
    const prevDate = normalizeDateISO(
      lastCard?.querySelector('[data-extra-field="arrDate"]')?.value ||
      lastCard?.querySelector('[data-extra-field="depDate"]')?.value ||
      document.getElementById('new-trip-arr-date')?.value ||
      document.getElementById('new-trip-start-date')?.value
    );
    const holder = document.createElement('div');
    const currentParty = Math.max(1, Math.min(8, parseInt(document.getElementById('new-trip-party')?.value, 10) || 1));
    holder.innerHTML = createExtraLegCardHtml({
      legNumber: nextLegNum,
      role: 'connecting',
      heading: `${nextLegNum + 1}. LEG ${nextLegNum} (CONNECTING FLIGHT)`,
      defaultDepDate: prevDate,
      defaultOrigin: prevDest,
      defaultDest: '',
      removable: true,
      partySize: currentParty
    });
    const newCard = holder.firstElementChild;
    if (newCard) extraWrap.appendChild(newCard);
  });

  // Dynamically re-render P1..PN standby position inputs when Party Size changes in New Trip modal
  ['input', 'change'].forEach((evtName) => {
    document.getElementById('new-trip-party')?.addEventListener(evtName, (e) => {
      syncNewTripModalPartyPositions(e.target.value);
    });
  });

  const extraLegsContainer = document.getElementById('new-trip-extra-legs');
  if (extraLegsContainer) {
    extraLegsContainer.addEventListener('click', (e) => {
      const card = e.target?.closest?.('[data-extra-leg-card]');
      if (!card) return;
      const actionBtn = e.target?.closest?.('[data-extra-action]');
      if (!actionBtn) return;
      if (actionBtn.dataset.extraAction === 'lookup') {
        runExtraLegLookup(card, { overwrite: true });
      } else if (actionBtn.dataset.extraAction === 'route-search') {
        runExtraLegRouteSearch(card);
      } else if (actionBtn.dataset.extraAction === 'remove-leg') {
        card.remove();
        // Re-label remaining connecting leg cards
        const remaining = [...extraLegsContainer.querySelectorAll('[data-extra-leg-card]')];
        remaining.forEach((c, idx) => {
          const legNum = idx + 2;
          const lbl = c.querySelector('.modal-section-label');
          if (lbl && c.dataset.extraRole === 'connecting') {
            lbl.textContent = `${legNum + 1}. LEG ${legNum} (CONNECTING FLIGHT)`;
          }
        });
      }
    });

    extraLegsContainer.addEventListener('change', (e) => {
      const card = e.target?.closest?.('[data-extra-leg-card]');
      if (!card) return;
      const field = e.target?.dataset?.extraField;
      if (!field) return;
      if (field === 'origin' || field === 'dest') {
        e.target.dataset.autoSynced = '0';
      }
      if (field === 'depDate') {
        const d = normalizeDateISO(e.target.value);
        const arrEl = card.querySelector('[data-extra-field="arrDate"]');
        if (d && arrEl && (!arrEl.value || arrEl.value < d)) arrEl.value = d;
        if (card.dataset.extraRole === 'return') {
          const retInput = document.getElementById('new-trip-return-date');
          if (retInput && d) retInput.value = d;
        }
        if (card.querySelector('[data-extra-field="flight"]')?.value.trim()) {
          runExtraLegLookup(card, { overwrite: false });
        }
      } else if (field === 'flight') {
        runExtraLegLookup(card, { overwrite: false });
      }
    });

    extraLegsContainer.addEventListener('focusout', (e) => {
      if (e.target?.dataset?.extraField === 'flight') {
        const card = e.target.closest?.('[data-extra-leg-card]');
        if (card) runExtraLegLookup(card, { overwrite: false });
      }
    });
  }

  document.getElementById('btn-new-trip-route-search')?.addEventListener('click', () => {
    runNewTripRouteSearch();
  });
  document.getElementById('btn-new-trip-lookup')?.addEventListener('click', () => {
    runNewTripModalLookup({ overwrite: true });
  });
  document.getElementById('new-trip-flight')?.addEventListener('change', () => {
    runNewTripModalLookup({ overwrite: false });
  });
  document.getElementById('new-trip-flight')?.addEventListener('blur', () => {
    runNewTripModalLookup({ overwrite: false });
  });
  document.getElementById('new-trip-start-date')?.addEventListener('change', (e) => {
    const depD = normalizeDateISO(e.target.value);
    const arrInput = document.getElementById('new-trip-arr-date');
    if (depD && arrInput && (!arrInput.value || arrInput.value < depD)) {
      arrInput.value = depD;
    }
    const retInput = document.getElementById('new-trip-return-date');
    if (depD && retInput && (!retInput.value || retInput.value < depD)) {
      retInput.value = addDaysISO(depD, 3);
    }
    syncExtraLegsFromLeg1();
    if (document.getElementById('new-trip-flight')?.value.trim()) {
      runNewTripModalLookup({ overwrite: false });
    }
  });

  function resolveSnapshotProvenance(el, currentSnap) {
    let scheduleSource = 'manual';
    let verifiedAt = null;
    if (el && (el.dataset.scheduleSource === 'aerodatabox' || el.dataset.scheduleSource === 'cached')) {
      try {
        const snap = el.dataset.verifiedSnapshot ? JSON.parse(el.dataset.verifiedSnapshot) : null;
        if (
          snap &&
          snap.flight === currentSnap.flight &&
          snap.origin === currentSnap.origin &&
          snap.dest === currentSnap.dest &&
          snap.depDate === currentSnap.depDate &&
          snap.arrDate === currentSnap.arrDate &&
          snap.dep === currentSnap.dep &&
          snap.arr === currentSnap.arr
        ) {
          scheduleSource = el.dataset.scheduleSource;
          verifiedAt = el.dataset.verifiedAt || new Date().toISOString();
        }
      } catch {
        scheduleSource = 'manual';
        verifiedAt = null;
      }
    }
    return { scheduleSource, verifiedAt };
  }

  document.getElementById('new-trip-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const tripType = normalizeTripType(document.getElementById('new-trip-type')?.value);
    const depDate = normalizeDateISO(document.getElementById('new-trip-start-date')?.value);
    const returnDate = tripType === 'roundtrip'
      ? normalizeDateISO(document.getElementById('new-trip-return-date')?.value)
      : '';
    const arrDate = normalizeDateISO(document.getElementById('new-trip-arr-date')?.value) || depDate;
    const rawFlight = String(document.getElementById('new-trip-flight')?.value || '').trim().toUpperCase();
    const rawOrigin = String(document.getElementById('new-trip-origin')?.value || '').trim().toUpperCase();
    const rawDest = String(document.getElementById('new-trip-dest')?.value || '').trim().toUpperCase();
    const rawDep = String(document.getElementById('new-trip-dep')?.value || '').trim();
    const rawArr = String(document.getElementById('new-trip-arr')?.value || '').trim();
    const rawAircraft = String(document.getElementById('new-trip-aircraft')?.value || '').trim().toUpperCase();
    const planSlot = document.getElementById('new-trip-slot')?.value || 'A';
    const priorityCode = document.getElementById('new-trip-priority')?.value || 'EMP_METAL_HIGH';
    const homeBase = document.getElementById('new-trip-base')?.value || state.homeBase;

    const initialLegs = [];
    let sharedBranchLabel = `Plan ${planSlot}: Primary Metal`;

    if (rawFlight || (rawOrigin && rawDest)) {
      const norm = normalizeFlightCode(rawFlight);
      const flight = norm.display || rawFlight || 'TBD';
      const carrier = String(document.getElementById('new-trip-carrier')?.value || '').trim().toUpperCase() ||
        norm.carrier ||
        flight.split(/\s+/)[0].replace(/[^A-Z0-9]/g, '').slice(0, 3) || 'AS';
      const origin = rawOrigin || (homeBase === 'PAE' ? 'PAE' : 'SEA');
      const dest = rawDest;

      const { scheduleSource, verifiedAt } = resolveSnapshotProvenance(form, {
        flight: rawFlight,
        origin,
        dest,
        depDate,
        arrDate,
        dep: rawDep,
        arr: rawArr
      });

      const isIntl = ['HND', 'NRT', 'YVR'].includes(origin) || ['HND', 'NRT', 'YVR'].includes(dest);
      sharedBranchLabel = origin && dest
        ? (tripType === 'roundtrip'
          ? `Plan ${planSlot}: ${origin} ⇄ ${dest}`
          : `Plan ${planSlot}: ${flight} (${origin} → ${dest})`)
        : `Plan ${planSlot}: Primary Metal`;

      initialLegs.push({
        id: makeId('leg'),
        planSlot,
        branch: sharedBranchLabel,
        seq: 1,
        legRole: 'outbound',
        carrier,
        flight,
        origin,
        dest,
        depDate,
        arrDate,
        dep: rawDep || '09:00',
        arr: rawArr || '13:00',
        aircraft: rawAircraft,
        priorityCode,
        passType: getPriorityMeta(priorityCode).label,
        openJ: normalizeNullableCount(document.getElementById('new-trip-open-j')?.value),
        openW: normalizeNullableCount(document.getElementById('new-trip-open-w')?.value),
        openY: normalizeNullableCount(document.getElementById('new-trip-open-y')?.value),
        standby: normalizeNullableCount(document.getElementById('new-trip-standby')?.value),
        ...(() => {
          const standbyPositions = readGroupStandbyPositions(document.getElementById('new-trip-standby-pos-wrap'));
          return {
            standbyPositions,
            standbyPosition: syncLegacyStandbyPosition(standbyPositions)
          };
        })(),
        connectMin: null,
        terminalNote: '',
        isLastFlightOut: false,
        isInternational: isIntl,
        status: 'SCHEDULED',
        scheduleSource,
        verifiedAt,
        notes: ''
      });
    }

    // Collect extra connecting / return flight leg cards
    if (tripType !== 'direct') {
      const extraCards = [...(document.getElementById('new-trip-extra-legs')?.querySelectorAll('[data-extra-leg-card]') || [])];
      extraCards.forEach((card) => {
        const gf = (name) => String(card.querySelector(`[data-extra-field="${name}"]`)?.value || '').trim();
        const eRawFlight = gf('flight').toUpperCase();
        const eOrigin = gf('origin').toUpperCase();
        const eDest = gf('dest').toUpperCase();
        if (!eRawFlight && !(eOrigin && eDest)) return;

        const eNorm = normalizeFlightCode(eRawFlight);
        const eFlight = eNorm.display || eRawFlight || 'TBD';
        const eCarrier = gf('carrier').toUpperCase() || eNorm.carrier || eFlight.split(/\s+/)[0].replace(/[^A-Z0-9]/g, '').slice(0, 3) || 'AS';
        const eDepDate = normalizeDateISO(gf('depDate')) || (tripType === 'roundtrip' ? returnDate : depDate);
        const eArrDate = normalizeDateISO(gf('arrDate')) || eDepDate;
        const eDep = gf('dep');
        const eArr = gf('arr');
        const eAircraft = gf('aircraft').toUpperCase();
        const eRole = card.dataset.extraRole === 'return' ? 'return' : 'connecting';

        const { scheduleSource, verifiedAt } = resolveSnapshotProvenance(card, {
          flight: eRawFlight,
          origin: eOrigin,
          dest: eDest,
          depDate: eDepDate,
          arrDate: eArrDate,
          dep: eDep,
          arr: eArr
        });

        const isIntl = ['HND', 'NRT', 'YVR'].includes(eOrigin) || ['HND', 'NRT', 'YVR'].includes(eDest);
        initialLegs.push({
          id: makeId('leg'),
          planSlot,
          branch: sharedBranchLabel,
          seq: initialLegs.length + 1,
          legRole: eRole,
          carrier: eCarrier,
          flight: eFlight,
          origin: eOrigin,
          dest: eDest,
          depDate: eDepDate,
          arrDate: eArrDate,
          dep: eDep || '14:00',
          arr: eArr || '18:00',
          aircraft: eAircraft,
          priorityCode,
          passType: getPriorityMeta(priorityCode).label,
          openJ: null,
          openW: null,
          openY: normalizeNullableCount(gf('openY')),
          standby: normalizeNullableCount(gf('standby')),
          ...(() => {
            const standbyPositions = readGroupStandbyPositions(card.querySelector('[data-extra-pos-wrap]'));
            return {
              standbyPositions,
              standbyPosition: syncLegacyStandbyPosition(standbyPositions)
            };
          })(),
          connectMin: null,
          terminalNote: '',
          isLastFlightOut: false,
          isInternational: isIntl,
          status: 'SCHEDULED',
          scheduleSource,
          verifiedAt,
          notes: ''
        });
      });

      // Update multi-leg shared branch label to full chain (e.g. Plan A: SEA → SFO → HND)
      if (tripType === 'multileg' && initialLegs.length >= 2) {
        const nodes = [];
        initialLegs.forEach((l, i) => {
          if (i === 0 && l.origin) nodes.push(l.origin);
          if (l.dest) nodes.push(l.dest);
        });
        if (nodes.length >= 2) {
          const chainBranch = `Plan ${planSlot}: ${nodes.join(' → ')}`;
          initialLegs.forEach((l) => { l.branch = chainBranch; });
        }
      }
    }

    createAndOpenTrip({
      name: document.getElementById('new-trip-name').value,
      status: document.getElementById('new-trip-status').value,
      tripType,
      startDate: depDate,
      returnDate,
      partySize: document.getElementById('new-trip-party').value,
      homeBase,
      targetWindow: document.getElementById('new-trip-window').value,
      notes: document.getElementById('new-trip-notes').value,
      initialLegs
    });
    document.getElementById('modal-new-trip')?.close();
  });

  // Trip Portfolio Modal (delegated events handle + New Trip, Switch, Toggle, Cycle Type, Duplicate, Delete)
  const tripManagerHandlers = {
    getState: () => state,
    onOpenNewTripModal() {
      openNewTripModal(state.homeBase);
    },
    onCreateTrip(data) {
      return createAndOpenTrip(data);
    },
    onSelectTrip(id) {
      state.activeTripId = id;
      uiState.boardView = 'table';
      commitState({ markDirty: false });
    },
    onToggleTripStatus(id) {
      toggleTripStatus(id);
    },
    onCycleTripType(id) {
      cycleTripType(id);
    },
    onUpdateTripDate(id, newDate) {
      const target = state.trips.find((t) => t.id === id);
      if (!target) return;
      const norm = normalizeDateISO(newDate);
      target.startDate = norm;
      target.date = norm;
      target.updatedAt = new Date().toISOString();
      commitState();
      showToast(`Updated start date for "${target.name}" to ${norm || 'flexible'}.`, 'go');
    },
    onDuplicateTrip(id) {
      const orig = state.trips.find((t) => t.id === id);
      if (!orig) return;
      const clone = JSON.parse(JSON.stringify(orig));
      clone.id = makeId('trip');
      clone.name = `${orig.name} (Copy)`;
      clone.updatedAt = new Date().toISOString();
      clone.legs = clone.legs.map((l) => ({ ...l, id: makeId('leg') }));
      clone.checklist = (clone.checklist || []).map((c) => ({ ...c, id: makeId('chk') }));
      const normalizedClone = normalizeTrip(clone);
      state.trips.unshift(normalizedClone);
      state.activeTripId = normalizedClone.id;
      commitState();
      showToast(`Duplicated "${orig.name}"`, 'go');
    },
    onDeleteTrip(id) {
      deleteTripById(id);
    }
  };

  document.getElementById('btn-trip-manager')?.addEventListener('click', () => {
    openTripManagerModal(state, tripManagerHandlers);
  });

  // JSON Export / Import / Reset
  document.getElementById('btn-export-json')?.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(saveState(state), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nonrev-command-center-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported JSON snapshot.', 'go');
  });

  document.getElementById('input-import-json')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const validated = validateImportedPayload(JSON.parse(text));
      state = validated;
      hydrateDynamicAirportsFromState(state);
      commitState();
      openTripManagerModal(state, tripManagerHandlers);
      showToast(`Imported ${state.trips.length} trip(s).`, 'go');
    } catch (err) {
      showToast(`Import failed: ${err.message}`, 'nogo');
    } finally {
      e.target.value = '';
    }
  });

  document.getElementById('btn-purge-samples')?.addEventListener('click', async () => {
    const { removedCount, state: cleaned } = purgeLegacySampleTrips(state);
    state = cleaned;
    commitState();
    openTripManagerModal(state, tripManagerHandlers);
    if (removedCount > 0) {
      showToast(`Purged ${removedCount} legacy sample trip${removedCount === 1 ? '' : 's'}.`, 'go');
      if (isSyncConfigured(syncConfig)) {
        await handlePushSync({ silent: false });
      }
    } else {
      showToast('No legacy sample trips found — your trip list is clean.', 'go');
    }
  });

  // Board View Switcher
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      uiState.boardView = btn.dataset.view;
      document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('is-active', b === btn));
      renderAll();
    });
  });

  document.getElementById('btn-add-leg-top')?.addEventListener('click', () => openAddLeg());

  // Sync Controls
  document.getElementById('btn-sync-status')?.addEventListener('click', () => openSyncModal(syncConfig));
  document.getElementById('btn-sync-push')?.addEventListener('click', () => handlePushSync());
  document.getElementById('btn-sync-pull')?.addEventListener('click', () => handlePullSync());
  document.getElementById('btn-modal-push')?.addEventListener('click', () => {
    saveSyncFormInputs();
    handlePushSync();
  });
  document.getElementById('btn-modal-pull')?.addEventListener('click', () => {
    saveSyncFormInputs();
    handlePullSync();
  });
  document.getElementById('btn-gist-create')?.addEventListener('click', () => handleCreateGist());

  document.getElementById('btn-toggle-pat')?.addEventListener('click', () => {
    const patInput = document.getElementById('gist-pat');
    const toggleBtn = document.getElementById('btn-toggle-pat');
    const showing = patInput.type === 'text';
    patInput.type = showing ? 'password' : 'text';
    toggleBtn.textContent = showing ? 'Show' : 'Hide';
  });

  document.getElementById('btn-gist-clear')?.addEventListener('click', () => {
    syncConfig = {
      ...syncConfig,
      pat: '',
      gistId: '',
      autoSync: false,
      dirty: false
    };
    saveSyncConfig(syncConfig);
    document.getElementById('gist-pat').value = '';
    document.getElementById('gist-id').value = '';
    document.getElementById('gist-autosync').checked = false;
    syncRuntimeState = 'local';
    renderSyncBar();
    updateSyncModalDiagnostic(syncConfig);
    showToast('Cleared GitHub credentials from localStorage.', 'caution');
  });

  document.getElementById('sync-settings-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    saveSyncFormInputs();
    document.getElementById('modal-sync')?.close();
    showToast('Sync settings saved locally.', 'go');
  });

  // Keep Arr Date synced & trigger auto-lookup when Flight # + Dep Date are filled in Leg Editor
  document.getElementById('btn-leg-lookup')?.addEventListener('click', () => {
    runLegModalLookup({ overwrite: true });
  });
  document.getElementById('leg-flight')?.addEventListener('change', () => {
    runLegModalLookup({ overwrite: false });
  });
  document.getElementById('leg-flight')?.addEventListener('blur', () => {
    runLegModalLookup({ overwrite: false });
  });
  document.getElementById('leg-dep-date')?.addEventListener('change', (e) => {
    const depD = normalizeDateISO(e.target.value);
    const arrInput = document.getElementById('leg-arr-date');
    if (depD && arrInput && (!arrInput.value || arrInput.value < depD)) {
      arrInput.value = depD;
    }
    if (document.getElementById('leg-flight')?.value.trim()) {
      runLegModalLookup({ overwrite: false });
    }
  });

  // Leg Editor Modal Save / Delete
  document.getElementById('leg-editor-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const trip = getActiveTrip();
    if (!trip) return;

    const existingId = document.getElementById('leg-id').value;
    const connRaw = document.getElementById('leg-connect-min').value.trim();
    const priorityCode = document.getElementById('leg-priority-code').value;
    const planSlot = document.getElementById('leg-plan-slot').value || 'A';
    const depDate = normalizeDateISO(document.getElementById('leg-dep-date').value) || normalizeDateISO(trip.date);
    const arrDate = normalizeDateISO(document.getElementById('leg-arr-date').value) || depDate;

    const openY = normalizeNullableCount(document.getElementById('leg-open-y').value);
    const openJRaw = normalizeNullableCount(document.getElementById('leg-open-j').value);
    const openWRaw = normalizeNullableCount(document.getElementById('leg-open-w').value);

    const submittedFlight = document.getElementById('leg-flight').value.trim().toUpperCase();
    const submittedOrigin = document.getElementById('leg-origin').value.trim().toUpperCase();
    const submittedDest = document.getElementById('leg-dest').value.trim().toUpperCase();
    const submittedDep = document.getElementById('leg-dep').value;
    const submittedArr = document.getElementById('leg-arr').value;

    // Resolve provenance: preserve aerodatabox/cached only if schedule fields still match the verified snapshot
    const legForm = document.getElementById('leg-editor-form');
    let scheduleSource = 'manual';
    let verifiedAt = null;
    if (legForm && (legForm.dataset.scheduleSource === 'aerodatabox' || legForm.dataset.scheduleSource === 'cached')) {
      try {
        const snap = legForm.dataset.verifiedSnapshot ? JSON.parse(legForm.dataset.verifiedSnapshot) : null;
        if (
          snap &&
          snap.flight === submittedFlight &&
          snap.origin === submittedOrigin &&
          snap.dest === submittedDest &&
          snap.depDate === depDate &&
          snap.arrDate === arrDate &&
          snap.dep === submittedDep &&
          snap.arr === submittedArr
        ) {
          scheduleSource = legForm.dataset.scheduleSource;
          verifiedAt = legForm.dataset.verifiedAt || new Date().toISOString();
        }
      } catch {
        scheduleSource = 'manual';
        verifiedAt = null;
      }
    }

    const legObj = {
      id: existingId || makeId('leg'),
      planSlot,
      branch: document.getElementById('leg-branch').value.trim() || `Plan ${planSlot}`,
      seq: Number(document.getElementById('leg-seq').value) || 1,
      carrier: document.getElementById('leg-carrier').value.trim().toUpperCase() || 'AS',
      flight: submittedFlight,
      origin: submittedOrigin,
      dest: submittedDest,
      depDate,
      arrDate,
      dep: submittedDep,
      arr: submittedArr,
      aircraft: document.getElementById('leg-aircraft').value.trim().toUpperCase(),
      priorityCode,
      passType: getPriorityMeta(priorityCode).label,
      openJ: openJRaw,
      openW: openWRaw,
      openY,
      standby: normalizeNullableCount(document.getElementById('leg-standby').value),
      ...(() => {
        const standbyPositions = readGroupStandbyPositions(document.getElementById('leg-standby-pos-wrap'));
        return {
          standbyPositions,
          standbyPosition: syncLegacyStandbyPosition(standbyPositions)
        };
      })(),
      connectMin: connRaw === '' ? null : Math.max(0, Number(connRaw)),
      status: document.getElementById('leg-status').value,
      terminalNote: document.getElementById('leg-terminal-note').value.trim(),
      isLastFlightOut: document.getElementById('leg-last-flight').checked,
      isInternational: document.getElementById('leg-intl').checked,
      scheduleSource,
      verifiedAt,
      notes: document.getElementById('leg-notes').value.trim()
    };

    if (existingId) {
      const idx = trip.legs.findIndex((l) => l.id === existingId);
      if (idx !== -1) trip.legs[idx] = legObj;
    } else {
      trip.legs.push(legObj);
    }

    if (!state.learnedSchedules) state.learnedSchedules = {};
    recordLearnedSchedule(state.learnedSchedules, legObj);

    commitState();
    document.getElementById('modal-leg')?.close();
    showToast(`${existingId ? 'Updated' : 'Added'} ${legObj.flight} (Plan ${planSlot})`, 'go');
  });

  document.getElementById('btn-leg-delete')?.addEventListener('click', () => {
    const trip = getActiveTrip();
    const legId = document.getElementById('leg-id').value;
    if (!trip || !legId) return;
    trip.legs = trip.legs.filter((l) => l.id !== legId);
    commitState();
    document.getElementById('modal-leg')?.close();
    showToast('Flight leg deleted.', 'caution');
  });

  // Live WX + FAA Refresh
  document.getElementById('btn-refresh-wx')?.addEventListener('click', () => handleRefreshFeeds({ silent: false }));

  // Mobile navigation buttons
  document.querySelectorAll('.mobile-nav__btn').forEach((btn) => {
    btn.addEventListener('click', () => switchMobilePanel(btn.dataset.panel));
  });

  // PWA Install Prompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    document.getElementById('btn-install-pwa')?.classList.remove('hidden');
  });

  document.getElementById('btn-install-pwa')?.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    document.getElementById('btn-install-pwa')?.classList.add('hidden');
  });
}

function saveSyncFormInputs() {
  syncConfig = {
    ...syncConfig,
    pat: document.getElementById('gist-pat').value.trim(),
    gistId: document.getElementById('gist-id').value.trim(),
    filename: document.getElementById('gist-filename').value.trim() || 'nonrev-command-center.json',
    autoSync: document.getElementById('gist-autosync').checked
  };
  saveSyncConfig(syncConfig);
  syncRuntimeState = isSyncConfigured(syncConfig)
    ? (syncConfig.dirty ? 'dirty' : 'synced')
    : 'local';
  renderSyncBar();
  updateSyncModalDiagnostic(syncConfig);
}

// ===== SERVICE WORKER & BOOTSTRAP =====
function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch((err) => {
        console.warn('[PWA] Service Worker registration skipped:', err);
      });
    });
  }
}

function init() {
  startAviationClock();
  initGlobalDatePickers(document);
  wireEvents();
  renderAll();
  registerServiceWorker();

  if (syncConfig.autoSync && isSyncConfigured(syncConfig) && !syncConfig.dirty) {
    handlePullSync({ silent: true });
  }

  if (feedConfig.autoFetchOnLoad) {
    handleRefreshFeeds({ silent: true });
  }
}

init();
