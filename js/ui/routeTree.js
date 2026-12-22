/**
 * Central Panel: Interactive Multi-Leg Route Tree & Standby Decision Engine
 * - Plan A (Primary Metal) + up to 3 fallback branches (Plan B: Alt Gateway, Plan C: ZED Partner, Plan D: Next-Day / Co-Terminal)
 * - Visual multi-leg route connectors with FAA NAS Ground Stop/GDP/Delay node badges, layover duration,
 *   90m dom / 2.5h intl buffer warnings, and terminal/transfer notes
 * - Per-leg Departure & Arrival window "Hub Disruption Risk" badges (Low / Moderate / High)
 * - Fast inline Standby & ZED Load Calculator directly on each flight leg
 */

import {
  evaluateTripBranches,
  verdictClass,
  formatDuration,
  formatStandbyPositionsLabel,
  normalizeStandbyPositions,
  RATIO_SCORING_KEY
} from '../engine/scoring.js';
import { PLAN_SLOTS, PRIORITY_OPTIONS } from '../data/zedCarriers.js';
import { getCommercialFaaEvents } from '../services/faaNas.js';
import { evaluateWindowDisruption } from '../services/weather.js';
import { escapeHtml, buildZedCopyRef, renderZedPortalPills } from './builder.js';
import { getTripTypeMeta } from './modals.js';
import { normalizeDateISO } from './datePicker.js';

function renderLegRoleBadge(leg, idx, tripType) {
  if (tripType !== 'roundtrip' && leg?.legRole !== 'return' && leg?.legRole !== 'outbound') return '';
  const isRet = leg?.legRole === 'return' || (tripType === 'roundtrip' && (idx > 0 || Number(leg?.seq) > 1));
  if (isRet) {
    return '<span class="leg-role-pill leg-role-pill--return">RETURN</span>';
  }
  return '<span class="leg-role-pill leg-role-pill--outbound">OUTBOUND</span>';
}

function formatVerifiedTimestamp(iso) {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return String(iso);
  return dt.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

export function renderVerificationPill(leg, verifyingLegId = null) {
  if (verifyingLegId && verifyingLegId === leg.id) {
    return `<span class="verif-pill verif-pill--busy" title="Querying live AeroDataBox schedule...">⟳ VERIFYING...</span>`;
  }

  const src = leg.scheduleSource === 'aerodatabox'
    ? 'aerodatabox'
    : leg.scheduleSource === 'cached'
      ? 'cached'
      : 'manual';

  if (src === 'aerodatabox') {
    const ts = formatVerifiedTimestamp(leg.verifiedAt);
    const tip = ts
      ? `Verified via live AeroDataBox schedule on ${ts}`
      : 'Verified via live AeroDataBox schedule';
    return `<span class="verif-pill verif-pill--adb" title="${escapeHtml(tip)}">✓ AERODATABOX</span>`;
  }

  if (src === 'cached') {
    const ts = formatVerifiedTimestamp(leg.verifiedAt);
    const tip = ts
      ? `Matched from previously verified AeroDataBox schedule (${ts})`
      : 'Matched from previously verified AeroDataBox schedule';
    return `<span class="verif-pill verif-pill--cached" title="${escapeHtml(tip)}">✓ CACHED VERIFIED</span>`;
  }

  return `<button type="button" class="verif-pill verif-pill--manual" data-action="verify-leg" data-leg-id="${escapeHtml(leg.id)}" title="Manually entered — not verified via live schedule API. Click to verify via AeroDataBox now.">✎ MANUAL ENTRY</button>`;
}

export function renderTripVerificationBadge(trip) {
  const legs = Array.isArray(trip?.legs) ? trip.legs : [];
  if (legs.length === 0) return '';

  const total = legs.length;
  const verified = legs.filter((l) => l.scheduleSource === 'aerodatabox' || l.scheduleSource === 'cached').length;
  const unverified = total - verified;

  if (unverified === 0) {
    return `<span class="verif-summary-pill verif-summary-pill--verified" title="All ${total} flight(s) in this trip are verified against AeroDataBox schedule data">✓ ${verified}/${total} FLIGHTS SCHEDULE-VERIFIED</span>`;
  }

  return `<span class="verif-summary-pill verif-summary-pill--unverified" title="${unverified} of ${total} flight(s) manually entered — click any MANUAL ENTRY badge to verify via AeroDataBox">⚠ ${unverified}/${total} UNVERIFIED</span>`;
}

export function renderRatioKeyDrawer(isOpen = false) {
  if (!isOpen) return '';
  return `
    <section id="ratio-key-drawer" class="ratio-key-drawer" aria-label="Ratio and Load Scoring Key">
      <div class="ratio-key-drawer__head">
        <div class="ratio-key-drawer__formula-wrap">
          <span class="ratio-key-drawer__eyebrow">RATIO &amp; LOAD SCORING KEY</span>
          <code class="ratio-key-drawer__formula">${escapeHtml(RATIO_SCORING_KEY.formula)}</code>
        </div>
        <button type="button" class="btn btn--ghost btn--xs" data-action="toggle-ratio-key" aria-label="Close Ratio Key">
          ✕ Hide
        </button>
      </div>

      <div class="ratio-key-grid">
        ${RATIO_SCORING_KEY.tiers.map((t) => `
          <div class="ratio-tier ratio-tier--${t.tone}">
            <div class="ratio-tier__top">
              <span class="ratio-tier__range mono">${escapeHtml(t.range)}</span>
              <span class="ratio-tier__verdict">${escapeHtml(t.verdict)}</span>
            </div>
            <div class="ratio-tier__title">${escapeHtml(t.label)}</div>
            <p class="ratio-tier__desc">${escapeHtml(t.detail)}</p>
          </div>
        `).join('')}
      </div>

      <div class="ratio-key-drawer__footer">
        <span class="ratio-key-pos-badge">Pos (Gate Position)</span>
        <span>${escapeHtml(RATIO_SCORING_KEY.gatePositionNote)}</span>
      </div>
      ${RATIO_SCORING_KEY.modifiersNote ? `
        <div class="ratio-key-drawer__footer" style="margin-top:6px;">
          <span class="ratio-key-pos-badge">Ops Modifiers</span>
          <span>${escapeHtml(RATIO_SCORING_KEY.modifiersNote)}</span>
        </div>
      ` : ''}
    </section>
  `;
}

function formatLegDateChip(leg, tripDate) {
  const depD = normalizeDateISO(leg.depDate) || normalizeDateISO(tripDate);
  const arrD = normalizeDateISO(leg.arrDate) || depD;
  if (!depD) return '';
  if (arrD && arrD !== depD) {
    return `<span class="leg-date-chip" title="Departure to Arrival dates">${escapeHtml(depD)} → ${escapeHtml(arrD)}</span>`;
  }
  return `<span class="leg-date-chip" title="Departure date">${escapeHtml(depD)}</span>`;
}

function renderStandbyPosPill(leg, ev, partySize = 1) {
  const positions = Array.isArray(ev?.standbyPositions)
    ? ev.standbyPositions
    : normalizeStandbyPositions(leg?.standbyPositions, leg?.standbyPosition);
  if (!positions.length) return '';

  const party = Math.max(1, Number(partySize) || 1);
  if (positions.length > 1 || party > 1) {
    const posLabel = formatStandbyPositionsLabel(positions);
    const total = positions.length;
    if (ev?.totalOpen === null || ev?.totalOpen === undefined) {
      return `<span class="pos-pill pos-pill--neutral" title="Group standby positions (${escapeHtml(posLabel)}) — enter open seats to calculate clearing status">${escapeHtml(posLabel)}</span>`;
    }
    const maxPos = positions[positions.length - 1];
    const cleared = positions.filter((p) => p <= ev.totalOpen).length;
    let statusText;
    let cls;
    if (ev.totalOpen >= maxPos) {
      statusText = `All ${total} Clear`;
      cls = 'go';
    } else if (cleared > 0) {
      statusText = `${cleared}/${total} Clear`;
      cls = 'marginal';
    } else {
      statusText = `0/${total} Clear`;
      cls = 'nogo';
    }
    const title = `${posLabel} • ${statusText} (${ev.totalOpen} open J+W+Y seats)`;
    return `<span class="pos-pill pos-pill--${cls}" title="${escapeHtml(title)}">${escapeHtml(posLabel)} • ${escapeHtml(statusText)}</span>`;
  }

  const pos = positions[0];
  const totalStby = leg.standby !== null && leg.standby !== undefined ? Number(leg.standby) : 0;
  const posLabel = totalStby > 0 ? `Pos #${pos}/${totalStby}` : `Pos #${pos}`;
  const cushion = ev.cushion;
  if (cushion === null || cushion === undefined) {
    return `<span class="pos-pill pos-pill--neutral" title="Checked-in standby position #${pos} — enter open seats to calculate buffer">${escapeHtml(posLabel)}</span>`;
  }
  const bufferLabel = cushion < 0
    ? `${Math.abs(cushion)} short`
    : cushion === 0
      ? '0 buffer'
      : `+${cushion} buffer`;
  const cls = cushion < 0 ? 'nogo' : cushion <= 1 ? 'marginal' : 'go';
  const title = `Checked-in standby position #${pos} (${ev.totalOpen} open vs ${ev.seatsNeeded} seats needed for party)`;
  return `<span class="pos-pill pos-pill--${cls}" title="${escapeHtml(title)}">${escapeHtml(posLabel)} • ${escapeHtml(bufferLabel)}</span>`;
}

function ratioColorClass(ev) {
  if (!ev || ev.ratio === null || ev.ratio === undefined) return 'neutral';
  const positions = Array.isArray(ev.standbyPositions)
    ? ev.standbyPositions
    : (ev.standbyPosition !== null && ev.standbyPosition !== undefined ? [ev.standbyPosition] : []);
  const allGroupClears = !ev.gatePosTentative &&
    positions.length > 0 &&
    ev.totalOpen !== null &&
    ev.totalOpen !== undefined &&
    ev.totalOpen >= Math.max(...positions);
  if (ev.ratio >= 1.5 || allGroupClears) return 'go';
  if (ev.ratio >= 1.0) return 'caution';
  return 'nogo';
}

function formatVerdictBadgeText(verdict, score) {
  if (verdict === 'DEPARTED') {
    return 'DEPARTED ✓';
  }
  if (verdict === 'AWAITING' || score === null || score === undefined) {
    return 'AWAITING LOADS';
  }
  return `${verdict} ${score}%`;
}

function formatScoreTooltip(ev) {
  if (!ev || ev.awaitingLoads || !Array.isArray(ev.breakdown) || ev.breakdown.length === 0) {
    return 'Enter Main Y and Standbys to calculate confidence score';
  }
  const lines = ev.breakdown.map((f) => {
    const num = f.isBase ? `Base ${f.delta}` : (f.delta >= 0 ? `+${f.delta}` : `${f.delta}`);
    return `${num}: ${f.label}`;
  });
  if (ev.overrideNote) lines.push(`Note: ${ev.overrideNote}`);
  lines.push('Click for full score breakdown');
  return lines.join('\n');
}

export function renderLegScoreBreakdownCard(
  leg,
  ev,
  { branchFormula = null, isHeroContext = false, closeAction = 'toggle-score-breakdown' } = {}
) {
  if (!ev || ev.awaitingLoads || ev.score === null || ev.score === undefined) return '';
  const hasMultiLegBranch = Boolean(branchFormula && branchFormula.legCount > 1);
  const displayScore = isHeroContext && hasMultiLegBranch ? branchFormula.branchScore : ev.score;
  const displayVerdict = isHeroContext && hasMultiLegBranch ? branchFormula.branchVerdict : ev.verdict;
  const vCls = verdictClass(displayVerdict);
  const legCls = verdictClass(ev.verdict);
  const factors = Array.isArray(ev.breakdown) ? ev.breakdown : [];
  const hasWxOrFaaPenalty = factors.some((f) => (f.category === 'weather' || f.category === 'faa') && f.delta < 0);

  const headerEyebrow = isHeroContext && hasMultiLegBranch
    ? `PLAN ${escapeHtml(branchFormula.branchSlot || 'A')} CONFIDENCE BREAKDOWN • BOTTLENECK: ${escapeHtml(leg.flight)} (${ev.score}%)`
    : `CONFIDENCE SCORE BREAKDOWN • ${escapeHtml(leg.flight)} (${escapeHtml(leg.origin)} → ${escapeHtml(leg.dest)})`;

  const branchRollupHtml = hasMultiLegBranch ? `
    <div class="score-rollup">
      <div class="score-rollup__title mono">PLAN ${escapeHtml(branchFormula.branchSlot || 'A')} BRANCH ROLL-UP</div>
      ${(branchFormula.legs || []).map((l) => `
        <div class="score-ledger__row score-ledger__row--sub">
          <span class="score-delta mono score-delta--${verdictClass(l.verdict)}">${l.score}%</span>
          <div class="score-ledger__body">
            <div class="score-ledger__label">Leg ${l.legNum}${l.isBottleneck ? ' Bottleneck' : ''} — ${escapeHtml(l.flight)} (${escapeHtml(l.origin)} → ${escapeHtml(l.dest)})</div>
            <div class="score-ledger__detail">${l.isBottleneck ? 'Lowest-scoring leg carries 82% weight in branch roll-up' : 'Contributes to 18% branch leg average'}</div>
          </div>
        </div>
      `).join('')}
      <div class="score-ledger__row score-ledger__row--sub">
        <span class="score-delta mono score-delta--neutral">${branchFormula.weightedScore}%</span>
        <div class="score-ledger__body">
          <div class="score-ledger__label">Weighted Multi-Leg Score</div>
          <div class="score-ledger__detail">82% × bottleneck (${branchFormula.minScore}%) + 18% × leg avg (${branchFormula.avgScore}%)</div>
        </div>
      </div>
      ${branchFormula.chainPenalty ? `
        <div class="score-ledger__row score-ledger__row--sub">
          <span class="score-delta mono score-delta--caution">-${branchFormula.chainPenalty}</span>
          <div class="score-ledger__body">
            <div class="score-ledger__label">Multi-Leg Connection Chain Adjustment</div>
            <div class="score-ledger__detail">-4 pts per connecting segment (compounding misconnect risk)</div>
          </div>
        </div>
      ` : ''}
      <div class="score-ledger__row score-ledger__row--total">
        <span class="score-delta mono score-delta--total score-delta--${verdictClass(branchFormula.branchVerdict)}">= ${branchFormula.branchScore}%</span>
        <div class="score-ledger__body">
          <div class="score-ledger__label">Final Branch Confidence (${escapeHtml(branchFormula.branchVerdict)})</div>
          <div class="score-ledger__detail">Matches top Hero Card (${branchFormula.branchScore}% CONF) • GO ≥ 72% • MARGINAL 45–71% • NO-GO &lt; 45%</div>
        </div>
      </div>
    </div>
  ` : '';

  return `
    <div class="score-breakdown-card score-breakdown-card--${vCls}" role="region" aria-label="Confidence score breakdown for ${escapeHtml(leg.flight)}">
      <div class="score-breakdown__head">
        <div class="score-breakdown__title-wrap">
          <span class="score-breakdown__eyebrow">${headerEyebrow}</span>
          <span class="badge badge--${vCls}">${escapeHtml(displayVerdict)} ${displayScore}%</span>
        </div>
        <button type="button" class="btn btn--ghost btn--xs" data-action="${escapeHtml(closeAction)}" data-leg-id="${escapeHtml(leg.id)}" aria-label="Close breakdown">
          ✕ Hide
        </button>
      </div>

      <div class="score-meter" aria-label="Confidence gauge ${displayScore} percent">
        <div class="score-meter__track">
          <div class="score-meter__fill score-meter__fill--${vCls}" style="width:${Math.max(2, Math.min(100, displayScore))}%;"></div>
          <span class="score-meter__tick" style="left:45%;" title="45% NO-GO cutoff"><span>45%</span></span>
          <span class="score-meter__tick" style="left:72%;" title="72% GO threshold"><span>72%</span></span>
        </div>
        <div class="score-meter__zones mono">
          <span style="color:var(--nogo-bright);">0–44% NO-GO</span>
          <span style="color:var(--caution-bright);">45–71% MARGINAL</span>
          <span style="color:var(--go-bright);">72–100% GO</span>
        </div>
      </div>

      <div class="score-ledger">
        ${factors.map((f) => {
          const deltaTxt = f.isBase
            ? `BASE ${f.delta}`
            : (f.delta === 0 ? '0 pts' : f.delta > 0 ? `+${f.delta}` : `${f.delta}`);
          const deltaCls = f.isBase
            ? `score-delta--base score-delta--${f.tone}`
            : (f.delta === 0
              ? 'score-delta--neutral'
              : f.delta > 0
                ? 'score-delta--go'
                : (f.delta <= -12 || (f.tone === 'nogo' && f.delta <= -9))
                  ? 'score-delta--nogo'
                  : 'score-delta--caution');
          return `
            <div class="score-ledger__row">
              <span class="score-delta mono ${deltaCls}">${escapeHtml(deltaTxt)}</span>
              <div class="score-ledger__body">
                <div class="score-ledger__label-row">
                  <span class="score-ledger__label">${escapeHtml(f.label)}</span>
                  ${f.windowTag ? `<span class="score-window-tag mono" title="Evaluated for scheduled ${escapeHtml(f.windowTag)} window">◷ ${escapeHtml(f.windowTag)}</span>` : ''}
                </div>
                ${f.detail ? `<div class="score-ledger__detail">${escapeHtml(f.detail)}</div>` : ''}
              </div>
            </div>
          `;
        }).join('')}
        <div class="score-ledger__row ${hasMultiLegBranch ? 'score-ledger__row--leg-subtotal' : 'score-ledger__row--total'}">
          <span class="score-delta mono score-delta--total score-delta--${legCls}">= ${ev.score}%</span>
          <div class="score-ledger__body">
            <div class="score-ledger__label">${hasMultiLegBranch ? `Leg Score — ${escapeHtml(leg.flight)} (${escapeHtml(ev.verdict)})` : `Final Leg Confidence (${escapeHtml(ev.verdict)})`}</div>
            <div class="score-ledger__detail">Clamped 0–100% • GO ≥ 72% • MARGINAL 45–71% • NO-GO &lt; 45%</div>
          </div>
        </div>
      </div>

      ${branchRollupHtml}

      ${ev.overrideNote ? `
        <div class="score-override-note">
          <strong>Guardrail Active:</strong> ${escapeHtml(ev.overrideNote)}
        </div>
      ` : ''}

      ${hasWxOrFaaPenalty ? `
        <div class="score-tip-note">
          <strong>Tip:</strong> Departure/arrival weather or FAA risk deducted points above — compare against current live conditions or adjust manual station overrides in <strong>Airport &amp; WX Risk</strong>.
        </div>
      ` : ''}
    </div>
  `;
}

export function renderHeroScoreBreakdown(evaluation) {
  const targetBranch = evaluation?.bestBranch || evaluation?.primaryBranch || null;
  const bn = targetBranch?.bottleneck || evaluation?.bottleneck || null;
  if (!bn || !bn.eval || bn.eval.awaitingLoads) return '';
  return `
    <div id="hero-score-breakdown" class="hero-score-breakdown">
      ${renderLegScoreBreakdownCard(bn.leg, bn.eval, {
        branchFormula: targetBranch?.branchFormula || null,
        isHeroContext: true,
        closeAction: 'toggle-hero-breakdown'
      })}
    </div>
  `;
}

function formatStatusLabel(status) {
  const map = {
    SCHEDULED: 'ON TIME',
    DELAYED: 'DELAYED',
    WEIGHT_RESTR: 'WT RESTR',
    LISTED: 'LISTED',
    CLEARED: 'CLEARED',
    CANCELED: 'CANCELED'
  };
  return map[status] || status || 'ON TIME';
}

function renderNodeFaaBadge(code, airportStates) {
  const st = airportStates?.[code];
  if (!st) return '';
  const commercialFaa = getCommercialFaaEvents(st.faa);
  if (commercialFaa.length > 0) {
    const cls = st.faa.severity === 'HIGH' ? 'node-alert--high' : 'node-alert--mod';
    return `<span class="node-alert ${cls}" title="${escapeHtml(commercialFaa[0].detail)}">${escapeHtml(st.faa.shortTag)}</span>`;
  }
  const hadOnlyGaFaa = Array.isArray(st.faa?.events) && st.faa.events.length > 0 && commercialFaa.length === 0;
  const effRisk = (hadOnlyGaFaa && !st.manualRiskOverride) ? (st.wx?.risk || 'LOW') : st.risk;
  if (effRisk === 'HIGH') {
    const tag = st.wx?.shortTag || 'WX HIGH';
    return `<span class="node-alert node-alert--high" title="${escapeHtml(st.wx?.plainSummary || 'High disruption risk')}">${escapeHtml(tag)}</span>`;
  }
  return '';
}

function renderVisualRouteStrip(branch, airportStates) {
  if (!branch.legs.length) return '';
  const parts = [];
  branch.legs.forEach(({ leg, eval: ev }, idx) => {
    if (idx === 0) {
      const o = (leg.origin || '').toUpperCase();
      parts.push(`<span class="route-node route-node--origin">${escapeHtml(o)}${renderNodeFaaBadge(o, airportStates)}</span>`);
    }
    const conn = ev.connCheck;
    if (idx > 0) {
      if (conn.status === 'RETURN') {
        parts.push(`<span class="route-stay" title="${escapeHtml(conn.stayLabel || 'Destination stay')}">${escapeHtml(conn.stayLabel || 'RETURN')}</span>`);
      } else {
        const layStr = conn.layoverMin !== null ? formatDuration(conn.layoverMin) : 'CONN';
        const warnCls = conn.status === 'CRITICAL'
          ? 'route-layover--critical'
          : conn.status === 'WARN'
            ? 'route-layover--warn'
            : '';
        parts.push(`<span class="route-layover ${warnCls}" title="${escapeHtml(conn.warning || 'Layover buffer')}">${escapeHtml(layStr)}</span>`);
      }
    }
    parts.push(`<span class="route-hop" aria-hidden="true">──▶</span>`);
    const d = (leg.dest || '').toUpperCase();
    parts.push(`<span class="route-node ${idx === branch.legs.length - 1 ? 'route-node--dest' : 'route-node--hub'}">${escapeHtml(d)}${renderNodeFaaBadge(d, airportStates)}</span>`);
  });
  return `<div class="route-strip" aria-label="Visual route chain with live FAA and weather alerts">${parts.join('')}</div>`;
}

function renderConnectionConnector(prevLeg, leg, ev, airportStates) {
  if (!prevLeg && Number(leg.seq) <= 1) return '';
  const conn = ev.connCheck;
  if (conn.status === 'RETURN') {
    return `
      <div class="stay-card" aria-label="Destination stay duration">
        <div class="stay-card__spine" aria-hidden="true"></div>
        <div class="stay-card__content">
          <span class="mono"><strong>Destination Stay:</strong> ${escapeHtml(conn.stayLabel || 'Return flight')}</span>
          <span class="quiet mono" style="font-size:10.5px;">ROUND-TRIP TURN</span>
        </div>
      </div>
    `;
  }
  const hub = (leg.origin || prevLeg?.dest || '').toUpperCase();
  const minLabel = conn.isIntl ? '2.5h Intl' : '90m Dom';
  const durStr = conn.layoverMin !== null ? formatDuration(conn.layoverMin) : 'Unset';
  const hubFaa = airportStates?.[hub]?.faa;
  const hubCommercialFaa = getCommercialFaaEvents(hubFaa);

  let stateCls = 'conn-card--ok';
  let statusHtml = `<span class="quiet mono">Buffer OK (${minLabel} min)</span>`;
  if (conn.status === 'CRITICAL') {
    stateCls = 'conn-card--critical';
    statusHtml = `<span class="threat-pill threat-pill--nogo">Critical &lt; ${minLabel}</span>`;
  } else if (conn.status === 'WARN') {
    stateCls = 'conn-card--warn';
    statusHtml = `<span class="threat-pill threat-pill--caution">Tight &lt; ${minLabel}</span>`;
  }

  return `
    <div class="conn-card ${stateCls}">
      <div class="conn-card__spine" aria-hidden="true"></div>
      <div class="conn-card__content">
        <div class="conn-card__top">
          <span class="mono"><strong>${escapeHtml(hub)} Layover:</strong> ${escapeHtml(durStr)}</span>
          ${statusHtml}
          ${hubCommercialFaa.length ? `<span class="threat-pill threat-pill--${hubFaa.severity === 'HIGH' ? 'nogo' : 'caution'}">FAA ${escapeHtml(hubFaa.shortTag)}</span>` : ''}
        </div>
        ${leg.terminalNote ? `
          <div class="conn-card__transfer">
            <strong>Transfer:</strong> ${escapeHtml(leg.terminalNote)}
          </div>
        ` : ''}
      </div>
    </div>
  `;
}

const PLAN_SHORT_ROLES = {
  A: 'Primary',
  B: '',
  C: '',
  D: ''
};

function renderUnifiedPlanBar(branches, boardFilter = 'ALL', bestGoBranchName = null) {
  const bySlot = new Map();
  for (const b of branches) {
    if (!bySlot.has(b.planSlot)) bySlot.set(b.planSlot, b);
  }

  return `
    <div class="plan-strip" role="navigation" aria-label="Route plans">
      <div class="plan-strip__tabs">
        ${PLAN_SLOTS.map((slot) => {
          const branch = bySlot.get(slot.code);
          if (!branch) {
            return `
              <button
                type="button"
                class="plan-tab plan-tab--ghost"
                data-action="add-plan-slot"
                data-slot="${escapeHtml(slot.code)}"
                title="Add Plan ${escapeHtml(slot.code)}"
              >
                <span class="plan-tab__plus" aria-hidden="true">+</span>
                <span>Plan ${escapeHtml(slot.code)}</span>
              </button>
            `;
          }

          const vCls = verdictClass(branch.verdict);
          const isBest = Boolean(bestGoBranchName && branch.name === bestGoBranchName);
          const isDeparted = Boolean(branch.allDeparted);
          const filterKey = `PLAN_${slot.code}`;
          const isSelected = boardFilter === filterKey || (slot.code === 'A' && boardFilter === 'PRIMARY');
          const shortRole = isDeparted ? 'Departed' : (PLAN_SHORT_ROLES[slot.code] || '');
          const scoreTxt = !isDeparted && branch.score !== null && branch.score !== undefined ? `${branch.score}%` : '';

          return `
            <div class="plan-tab plan-tab--active plan-tab--slot-${escapeHtml(slot.code)} plan-tab--${vCls} ${isDeparted ? 'plan-tab--departed' : ''} ${isSelected ? 'is-selected' : ''}">
              <button
                type="button"
                class="plan-tab__select"
                data-plan-tab="${escapeHtml(filterKey)}"
                aria-pressed="${String(isSelected)}"
                title="${isSelected ? `Showing Plan ${slot.code} only — click to show all plans` : (isDeparted ? `Plan ${slot.code} departed — click to view` : `Focus Plan ${slot.code}${branch.path ? ` (${branch.path})` : ''}`)}"
              >
                <span class="plan-tab__dot plan-tab__dot--${vCls}" aria-hidden="true"></span>
                <span class="plan-tab__name">Plan ${escapeHtml(slot.code)}</span>
                ${shortRole ? `<span class="plan-tab__role">· ${escapeHtml(shortRole)}</span>` : ''}
                ${isBest && !isDeparted ? '<span class="plan-tab__star" title="Strongest GO route" aria-label="Best path">★</span>' : ''}
                ${scoreTxt ? `<span class="plan-tab__score mono">${escapeHtml(scoreTxt)}</span>` : ''}
              </button>
              <button
                type="button"
                class="plan-tab__close"
                data-action="delete-plan-slot"
                data-slot="${escapeHtml(slot.code)}"
                title="Delete Plan ${escapeHtml(slot.code)} (click twice to confirm)"
                aria-label="Delete Plan ${escapeHtml(slot.code)}"
              >&times;</button>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

export function buildHeroDisplayMeta(activeTrip, evaluation) {
  const focusBranch = evaluation?.bestBranch || evaluation?.strongestActiveBackup || evaluation?.primaryBranch || evaluation?.branches?.[0] || null;
  const primaryBranch = evaluation?.primaryBranch || evaluation?.branches?.[0] || null;
  const displayBranch = evaluation?.planADepartedWithActiveBackups
    ? (evaluation.bestBranch || evaluation.strongestActiveBackup || focusBranch)
    : (primaryBranch || focusBranch);

  const kickerText = evaluation?.planADepartedWithActiveBackups && displayBranch
    ? `PLAN A DEPARTED · BACKUP PLAN ${displayBranch.planSlot}`
    : (evaluation?.primaryBranch ? 'PLAN A · PRIMARY' : 'ACTIVE TRIP');

  let routeHeadline = activeTrip?.name || 'Untitled Non-Rev Trip';
  let flightLabel = '';
  let showCustomTitle = false;

  if (displayBranch && displayBranch.legs.length > 0) {
    const firstLeg = displayBranch.legs[0].leg;
    const lastLeg = displayBranch.legs[displayBranch.legs.length - 1].leg;
    const isRtTurn = activeTrip?.tripType === 'roundtrip' &&
      displayBranch.legs.length >= 2 &&
      firstLeg.origin &&
      lastLeg.dest &&
      firstLeg.origin.toUpperCase() === lastLeg.dest.toUpperCase();

    routeHeadline = isRtTurn
      ? `${firstLeg.origin.toUpperCase()} ⇄ ${(firstLeg.dest || '').toUpperCase()}`
      : (displayBranch.path || `${firstLeg.origin} → ${firstLeg.dest}`);

    const flights = displayBranch.legs.map((s) => s.leg.flight).filter(Boolean);
    flightLabel = flights.slice(0, 3).join(' · ');

    const cleanName = String(activeTrip?.name || '').trim();
    if (
      cleanName &&
      !cleanName.includes(routeHeadline) &&
      !(flights[0] && cleanName.includes(flights[0])) &&
      !cleanName.startsWith('My Non-Rev Trip') &&
      !cleanName.startsWith('Non-Rev Trip')
    ) {
      showCustomTitle = true;
    }
  }

  return { routeHeadline, flightLabel, showCustomTitle, kickerText };
}

export function buildHeroOperationalTakeaway(activeTrip, evaluation) {
  if (!evaluation?.branches?.length) {
    return 'No flights staged yet — run Auto-Build Routes or + Add Leg to build Plan A–D.';
  }

  const target = evaluation.planADepartedWithActiveBackups
    ? (evaluation.bestBranch || evaluation.strongestActiveBackup)
    : (evaluation.bestBranch || evaluation.primaryBranch || evaluation.branches[0]);
  const bn = target?.bottleneck || evaluation.bottleneck || null;

  if (evaluation.overallVerdict === 'DEPARTED') {
    return 'All staged flight legs have departed.';
  }

  if (!bn || !bn.eval || bn.eval.awaitingLoads || evaluation.overallVerdict === 'AWAITING') {
    if (evaluation.planADepartedWithActiveBackups) {
      const remCount = (evaluation.activeBranches || []).length;
      return `Plan A departed — enter open seats & standbys on ${remCount} remaining backup plan${remCount === 1 ? '' : 's'} to calculate boarding margin.`;
    }
    const planCount = (evaluation.activeBranches || evaluation.branches).length;
    return `Enter open seats & standbys below to calculate live boarding margin (${planCount} plan${planCount === 1 ? '' : 's'} staged).`;
  }

  const { leg, eval: ev } = bn;
  const party = Math.max(1, Number(activeTrip?.partySize) || 1);
  const isBackupBest = target.planSlot !== 'A' && evaluation.primaryBranch && evaluation.primaryBranch.verdict !== 'GO';
  const isMultiLeg = target.legs.length > 1;
  const prefix = isBackupBest
    ? `Best path via Plan ${target.planSlot} (${leg.flight}): `
    : (isMultiLeg ? `Bottleneck ${leg.flight}: ` : '');

  if (leg.status === 'CLEARED') {
    return `${prefix}Cleared at gate — seat assigned on ${leg.flight}.`;
  }
  if (leg.status === 'CANCELED') {
    return `${leg.flight} canceled — pivot immediately to backup plan.`;
  }

  const positions = Array.isArray(ev.standbyPositions) ? ev.standbyPositions : [];
  const bc = ev.bookingCurve;

  if (bc?.active && bc.severity === 'HIGH' && ev.totalOpen !== null) {
    const premTxt = bc.premiumSoldOut ? ' (J0 W0)' : '';
    const posTxt = ev.gatePosTentative && positions.length
      ? `${formatStandbyPositionsLabel(positions)} tentative until T-24h`
      : `${ev.standby ?? 0} listed (unformed until T-24h)`;
    return `${prefix}High sellout risk (${bc.tierLabel}): ${ev.totalOpen} open${premTxt} · ${posTxt}`;
  }

  if (party > 1 && positions.length > 1 && ev.groupStandby && !ev.gatePosTentative && ev.totalOpen !== null) {
    const posLbl = formatStandbyPositionsLabel(positions);
    if (ev.groupStandby.status === 'ALL_CLEAR') {
      const buf = ev.groupStandby.buffer;
      return `${prefix}Strong group margin: all ${positions.length} clear (${posLbl}) for ${ev.totalOpen} seats (+${buf} buffer)`;
    }
    if (ev.groupStandby.status === 'PARTIAL') {
      return `${prefix}Split-party risk (${posLbl}): ${ev.groupStandby.clearedCount} of ${positions.length} clear ${ev.totalOpen} seats`;
    }
    return `${prefix}Seat deficit (${posLbl}): 0 of ${positions.length} clear ${ev.totalOpen} seats`;
  }

  if (positions.length === 1 && !ev.gatePosTentative && ev.totalOpen !== null && ev.cushion !== null) {
    const pos = positions[0];
    const totalListed = Math.max(pos, Number(ev.standby) || 0);
    const buf = ev.cushion;
    const lead = buf >= 5
      ? 'Strong margin'
      : buf >= 1
        ? 'Tight margin'
        : buf === 0
          ? 'Exact cutoff'
          : 'Seat deficit';
    const bufTxt = buf > 0 ? `+${buf} buffer` : buf === 0 ? '0 buffer' : `${Math.abs(buf)} short`;
    return `${prefix}${lead}: #${pos} of ${totalListed} for ${ev.totalOpen} seats (${bufTxt})`;
  }

  if (ev.totalOpen !== null && ev.standby !== null && ev.netMargin !== null) {
    if (bc?.active && bc.hoursOut > 48) {
      const lead = bc.severity === 'MOD'
        ? `Booking-curve watch (${bc.tierLabel})`
        : `Early snapshot (${bc.tierLabel})`;
      const posNote = ev.gatePosTentative && positions.length
        ? ` · ${formatStandbyPositionsLabel(positions)} tentative until T-24h`
        : '';
      const partyTxt = party > 1 ? ` + party of ${party}` : '';
      return `${prefix}${lead}: ${ev.totalOpen} open for ${ev.standby} listed${partyTxt}${posNote}`;
    }
    const margin = ev.netMargin;
    const lead = margin >= 6
      ? 'Strong margin'
      : margin >= 1
        ? 'Moderate margin'
        : margin === 0
          ? 'Exact cutoff'
          : 'Over-listed';
    const bufTxt = margin > 0 ? `+${margin} buffer` : margin === 0 ? '0 buffer' : `${Math.abs(margin)} short`;
    const partyTxt = party > 1 ? ` + party of ${party}` : '';
    const ratioTxt = ev.ratio !== null ? ` · ${ev.ratio.toFixed(2)}x` : '';
    const posNote = ev.gatePosTentative && positions.length
      ? ` · ${formatStandbyPositionsLabel(positions)} tentative`
      : '';
    return `${prefix}${lead}: ${ev.totalOpen} seats for ${ev.standby} listed${partyTxt} (${bufTxt}${ratioTxt})${posNote}`;
  }

  return evaluation.summary || 'Standby loads evaluated.';
}

export function evaluateHeroTopThreat(activeTrip, evaluation, airportStates = {}) {
  const focusBranch = evaluation?.planADepartedWithActiveBackups
    ? (evaluation.bestBranch || evaluation.strongestActiveBackup || null)
    : (evaluation?.primaryBranch || evaluation?.bestBranch || evaluation?.branches?.[0] || null);
  if (!focusBranch || !focusBranch.legs.length) {
    return {
      tone: 'clear',
      headline: 'No active threats',
      detail: 'Add flight legs to monitor WX & bottlenecks'
    };
  }

  const severe = [];
  const cautions = [];

  for (const { leg, eval: ev } of focusBranch.legs) {
    if (leg.status === 'DEPARTED') continue;
    const orig = (leg.origin || '').toUpperCase();
    const dest = (leg.dest || '').toUpperCase();
    const depWin = evaluateWindowDisruption(orig, leg.dep, airportStates?.[orig], { depDate: leg.depDate });
    const arrWin = evaluateWindowDisruption(dest, leg.arr, airportStates?.[dest], { depDate: leg.arrDate || leg.depDate });

    if (leg.status === 'CANCELED') {
      severe.push({ headline: `${leg.flight} canceled`, detail: `${orig}→${dest} scrubbed — use backup plan` });
    }
    if (ev.activeGroundStop) {
      severe.push({ headline: `FAA Ground Stop / Closure`, detail: `${orig}→${dest} (${leg.flight}) impacted` });
    }
    if (depWin.horizon !== 'strategic' && depWin.risk === 'HIGH') {
      severe.push({ headline: `${orig} ${depWin.shortTag || 'HIGH WX'}`, detail: depWin.summary || `${leg.flight} departure window` });
    }
    if (arrWin.horizon !== 'strategic' && arrWin.risk === 'HIGH') {
      severe.push({ headline: `${dest} ${arrWin.shortTag || 'HIGH WX'}`, detail: arrWin.summary || `${leg.flight} arrival window` });
    }
    if (ev.connCheck?.status === 'CRITICAL') {
      severe.push({ headline: `Critical layover at ${orig}`, detail: ev.connCheck.warning || `${leg.flight} misconnect risk` });
    } else if (ev.connCheck?.status === 'WARN') {
      cautions.push({ headline: `Tight layover at ${orig}`, detail: ev.connCheck.warning || `${leg.flight} connection watch` });
    }

    if (depWin.horizon !== 'strategic' && depWin.risk === 'MOD') {
      cautions.push({ headline: `${orig} ${depWin.shortTag || 'WX Watch'}`, detail: `${leg.flight} departure weather watch` });
    }
    if (arrWin.horizon !== 'strategic' && arrWin.risk === 'MOD') {
      cautions.push({ headline: `${dest} ${arrWin.shortTag || 'WX Watch'}`, detail: `${leg.flight} arrival weather watch` });
    }
    if (leg.isLastFlightOut) {
      cautions.push({ headline: `Last Flight Out (${leg.flight})`, detail: `Overnight stranding risk at ${orig} if missed` });
    }

    for (const fl of ev.opsFlags || []) {
      if (fl.tone === 'nogo') {
        severe.push({ headline: `${fl.label} (${leg.flight})`, detail: fl.title || fl.label });
      } else if (fl.tone === 'caution' && (ev.score === null || ev.score < 85)) {
        cautions.push({ headline: `${fl.label} (${leg.flight})`, detail: fl.title || fl.label });
      }
    }
  }

  const bn = focusBranch.bottleneck || evaluation?.bottleneck || null;
  if (bn && bn.eval && !bn.eval.awaitingLoads) {
    if (bn.eval.verdict === 'NO-GO') {
      severe.unshift({
        headline: `Bottleneck: ${bn.leg.flight} (${bn.eval.score}%)`,
        detail: `${bn.leg.origin}→${bn.leg.dest}${bn.eval.ratio !== null ? ` · Ratio ${bn.eval.ratio.toFixed(2)}x` : ''}`
      });
    } else if (bn.eval.verdict === 'MARGINAL') {
      cautions.unshift({
        headline: `Bottleneck: ${bn.leg.flight} (${bn.eval.score}%)`,
        detail: `${bn.leg.origin}→${bn.leg.dest}${bn.eval.ratio !== null ? ` · Ratio ${bn.eval.ratio.toFixed(2)}x` : ''}`
      });
    }
  }

  if (severe.length > 0) {
    return { tone: 'nogo', headline: severe[0].headline, detail: severe[0].detail };
  }
  if (cautions.length > 0) {
    return { tone: 'caution', headline: cautions[0].headline, detail: cautions[0].detail };
  }

  const clearDetail = bn && focusBranch.legs.length > 1 && bn.eval?.score !== null
    ? `Pacing leg: ${bn.leg.flight} (${bn.eval.score}%)`
    : 'WX, schedule & connections nominal';

  return {
    tone: 'clear',
    headline: 'No active threats',
    detail: clearDetail
  };
}

function renderWindowRiskStrip(leg, airportStates) {
  const orig = (leg.origin || '').toUpperCase();
  const dest = (leg.dest || '').toUpperCase();
  const depWin = evaluateWindowDisruption(orig, leg.dep, airportStates?.[orig], { depDate: leg.depDate });
  const arrWin = evaluateWindowDisruption(dest, leg.arr, airportStates?.[dest], { depDate: leg.arrDate || leg.depDate });

  if (depWin.horizon === 'strategic') {
    return `
      <div class="window-risk-row" aria-label="Future date weather and FAA status deferred">
        <div class="window-risk-pill window-risk-pill--LOW" title="${escapeHtml(depWin.summary)}">
          <span class="mono">WX / FAA:</span>
          <span class="badge badge--neutral">Deferred (&gt;14d)</span>
        </div>
      </div>
    `;
  }

  const badgeCls = (r) => (r === 'HIGH' ? 'nogo' : r === 'MOD' ? 'caution' : 'go');

  return `
    <div class="window-risk-row" aria-label="Departure and arrival window hub disruption risk">
      <div class="window-risk-pill window-risk-pill--${depWin.risk}" title="${escapeHtml(depWin.summary)}">
        <span class="mono">DEP ${escapeHtml(orig)} ${escapeHtml(leg.dep || '')}:</span>
        <span class="badge badge--${badgeCls(depWin.risk)}">${depWin.horizon === 'extended' ? escapeHtml(depWin.shortTag) : `${depWin.label} • ${escapeHtml(depWin.shortTag)}`}</span>
      </div>
      <div class="window-risk-pill window-risk-pill--${arrWin.risk}" title="${escapeHtml(arrWin.summary)}">
        <span class="mono">ARR ${escapeHtml(dest)} ${escapeHtml(leg.arr || '')}:</span>
        <span class="badge badge--${badgeCls(arrWin.risk)}">${arrWin.horizon === 'extended' ? escapeHtml(arrWin.shortTag) : `${arrWin.label} • ${escapeHtml(arrWin.shortTag)}`}</span>
      </div>
    </div>
  `;
}

function renderFlightVerificationIcon(leg, verifyingLegId = null) {
  if (verifyingLegId && verifyingLegId === leg.id) {
    return `<span class="verif-check verif-check--busy" title="Querying live AeroDataBox schedule…">⟳</span>`;
  }
  const src = leg.scheduleSource === 'aerodatabox' || leg.scheduleSource === 'cached'
    ? leg.scheduleSource
    : 'manual';
  if (src !== 'manual') {
    const ts = formatVerifiedTimestamp(leg.verifiedAt);
    const tip = src === 'aerodatabox'
      ? `Verified via AeroDataBox${ts ? ` on ${ts}` : ''}`
      : `Matched from cached AeroDataBox schedule${ts ? ` (${ts})` : ''}`;
    return `<span class="verif-check verif-check--ok" title="${escapeHtml(tip)}" aria-label="Schedule verified">✓</span>`;
  }
  return `<button type="button" class="verif-check verif-check--manual" data-action="verify-leg" data-leg-id="${escapeHtml(leg.id)}" title="Manually entered — click to verify schedule via AeroDataBox">Verify ↻</button>`;
}

function formatReadableWxTag(shortTag = '') {
  const raw = String(shortTag || '').trim();
  if (!raw || raw.toUpperCase() === 'OK') return 'OK';
  const cleaned = raw.replace(/^FCST\s+/i, '');
  if (/^(IFR|LIFR|MVFR|GDP|GS|FAA|VFR)$/i.test(cleaned)) return cleaned.toUpperCase();
  if (/^(GUST|WIND|DLY)\b/i.test(cleaned)) {
    const [head, ...rest] = cleaned.split(/\s+/);
    const capHead = head.charAt(0).toUpperCase() + head.slice(1).toLowerCase();
    return [capHead, ...rest].join(' ');
  }
  if (/^DE-ICE$/i.test(cleaned)) return 'De-Ice';
  if (/^TS$/i.test(cleaned)) return 'T-Storms';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase();
}

export function renderQuietThreatCell(leg, ev, airportStates, { isReturnRow = false } = {}) {
  const orig = (leg.origin || '').toUpperCase();
  const dest = (leg.dest || '').toUpperCase();
  const depWin = evaluateWindowDisruption(orig, leg.dep, airportStates?.[orig], { depDate: leg.depDate });
  const arrWin = evaluateWindowDisruption(dest, leg.arr, airportStates?.[dest], { depDate: leg.arrDate || leg.depDate });

  const threats = [];
  if (leg.status === 'CANCELED') {
    threats.push({
      tone: 'canceled',
      label: 'CANCELED',
      title: 'Flight Canceled — pivot immediately to Plan B / Plan C backup'
    });
  } else if (leg.status === 'DEPARTED') {
    return `
      <div class="threat-cell">
        ${isReturnRow && ev.connCheck.stayLabel ? `<span class="threat-quiet mono">${escapeHtml(ev.connCheck.stayLabel)}</span>` : ''}
        <span class="departed-pill mono" title="Earlier leg has already departed">Departed ✓</span>
      </div>
    `;
  } else if (leg.status === 'DELAYED' && leg.revisedDepLocal) {
    threats.push({
      tone: 'caution',
      label: `Delayed → ${leg.revisedDepLocal}`,
      title: `Revised departure ${leg.revisedDepLocal} local`
    });
  }

  if (depWin.horizon !== 'strategic') {
    if (depWin.risk === 'HIGH' || depWin.risk === 'MOD') {
      threats.push({
        tone: depWin.risk === 'HIGH' ? 'nogo' : 'caution',
        label: `${orig} ${formatReadableWxTag(depWin.shortTag)}`,
        title: depWin.summary || `${orig} departure weather/FAA alert`
      });
    }
    if (arrWin.risk === 'HIGH' || arrWin.risk === 'MOD') {
      threats.push({
        tone: arrWin.risk === 'HIGH' ? 'nogo' : 'caution',
        label: `${dest} ${formatReadableWxTag(arrWin.shortTag)}`,
        title: arrWin.summary || `${dest} arrival weather/FAA alert`
      });
    }
  }

  if (leg.isLastFlightOut) {
    threats.push({
      tone: 'nogo',
      label: 'Last Out',
      title: 'Last Flight Out — overnight stranding risk if missed'
    });
  }

  if (!isReturnRow && (ev.connCheck.status === 'CRITICAL' || ev.connCheck.status === 'WARN')) {
    threats.push({
      tone: ev.connCheck.status === 'CRITICAL' ? 'nogo' : 'caution',
      label: ev.connCheck.status === 'CRITICAL' ? 'Critical Conn' : 'Tight Conn',
      title: ev.connCheck.warning || 'Tight connection buffer'
    });
  }

  for (const fl of ev.opsFlags || []) {
    if (fl.tone === 'nogo' || fl.tone === 'caution') {
      threats.push({
        tone: fl.tone,
        label: fl.label,
        title: fl.title || fl.label
      });
    }
  }

  const stayHtml = isReturnRow && ev.connCheck.stayLabel
    ? `<span class="threat-quiet mono" title="Destination stay before return leg">${escapeHtml(ev.connCheck.stayLabel)}</span>`
    : '';

  if (threats.length === 0) {
    const okLabel = depWin.horizon === 'strategic' ? 'OK · >14d' : 'OK';
    const okTip = depWin.summary || 'No active weather, FAA, or connection threats';
    return `
      <div class="threat-cell">
        ${stayHtml}
        <span class="threat-quiet" title="${escapeHtml(okTip)}">${escapeHtml(okLabel)}</span>
      </div>
    `;
  }

  return `
    <div class="threat-cell">
      ${stayHtml}
      ${threats.slice(0, 3).map((t) => `
        <span class="threat-pill threat-pill--${escapeHtml(t.tone)}" title="${escapeHtml(t.title)}">${escapeHtml(t.label)}</span>
      `).join('')}
    </div>
  `;
}

export function buildSeatSafetyModel(leg, ev, partySize = 1) {
  const party = Math.max(1, Number(partySize) || 1);
  const positions = Array.isArray(ev?.standbyPositions)
    ? ev.standbyPositions
    : normalizeStandbyPositions(leg?.standbyPositions, leg?.standbyPosition);

  const hasSeatInput = leg.openY !== null || leg.openJ !== null || leg.openW !== null;
  const hasStbyInput = leg.standby !== null || positions.length > 0;
  const hasAnyLoad = hasSeatInput || hasStbyInput;

  const jVal = leg.openJ ?? 0;
  const wVal = leg.openW ?? 0;
  const yVal = leg.openY;
  const totalOpen = ev?.totalOpen !== null && ev?.totalOpen !== undefined
    ? ev.totalOpen
    : (hasSeatInput ? jVal + wVal + (Number(yVal) || 0) : null);

  const openHeadline = totalOpen !== null ? `${totalOpen} open` : '— open';
  const cabinSub = hasSeatInput ? `J${jVal} W${wVal} Y${yVal ?? '—'}` : 'Enter J / W / Y';

  let stbyHeadline = '— stby';
  const tentMark = ev?.gatePosTentative ? '*' : '';
  if (party > 1 && positions.length > 1) {
    const pLbl = formatStandbyPositionsLabel(positions);
    stbyHeadline = leg.standby !== null ? `${pLbl}${tentMark} / ${leg.standby}` : `${pLbl}${tentMark}`;
  } else if (positions.length === 1) {
    const pos = positions[0];
    const listed = leg.standby !== null ? Math.max(pos, Number(leg.standby)) : null;
    stbyHeadline = listed !== null ? `#${pos}${tentMark} / ${listed} stby` : `Pos #${pos}${tentMark}`;
  } else if (leg.standby !== null) {
    stbyHeadline = `${leg.standby} stby`;
  }

  const ratioShort = ev?.ratio !== null && ev?.ratio !== undefined
    ? `${ev.ratio.toFixed(1)}x`
    : '';

  const effectiveBuffer = ev?.cushion !== null && ev?.cushion !== undefined
    ? ev.cushion
    : (ev?.netMargin !== null && ev?.netMargin !== undefined ? ev.netMargin : null);

  const demandUsed = ev?.seatsNeeded !== null && ev?.seatsNeeded !== undefined
    ? ev.seatsNeeded
    : (leg.standby !== null ? Number(leg.standby) + party : 0);

  let barTone = 'neutral';
  let fillPct = 0;
  let bufferText = 'Awaiting loads';

  if (leg.status === 'DEPARTED') {
    barTone = 'neutral';
    fillPct = 100;
    bufferText = 'Departed ✓';
  } else if (leg.status === 'CLEARED') {
    barTone = 'go';
    fillPct = 100;
    bufferText = 'Seat cleared';
  } else if (leg.status === 'CANCELED') {
    barTone = 'nogo';
    fillPct = 100;
    bufferText = 'Canceled';
  } else if (ev?.awaitingLoads) {
    barTone = 'neutral';
    fillPct = hasAnyLoad ? 24 : 0;
    bufferText = leg.openY === null ? 'Add Main Y' : 'Add Standbys';
  } else if (party > 1 && !ev?.gatePosTentative && ev?.groupStandby?.status === 'PARTIAL') {
    barTone = 'caution';
    fillPct = Math.max(20, Math.min(84, Math.round((ev.groupStandby.clearedCount / party) * 100)));
    bufferText = `${ev.groupStandby.clearedCount}/${party} clear`;
  } else if (effectiveBuffer !== null) {
    if (effectiveBuffer < 0) {
      barTone = 'nogo';
      fillPct = 100;
      bufferText = `${Math.abs(effectiveBuffer)} short`;
    } else if (effectiveBuffer === 0) {
      barTone = 'caution';
      fillPct = 12;
      bufferText = '0 buffer';
    } else {
      barTone = (effectiveBuffer <= 2 || ev?.verdict === 'MARGINAL')
        ? 'caution'
        : (ev?.verdict === 'NO-GO' ? 'nogo' : 'go');
      const safetyRatio = totalOpen > 0
        ? Math.round(((totalOpen - Math.max(0, demandUsed - 1)) / totalOpen) * 100)
        : 14;
      fillPct = Math.max(16, Math.min(100, safetyRatio));
      const isFarBookingWindow = Boolean(ev?.bookingCurve?.active && ev.bookingCurve.hoursOut > 48);
      bufferText = isFarBookingWindow
        ? `+${effectiveBuffer} now · ${ev.bookingCurve.tierLabel}`
        : `+${effectiveBuffer} buffer`;
    }
  }

  return {
    hasAnyLoad,
    openHeadline,
    cabinSub,
    stbyHeadline,
    bufferText,
    ratioShort,
    barTone,
    fillPct
  };
}

function renderStepperField({ legId, field, label, value, placeholder = '—', min = 0, max = 400, posIndex = null, primary = false }) {
  const posAttr = posIndex !== null ? `data-pos-index="${posIndex}"` : '';
  return `
    <div class="qe-field ${primary ? 'qe-field--primary' : ''}">
      <span class="qe-field__lbl mono">${escapeHtml(label)}</span>
      <div class="qe-stepper">
        <button
          type="button"
          class="qe-stepper__btn"
          data-action="step-leg"
          data-leg-id="${escapeHtml(legId)}"
          data-field="${escapeHtml(field)}"
          ${posAttr}
          data-delta="-1"
          tabindex="-1"
          aria-label="Decrease ${escapeHtml(label)}"
        >−</button>
        <input
          type="number"
          min="${min}"
          max="${max}"
          step="1"
          class="qe-stepper__input mono"
          placeholder="${escapeHtml(placeholder)}"
          value="${value ?? ''}"
          data-inline-leg="${escapeHtml(legId)}"
          data-inline-field="${escapeHtml(field)}"
          ${posAttr}
          aria-label="${escapeHtml(label)}"
        />
        <button
          type="button"
          class="qe-stepper__btn"
          data-action="step-leg"
          data-leg-id="${escapeHtml(legId)}"
          data-field="${escapeHtml(field)}"
          ${posAttr}
          data-delta="1"
          tabindex="-1"
          aria-label="Increase ${escapeHtml(label)}"
        >+</button>
      </div>
    </div>
  `;
}

function renderLoadQuickEditor(leg, ev, partySize = 1) {
  const party = Math.max(1, Number(partySize) || 1);
  const model = buildSeatSafetyModel(leg, ev, party);
  const vCls = verdictClass(ev.verdict);
  const legPositions = normalizeStandbyPositions(leg.standbyPositions, leg.standbyPosition);

  return `
    <div class="load-popover" data-load-editor-zone data-load-popover role="region" aria-label="Update gate loads for ${escapeHtml(leg.flight)}">
      <div class="load-popover__head">
        <div class="load-popover__title">
          <strong class="mono">${escapeHtml(leg.flight)}</strong>
          <span class="load-popover__live load-popover__live--${vCls} mono">
            ${ev.score !== null && ev.score !== undefined ? `${escapeHtml(ev.verdict)} ${ev.score}% · ${escapeHtml(model.bufferText)}` : escapeHtml(model.bufferText)}
          </span>
        </div>
        <button type="button" class="btn btn--xs btn--primary load-popover__done" data-action="close-load-editor">Done ✓</button>
      </div>

      <div class="load-popover__grid">
        ${renderStepperField({ legId: leg.id, field: 'openY', label: 'Main Y', value: leg.openY, max: 400, primary: true })}
        ${renderStepperField({ legId: leg.id, field: 'standby', label: 'Standbys', value: leg.standby, max: 200, primary: true })}
        ${party <= 1
          ? renderStepperField({ legId: leg.id, field: 'standbyPosition', label: 'My Pos', value: leg.standbyPosition, min: 1, max: 200 })
          : ''
        }
        ${renderStepperField({ legId: leg.id, field: 'openJ', label: 'First / J', value: leg.openJ, max: 100 })}
        ${renderStepperField({ legId: leg.id, field: 'openW', label: 'Prem W', value: leg.openW, max: 100 })}
      </div>

      ${ev?.gatePosTentative ? `
        <div class="load-popover__hint">
          Pre-check-in (${escapeHtml(ev.bookingCurve?.tierLabel || '&gt;24h')}): <strong>Pos</strong> is saved as tentative and locks in automatically at T-24h check-in.
        </div>
      ` : ''}

      ${party > 1 ? `
        <div class="load-popover__group">
          <span class="qe-field__lbl mono">Group Standby Positions (Party of ${party})</span>
          <div class="load-popover__group-grid">
            ${Array.from({ length: party }, (_, pIdx) => renderStepperField({
              legId: leg.id,
              field: 'standbyPositions',
              label: `P${pIdx + 1}`,
              value: legPositions[pIdx] ?? '',
              min: 1,
              max: 200,
              posIndex: pIdx
            })).join('')}
          </div>
        </div>
      ` : ''}
    </div>
  `;
}

export function renderSeatSafetyModule(leg, ev, partySize = 1, isEditing = false) {
  if (isEditing) {
    return renderLoadQuickEditor(leg, ev, partySize);
  }

  const model = buildSeatSafetyModel(leg, ev, partySize);

  if (!model.hasAnyLoad && leg.status !== 'CLEARED' && leg.status !== 'CANCELED' && leg.status !== 'DEPARTED') {
    return `
      <div class="seat-safety-wrap" data-load-editor-zone>
        <button
          type="button"
          class="seat-scan seat-scan--empty"
          data-action="open-load-editor"
          data-leg-id="${escapeHtml(leg.id)}"
          title="Click to update open seats and listed standbys"
        >
          <span class="seat-scan__empty-lbl">Update loads</span>
          <span class="seat-scan__pencil" aria-hidden="true">✎</span>
        </button>
      </div>
    `;
  }

  return `
    <div class="seat-safety-wrap" data-load-editor-zone>
      <button
        type="button"
        class="seat-scan seat-scan--${escapeHtml(model.barTone)}"
        data-action="open-load-editor"
        data-leg-id="${escapeHtml(leg.id)}"
        title="Click to update gate loads (${escapeHtml(model.cabinSub)})"
      >
        <div class="seat-scan__top mono">
          <span class="seat-scan__open">${escapeHtml(model.openHeadline)}</span>
          <span class="seat-scan__stby">${escapeHtml(model.stbyHeadline)}</span>
        </div>
        <div class="seat-bar" aria-hidden="true">
          <div class="seat-bar__fill seat-bar__fill--${escapeHtml(model.barTone)}" style="width:${model.fillPct}%;"></div>
        </div>
        <div class="seat-scan__sub mono">
          <span class="seat-scan__cabins">${escapeHtml(model.cabinSub)}</span>
          <span class="seat-scan__margin seat-scan__margin--${escapeHtml(model.barTone)}">
            ${escapeHtml(model.bufferText)}${model.ratioShort ? `<span class="seat-scan__ratio"> · ${escapeHtml(model.ratioShort)}</span>` : ''}
            <span class="seat-scan__pencil" aria-hidden="true">✎</span>
          </span>
        </div>
      </button>
    </div>
  `;
}

function renderTreeView(branches, trip, airportStates, activeBottleneckId, verifyingLegId = null, expandedScoreLegId = null, bestGoBranchName = null, zedCtx = {}, editingLoadsLegId = null) {
  if (!branches.length) {
    return `
      <div class="empty-state">
        <p><strong>No route branches match the current filter.</strong></p>
        <p class="muted">Switch filter to "All" or add Plan A / B / C / D branches above.</p>
      </div>
    `;
  }

  return `
    <div class="route-tree">
      ${branches.map((branch) => {
        const vCls = verdictClass(branch.verdict);
        const isPlanA = branch.planSlot === 'A';
        const isBestPath = Boolean(bestGoBranchName && branch.name === bestGoBranchName);
        return `
          <article class="tree-branch tree-branch--plan-${escapeHtml(branch.planSlot)} ${isPlanA ? 'tree-branch--primary' : ''} ${branch.allDeparted ? 'tree-branch--departed' : ''} ${isBestPath ? 'tree-branch--best-path' : ''}">
            <div class="tree-branch__header">
              <div class="tree-branch__left">
                <span class="plan-label-clean ${isPlanA ? 'plan-label-clean--hero' : `plan-label-clean--${escapeHtml(branch.planSlot)}`}">Plan ${escapeHtml(branch.planSlot)}${isPlanA ? ' · Primary' : ''}${isBestPath ? ' <span class="plan-best-star" title="Strongest GO route">★</span>' : ''}</span>
                <span class="verdict-chip verdict-chip--${vCls} mono">${escapeHtml(formatVerdictBadgeText(branch.verdict, branch.score))}</span>
                <span class="tree-branch__path mono">${escapeHtml(branch.path || branch.name)}</span>
              </div>
              <div class="tree-branch__right">
                ${!isPlanA ? `
                  <button type="button" class="btn btn--ghost btn--xs" data-action="promote-plan-a" data-branch="${escapeHtml(branch.name)}">
                    Make Plan A
                  </button>
                ` : ''}
                <button type="button" class="btn btn--subtle btn--xs" data-action="add-branch-leg" data-branch="${escapeHtml(branch.name)}" data-slot="${branch.planSlot}">
                  + Connect Leg
                </button>
                <button type="button" class="btn btn--ghost btn--xs" data-action="delete-plan-slot" data-slot="${branch.planSlot}" data-branch="${escapeHtml(branch.name)}" title="Delete Plan ${branch.planSlot} (click twice to confirm)">
                  Delete
                </button>
              </div>
            </div>

            ${renderVisualRouteStrip(branch, airportStates)}

            <div class="tree-legs">
              ${branch.legs.map(({ leg, eval: ev }, idx) => {
                const lCls = verdictClass(ev.verdict);
                const prevLeg = idx > 0 ? branch.legs[idx - 1].leg : null;
                const isBottleneck = leg.id === activeBottleneckId && branch.legs.length > 1;
                const orig = (leg.origin || '').toUpperCase();
                const dest = (leg.dest || '').toUpperCase();
                const depDate = normalizeDateISO(leg.depDate);
                const arrDate = normalizeDateISO(leg.arrDate);
                const overnightTag = depDate && arrDate && arrDate !== depDate ? '<span class="tbl-day-tag">+1</span>' : '';
                const isReturnLeg = ev.connCheck.status === 'RETURN';
                const isEditingLoads = editingLoadsLegId === leg.id;
                const isScoreOpen = expandedScoreLegId === leg.id && ev.score !== null && ev.score !== undefined;

                return `
                  ${renderConnectionConnector(prevLeg, leg, ev, airportStates)}
                  <div class="leg-card leg-card--clean leg-card--${lCls} ${leg.status === 'DEPARTED' ? 'leg-card--departed' : ''} ${isBottleneck ? 'leg-card--bottleneck' : ''}">
                    <div class="tree-leg-grid">
                      <!-- Col A: Verdict & Flight / Ticketing -->
                      <div class="tree-leg-flight">
                        <div class="tree-leg-flight__top">
                          <strong class="tbl-flight-num mono">${escapeHtml(leg.flight)}</strong>
                          ${renderFlightVerificationIcon(leg, verifyingLegId)}
                          ${leg.status === 'DEPARTED'
                            ? `<span class="departed-pill mono" title="Earlier leg already departed">Departed ✓</span>`
                            : leg.status === 'CANCELED'
                              ? `<span class="threat-pill threat-pill--canceled mono" title="Flight canceled — pivot to backup plan">CANCELED</span>`
                              : ev.score !== null && ev.score !== undefined
                                ? `<button type="button" class="verdict-chip verdict-chip--${lCls} score-pill-btn mono ${isScoreOpen ? 'is-open' : ''}" data-action="toggle-score-breakdown" data-leg-id="${escapeHtml(leg.id)}" title="${escapeHtml(formatScoreTooltip(ev))}" aria-expanded="${isScoreOpen}">${escapeHtml(ev.verdict)} ${ev.score}% <span class="score-pill-btn__i" aria-hidden="true">ⓘ</span></button>`
                                : `<span class="verdict-chip verdict-chip--neutral mono">Awaiting</span>`
                          }
                          ${isBottleneck ? '<span class="quiet mono" style="font-size:10.5px;">· Pacing leg</span>' : ''}
                        </div>
                        <div class="tree-leg-flight__sub">
                          ${leg.aircraft ? `<span class="flight-aircraft-plain">${escapeHtml(leg.aircraft)}</span>` : ''}
                          <span class="quiet" style="font-size:11.5px;">${escapeHtml(leg.passType || '')}</span>
                          ${renderZedPortalPills(leg.flight || leg.carrier, {
                            savedCarriers: zedCtx.savedCarriers,
                            portalUrls: zedCtx.portalUrls,
                            copyText: buildZedCopyRef(leg.flight, orig, dest, depDate || trip.date),
                            origin: orig,
                            planSlot: branch.planSlot,
                            ownMetalOnFallbackOnly: true,
                            compact: true
                          })}
                        </div>
                      </div>

                      <!-- Col B: Route, Times & WX/FAA Threats -->
                      <div class="tree-leg-route">
                        <div class="tbl-route-pair mono">${escapeHtml(orig)} <span class="tbl-route-arrow">→</span> ${escapeHtml(dest)}</div>
                        <div class="tbl-times mono">${escapeHtml(leg.dep)} – ${escapeHtml(leg.arr)}${overnightTag}</div>
                        <div style="margin-top:4px;">
                          ${renderQuietThreatCell(leg, ev, airportStates, { isReturnRow: isReturnLeg })}
                        </div>
                      </div>

                      <!-- Col C: Visual Seat Safety & Quick Edit -->
                      <div class="tree-leg-seats">
                        ${renderSeatSafetyModule(leg, ev, trip.partySize, isEditingLoads)}
                      </div>

                      <!-- Col D: Quiet Row Actions -->
                      <div class="tree-leg-actions">
                        <button
                          type="button"
                          class="btn btn--ghost btn--xs ${leg.isLastFlightOut ? 'is-lfo-on' : ''}"
                          data-action="toggle-lfo"
                          data-leg-id="${escapeHtml(leg.id)}"
                          title="Toggle Last Flight Out stranding risk"
                        >${leg.isLastFlightOut ? 'LFO On' : 'LFO'}</button>
                        <button type="button" class="btn btn--subtle btn--xs" data-action="edit-leg" data-leg-id="${escapeHtml(leg.id)}">
                          Edit
                        </button>
                      </div>
                    </div>

                    ${isScoreOpen ? renderLegScoreBreakdownCard(leg, ev, { branchFormula: branch.branchFormula }) : ''}

                    ${(idx === 0 && leg.terminalNote) || leg.notes ? `
                      <div class="leg-calc__footer">
                        ${idx === 0 && leg.terminalNote ? `<div class="leg-terminal-tag"><strong>Terminal:</strong> ${escapeHtml(leg.terminalNote)}</div>` : ''}
                        ${leg.notes ? `<div class="leg-note">${escapeHtml(leg.notes)}</div>` : ''}
                      </div>
                    ` : ''}
                  </div>
                `;
              }).join('')}
            </div>
          </article>
        `;
      }).join('')}
    </div>
  `;
}

function renderTableView(branches, trip, airportStates, verifyingLegId = null, expandedScoreLegId = null, bestGoBranchName = null, zedCtx = {}, editingLoadsLegId = null) {
  const rows = [];
  for (const branch of branches) {
    branch.legs.forEach((item, idx) => {
      rows.push({ branch, legIndexInBranch: idx, ...item });
    });
  }

  if (!rows.length) {
    return `
      <div class="empty-state">
        <p><strong>No flights in this trip yet.</strong></p>
        <p class="muted">Click <strong>Auto-Build Routes</strong> above or <strong>+ Add Leg</strong> to add verified live flights.</p>
      </div>
    `;
  }

  return `
    <div class="table-wrap table-wrap--strips">
      <table class="load-table load-table--strips load-table--scan">
        <thead>
          <tr>
            <th>Plan &amp; Verdict</th>
            <th>Flight &amp; Ticketing</th>
            <th>Route &amp; Times</th>
            <th>
              Seat Safety
              <button
                type="button"
                class="th-ratio-trigger"
                data-action="toggle-ratio-key"
                title="Open Ratio &amp; Load Scoring Reference Key"
              >
                <span class="th-info-dot" aria-hidden="true">?</span>
              </button>
            </th>
            <th>WX / FAA Threat</th>
            <th style="text-align:right;">Edit</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(({ branch, legIndexInBranch, leg, eval: ev }) => {
            const vCls = verdictClass(ev.verdict);
            const orig = (leg.origin || '').toUpperCase();
            const dest = (leg.dest || '').toUpperCase();
            const depDate = normalizeDateISO(leg.depDate);
            const arrDate = normalizeDateISO(leg.arrDate);
            const overnightTag = depDate && arrDate && arrDate !== depDate ? '<span class="tbl-day-tag">+1</span>' : '';
            const isReturnRow = ev.connCheck.status === 'RETURN' ||
              leg?.legRole === 'return' ||
              (trip?.tripType === 'roundtrip' && (legIndexInBranch > 0 || Number(leg?.seq) > 1));
            const isScoreExpanded = expandedScoreLegId === leg.id && ev.score !== null && ev.score !== undefined;
            const isBestPath = Boolean(bestGoBranchName && branch.name === bestGoBranchName);
            const isEditingLoads = editingLoadsLegId === leg.id;

            return `
              <tr class="flight-strip flight-strip--plan-${escapeHtml(branch.planSlot)} flight-strip--${vCls} ${leg.status === 'DEPARTED' ? 'flight-strip--departed' : ''} ${leg.status === 'CANCELED' ? 'flight-strip--canceled' : ''} ${isBestPath ? 'flight-strip--best-path' : ''} ${isEditingLoads ? 'is-editing-loads' : ''}" data-leg-row="${escapeHtml(leg.id)}">
                <!-- Col 1: Plan & Verdict -->
                <td data-label="Plan & Verdict" class="flight-strip__plan-cell">
                  <div class="scan-plan-col">
                    <span class="plan-label-clean ${branch.planSlot === 'A' ? 'plan-label-clean--hero' : `plan-label-clean--${escapeHtml(branch.planSlot)}`}">
                      Plan ${escapeHtml(branch.planSlot)}${isBestPath ? ' <span class="plan-best-star" title="Strongest GO route">★</span>' : ''}${isReturnRow ? ' <span class="plan-role-sub">· Return</span>' : ''}
                    </span>
                    ${leg.status === 'DEPARTED'
                      ? `<span class="departed-pill mono" title="Leg has departed">Departed ✓</span>`
                      : leg.status === 'CANCELED'
                        ? `<span class="threat-pill threat-pill--canceled mono" title="Flight canceled — pivot to backup plan">CANCELED</span>`
                        : ev.score !== null && ev.score !== undefined
                          ? `<button type="button" class="verdict-chip verdict-chip--${vCls} score-pill-btn mono ${isScoreExpanded ? 'is-open' : ''}" data-action="toggle-score-breakdown" data-leg-id="${escapeHtml(leg.id)}" title="${escapeHtml(formatScoreTooltip(ev))}" aria-expanded="${isScoreExpanded}">${escapeHtml(ev.verdict)} ${ev.score}% <span class="score-pill-btn__i" aria-hidden="true">ⓘ</span></button>`
                          : `<span class="verdict-chip verdict-chip--neutral mono">Awaiting</span>`
                    }
                  </div>
                </td>

                <!-- Col 2: Flight & Ticketing -->
                <td data-label="Flight & Ticketing">
                  <div class="scan-flight-col">
                    <div class="scan-flight-head">
                      <strong class="tbl-flight-num mono">${escapeHtml(leg.flight)}</strong>
                      ${renderFlightVerificationIcon(leg, verifyingLegId)}
                    </div>
                    ${leg.aircraft ? `<div class="flight-aircraft-plain">${escapeHtml(leg.aircraft)}</div>` : ''}
                    <div class="scan-ticket-row">
                      ${renderZedPortalPills(leg.flight || leg.carrier, {
                        savedCarriers: zedCtx.savedCarriers,
                        portalUrls: zedCtx.portalUrls,
                        copyText: buildZedCopyRef(leg.flight, orig, dest, depDate || trip?.date),
                        origin: orig,
                        planSlot: branch.planSlot,
                        ownMetalOnFallbackOnly: true,
                        compact: true
                      })}
                    </div>
                  </div>
                </td>

                <!-- Col 3: Route & Times -->
                <td data-label="Route & Times" class="mono">
                  <div class="tbl-route-pair">${escapeHtml(orig)} <span class="tbl-route-arrow">→</span> ${escapeHtml(dest)}</div>
                  <div class="tbl-times">${escapeHtml(leg.dep)} – ${escapeHtml(leg.arr)}${overnightTag}</div>
                </td>

                <!-- Col 4: Seat Safety (Visual Margin Bar + 1-Tap Inline Quick-Edit) -->
                <td data-label="Seat Safety" class="flight-strip__seat-cell">
                  ${renderSeatSafetyModule(leg, ev, trip?.partySize, isEditingLoads)}
                </td>

                <!-- Col 5: WX / FAA Threat (Quiet when benign) -->
                <td data-label="WX / FAA Threat">
                  ${renderQuietThreatCell(leg, ev, airportStates, { isReturnRow })}
                </td>

                <!-- Col 6: Actions -->
                <td data-label="Edit" class="flight-strip__actions-cell">
                  <div class="scan-actions">
                    <button
                      type="button"
                      class="btn btn--ghost btn--xs btn--icon-compact"
                      data-action="open-load-editor"
                      data-leg-id="${escapeHtml(leg.id)}"
                      data-load-editor-zone
                      title="Update gate seat &amp; standby loads"
                      aria-label="Update loads for ${escapeHtml(leg.flight)}"
                    >✎</button>
                    <button type="button" class="btn btn--subtle btn--xs" data-action="edit-leg" data-leg-id="${escapeHtml(leg.id)}">Edit</button>
                  </div>
                </td>
              </tr>
              ${isScoreExpanded ? `
                <tr class="score-breakdown-row">
                  <td colspan="6">${renderLegScoreBreakdownCard(leg, ev, { branchFormula: branch.branchFormula })}</td>
                </tr>
              ` : ''}
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

export function renderRouteBoard(container, state, activeTrip, uiState, handlers) {
  if (!activeTrip) {
    container.innerHTML = `<div class="empty-state">Select or create a trip plan to begin.</div>`;
    return;
  }

  const evaluation = evaluateTripBranches(activeTrip, state.airportStates, {
    savedCarriers: state.zedCarriers || []
  });
  const overallCls = verdictClass(evaluation.overallVerdict);
  const isLoose = activeTrip.status === 'loose';
  const typeMeta = getTripTypeMeta(activeTrip.tripType);
  const depDateLabel = normalizeDateISO(activeTrip.startDate || activeTrip.date) || 'Flex Date';
  const partyCount = Math.max(1, Number(activeTrip.partySize) || 1);

  let filteredBranches = evaluation.branches;
  if (uiState.boardFilter === 'GO') {
    filteredBranches = evaluation.branches.filter((b) => b.verdict === 'GO');
  } else if (uiState.boardFilter === 'PRIMARY' || uiState.boardFilter === 'PLAN_A') {
    filteredBranches = evaluation.branches.filter((b) => b.planSlot === 'A');
  } else if (typeof uiState.boardFilter === 'string' && uiState.boardFilter.startsWith('PLAN_')) {
    const targetSlot = uiState.boardFilter.slice(5);
    if (evaluation.branches.some((b) => b.planSlot === targetSlot)) {
      filteredBranches = evaluation.branches.filter((b) => b.planSlot === targetSlot);
    }
  }

  const hasHeroScore = evaluation.overallScore !== null && evaluation.overallScore !== undefined;
  const heroBreakdownHtml = uiState.heroBreakdownOpen && hasHeroScore ? renderHeroScoreBreakdown(evaluation) : '';
  const bestGoBranchName = evaluation.bestBranch && evaluation.bestBranch.verdict === 'GO'
    ? evaluation.bestBranch.name
    : null;

  const heroMeta = buildHeroDisplayMeta(activeTrip, evaluation);
  const takeawayText = buildHeroOperationalTakeaway(activeTrip, evaluation);
  const topThreat = evaluateHeroTopThreat(activeTrip, evaluation, state.airportStates);

  const totalLegs = Array.isArray(activeTrip.legs) ? activeTrip.legs.length : 0;
  const unverifiedCount = (activeTrip.legs || []).filter(
    (l) => l.scheduleSource !== 'aerodatabox' && l.scheduleSource !== 'cached'
  ).length;

  container.innerHTML = `
    <section class="hero-verdict hero-verdict--${overallCls}" role="status" aria-live="polite">
      <!-- LEFT: VERDICT + CONFIDENCE % + WHY? -->
      <div class="hero-verdict__left">
        ${hasHeroScore ? `
          <button
            type="button"
            class="hero-lamp hero-lamp--${overallCls} ${uiState.heroBreakdownOpen ? 'is-open' : ''}"
            data-action="toggle-hero-breakdown"
            aria-expanded="${Boolean(uiState.heroBreakdownOpen)}"
            title="Click to inspect itemized confidence math"
          >
            <span class="hero-lamp__verdict">${escapeHtml(evaluation.overallVerdict)}</span>
            <div class="hero-lamp__sub">
              <span class="hero-lamp__score mono">${evaluation.overallScore}%</span>
              <span class="hero-lamp__why">${uiState.heroBreakdownOpen ? 'Hide ▲' : 'Why? ⓘ'}</span>
            </div>
          </button>
        ` : `
          <div class="hero-lamp hero-lamp--neutral">
            <span class="hero-lamp__verdict">${evaluation.overallVerdict === 'AWAITING' ? 'AWAITING' : escapeHtml(evaluation.overallVerdict)}</span>
            <div class="hero-lamp__sub">
              <span class="hero-lamp__score mono">${evaluation.overallVerdict === 'DEPARTED' ? 'COMPLETE' : 'LOADS'}</span>
            </div>
          </div>
        `}
      </div>

      <!-- CENTER: ROUTE & PRIMARY FLIGHT + PLAIN-ENGLISH TAKEAWAY -->
      <div class="hero-verdict__center">
        <div class="hero-kicker-row">
          <span class="hero-plan-a-badge mono ${evaluation.planADepartedWithActiveBackups ? 'hero-plan-a-badge--backup' : ''}">${escapeHtml(heroMeta.kickerText || (evaluation.primaryBranch ? 'PLAN A · PRIMARY' : 'ACTIVE TRIP'))}</span>
          ${heroMeta.showCustomTitle ? `<span class="hero-eyebrow">${escapeHtml(activeTrip.name)}</span>` : ''}
        </div>
        <div class="hero-headline-row">
          <h2 class="hero-route-title">
            <span>${escapeHtml(heroMeta.routeHeadline)}</span>
            ${heroMeta.flightLabel ? `<span class="hero-flight-id mono">${escapeHtml(heroMeta.flightLabel)}</span>` : ''}
          </h2>
          <div class="hero-headline-actions">
            <button
              type="button"
              class="hero-edit-btn"
              data-action="edit-active-trip"
              title="Edit trip title, dates, party size, or strategy notes"
            >Edit Trip</button>
            <button
              type="button"
              class="hero-delete-btn"
              data-action="delete-active-trip"
              data-trip-id="${escapeHtml(activeTrip.id)}"
              title="Delete this trip / Plan A (click twice to confirm)"
            >Delete</button>
          </div>
        </div>
        <p class="hero-takeaway">${escapeHtml(takeawayText)}</p>
        <div class="hero-meta-line">
          <span class="mono">${escapeHtml(depDateLabel)}</span>
          <span class="hero-meta-sep" aria-hidden="true">·</span>
          <span>Party ${partyCount}</span>
          <span class="hero-meta-sep" aria-hidden="true">·</span>
          <button
            type="button"
            class="hero-meta-toggle ${isLoose ? 'is-loose' : ''}"
            data-action="toggle-trip-status"
            title="Toggle between Firm / Listed and Watchlist"
          >${isLoose ? 'Watchlist ⇄' : 'Firm ⇄'}</button>
          <span class="hero-meta-sep" aria-hidden="true">·</span>
          <button
            type="button"
            class="hero-meta-toggle"
            data-action="cycle-trip-type"
            title="Cycle trip structure (Direct 1-Way / Multi-Leg / Round-Trip)"
          >${escapeHtml(typeMeta.shortLabel || typeMeta.label)}</button>
          ${totalLegs > 0 && unverifiedCount > 0 ? `
            <span class="hero-meta-sep" aria-hidden="true">·</span>
            <span class="hero-unverified-tag" title="${unverifiedCount} manually entered flight(s) — click MANUAL ENTRY in table to verify">${unverifiedCount} unverified</span>
          ` : ''}
        </div>
        ${activeTrip.notes ? `<div class="hero-trip-notes">${escapeHtml(activeTrip.notes)}</div>` : ''}
      </div>

      <!-- RIGHT: TOP THREAT / BOTTLENECK CALLOUT + COMPACT BRANCH COUNTS -->
      <div class="hero-verdict__right">
        <div class="hero-threat hero-threat--${escapeHtml(topThreat.tone)}">
          <div class="hero-threat__head">
            <span class="hero-threat__dot" aria-hidden="true"></span>
            <span class="hero-threat__title">${escapeHtml(topThreat.headline)}</span>
          </div>
          <div class="hero-threat__detail">${escapeHtml(topThreat.detail)}</div>
        </div>
        <div class="hero-branch-counts mono" aria-label="Evaluated plan branch counts">
          <span class="hero-count hero-count--go"><strong>${evaluation.goCount}</strong> GO</span>
          <span class="hero-count-sep" aria-hidden="true">/</span>
          <span class="hero-count hero-count--caution"><strong>${evaluation.marginalCount}</strong> MARG</span>
          <span class="hero-count-sep" aria-hidden="true">/</span>
          <span class="hero-count hero-count--nogo"><strong>${evaluation.nogoCount}</strong> NO-GO</span>
        </div>
      </div>
    </section>

    ${evaluation.planADepartedWithActiveBackups ? `
      <div class="plan-a-departed-banner" role="status" aria-live="polite">
        <div class="plan-a-departed-banner__copy">
          <span class="plan-a-departed-banner__dot" aria-hidden="true"></span>
          <span><strong>Plan A departed</strong> • Backups still active</span>
        </div>
        <button
          type="button"
          class="btn btn--xs plan-a-departed-banner__btn"
          data-action="archive-boarded-trip"
          data-trip-id="${escapeHtml(activeTrip.id)}"
          title="Move this trip into Recently Departed (24h) if you made Plan A"
        >Boarded? Archive Trip</button>
      </div>
    ` : ''}

    ${heroBreakdownHtml}

    <div class="ops-control-deck">
      ${renderUnifiedPlanBar(evaluation.branches, uiState.boardFilter, bestGoBranchName)}

      <div class="board-toolbar" aria-label="View, build and filter controls">
        <!-- CLUSTER 1: VIEW -->
        <div class="toolbar-cluster" role="group" aria-label="Board view">
          <div class="segmented">
            <button id="view-mode-table" class="segmented__btn ${uiState.boardView === 'table' ? 'is-active' : ''}" type="button" data-view="table">Table</button>
            <button id="view-mode-tree" class="segmented__btn ${uiState.boardView === 'tree' ? 'is-active' : ''}" type="button" data-view="tree">Tree</button>
          </div>
        </div>

        <!-- CLUSTER 2: BUILD -->
        <div class="toolbar-cluster toolbar-cluster--build" role="group" aria-label="Build routes">
          <button id="btn-open-auto-build" class="btn btn--sm btn--autobuild" type="button" data-action="open-auto-build" title="Scan AeroDataBox for nonstop &amp; 1-stop connecting routes (Origin → Dest)">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7"/>
              <path d="M21 21l-4.35-4.35"/>
            </svg>
            <span>Auto-Build Routes</span>
            <span id="autobuild-key-pill" class="autobuild-pill-tag ${uiState.hasRapidApiKey ? '' : 'autobuild-pill-tag--missing'}">${uiState.hasRapidApiKey ? 'ADB' : 'KEY'}</span>
          </button>
          <button id="btn-add-leg-top" class="btn btn--sm btn--subtle" type="button" data-action="add-leg-top">+ Add Leg</button>
        </div>

        <!-- CLUSTER 3: FILTER -->
        <div class="toolbar-cluster toolbar-cluster--filter" role="group" aria-label="Filter branches">
          <div class="segmented">
            <button type="button" class="segmented__btn ${uiState.boardFilter === 'ALL' ? 'is-active' : ''}" data-filter="ALL">
              All (${evaluation.branches.length})
            </button>
            <button type="button" class="segmented__btn ${uiState.boardFilter === 'GO' ? 'is-active' : ''}" data-filter="GO">
              GO Only (${evaluation.goCount})
            </button>
          </div>
        </div>
      </div>
    </div>

    ${uiState.boardView === 'table'
      ? renderTableView(filteredBranches, activeTrip, state.airportStates, uiState.verifyingLegId || null, uiState.expandedScoreLegId || null, bestGoBranchName, { savedCarriers: state.zedCarriers || [], portalUrls: state.zedPortalUrls || null }, uiState.editingLoadsLegId || null)
      : renderTreeView(filteredBranches, activeTrip, state.airportStates, evaluation.bottleneck?.leg?.id || null, uiState.verifyingLegId || null, uiState.expandedScoreLegId || null, bestGoBranchName, { savedCarriers: state.zedCarriers || [], portalUrls: state.zedPortalUrls || null }, uiState.editingLoadsLegId || null)
    }
  `;

  container.querySelectorAll('[data-action="toggle-hero-breakdown"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (handlers.onToggleHeroBreakdown) handlers.onToggleHeroBreakdown();
    });
  });

  container.querySelectorAll('[data-action="toggle-score-breakdown"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (handlers.onToggleScoreBreakdown) handlers.onToggleScoreBreakdown(btn.dataset.legId);
    });
  });

  container.querySelector('[data-action="toggle-trip-status"]')?.addEventListener('click', () => {
    if (handlers.onToggleTripStatus) handlers.onToggleTripStatus();
  });

  container.querySelector('[data-action="cycle-trip-type"]')?.addEventListener('click', () => {
    if (handlers.onCycleTripType) handlers.onCycleTripType();
  });

  container.querySelector('[data-action="edit-active-trip"]')?.addEventListener('click', () => {
    if (handlers.onOpenEditTripModal) handlers.onOpenEditTripModal();
  });

  container.querySelector('[data-action="archive-boarded-trip"]')?.addEventListener('click', (e) => {
    if (handlers.onArchiveBoardedTrip) {
      handlers.onArchiveBoardedTrip(e.currentTarget.dataset.tripId);
    }
  });

  const heroDeleteBtn = container.querySelector('[data-action="delete-active-trip"]');
  if (heroDeleteBtn && handlers.onDeleteTrip) {
    heroDeleteBtn.addEventListener('click', () => {
      if (heroDeleteBtn.dataset.confirmArmed === '1') {
        handlers.onDeleteTrip(heroDeleteBtn.dataset.tripId);
        return;
      }
      heroDeleteBtn.dataset.confirmArmed = '1';
      heroDeleteBtn.textContent = 'Confirm Delete?';
      heroDeleteBtn.classList.add('is-armed');
      setTimeout(() => {
        if (heroDeleteBtn.dataset.confirmArmed === '1') {
          heroDeleteBtn.dataset.confirmArmed = '0';
          heroDeleteBtn.textContent = 'Delete';
          heroDeleteBtn.classList.remove('is-armed');
        }
      }, 4000);
    });
  }

  container.querySelectorAll('[data-action="verify-leg"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (handlers.onVerifyLeg) handlers.onVerifyLeg(btn.dataset.legId);
    });
  });

  container.querySelectorAll('[data-action="toggle-ratio-key"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (handlers.onToggleRatioKey) handlers.onToggleRatioKey();
    });
  });

  container.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (handlers.onSwitchBoardView) handlers.onSwitchBoardView(btn.dataset.view);
    });
  });

  container.querySelector('[data-action="add-leg-top"]')?.addEventListener('click', () => {
    if (handlers.onOpenAddLegTop) handlers.onOpenAddLegTop();
  });

  container.querySelector('[data-action="open-auto-build"]')?.addEventListener('click', () => {
    if (handlers.onOpenAutoBuild) handlers.onOpenAutoBuild();
  });

  container.querySelector('[data-action="open-schedule-api"]')?.addEventListener('click', () => {
    if (handlers.onOpenScheduleApi) handlers.onOpenScheduleApi();
  });

  container.querySelectorAll('[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onChangeFilter(btn.dataset.filter));
  });

  container.querySelectorAll('[data-plan-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetFilter = btn.dataset.planTab;
      const isCurrentlyActive = uiState.boardFilter === targetFilter ||
        (targetFilter === 'PLAN_A' && uiState.boardFilter === 'PRIMARY');
      handlers.onChangeFilter(isCurrentlyActive ? 'ALL' : targetFilter);
    });
  });

  container.querySelectorAll('[data-action="add-plan-slot"]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onAddPlanSlot(btn.dataset.slot));
  });

  container.querySelectorAll('[data-action="delete-plan-slot"]').forEach((btn) => {
    const origLabel = btn.textContent;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.dataset.confirmArmed === '1') {
        if (handlers.onDeletePlanSlot) {
          handlers.onDeletePlanSlot(btn.dataset.slot, btn.dataset.branch || '');
        }
        return;
      }
      btn.dataset.confirmArmed = '1';
      btn.textContent = (btn.classList.contains('plan-pill__delete') || btn.classList.contains('plan-tab__close'))
        ? 'Del?'
        : `Confirm Del ${btn.dataset.slot}?`;
      btn.classList.add('is-armed');
      setTimeout(() => {
        if (btn.dataset.confirmArmed === '1') {
          btn.dataset.confirmArmed = '0';
          btn.textContent = origLabel;
          btn.classList.remove('is-armed');
        }
      }, 4000);
    });
  });

  container.querySelectorAll('[data-action="promote-plan-a"]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onPromoteToPlanA(btn.dataset.branch));
  });

  container.querySelectorAll('[data-action="add-branch-leg"]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onOpenAddLegModal(btn.dataset.branch, btn.dataset.slot));
  });

  container.querySelectorAll('[data-action="edit-leg"]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onOpenEditLegModal(btn.dataset.legId));
  });

  container.querySelector('[data-action="open-zed-drawer"]')?.addEventListener('click', () => {
    handlers.onOpenZedDrawer();
  });

  container.querySelectorAll('[data-action="toggle-lfo"]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onToggleLastFlightOut(btn.dataset.legId));
  });

  container.querySelectorAll('[data-action="open-load-editor"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (handlers.onOpenLoadEditor) handlers.onOpenLoadEditor(btn.dataset.legId);
    });
  });

  container.querySelectorAll('[data-action="close-load-editor"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pop = btn.closest('[data-load-popover]');
      if (pop) {
        pop.querySelectorAll('[data-inline-leg]').forEach((inp) => {
          inp.dispatchEvent(new Event('change'));
        });
      }
      if (handlers.onCloseLoadEditor) handlers.onCloseLoadEditor();
    });
  });

  container.querySelectorAll('[data-inline-leg]').forEach((input) => {
    const legId = input.dataset.inlineLeg;
    const field = input.dataset.inlineField;
    const commitInline = (e) => {
      const rel = e?.relatedTarget;
      if (rel?.dataset?.inlineLeg && rel?.dataset?.inlineField && handlers.onQueueInlineFocus) {
        handlers.onQueueInlineFocus({
          legId: rel.dataset.inlineLeg,
          field: rel.dataset.inlineField,
          posIndex: rel.dataset.posIndex ?? null
        });
      }
      if (field === 'standbyPositions') {
        const slotInputs = [...container.querySelectorAll(
          `[data-inline-leg="${legId}"][data-inline-field="standbyPositions"]`
        )].sort((a, b) => (Number(a.dataset.posIndex) || 0) - (Number(b.dataset.posIndex) || 0));
        if (handlers.onUpdateLegInline) {
          handlers.onUpdateLegInline(legId, field, slotInputs.map((el) => el.value));
        }
        return;
      }
      if (handlers.onUpdateLegInline) {
        handlers.onUpdateLegInline(legId, field, input.value);
      }
    };
    input.addEventListener('change', commitInline);
    input.addEventListener('blur', commitInline);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitInline();
        if (handlers.onCloseLoadEditor) handlers.onCloseLoadEditor();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        commitInline();
        if (handlers.onCloseLoadEditor) handlers.onCloseLoadEditor();
      }
    });
  });

  container.querySelectorAll('[data-action="step-leg"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const posIdx = btn.dataset.posIndex !== undefined && btn.dataset.posIndex !== ''
        ? Number(btn.dataset.posIndex)
        : null;
      if (handlers.onStepLegField) {
        handlers.onStepLegField(btn.dataset.legId, btn.dataset.field, Number(btn.dataset.delta) || 0, posIdx);
      }
    });
  });
}
