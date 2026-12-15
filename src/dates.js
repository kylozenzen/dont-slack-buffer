// Time-zone-aware month math with no dependencies (uses Intl).

function zonedParts(date, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const out = {};
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return out; // { year, month (1-12), day, hour, minute, second }
}

// Milliseconds the zone is ahead of UTC at this instant (Chicago in winter = -6h).
function offsetMs(date, timeZone) {
  const p = zonedParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const whole = Math.floor(date.getTime() / 1000) * 1000;
  return asUtc - whole;
}

// The UTC instant for a wall-clock time in a zone.
export function zonedTimeToUtc(year, month, day, hour, minute, second, timeZone) {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  const off1 = offsetMs(new Date(guess), timeZone);
  let result = guess - off1;
  const off2 = offsetMs(new Date(result), timeZone);
  if (off2 !== off1) result = guess - off2; // crossed a DST change
  return new Date(result);
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

// Calendar month containing `now` in `timeZone`, shifted back `monthsBack` months.
export function monthRange(now, timeZone, monthsBack = 0) {
  const p = zonedParts(now, timeZone);
  let year = p.year;
  let month = p.month - monthsBack;
  while (month < 1) { month += 12; year -= 1; }
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const start = zonedTimeToUtc(year, month, 1, 0, 0, 0, timeZone);
  const nextStart = zonedTimeToUtc(nextYear, nextMonth, 1, 0, 0, 0, timeZone);
  const end = new Date(nextStart.getTime() - 1);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    year,
    month,
    label: `${MONTHS[month - 1]} ${year}`,
    start,
    end,
    daysInMonth,
  };
}

// Share of the month that has passed at `now` (0..1).
export function elapsedFraction(range, now) {
  const total = range.end.getTime() + 1 - range.start.getTime();
  const done = now.getTime() - range.start.getTime();
  return Math.min(1, Math.max(0, done / total));
}

// "2026-12-24" from a Slack datepicker -> noon that day in the zone, as ISO.
export function dateStringToNoonIso(dateStr, timeZone) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || '');
  if (!m) return null;
  return zonedTimeToUtc(Number(m[1]), Number(m[2]), Number(m[3]), 12, 0, 0, timeZone).toISOString();
}

// "Dec 2" for a post date, in the zone.
export function shortDate(iso, timeZone) {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric' }).format(new Date(iso));
}
