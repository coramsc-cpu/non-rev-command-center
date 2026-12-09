/**
 * Dual UTC (Zulu) / Local Aviation Clock
 */

function pad(n) {
  return String(n).padStart(2, '0');
}

function getLocalTzShort(date) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(date);
    const tzPart = parts.find((p) => p.type === 'timeZoneName');
    return tzPart ? tzPart.value.toUpperCase() : 'LCL';
  } catch {
    return 'LCL';
  }
}

export function startAviationClock() {
  const utcEl = document.getElementById('clock-utc');
  const localEl = document.getElementById('clock-local');
  const tzEl = document.getElementById('clock-local-tz');

  let lastTzMinute = -1;

  function tick() {
    const now = new Date();
    const utcStr = `${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}:${pad(now.getUTCSeconds())}Z`;
    const localStr = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

    if (utcEl) utcEl.textContent = utcStr;
    if (localEl) localEl.textContent = localStr;
    const curMinute = now.getMinutes();
    if (tzEl && curMinute !== lastTzMinute) {
      lastTzMinute = curMinute;
      tzEl.textContent = getLocalTzShort(now);
    }
  }

  tick();
  return setInterval(tick, 1000);
}
