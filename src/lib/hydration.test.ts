import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BOTTLES, bottleLabel, fillOf, formatMl, goalStreak, mergeBottles, parseMl, partsOf, shelfBottles,
  suggestWaterMl, totalMl, totalsByDate, waterGoalFor,
} from './hydration';
import type { Bottle } from '../types';

const bottle = (over: Partial<Bottle>): Bottle => ({
  id: 'bt_1', name: '', ml: 750, kind: 'tumbler', color: 'coral', order: 5, archived: false, updatedAt: 1, ...over,
});

describe('bottles', () => {
  it('shows the defaults until the user stores their own copy', () => {
    expect(shelfBottles([]).map(b => b.id)).toEqual(DEFAULT_BOTTLES.map(b => b.id));
    const mine = bottle({});
    const archived500 = { ...DEFAULT_BOTTLES[1], archived: true, updatedAt: 5 };
    expect(shelfBottles([mine, archived500]).map(b => b.id)).toEqual(['bt_default_300', 'bt_default_1000', 'bt_1']);
    expect(mergeBottles([archived500])).toHaveLength(3);
  });

  it('orders by order, then size', () => {
    const a = bottle({ id: 'a', order: -1, ml: 900 });
    const b = bottle({ id: 'b', order: -1, ml: 200 });
    expect(shelfBottles([a, b]).slice(0, 2).map(x => x.id)).toEqual(['b', 'a']);
  });

  it('labels a bottle by its name or its size and kind', () => {
    expect(bottleLabel(bottle({}))).toBe('750 ml tumbler');
    expect(bottleLabel(bottle({ name: ' Gym jug ' }))).toBe('Gym jug');
    expect(bottleLabel(DEFAULT_BOTTLES[2])).toBe('1 L bottle');
  });
});

describe('amounts', () => {
  it('formats ml and litres', () => {
    expect(formatMl(0)).toBe('0 ml');
    expect(formatMl(999)).toBe('999 ml');
    expect(formatMl(1000)).toBe('1 L');
    expect(formatMl(1250)).toBe('1.25 L');
    expect(formatMl(2500)).toBe('2.5 L');
  });

  it('parses whole ml in range', () => {
    expect(parseMl('500', 50, 3000)).toBe(500);
    expect(parseMl('49', 50, 3000)).toBeNull();
    expect(parseMl('', 50, 3000)).toBeNull();
    expect(parseMl('abc', 50, 3000)).toBeNull();
    expect(parseMl('250.4', 50, 3000)).toBe(250);
  });

  it('splits a bottle into parts', () => {
    expect(partsOf(500).map(p => p.ml)).toEqual([125, 250, 375]);
    expect(partsOf(330).map(p => p.ml)).toEqual([85, 165, 250]);
  });

  it('totals by day', () => {
    const logs = [{ date: 'a', ml: 300 }, { date: 'a', ml: 500 }, { date: 'b', ml: 1000 }];
    expect(totalMl(logs)).toBe(1800);
    expect(totalsByDate(logs).get('a')).toBe(800);
  });
});

describe('goal', () => {
  it('suggests 35 ml per kg, rounded to 250 ml', () => {
    expect(suggestWaterMl(70)).toBe(2500);
    expect(suggestWaterMl(82)).toBe(2750);
    expect(suggestWaterMl(null)).toBe(2500);
    expect(suggestWaterMl(400)).toBe(8000);
  });

  it("a coach's goal wins over the user's own", () => {
    const profile = { waterGoalMl: 2000 };
    expect(waterGoalFor(null, profile)).toEqual({ ml: 2000, by: 'self' });
    expect(waterGoalFor({ setByRole: 'trainer', waterMl: 3000, setByName: 'Subina' }, profile))
      .toEqual({ ml: 3000, by: 'coach', byName: 'Subina' });
    // A coach's target without water leaves the user's own goal in charge.
    expect(waterGoalFor({ setByRole: 'trainer' }, profile)).toEqual({ ml: 2000, by: 'self' });
    // Only a coach's target carries a water goal.
    expect(waterGoalFor({ setByRole: 'self', waterMl: 3000 }, null)).toBeNull();
    expect(waterGoalFor(null, { waterGoalMl: null })).toBeNull();
  });

  it('counts days in a row at the goal', () => {
    const totals = new Map([['2026-12-13', 2500], ['2026-12-14', 2600], ['2026-12-15', 2500], ['2026-12-16', 400]]);
    expect(goalStreak(totals, 2500, '2026-12-16')).toBe(3);
    totals.set('2026-12-16', 2500);
    expect(goalStreak(totals, 2500, '2026-12-16')).toBe(4);
    expect(goalStreak(totals, null, '2026-12-16')).toBe(0);
    expect(goalStreak(new Map(), 2500, '2026-12-16')).toBe(0);
  });

  it('fills the glass by share of the goal', () => {
    expect(fillOf(1250, 2500)).toBe(0.5);
    expect(fillOf(4000, 2500)).toBe(1);
    expect(fillOf(0, null)).toBe(0);
  });
});
