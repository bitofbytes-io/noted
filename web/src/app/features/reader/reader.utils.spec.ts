import { describe, expect, it } from 'vitest';
import {
  halfTurnFromPosition,
  halfTurnPosition,
  lastHalfTurnPosition,
  loadSpreadPreference,
  nextSpreadPreference,
  pageDeltaForKey,
  saveSpreadPreference,
  spreadActive,
  spreadStartPage,
  trackFinePointerMovement,
} from './reader.utils';

describe('half-turn helpers', () => {
  it('maps pages and half steps to positions and back', () => {
    expect(halfTurnPosition(1, false)).toBe(0);
    expect(halfTurnPosition(1, true)).toBe(1);
    expect(halfTurnPosition(3, false)).toBe(4);
    expect(halfTurnFromPosition(5)).toEqual({ page: 3, turned: true });
    expect(halfTurnFromPosition(4)).toEqual({ page: 3, turned: false });
    expect(lastHalfTurnPosition(3)).toBe(4);
    expect(lastHalfTurnPosition(1)).toBe(0);
  });

  it('round-trips a stored half-turn choice', () => {
    const store = new Map<string, string>();
    saveSpreadPreference('half', { setItem: (key, value) => void store.set(key, value) });
    expect(loadSpreadPreference({ getItem: (key) => store.get(key) ?? null })).toBe('half');
  });
});

describe('spread helpers', () => {
  it.each([
    ['auto', 1366, 1024, 4, true],
    ['auto', 1024, 1366, 4, false],
    ['auto', 899, 500, 4, false],
    ['auto', 900, 500, 4, true],
    ['single', 1366, 1024, 4, false],
    ['spread', 1024, 1366, 4, true],
    ['spread', 1366, 1024, 1, false],
    ['half', 1366, 1024, 4, false],
  ] as const)('checks %s at %i × %i with %i pages', (choice, width, height, pages, expected) => {
    expect(spreadActive(choice, width, height, pages)).toBe(expected);
  });

  it('starts every spread on an odd page', () => {
    expect([1, 2, 3, 4, 5].map(spreadStartPage)).toEqual([1, 1, 3, 3, 5]);
  });

  it('cycles auto, single, spread, half turn', () => {
    expect(nextSpreadPreference('auto')).toBe('single');
    expect(nextSpreadPreference('single')).toBe('spread');
    expect(nextSpreadPreference('spread')).toBe('half');
    expect(nextSpreadPreference('half')).toBe('auto');
  });

  it('falls back to auto for a missing, unknown or unreadable choice', () => {
    expect(loadSpreadPreference({ getItem: () => null })).toBe('auto');
    expect(loadSpreadPreference({ getItem: () => 'wide' })).toBe('auto');
    expect(
      loadSpreadPreference({
        getItem: () => {
          throw new Error('blocked');
        },
      }),
    ).toBe('auto');
  });

  it('round-trips the choice and ignores storage that refuses writes', () => {
    const store = new Map<string, string>();
    saveSpreadPreference('spread', { setItem: (key, value) => void store.set(key, value) });
    expect(loadSpreadPreference({ getItem: (key) => store.get(key) ?? null })).toBe('spread');
    expect(() =>
      saveSpreadPreference('single', {
        setItem: () => {
          throw new Error('quota');
        },
      }),
    ).not.toThrow();
  });
});

describe('pageDeltaForKey', () => {
  it('maps keyboard and pedal-style navigation keys', () => {
    expect(pageDeltaForKey('PageDown')).toBe(1);
    expect(pageDeltaForKey('ArrowRight')).toBe(1);
    expect(pageDeltaForKey('PageUp')).toBe(-1);
    expect(pageDeltaForKey('Escape')).toBe(0);
  });
});

describe('trackFinePointerMovement', () => {
  const pointer = (pointerType: string, clientX: number) => ({ pointerType, clientX, clientY: 30 });

  it.each([
    ['mouse', 25, true],
    ['pen', 24, true],
    ['mouse', 20, false],
  ] as const)('tracks %s moving from 20 to %i', (type, x, moved) => {
    expect(trackFinePointerMovement(pointer(type, 20), pointer(type, x)).moved).toBe(moved);
  });

  it('accumulates successive sub-threshold moves until they qualify', () => {
    let baseline = trackFinePointerMovement(undefined, pointer('mouse', 20)).baseline;
    for (const x of [21, 22]) {
      const tracking = trackFinePointerMovement(baseline, pointer('mouse', x));
      expect(tracking).toEqual({ baseline: pointer('mouse', 20), moved: false });
      baseline = tracking.baseline;
    }
    const moved = pointer('mouse', 23);
    expect(trackFinePointerMovement(baseline, moved)).toEqual({ baseline: moved, moved: true });
  });

  it('resets the baseline on touch panning and changes of pointer type', () => {
    const touch = trackFinePointerMovement(pointer('mouse', 20), pointer('touch', 120));
    expect(touch).toEqual({ baseline: undefined, moved: false });

    const mouse = trackFinePointerMovement(touch.baseline, pointer('mouse', 120));
    expect(mouse).toEqual({ baseline: pointer('mouse', 120), moved: false });

    const pen = pointer('pen', 220);
    expect(trackFinePointerMovement(mouse.baseline, pen)).toEqual({ baseline: pen, moved: false });
  });
});
