import { expect, it } from 'vitest';
import { calendarDay, daysSince, readiness, readinessText } from './readiness';
import { painting, progress } from './painting';

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
it.each([
  [[], 0, 0, 5, 0],
  [[0], 1, 1.11, 4, 0],
  [[1], 0.968, 1.08, 4, 0],
  [range(4), 3.809, 4.23, 1, 0],
  [[1, 2, 3, 4], 3.686, 4.1, 1, 0],
  [range(5), 4.686, 5, 0, 1],
  [[1, 2, 3, 4, 5], 4.534, 5, 0, 0],
  [range(6), 5.534, 5, 0, 6],
  [[0, 2, 4, 6, 8], 4.401, 4.89, 1, 0],
  [[0, 2, 4, 6, 8, 10], 5.12, 5, 0, 3],
  [range(10), 8.659, 5, 0, 19],
  [range(30), 19.357, 5, 0, 44],
] as const)('computes readiness for %j', (days, score, rings, toGo, remaining) => {
  const state = readiness(days);
  expect(state.score).toBeCloseTo(score, 3);
  expect(state.rings).toBeCloseTo(rings, 2);
  expect(state).toMatchObject({ toGo, remaining, ready: toGo === 0 });
});
it('uses calendar boundaries across DST and travel', () => {
  const today = calendarDay(new Date(2026, 2, 9, 0, 20));
  expect(daysSince('2026-03-07', today)).toBe(2);
  expect(daysSince('2026-03-10', today)).toBe(0);
  expect(readinessText(readiness(range(5)), today, true, 5)).toEqual('Ready until Mar 10');
});
it('finishes before starting the next painting', () => {
  expect(progress(0)).toEqual({ index: 0, strokes: 0 });
  expect(progress(24)).toEqual({ index: 0, strokes: 24 });
  expect(progress(25)).toEqual({ index: 1, strokes: 1 });
  expect(painting('piece-0', 1)).not.toEqual(painting('piece-0'));
});
it.each([
  ['piece-0', 3, 2192608084],
  ['piece-1', 4, 1114944823],
  ['piece-2', 5, 1967294031],
  ['piece-4', 6, 3603267539],
  ['piece-5', 0, 114255465],
  ['piece-7', 1, 3642442745],
  ['piece-8', 2, 1212285423],
] as const)('preserves the complete ordered drawing for %s', (id, style, fingerprint) => {
  const art = painting(id);
  expect(art.style).toBe(style);
  expect(art.strokes).toHaveLength(24);
  let value = 0;
  for (const c of JSON.stringify(art)) value = (Math.imul(value, 31) + c.charCodeAt(0)) >>> 0;
  expect(value).toBe(fingerprint);
});

it('counts 23-hour New York days and uses the new local day after travel', () => {
  function local(instant: string, timeZone: string) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(new Date(instant));
    const field = (key: string) => Number(parts.find((p) => p.type === key)?.value);
    return calendarDay(new Date(field('year'), field('month') - 1, field('day')));
  }
  const ny = 'America/New_York';
  const before = local('2026-03-08T05:00:00Z', ny);
  const after = local('2026-03-09T04:00:00Z', ny);
  expect(after - before).toBe(1);
  expect(daysSince('2026-03-08', after)).toBe(1);
  const flight = '2026-03-09T01:20:00Z';
  expect(daysSince('2026-03-08', local(flight, ny))).toBe(0);
  expect(daysSince('2026-03-08', local(flight, 'Asia/Tokyo'))).toBe(1);
});
