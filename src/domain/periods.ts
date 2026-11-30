/** Date ranges for reports. Ranges are [from, to) in local time; the Indian financial year runs April to March. */
export type PeriodKey = 'today' | 'week' | 'month' | 'last' | 'quarter' | 'fy' | 'lastfy' | 'all' | 'custom';

export const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This week' },
  { key: 'month', label: 'This month' },
  { key: 'last', label: 'Last month' },
  { key: 'quarter', label: 'This quarter' },
  { key: 'fy', label: 'This financial year' },
  { key: 'lastfy', label: 'Last financial year' },
  { key: 'all', label: 'All time' },
  { key: 'custom', label: 'Custom dates' },
];

export interface Range { from: number; to: number; label: string }

const d = (y: number, m: number, day = 1): number => new Date(y, m, day).getTime();
const fyStartYear = (now: Date): number => (now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1);
const fmtDay = (ts: number): string => new Date(ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export const rangeFor = (key: PeriodKey, now: Date = new Date(), custom?: { from?: string; to?: string }): Range => {
  const y = now.getFullYear();
  const m = now.getMonth();
  const endToday = d(y, m, now.getDate() + 1);
  let from = 0;
  let to = endToday;
  switch (key) {
    case 'today': from = d(y, m, now.getDate()); break;
    case 'week': { const back = (now.getDay() + 6) % 7; from = d(y, m, now.getDate() - back); break; }
    case 'month': from = d(y, m); break;
    case 'last': from = d(y, m - 1); to = d(y, m); break;
    case 'quarter': {
      // Financial quarters: Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar.
      const qStart = m - (((m - 3) % 3) + 3) % 3;
      from = d(y, qStart);
      break;
    }
    case 'fy': from = d(fyStartYear(now), 3); break;
    case 'lastfy': { const s = fyStartYear(now) - 1; from = d(s, 3); to = d(s + 1, 3); break; }
    case 'custom': {
      from = custom?.from ? new Date(`${custom.from}T00:00:00`).getTime() : 0;
      to = custom?.to ? new Date(`${custom.to}T00:00:00`).getTime() + 86400000 : endToday;
      break;
    }
    default: from = 0;
  }
  const label = key === 'all' ? 'All time' : `${from ? fmtDay(from) : 'Start'} to ${fmtDay(to - 1)}`;
  return { from, to, label };
};

/** The period of the same length just before this one, for "vs previous" comparisons. */
export const previousRange = (r: Range): Range => {
  const len = r.to - r.from;
  return { from: r.from - len, to: r.from, label: 'previous period' };
};

export const inRange = (r: Range, ts?: number | null): boolean => !!ts && ts >= r.from && ts < r.to;
export const dateInRange = (r: Range, s?: string | null): boolean => !!s && inRange(r, new Date(`${s}T12:00:00`).getTime());

/** Financial-year month buckets (Apr..Mar) or the last N calendar months, oldest first. */
export const lastMonths = (n: number, now: Date = new Date()): { key: string; label: string; from: number; to: number }[] =>
  Array.from({ length: n }, (_, i) => {
    const s = new Date(now.getFullYear(), now.getMonth() - (n - 1 - i), 1);
    const e = new Date(s.getFullYear(), s.getMonth() + 1, 1);
    return {
      key: `${s.getFullYear()}-${String(s.getMonth() + 1).padStart(2, '0')}`,
      label: s.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' }),
      from: s.getTime(),
      to: e.getTime(),
    };
  });
