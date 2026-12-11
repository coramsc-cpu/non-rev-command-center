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
  const allGroupClears = positions.length > 0 &&
    ev.totalOpen !== null &&
    ev.totalOpen !== undefined &&
    ev.totalOpen >= Math.max(...positions);
  if (ev.ratio >= 1.5 || allGroupClears) return 'go';
  if (ev.ratio >= 1.0) return 'caution';
  return 'nogo';
}

function formatVerdictBadgeText(verdict, score) {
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
            : (f.delta === 0 ? 'score-delta--neutral' : f.delta > 0 ? 'score-delta--go' : f.delta <= -12 ? 'score-delta--nogo' : 'score-delta--caution');
          return `
            <div class="score-ledger__row">
              <span class="score-delta mono ${deltaCls}">${escapeHtml(deltaTxt)}</span>
              <div class="score-ledger__body">
                <div class="score-ledger__label">${escapeHtml(f.label)}</div>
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
          <strong>Tip:</strong> Airport weather or FAA risk deducted points above — open <strong>Airport &amp; WX Risk</strong> to inspect live METAR/FAA conditions or adjust manual station risk overrides.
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
          <span class="mono"><strong>DESTINATION STAY:</strong> ${escapeHtml(conn.stayLabel || 'Return flight')}</span>
          <span class="badge badge--cyan">ROUND-TRIP TURN</span>
        </div>
      </div>
    `;
  }
  const hub = (leg.origin || prevLeg?.dest || '').toUpperCase();
  const minLabel = conn.isIntl ? '2.5h Intl' : '90m Dom';
  const durStr = conn.layoverMin !== null ? formatDuration(conn.layoverMin) : 'Set layover';
  const hubFaa = airportStates?.[hub]?.faa;
  const hubCommercialFaa = getCommercialFaaEvents(hubFaa);

  let stateCls = 'conn-card--ok';
  let statusBadge = `<span class="badge badge--go">BUFFER OK (${minLabel})</span>`;
  if (conn.status === 'CRITICAL') {
    stateCls = 'conn-card--critical';
    statusBadge = `<span class="badge badge--nogo">⚠ CRITICAL &lt; ${minLabel}</span>`;
  } else if (conn.status === 'WARN') {
    stateCls = 'conn-card--warn';
    statusBadge = `<span class="badge badge--caution">⚡ TIGHT &lt; ${minLabel}</span>`;
  }

  return `
    <div class="conn-card ${stateCls}">
      <div class="conn-card__spine" aria-hidden="true"></div>
      <div class="conn-card__content">
        <div class="conn-card__top">
          <span class="mono"><strong>${escapeHtml(hub)} LAYOVER:</strong> ${escapeHtml(durStr)}</span>
          ${statusBadge}
          ${hubCommercialFaa.length ? `<span class="badge badge--${hubFaa.severity === 'HIGH' ? 'nogo' : 'caution'}">FAA ${escapeHtml(hubFaa.shortTag)}</span>` : ''}
          <label class="conn-inline-edit" title="Adjust layover minutes">
            <span class="muted">Min:</span>
            <input
              type="number"
              min="0"
              max="1440"
              class="inline-num inline-num--xs"
              value="${conn.layoverMin ?? ''}"
              placeholder="min"
              data-inline-leg="${leg.id}"
              data-inline-field="connectMin"
            />
          </label>
        </div>
        ${leg.terminalNote ? `
          <div class="conn-card__transfer">
            <strong>Transfer / Terminal:</strong> ${escapeHtml(leg.terminalNote)}
          </div>
        ` : ''}
      </div>
    </div>
  `;
}

function renderPlanSlotBar(branches) {
  const existingSlots = new Set(branches.map((b) => b.planSlot));
  const missingSlots = PLAN_SLOTS.filter((s) => !existingSlots.has(s.code));

  return `
    <div class="plan-slot-bar" aria-label="Primary and fallback plan branches">
      <div class="plan-slot-bar__left">
        <span class="mono muted" style="font-size:11px;">PLANS (${branches.length}/4):</span>
        ${PLAN_SLOTS.map((slot) => {
          const active = existingSlots.has(slot.code);
          return `
            <span class="plan-pill plan-pill--${slot.code} ${active ? 'plan-pill--active' : 'plan-pill--empty'}">
              <span>PLAN ${slot.code} <small>${slot.roleLabel}</small></span>
              ${active ? `
                <button
                  type="button"
                  class="plan-pill__delete"
                  data-action="delete-plan-slot"
                  data-slot="${slot.code}"
                  title="Delete Plan ${slot.code} (click twice to confirm)"
                  aria-label="Delete Plan ${slot.code}"
                >&times;</button>
              ` : ''}
            </span>
          `;
        }).join('')}
      </div>
      ${missingSlots.length ? `
        <div class="plan-slot-bar__actions">
          ${missingSlots.map((slot) => `
            <button
              type="button"
              class="btn btn--subtle btn--sm"
              data-action="add-plan-slot"
              data-slot="${slot.code}"
            >
              + Plan ${slot.code} (${slot.roleLabel})
            </button>
          `).join('')}
        </div>
      ` : ''}
    </div>
  `;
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

function renderTreeView(branches, trip, airportStates, activeBottleneckId, verifyingLegId = null, expandedScoreLegId = null, bestGoBranchName = null, zedCtx = {}) {
  if (!branches.length) {
    return `
      <div class="empty-state">
        <p><strong>No route branches match the current filter.</strong></p>
        <p class="muted">Switch filter to "All Plans" or add Plan A / B / C / D branches above.</p>
      </div>
    `;
  }

  return `
    <div class="route-tree">
      <div class="tree-origin-bar">
        <span>BASES: <strong>SEA</strong> (Primary) / <strong>PAE</strong> (Alt)</span>
        <span>PARTY: <strong>${Number(trip.partySize) || 1}</strong> • MCT RULES: <strong>90m Dom</strong> / <strong>2.5h Intl</strong></span>
      </div>

      ${branches.map((branch) => {
        const vCls = verdictClass(branch.verdict);
        const isPlanA = branch.planSlot === 'A';
        const isBestPath = Boolean(bestGoBranchName && branch.name === bestGoBranchName);
        return `
          <article class="tree-branch tree-branch--plan-${escapeHtml(branch.planSlot)} ${isPlanA ? 'tree-branch--primary' : ''} ${isBestPath ? 'tree-branch--best-path' : ''}">
            <div class="tree-branch__header">
              <div class="tree-branch__left">
                <span class="plan-tag plan-tag--${branch.planSlot}">PLAN ${branch.planSlot}</span>
                ${isBestPath ? '<span class="best-path-pill" title="Highest-scoring GO route branch">★ BEST PATH</span>' : ''}
                <span class="badge badge--${vCls}">${formatVerdictBadgeText(branch.verdict, branch.score)}</span>
                <span class="tree-branch__name">${escapeHtml(branch.name)}</span>
                ${branch.hasLastFlightOut ? '<span class="badge badge--caution" title="Contains Last Flight Out leg">LFO RISK</span>' : ''}
                ${branch.connWarnings.length ? '<span class="badge badge--nogo" title="Connection below minimum buffer">TIGHT CONN</span>' : ''}
              </div>
              <div class="tree-branch__right">
                ${!isPlanA ? `
                  <button type="button" class="btn btn--ghost btn--sm" data-action="promote-plan-a" data-branch="${escapeHtml(branch.name)}">
                    Promote to Plan A
                  </button>
                ` : ''}
                <button type="button" class="btn btn--subtle btn--sm" data-action="add-branch-leg" data-branch="${escapeHtml(branch.name)}" data-slot="${branch.planSlot}">
                  + Connect Leg
                </button>
                <button type="button" class="btn btn--danger-ghost btn--xs" data-action="delete-plan-slot" data-slot="${branch.planSlot}" data-branch="${escapeHtml(branch.name)}" title="Delete Plan ${branch.planSlot} (click twice to confirm)">
                  Delete Plan ${branch.planSlot}
                </button>
              </div>
            </div>

            ${renderVisualRouteStrip(branch, airportStates)}

            <div class="tree-legs">
              ${branch.legs.map(({ leg, eval: ev }, idx) => {
                const lCls = verdictClass(ev.verdict);
                const prevLeg = idx > 0 ? branch.legs[idx - 1].leg : null;
                const isBottleneck = leg.id === activeBottleneckId;
                const marginSign = ev.netMargin === null ? '—' : (ev.netMargin >= 0 ? `+${ev.netMargin}` : `${ev.netMargin}`);
                const ratioDisplay = ev.ratio !== null ? `Ratio ${ev.ratio.toFixed(2)}x (${marginSign})` : 'Ratio —';
                return `
                  ${renderConnectionConnector(prevLeg, leg, ev, airportStates)}
                  <div class="leg-card leg-card--calc leg-card--${lCls} ${isBottleneck ? 'leg-card--bottleneck' : ''}">
                    <div class="leg-calc__header">
                      <div class="leg-card__top">
                        ${ev.score !== null && ev.score !== undefined
                          ? `<button type="button" class="badge badge--${lCls} score-pill-btn ${expandedScoreLegId === leg.id ? 'is-open' : ''}" data-action="toggle-score-breakdown" data-leg-id="${escapeHtml(leg.id)}" title="${escapeHtml(formatScoreTooltip(ev))}" aria-expanded="${expandedScoreLegId === leg.id}">${formatVerdictBadgeText(ev.verdict, ev.score)} <span class="score-pill-btn__i" aria-hidden="true">ⓘ</span></button>`
                          : `<span class="badge badge--${lCls}">${formatVerdictBadgeText(ev.verdict, ev.score)}</span>`
                        }
                        ${renderLegRoleBadge(leg, idx, trip.tripType)}
                        <span class="leg-route-pair">${escapeHtml(leg.origin)} → ${escapeHtml(leg.dest)}</span>
                        ${formatLegDateChip(leg, trip.date)}
                        <span class="leg-times">${escapeHtml(leg.dep)}–${escapeHtml(leg.arr)}</span>
                        ${renderVerificationPill(leg, verifyingLegId)}
                        ${renderZedPortalPills(leg.flight || leg.carrier, {
                          savedCarriers: zedCtx.savedCarriers,
                          portalUrls: zedCtx.portalUrls,
                          copyText: buildZedCopyRef(leg.flight, leg.origin, leg.dest, leg.depDate || trip.date),
                          origin: leg.origin,
                          planSlot: branch.planSlot,
                          ownMetalOnFallbackOnly: true
                        })}
                        ${renderStandbyPosPill(leg, ev, trip.partySize)}
                        <span class="ratio-pill" title="Seat-to-standby demand ratio">${ratioDisplay}</span>
                        ${isBottleneck ? '<span class="badge badge--caution">BOTTLENECK</span>' : ''}
                        ${leg.isLastFlightOut ? '<span class="badge badge--nogo">LAST FLIGHT OUT</span>' : ''}
                        ${(ev.opsFlags || []).slice(0, 3).map((fl) => `<span class="ops-flag-pill ops-flag-pill--${escapeHtml(fl.tone || 'neutral')}" title="${escapeHtml(fl.title || fl.label)}">${escapeHtml(fl.label)}</span>`).join('')}
                        ${leg.status !== 'SCHEDULED' ? `<span class="badge badge--neutral">${formatStatusLabel(leg.status)}</span>` : ''}
                      </div>

                      <div class="btn-row">
                        <button
                          type="button"
                          class="lfo-toggle ${leg.isLastFlightOut ? 'is-active' : ''}"
                          data-action="toggle-lfo"
                          data-leg-id="${leg.id}"
                          title="Flag if this is the last flight of the day (stranding risk)"
                        >
                          ${leg.isLastFlightOut ? '⚠ Last Out: ON' : 'Last Out'}
                        </button>
                        <button type="button" class="btn btn--subtle btn--sm" data-action="edit-leg" data-leg-id="${leg.id}">
                          Full Edit
                        </button>
                      </div>
                    </div>

                    <!-- EXPANDABLE CONFIDENCE SCORE BREAKDOWN -->
                    ${expandedScoreLegId === leg.id ? renderLegScoreBreakdownCard(leg, ev, { branchFormula: branch.branchFormula }) : ''}

                    <!-- DEP / ARR WINDOW HUB DISRUPTION RISK -->
                    ${renderWindowRiskStrip(leg, airportStates)}

                    <!-- FAST INLINE STANDBY & ZED LOAD CALCULATOR -->
                    <div class="inline-calc-grid" aria-label="Inline standby load calculator">
                      <label class="calc-field">
                        <span class="calc-field__lbl">Flight #</span>
                        <input
                          type="text"
                          class="inline-input mono"
                          value="${escapeHtml(leg.flight)}"
                          data-inline-leg="${leg.id}"
                          data-inline-field="flight"
                          aria-label="Flight number"
                        />
                      </label>

                      <label class="calc-field">
                        <span class="calc-field__lbl">Aircraft</span>
                        <input
                          type="text"
                          class="inline-input mono"
                          value="${escapeHtml(leg.aircraft || '')}"
                          placeholder="B789"
                          data-inline-leg="${leg.id}"
                          data-inline-field="aircraft"
                          aria-label="Aircraft type"
                        />
                      </label>

                      <label class="calc-field calc-field--num">
                        <span class="calc-field__lbl">F/J Open</span>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          class="inline-num"
                          value="${leg.openJ ?? ''}"
                          placeholder="J"
                          data-inline-leg="${leg.id}"
                          data-inline-field="openJ"
                          aria-label="First or Business open seats"
                        />
                      </label>

                      <label class="calc-field calc-field--num">
                        <span class="calc-field__lbl">Prem W</span>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          class="inline-num"
                          value="${leg.openW ?? ''}"
                          placeholder="W"
                          data-inline-leg="${leg.id}"
                          data-inline-field="openW"
                          aria-label="Premium cabin open seats"
                        />
                      </label>

                      <label class="calc-field calc-field--num">
                        <span class="calc-field__lbl">Main Y</span>
                        <input
                          type="number"
                          min="0"
                          max="400"
                          class="inline-num inline-num--main"
                          value="${leg.openY ?? ''}"
                          placeholder="Y"
                          data-inline-leg="${leg.id}"
                          data-inline-field="openY"
                          aria-label="Main cabin open seats"
                        />
                      </label>

                      <label class="calc-field calc-field--num">
                        <span class="calc-field__lbl">Standbys</span>
                        <input
                          type="number"
                          min="0"
                          max="200"
                          class="inline-num inline-num--sb"
                          value="${leg.standby ?? ''}"
                          placeholder="SB"
                          data-inline-leg="${leg.id}"
                          data-inline-field="standby"
                          aria-label="Non-rev standbys listed"
                        />
                      </label>

                      ${(Math.max(1, Number(trip.partySize) || 1) > 1) ? `
                        <div class="calc-field calc-field--group-pos">
                          <span class="calc-field__lbl">Group Stby Pos (${Math.max(1, Number(trip.partySize) || 1)})</span>
                          <div class="inline-pos-slots">
                            ${Array.from({ length: Math.max(1, Number(trip.partySize) || 1) }, (_, pIdx) => {
                              const posArr = normalizeStandbyPositions(leg.standbyPositions, leg.standbyPosition);
                              return `
                                <label class="inline-pos-slot" title="Passenger ${pIdx + 1} standby list position">
                                  <span class="inline-pos-slot__lbl">P${pIdx + 1}</span>
                                  <input
                                    type="number"
                                    min="1"
                                    step="1"
                                    class="inline-num inline-num--pos inline-num--pos-slot"
                                    value="${posArr[pIdx] ?? ''}"
                                    placeholder="—"
                                    data-inline-leg="${leg.id}"
                                    data-inline-field="standbyPositions"
                                    data-pos-index="${pIdx}"
                                    aria-label="Passenger ${pIdx + 1} standby list position"
                                  />
                                </label>
                              `;
                            }).join('')}
                          </div>
                        </div>
                      ` : `
                        <label class="calc-field calc-field--num">
                          <span class="calc-field__lbl">My Stby Pos</span>
                          <input
                            type="number"
                            min="1"
                            step="1"
                            class="inline-num inline-num--pos"
                            value="${leg.standbyPosition ?? ''}"
                            placeholder="Optional"
                            data-inline-leg="${leg.id}"
                            data-inline-field="standbyPosition"
                            aria-label="Current standby list position"
                          />
                        </label>
                      `}

                      <label class="calc-field calc-field--prio">
                        <span class="calc-field__lbl">Priority / Boarding Code</span>
                        <select
                          class="inline-select"
                          data-inline-leg="${leg.id}"
                          data-inline-field="priorityCode"
                          aria-label="Priority or boarding code"
                        >
                          ${PRIORITY_OPTIONS.map((opt) => `
                            <option value="${opt.value}" ${leg.priorityCode === opt.value ? 'selected' : ''}>
                              ${escapeHtml(opt.label)}
                            </option>
                          `).join('')}
                        </select>
                      </label>
                    </div>

                    <div class="leg-calc__footer">
                      ${idx === 0 && leg.terminalNote ? `
                        <div class="leg-terminal-tag">
                          <strong>Terminal:</strong> ${escapeHtml(leg.terminalNote)}
                        </div>
                      ` : ''}
                      ${ev.reasons.length ? `<div class="leg-reasons">${escapeHtml(ev.reasons.join(' • '))}</div>` : ''}
                      ${leg.notes ? `<div class="leg-note">${escapeHtml(leg.notes)}</div>` : ''}
                    </div>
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

function renderTableView(branches, trip, airportStates, verifyingLegId = null, expandedScoreLegId = null, bestGoBranchName = null, zedCtx = {}) {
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
      <table class="load-table load-table--strips">
        <thead>
          <tr>
            <th>Plan / Verdict</th>
            <th>Flight &amp; Type</th>
            <th>Route &amp; Times</th>
            <th>WX / FAA</th>
            <th>Open (J / W / Y)</th>
            <th>
              Stby / Pos /
              <button
                type="button"
                class="th-ratio-trigger"
                data-action="toggle-ratio-key"
                title="Click to expand Ratio & Load Scoring Key"
              >
                <span>Ratio</span>
                <span class="th-info-dot" aria-hidden="true">?</span>
              </button>
            </th>
            <th>Flags</th>
            <th style="text-align:right;">Edit</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(({ branch, legIndexInBranch, leg, eval: ev }) => {
            const vCls = verdictClass(ev.verdict);
            const orig = (leg.origin || '').toUpperCase();
            const dest = (leg.dest || '').toUpperCase();
            const depWin = evaluateWindowDisruption(orig, leg.dep, airportStates?.[orig], { depDate: leg.depDate });
            const arrWin = evaluateWindowDisruption(dest, leg.arr, airportStates?.[dest], { depDate: leg.arrDate || leg.depDate });
            const ratioText = ev.ratio !== null ? `${ev.ratio.toFixed(2)}x` : '—';
            const depDate = normalizeDateISO(leg.depDate);
            const arrDate = normalizeDateISO(leg.arrDate);
            const overnightTag = depDate && arrDate && arrDate !== depDate ? '<span class="tbl-day-tag">+1d</span>' : '';
            const wxCls = (r) => (r === 'HIGH' ? 'nogo' : r === 'MOD' ? 'caution' : 'go');
            const roleBadge = renderLegRoleBadge(leg, legIndexInBranch, trip?.tripType);
            const isReturnRow = ev.connCheck.status === 'RETURN';
            const isScoreExpanded = expandedScoreLegId === leg.id && ev.score !== null && ev.score !== undefined;
            const isBestPath = Boolean(bestGoBranchName && branch.name === bestGoBranchName);
            return `
              <tr class="flight-strip flight-strip--plan-${escapeHtml(branch.planSlot)} flight-strip--${vCls} ${isBestPath ? 'flight-strip--best-path' : ''}" data-leg-row="${leg.id}">
                <td data-label="Plan / Verdict" class="flight-strip__plan-cell">
                  <div class="tbl-verdict-cell">
                    <div class="tbl-plan-row">
                      <span class="plan-tag plan-tag--${branch.planSlot}">PLAN ${branch.planSlot}</span>
                      ${isBestPath ? '<span class="best-path-pill" title="Highest-scoring GO route branch">★ BEST PATH</span>' : ''}
                      ${roleBadge}
                    </div>
                    ${ev.score !== null && ev.score !== undefined
                      ? `<button type="button" class="badge badge--${vCls} badge--glow-${vCls} score-pill-btn ${isScoreExpanded ? 'is-open' : ''}" data-action="toggle-score-breakdown" data-leg-id="${escapeHtml(leg.id)}" title="${escapeHtml(formatScoreTooltip(ev))}" aria-expanded="${isScoreExpanded}">${formatVerdictBadgeText(ev.verdict, ev.score)} <span class="score-pill-btn__i" aria-hidden="true">ⓘ</span></button>`
                      : `<span class="badge badge--${vCls} badge--glow-${vCls}">${formatVerdictBadgeText(ev.verdict, ev.score)}</span>`
                    }
                  </div>
                </td>
                <td data-label="Flight & Type" class="mono">
                  <div class="tbl-flight-head">
                    <strong class="tbl-flight-num">${escapeHtml(leg.flight)}</strong>
                    ${leg.aircraft ? `<span class="tbl-aircraft-tag">${escapeHtml(leg.aircraft)}</span>` : ''}
                  </div>
                  <div class="tbl-verif-row">
                    ${renderVerificationPill(leg, verifyingLegId)}
                    ${renderZedPortalPills(leg.flight || leg.carrier, {
                      savedCarriers: zedCtx.savedCarriers,
                      portalUrls: zedCtx.portalUrls,
                      copyText: buildZedCopyRef(leg.flight, orig, dest, depDate || trip?.date),
                      origin: orig,
                      planSlot: branch.planSlot,
                      ownMetalOnFallbackOnly: true
                    })}
                  </div>
                </td>
                <td data-label="Route & Times" class="mono">
                  <div class="tbl-route-pair">${escapeHtml(orig)} <span class="tbl-route-arrow">→</span> ${escapeHtml(dest)}</div>
                  <div class="tbl-times">${escapeHtml(leg.dep)}–${escapeHtml(leg.arr)}${overnightTag}</div>
                </td>
                <td data-label="WX / FAA" class="mono">
                  <div class="tbl-wx-chips">
                    ${depWin.horizon === 'strategic' ? `
                      <span class="tbl-wx-chip tbl-wx-chip--neutral" title="${escapeHtml(depWin.summary)}">Deferred (&gt;14d)</span>
                    ` : depWin.horizon === 'extended' && depWin.risk === 'LOW' && arrWin.risk === 'LOW' ? `
                      <span class="tbl-wx-chip tbl-wx-chip--go" title="${escapeHtml(depWin.summary)}">Forecast OK</span>
                    ` : `
                      <span class="tbl-wx-chip tbl-wx-chip--${wxCls(depWin.risk)}" title="${escapeHtml(depWin.summary)}">${escapeHtml(orig)} ${escapeHtml(depWin.shortTag)}</span>
                      <span class="tbl-wx-chip tbl-wx-chip--${wxCls(arrWin.risk)}" title="${escapeHtml(arrWin.summary)}">${escapeHtml(dest)} ${escapeHtml(arrWin.shortTag)}</span>
                    `}
                  </div>
                </td>
                <td data-label="Open (J / W / Y)">
                  <div class="tbl-cabin-group" role="group" aria-label="Open seats J, W, Y for ${escapeHtml(leg.flight)}">
                    <label class="tbl-pill-field" title="Open First / Business (J)">
                      <span class="tbl-pill-field__lbl">J</span>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        class="tbl-num"
                        placeholder="—"
                        value="${leg.openJ ?? ''}"
                        data-inline-leg="${leg.id}"
                        data-inline-field="openJ"
                        aria-label="Open J seats for ${escapeHtml(leg.flight)}"
                      />
                    </label>
                    <label class="tbl-pill-field" title="Open Premium Economy (W)">
                      <span class="tbl-pill-field__lbl">W</span>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        class="tbl-num"
                        placeholder="—"
                        value="${leg.openW ?? ''}"
                        data-inline-leg="${leg.id}"
                        data-inline-field="openW"
                        aria-label="Open W seats for ${escapeHtml(leg.flight)}"
                      />
                    </label>
                    <label class="tbl-pill-field tbl-pill-field--y" title="Open Main Cabin (Y)">
                      <span class="tbl-pill-field__lbl">Y</span>
                      <input
                        type="number"
                        min="0"
                        max="400"
                        class="tbl-num tbl-num--y"
                        placeholder="—"
                        value="${leg.openY ?? ''}"
                        data-inline-leg="${leg.id}"
                        data-inline-field="openY"
                        aria-label="Open Y seats for ${escapeHtml(leg.flight)}"
                      />
                    </label>
                  </div>
                </td>
                <td data-label="Stby / Pos / Ratio">
                  <div class="tbl-stby-group">
                    <label class="tbl-pill-field tbl-pill-field--sb" title="Total standbys listed (SB)">
                      <span class="tbl-pill-field__lbl">SB</span>
                      <input
                        type="number"
                        min="0"
                        max="200"
                        class="tbl-num tbl-num--sb"
                        placeholder="—"
                        value="${leg.standby ?? ''}"
                        data-inline-leg="${leg.id}"
                        data-inline-field="standby"
                        aria-label="Standbys listed for ${escapeHtml(leg.flight)}"
                      />
                    </label>
                    ${(() => {
                      const party = Math.max(1, Number(trip?.partySize) || 1);
                      if (party <= 1) {
                        return `
                          <label class="tbl-pill-field tbl-pill-field--pos" title="Optional current standby list position (Pos)">
                            <span class="tbl-pill-field__lbl">Pos</span>
                            <input
                              type="number"
                              min="1"
                              step="1"
                              class="tbl-num tbl-num--pos"
                              placeholder="—"
                              value="${leg.standbyPosition ?? ''}"
                              data-inline-leg="${leg.id}"
                              data-inline-field="standbyPosition"
                              aria-label="My standby position for ${escapeHtml(leg.flight)}"
                            />
                          </label>
                        `;
                      }
                      const legPositions = normalizeStandbyPositions(leg.standbyPositions, leg.standbyPosition);
                      return `
                        <div class="tbl-pos-group" role="group" aria-label="Group standby positions (Party of ${party}) for ${escapeHtml(leg.flight)}">
                          ${Array.from({ length: party }, (_, pIdx) => `
                            <label class="tbl-pill-field tbl-pill-field--pos tbl-pill-field--pos-slot" title="Passenger ${pIdx + 1} standby list position">
                              <span class="tbl-pill-field__lbl">P${pIdx + 1}</span>
                              <input
                                type="number"
                                min="1"
                                step="1"
                                class="tbl-num tbl-num--pos tbl-num--pos-slot"
                                placeholder="—"
                                value="${legPositions[pIdx] ?? ''}"
                                data-inline-leg="${leg.id}"
                                data-inline-field="standbyPositions"
                                data-pos-index="${pIdx}"
                                aria-label="P${pIdx + 1} standby position for ${escapeHtml(leg.flight)}"
                              />
                            </label>
                          `).join('')}
                        </div>
                      `;
                    })()}
                    <span class="tbl-ratio-pill tbl-ratio-pill--${ratioColorClass(ev)}" title="Seat-to-standby demand ratio (colored strictly by ratio / gate position)">${ratioText}</span>
                    ${renderStandbyPosPill(leg, ev, trip?.partySize)}
                  </div>
                </td>
                <td data-label="Flags">
                  <div class="tbl-flags-cell">
                    ${isReturnRow && ev.connCheck.stayLabel ? `<span class="stay-chip" title="Destination stay before return leg">${escapeHtml(ev.connCheck.stayLabel)}</span>` : ''}
                    ${leg.isLastFlightOut ? '<span class="badge badge--nogo">LFO</span>' : ''}
                    ${!isReturnRow && (ev.connCheck.status === 'WARN' || ev.connCheck.status === 'CRITICAL') ? `<span class="badge badge--caution" title="${escapeHtml(ev.connCheck.warning || 'Tight connection buffer')}">TIGHT LAYOVER</span>` : ''}
                    ${(ev.opsFlags || []).slice(0, 3).map((fl) => `<span class="ops-flag-pill ops-flag-pill--${escapeHtml(fl.tone || 'neutral')}" title="${escapeHtml(fl.title || fl.label)}">${escapeHtml(fl.label)}</span>`).join('')}
                    ${!isReturnRow && !leg.isLastFlightOut && ev.connCheck.status !== 'WARN' && ev.connCheck.status !== 'CRITICAL' && !(ev.opsFlags && ev.opsFlags.length) ? '<span class="muted">—</span>' : ''}
                  </div>
                </td>
                <td data-label="Actions" class="flight-strip__actions-cell">
                  <div class="btn-row" style="justify-content:flex-end;">
                    <button type="button" class="btn btn--subtle btn--xs" data-action="edit-leg" data-leg-id="${leg.id}">Edit</button>
                  </div>
                </td>
              </tr>
              ${isScoreExpanded ? `
                <tr class="score-breakdown-row">
                  <td colspan="8">${renderLegScoreBreakdownCard(leg, ev, { branchFormula: branch.branchFormula })}</td>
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
  const subtitleEl = document.getElementById('board-trip-subtitle');
  if (!activeTrip) {
    container.innerHTML = `<div class="empty-state">Select or create a trip plan to begin.</div>`;
    return;
  }

  if (subtitleEl) {
    const stLabel = activeTrip.status === 'loose' ? 'LOOSE / WATCHLIST' : 'FIRM / LISTED';
    const dLabel = normalizeDateISO(activeTrip.startDate || activeTrip.date) || 'Flexible Date';
    const winPart = activeTrip.targetWindow ? ` (${activeTrip.targetWindow})` : '';
    subtitleEl.textContent = `${stLabel} • ${dLabel}${winPart} • Party of ${activeTrip.partySize || 1}`;
  }

  const evaluation = evaluateTripBranches(activeTrip, state.airportStates, {
    savedCarriers: state.zedCarriers || []
  });
  const overallCls = verdictClass(evaluation.overallVerdict);
  const bn = evaluation.bottleneck;
  const isLoose = activeTrip.status === 'loose';
  const typeMeta = getTripTypeMeta(activeTrip.tripType);

  let filteredBranches = evaluation.branches;
  if (uiState.boardFilter === 'GO') {
    filteredBranches = evaluation.branches.filter((b) => b.verdict === 'GO');
  } else if (uiState.boardFilter === 'PRIMARY') {
    filteredBranches = evaluation.branches.filter((b) => b.planSlot === 'A');
  }

  const hasHeroScore = evaluation.overallScore !== null && evaluation.overallScore !== undefined;
  const heroBreakdownHtml = uiState.heroBreakdownOpen && hasHeroScore ? renderHeroScoreBreakdown(evaluation) : '';
  const bestGoBranchName = evaluation.bestBranch && evaluation.bestBranch.verdict === 'GO'
    ? evaluation.bestBranch.name
    : null;

  container.innerHTML = `
    <div class="decision-banner decision-banner--${overallCls}" role="status" aria-live="polite">
      ${hasHeroScore ? `
        <button
          type="button"
          class="decision-lamp decision-lamp--${overallCls} decision-lamp--interactive ${uiState.heroBreakdownOpen ? 'is-open' : ''}"
          data-action="toggle-hero-breakdown"
          aria-expanded="${Boolean(uiState.heroBreakdownOpen)}"
          title="Click to see exactly how this confidence percentage was calculated"
        >
          <span class="decision-lamp__verdict">${evaluation.overallVerdict}</span>
          <span class="decision-lamp__score">${evaluation.overallScore}% CONF</span>
          <span class="decision-lamp__why">${uiState.heroBreakdownOpen ? 'Hide ▲' : 'Why? ⓘ'}</span>
        </button>
      ` : `
        <div class="decision-lamp decision-lamp--${overallCls}">
          <span class="decision-lamp__verdict">${evaluation.overallVerdict === 'AWAITING' ? 'AWAITING' : evaluation.overallVerdict}</span>
          <span class="decision-lamp__score">— LOADS</span>
        </div>
      `}
      <div>
        <div class="decision-title-row">
          <h3 class="decision-summary__title">${escapeHtml(activeTrip.name)}</h3>
          <button
            type="button"
            class="trip-status-pill ${isLoose ? 'trip-status-pill--loose' : 'trip-status-pill--firm'}"
            data-action="toggle-trip-status"
            title="Click to toggle between Firm / Listed and Loosely Planned / Watchlist"
          >
            ${isLoose ? 'LOOSE / WATCHLIST ⇄' : 'FIRM / LISTED ⇄'}
          </button>
          <button
            type="button"
            class="trip-type-pill ${typeMeta.cls}"
            data-action="cycle-trip-type"
            title="Click to cycle Trip Structure (Direct 1-Way / Multi-Leg / Round-Trip)"
          >
            ${escapeHtml(typeMeta.label)}
          </button>
          ${renderTripVerificationBadge(activeTrip)}
          <div class="hero-trip-actions">
            <button
              type="button"
              class="btn btn--danger-ghost btn--xs"
              data-action="delete-active-trip"
              data-trip-id="${escapeHtml(activeTrip.id)}"
              title="Delete this trip (click twice to confirm)"
            >
              Delete
            </button>
          </div>
        </div>
        <p class="decision-summary__meta">${escapeHtml(evaluation.summary)}</p>
        ${activeTrip.notes ? `<div class="hero-trip-notes">${escapeHtml(activeTrip.notes)}</div>` : ''}
        ${bn ? `
          <div class="bottleneck-strip">
            <span class="bottleneck-strip__label">
              BOTTLENECK: ${escapeHtml(bn.leg.flight)} (${bn.eval.score !== null ? `${bn.eval.score}%` : '—'})${evaluation.primaryBranch && evaluation.primaryBranch.legs.length > 1 && evaluation.primaryBranch.score !== null ? ` • BRANCH: ${evaluation.primaryBranch.score}%` : ''}
            </span>
            <span class="mono">
              ${escapeHtml(bn.leg.origin)}→${escapeHtml(bn.leg.dest)}
              • Ratio ${bn.eval.ratio !== null ? `${bn.eval.ratio.toFixed(2)}x` : '—'}
              ${bn.leg.isLastFlightOut ? '• ⚠ LAST FLIGHT OUT' : ''}
            </span>
          </div>
        ` : ''}
      </div>
      <div class="decision-kpis">
        <div class="kpi-box kpi-box--go">
          <span class="kpi-box__val" style="color:var(--go-bright);">${evaluation.goCount}</span>
          <span class="kpi-box__lbl">GO</span>
        </div>
        <div class="kpi-box kpi-box--caution">
          <span class="kpi-box__val" style="color:var(--caution-bright);">${evaluation.marginalCount}</span>
          <span class="kpi-box__lbl">MARG</span>
        </div>
        <div class="kpi-box kpi-box--nogo">
          <span class="kpi-box__val" style="color:var(--nogo-bright);">${evaluation.nogoCount}</span>
          <span class="kpi-box__lbl">NO-GO</span>
        </div>
      </div>
    </div>

    ${heroBreakdownHtml}

    ${renderPlanSlotBar(evaluation.branches)}

    <div class="board-toolbar board-toolbar--unified">
      <div class="board-toolbar__primary">
        <div class="segmented" role="group" aria-label="Board view mode">
          <button id="view-mode-table" class="segmented__btn ${uiState.boardView === 'table' ? 'is-active' : ''}" type="button" data-view="table">Load Table</button>
          <button id="view-mode-tree" class="segmented__btn ${uiState.boardView === 'tree' ? 'is-active' : ''}" type="button" data-view="tree">Route Tree</button>
        </div>
        <button id="btn-add-leg-top" class="btn btn--sm btn--primary" type="button" data-action="add-leg-top">+ Add Leg</button>
        <button id="btn-open-auto-build" class="btn btn--sm btn--autobuild" type="button" data-action="open-auto-build" title="Scan AeroDataBox for nonstop & 1-stop connecting routes (Origin → Dest)">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7"/>
            <path d="M21 21l-4.35-4.35"/>
          </svg>
          <span>Auto-Build Routes</span>
          <span id="autobuild-key-pill" class="autobuild-pill-tag ${uiState.hasRapidApiKey ? '' : 'autobuild-pill-tag--missing'}">${uiState.hasRapidApiKey ? 'ADB' : 'KEY'}</span>
        </button>
        <button id="btn-schedule-api" class="btn btn--ghost btn--xs btn--icon-compact" type="button" data-action="open-schedule-api" title="Configure AeroDataBox RapidAPI or fallback Schedule API key" aria-label="Schedule API settings">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3"/>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
          </svg>
        </button>
      </div>
      <div class="board-toolbar__secondary">
        <div class="chip-row" role="group" aria-label="Filter route branches">
          <button type="button" class="filter-chip ${uiState.boardFilter === 'ALL' ? 'is-active' : ''}" data-filter="ALL">
            All Plans (${evaluation.branches.length})
          </button>
          <button type="button" class="filter-chip ${uiState.boardFilter === 'GO' ? 'is-active' : ''}" data-filter="GO">
            GO Only (${evaluation.goCount})
          </button>
          <button type="button" class="filter-chip ${uiState.boardFilter === 'PRIMARY' ? 'is-active' : ''}" data-filter="PRIMARY">
            Plan A Only
          </button>
        </div>
        <div class="board-toolbar__right">
          <button
            type="button"
            class="btn btn--subtle btn--sm ratio-key-trigger ${uiState.ratioKeyOpen ? 'is-active' : ''}"
            data-action="toggle-ratio-key"
            aria-expanded="${Boolean(uiState.ratioKeyOpen)}"
            aria-controls="ratio-key-drawer"
            title="Toggle Ratio & Load Scoring Key"
          >
            <span class="ratio-key-trigger__q" aria-hidden="true">?</span>
            <span>Ratio Key</span>
          </button>
          <button type="button" class="btn btn--subtle btn--sm" data-action="open-zed-drawer">
            ZED Partners
          </button>
        </div>
      </div>
    </div>

    ${renderRatioKeyDrawer(Boolean(uiState.ratioKeyOpen))}

    ${uiState.boardView === 'table'
      ? renderTableView(filteredBranches, activeTrip, state.airportStates, uiState.verifyingLegId || null, uiState.expandedScoreLegId || null, bestGoBranchName, { savedCarriers: state.zedCarriers || [], portalUrls: state.zedPortalUrls || null })
      : renderTreeView(filteredBranches, activeTrip, state.airportStates, bn?.leg?.id || null, uiState.verifyingLegId || null, uiState.expandedScoreLegId || null, bestGoBranchName, { savedCarriers: state.zedCarriers || [], portalUrls: state.zedPortalUrls || null })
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

  container.querySelectorAll('[data-action="add-plan-slot"]').forEach((btn) => {
    btn.addEventListener('click', () => handlers.onAddPlanSlot(btn.dataset.slot));
  });

  container.querySelectorAll('[data-action="delete-plan-slot"]').forEach((btn) => {
    const origLabel = btn.textContent;
    btn.addEventListener('click', () => {
      if (btn.dataset.confirmArmed === '1') {
        if (handlers.onDeletePlanSlot) {
          handlers.onDeletePlanSlot(btn.dataset.slot, btn.dataset.branch || '');
        }
        return;
      }
      btn.dataset.confirmArmed = '1';
      btn.textContent = btn.classList.contains('plan-pill__delete') ? 'Del?' : `Confirm Del ${btn.dataset.slot}?`;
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

  container.querySelectorAll('[data-inline-leg]').forEach((input) => {
    const legId = input.dataset.inlineLeg;
    const field = input.dataset.inlineField;
    const commitInline = () => {
      if (field === 'standbyPositions') {
        const slotInputs = [...container.querySelectorAll(
          `[data-inline-leg="${legId}"][data-inline-field="standbyPositions"]`
        )].sort((a, b) => (Number(a.dataset.posIndex) || 0) - (Number(b.dataset.posIndex) || 0));
        handlers.onUpdateLegInline(legId, field, slotInputs.map((el) => el.value));
        return;
      }
      handlers.onUpdateLegInline(legId, field, input.value);
    };
    input.addEventListener('change', commitInline);
    input.addEventListener('blur', commitInline);
  });

  container.querySelectorAll('[data-action="step-leg"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handlers.onStepLegField(btn.dataset.legId, btn.dataset.field, Number(btn.dataset.delta) || 0);
    });
  });
}
