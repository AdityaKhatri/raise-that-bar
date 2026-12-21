import { describe, expect, it } from 'vitest';
import { topProteinMeal } from '../../functions/src/shared/stats';
import {
  bottlePlan, commentCopy, cut, dayFoodLabel, foodEveningCopy, foodNoonCopy, foodsFor, formatMl, inSentence,
  proteinCopy, rotate, usualMeals, waterBehindCopy, waterNothingCopy, PROTEIN_FOODS,
} from '../../functions/src/shared/pushCopy';

const seed = { uid: 'u1', date: '2026-12-21' };
const nextDay = { uid: 'u1', date: '2026-12-22' };

describe('rotate', () => {
  it('never repeats on the next day', () => {
    const items = ['a', 'b', 'c'];
    for (let d = 1; d < 28; d++) {
      const date = `2026-12-${String(d).padStart(2, '0')}`;
      const next = `2026-12-${String(d + 1).padStart(2, '0')}`;
      expect(rotate(items, { uid: 'x', date, salt: 's' })).not.toBe(rotate(items, { uid: 'x', date: next, salt: 's' }));
    }
  });
});

describe('text helpers', () => {
  it('formats amounts like the water card', () => {
    expect(formatMl(750)).toBe('750 ml');
    expect(formatMl(1500)).toBe('1.5 L');
    expect(formatMl(2000)).toBe('2 L');
  });
  it('lowercases a meal name only when it reads as a sentence', () => {
    expect(inSentence('Eggs and curd')).toBe('eggs and curd');
    expect(inSentence('KFC bucket')).toBe('KFC bucket');
    expect(inSentence('dal bhat')).toBe('dal bhat');
  });
  it('cuts long comments at a word', () => {
    expect(cut('short')).toBe('short');
    const long = 'word '.repeat(60);
    const out = cut(long);
    expect(out.length).toBeLessThanOrEqual(160);
    expect(out.endsWith('word…')).toBe(true);
  });
});

describe('copy style', () => {
  it('has no exclamation marks, emoji or "lunch"', () => {
    const all = [
      ...[0, 1, 2, 3].map(i => waterNothingCopy(2500, { uid: `u${i}`, date: '2026-12-21' })),
      ...[0, 1, 2, 3].map(i => waterNothingCopy(null, { uid: `u${i}`, date: '2026-12-21' })),
      ...[0, 1, 2, 3].map(i => foodNoonCopy({ uid: `u${i}`, date: '2026-12-21' })),
      ...[0, 1, 2].map(i => waterBehindCopy(900, 2500, { ml: 1000, kind: 'bottle' }, { uid: `u${i}`, date: '2026-12-21' })),
    ];
    for (const c of all) {
      const text = `${c.title} ${c.body}`;
      expect(text).not.toMatch(/!|lunch|katori|khaja/i);
      expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });
});

describe('water', () => {
  it('names the goal when there is one', () => {
    const c = waterNothingCopy(2500, seed);
    expect(c.title.length).toBeGreaterThan(0);
    const bodies = [0, 1, 2, 3].map(i => waterNothingCopy(null, { uid: `u${i}`, date: '2026-12-21' }).body);
    for (const b of bodies) expect(b).not.toMatch(/goal|L to go/);
  });

  it('plans with the bottle', () => {
    const b = { ml: 1000, kind: 'bottle' };
    expect(bottlePlan(800, b)).toBe('One 1 L bottle gets you there.');
    expect(bottlePlan(1600, b)).toBe('Your 1 L bottle now and another with dinner gets you there.');
    expect(bottlePlan(3000, b)).toBe('Your 1 L bottle now and another with dinner gets you most of the way.');
    expect(bottlePlan(3000, { ml: 300, kind: 'glass' })).toBe('Keep your 300 ml glass nearby this evening.');
  });
});

describe('food', () => {
  const evening = (over: Partial<Parameters<typeof foodEveningCopy>[0]> = {}) =>
    foodEveningCopy({ meals: 2, pending: 0, loggedSinceAfternoon: true, protein: null, ...over }, seed);

  it('gives protein ideas when short by 10 g or more', () => {
    const c = evening({ protein: { eaten: 52, target: 90, diet: 'egg', usual: [] } })!;
    expect(`${c.title} ${c.body}`).toMatch(/protein/);
    expect(evening({ protein: { eaten: 85, target: 90, diet: 'egg', usual: [] } })).toBeNull();
  });

  it('asks for estimates first when meals are pending', () => {
    expect(evening({ pending: 3, protein: { eaten: 10, target: 90, diet: null, usual: [] } })!.title).toBe('3 meals waiting for an estimate');
    expect(evening({ pending: 1 })!.title).toBe('1 meal waiting for an estimate');
  });

  it('asks for the afternoon when nothing was logged since 15:00, else says nothing', () => {
    expect(evening({ loggedSinceAfternoon: false })).not.toBeNull();
    expect(evening()).toBeNull();
  });

  it('does not count an empty day as short on protein', () => {
    const c = evening({ meals: 0, loggedSinceAfternoon: false, protein: { eaten: 0, target: 90, diet: null, usual: [] } })!;
    expect(c.body).not.toMatch(/protein/);
  });
});

describe('protein ideas', () => {
  it('respect the diet: vegetarians never see eggs or meat', () => {
    for (const f of foodsFor('veg')) expect(f.diet).toBe('veg');
    expect(foodsFor(null).some(f => f.diet === 'egg')).toBe(true);
    expect(foodsFor(null).some(f => f.diet === 'nonveg')).toBe(false);
    expect(foodsFor('nonveg')).toHaveLength(PROTEIN_FOODS.length);
    for (let d = 1; d <= 28; d++) {
      const c = proteinCopy({ eaten: 30, target: 90, diet: 'veg', usual: [] }, { uid: 'v', date: `2026-12-${String(d).padStart(2, '0')}` });
      expect(c.body).not.toMatch(/egg|chicken|fish|mutton|sukuti/);
    }
  });

  it('has no beef or pork, and writes grams', () => {
    for (const f of PROTEIN_FOODS) expect(f.text).not.toMatch(/beef|pork/i);
    expect(proteinCopy({ eaten: 70, target: 90, diet: 'egg', usual: [] }, seed).body).toMatch(/~\d+ g protein/);
  });

  it('suggests foods that fit a small gap', () => {
    for (let d = 1; d <= 28; d++) {
      const c = proteinCopy({ eaten: 78, target: 90, diet: 'nonveg', usual: [] }, { uid: 'n', date: `2026-12-${String(d).padStart(2, '0')}` });
      for (const m of c.body.matchAll(/~(\d+) g protein/g)) expect(Number(m[1])).toBeLessThanOrEqual(17);
    }
  });

  it('prefers a meal the user often has', () => {
    const usual = [{ name: 'Eggs and curd', protein: 21, times: 4 }];
    expect(proteinCopy({ eaten: 52, target: 90, diet: 'egg', usual }, seed).body)
      .toBe('Your usual eggs and curd (~21 g protein) would get you over halfway.');
    expect(proteinCopy({ eaten: 75, target: 90, diet: 'egg', usual }, seed).body)
      .toBe('Your usual eggs and curd (~21 g protein) would cover it.');
  });

  it('changes the foods from one day to the next', () => {
    const a = proteinCopy({ eaten: 40, target: 90, diet: 'egg', usual: [] }, seed);
    const b = proteinCopy({ eaten: 40, target: 90, diet: 'egg', usual: [] }, nextDay);
    expect(a.body).not.toBe(b.body);
  });
});

describe('usualMeals', () => {
  it('keeps daily top meals seen twice in the last 30 days, most often first', () => {
    const days = {
      '2026-12-01': { top: { name: 'Chicken sekuwa', protein: 30 } },
      '2026-12-10': { top: { name: 'chicken  sekuwa', protein: 28 } },
      '2026-12-12': { top: { name: 'Eggs and curd', protein: 21 } },
      '2026-12-15': { top: { name: 'Eggs and curd', protein: 21 } },
      '2026-12-18': { top: { name: 'Eggs and curd', protein: 22 } },
      '2026-12-19': { top: { name: 'Paneer', protein: 18 } },
      '2026-11-01': { top: { name: 'Paneer', protein: 18 } },
      '2026-12-21': { top: { name: 'Paneer', protein: 18 } },
      '2026-12-20': {},
    };
    expect(usualMeals(days, '2026-12-21')).toEqual([
      { name: 'Eggs and curd', protein: 22, times: 3 },
      { name: 'chicken  sekuwa', protein: 28, times: 2 },
    ]);
  });
});

describe('comments', () => {
  it('names the coach and what they commented on', () => {
    expect(commentCopy('Subina', { kind: 'session', workoutName: 'Upper Body A' }, 'Good depth on the squats.'))
      .toEqual({ title: 'Subina commented on Upper Body A', body: 'Good depth on the squats.' });
    expect(commentCopy('Subina', { kind: 'day', label: dayFoodLabel('2026-12-21', '2026-12-21') }, 'Nice protein').title)
      .toBe("Subina commented on today's food");
  });

  it('counts a burst', () => {
    expect(commentCopy('Subina', { kind: 'day', label: 'x' }, 'Latest', { count: 3, sameAuthor: true }).title).toBe('Subina left 3 comments');
    expect(commentCopy('Ravi', { kind: 'day', label: 'x' }, 'Latest', { count: 2, sameAuthor: false }).title).toBe('2 new comments from your coaches');
  });

  it('labels days', () => {
    expect(dayFoodLabel('2026-12-20', '2026-12-21')).toBe("yesterday's food");
    expect(dayFoodLabel('2026-12-15', '2026-12-21')).toBe("Tuesday's food");
    expect(dayFoodLabel('2026-12-08', '2026-12-21')).toBe('your food on 8 Dec');
    expect(dayFoodLabel('2026-12-23', '2026-12-21')).toBe('your food on 23 Dec');
  });
});

describe('topProteinMeal (stats trigger)', () => {
  it('is the estimated, named meal with the most protein, from 10 g', () => {
    expect(topProteinMeal([
      { date: '2026-12-21', kcal: 400, protein: 12, name: 'Dal bhat' },
      { date: '2026-12-21', kcal: 300, protein: 25, name: 'Chicken sekuwa' },
      { date: '2026-12-21', kcal: 300, protein: 40, name: 'Big pending meal', estimateState: 'pending' },
      { date: '2026-12-21', kcal: 300, protein: 50, name: 'Deleted', deleted: true },
    ])).toEqual({ name: 'Chicken sekuwa', protein: 25 });
    expect(topProteinMeal([{ date: '2026-12-21', kcal: 100, protein: 9, name: 'Tea' }])).toBeNull();
    expect(topProteinMeal([{ date: '2026-12-21', kcal: 100, protein: 20, name: '', aiDescription: '2 eggs and toast' }]))
      .toEqual({ name: '2 eggs and toast', protein: 20 });
  });
});
