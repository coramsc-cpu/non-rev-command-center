/**
 * One-click native pop-up calendar trigger for all <input type="date"> fields.
 * Calls input.showPicker() safely on click and focus so clicking anywhere inside
 * the date field opens the pop-up calendar grid without throwing on unsupported browsers.
 */

const lastTriggered = new WeakMap();

export function normalizeDateISO(value) {
  if (value === null || value === undefined) return '';
  const str = String(value).trim();
  if (!str) return '';

  // Already YYYY-MM-DD (or leading YYYY-MM-DD in an ISO timestamp)
  const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1900 && y <= 2100) {
      return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    }
  }

  // Attempt safe Date parse fallback for legacy human-formatted strings
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    const yyyy = parsed.getUTCFullYear();
    const mm = String(parsed.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(parsed.getUTCDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  return '';
}

export function openDatePicker(input) {
  if (!input || input.type !== 'date' || input.disabled || input.readOnly) return false;
  if (typeof input.showPicker !== 'function') return false;

  const now = Date.now();
  const prev = lastTriggered.get(input) || 0;
  if (now - prev < 220) return false;
  lastTriggered.set(input, now);

  try {
    input.showPicker();
    return true;
  } catch {
    // Gracefully fall back to browser's default date input interaction
    return false;
  }
}

/**
 * Attach delegated click and focus handlers once at document level so every
 * current and dynamically-rendered <input type="date"> opens on click/focus.
 */
export function initGlobalDatePickers(root = document) {
  if (!root || typeof root.addEventListener !== 'function') return;

  root.addEventListener('click', (event) => {
    const target = event.target;
    if (target && target.tagName === 'INPUT' && target.type === 'date') {
      openDatePicker(target);
    }
  });

  root.addEventListener('focusin', (event) => {
    const target = event.target;
    if (target && target.tagName === 'INPUT' && target.type === 'date') {
      openDatePicker(target);
    }
  });
}
