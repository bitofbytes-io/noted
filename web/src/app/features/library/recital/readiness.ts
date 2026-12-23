export const HALF_LIFE_DAYS = 21;
export const READY_SCORE = 4.5;

export function calendarDay(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
}

export function dateDay(iso: string): number {
  const [year, month, day] = iso.split('-').map(Number);
  return Date.UTC(year, month - 1, day) / 86400000;
}

export function daysSince(iso: string, today: number) {
  return Math.max(0, today - dateDay(iso));
}

export function readiness(daysAgo: readonly number[]) {
  const score = daysAgo.reduce((s, d) => s + 0.5 ** (d / HALF_LIFE_DAYS), 0);
  const ready = score >= READY_SCORE;
  let next = score,
    toGo = 0;
  while (next < READY_SCORE && toGo < 20) {
    if (toGo || daysAgo.includes(0)) next *= 0.5 ** (1 / HALF_LIFE_DAYS);
    next++;
    toGo++;
  }
  return {
    score,
    ready,
    toGo,
    rings: Math.min(5, (score * 5) / READY_SCORE),
    remaining: ready ? Math.floor(HALF_LIFE_DAYS * Math.log2(score / READY_SCORE)) : 0,
  };
}

export function readinessText(
  state: ReturnType<typeof readiness>,
  today: number,
  opened: boolean,
  count: number,
) {
  if (state.ready) {
    const until = new Date((today + state.remaining) * 86400000);
    return (
      'Ready until ' +
      until.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })
    );
  }
  if (!count) return opened ? '' : 'Never played';
  return state.toGo + (state.toGo === 1 ? ' practice' : ' practices') + ' to go';
}
