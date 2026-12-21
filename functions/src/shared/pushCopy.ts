// What push notifications say (docs/spec/notifications.md §4–§6, §8). Pure
// TypeScript with no imports, so the functions send it and the app's tests
// check it. Friendly and short: no exclamation marks, emoji, puns or guilt.

export interface PushCopy {
  title: string;
  body: string;
}

export type Diet = 'veg' | 'egg' | 'nonveg';

// ─── Picking variants ─────────────────────────────────────────────────────────

/** FNV-1a: a stable number per user, so two people don't get the same line on the same day. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function dayNumber(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/**
 * The variant for this user on this date. Moves on by one each day, so a line
 * never comes back the next day (with two or more to pick from).
 */
export function rotate<T>(items: readonly T[], seed: { uid: string; date: string; salt: string }): T {
  return items[(hash(`${seed.uid}|${seed.salt}`) + dayNumber(seed.date)) % items.length];
}

// ─── Amounts ──────────────────────────────────────────────────────────────────

/** As the water card shows them (src/lib/hydration.ts formatMl): "750 ml", "1.5 L". */
export function formatMl(ml: number): string {
  const v = Math.round(ml);
  if (Math.abs(v) < 1000) return `${v} ml`;
  return `${Number((v / 1000).toFixed(2))} L`;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A meal name inside a sentence: "Eggs and curd" → "eggs and curd"; "KFC" and "dal bhat" stay as they are. */
export function inSentence(name: string): string {
  return /^[A-Z][a-z]/.test(name) ? name.charAt(0).toLowerCase() + name.slice(1) : name;
}

/** Cut to `max` characters at a word, with an ellipsis. */
export function cut(text: string, max = 160): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const head = t.slice(0, max - 1);
  const space = head.lastIndexOf(' ');
  return `${(space > max * 0.6 ? head.slice(0, space) : head).trimEnd()}…`;
}

// ─── Water (§4.1) ─────────────────────────────────────────────────────────────

export interface BottleLike {
  ml: number;
  kind: string;
}

export const DEFAULT_BOTTLE: BottleLike = { ml: 500, kind: 'bottle' };

/** 14:00, nothing logged today. */
export function waterNothingCopy(goalMl: number | null, seed: { uid: string; date: string }): PushCopy {
  const goal = goalMl ? formatMl(goalMl) : null;
  const pool: PushCopy[] = goal
    ? [
        { title: 'Had any water yet?', body: `Nothing logged today. Your goal is ${goal}.` },
        { title: 'No water logged today', body: `Start with a glass now. ${goal} to go.` },
        { title: 'Time for some water', body: "You haven't logged any today. Tap a bottle when you drink." },
        { title: 'Did you drink water this morning?', body: `Log it now if you did. Your goal is ${goal}.` },
      ]
    : [
        { title: 'Had any water yet?', body: 'Nothing logged today. Tap a bottle when you drink.' },
        { title: 'No water logged today', body: 'Start with a glass now.' },
        { title: 'Time for some water', body: "You haven't logged any today. Tap a bottle when you drink." },
        { title: 'Did you drink water this morning?', body: 'Log it now if you did.' },
      ];
  return rotate(pool, { ...seed, salt: 'water1' });
}

/** What the evening's bottles look like: "Your 1 L bottle now and another with dinner gets you there." */
export function bottlePlan(leftMl: number, bottle: BottleLike): string {
  const name = `${formatMl(bottle.ml)} ${bottle.kind}`;
  const n = Math.ceil(leftMl / bottle.ml);
  if (n <= 1) return `One ${name} gets you there.`;
  if (n === 2) return `Your ${name} now and another with dinner gets you there.`;
  return 2 * bottle.ml >= 0.6 * leftMl
    ? `Your ${name} now and another with dinner gets you most of the way.`
    : `Keep your ${name} nearby this evening.`;
}

/** 18:00, under half of the goal. */
export function waterBehindCopy(
  sofarMl: number, goalMl: number, bottle: BottleLike, seed: { uid: string; date: string },
): PushCopy {
  const sofar = formatMl(sofarMl);
  const goal = formatMl(goalMl);
  const left = Math.max(0, goalMl - sofarMl);
  const plan = bottlePlan(left, bottle);
  return rotate<PushCopy>([
    { title: `${sofar} of ${goal} so far`, body: plan },
    { title: `${formatMl(left)} of water to go`, body: plan },
    { title: `Water: ${sofar} of ${goal}`, body: `There's still time. ${plan}` },
  ], { ...seed, salt: 'water2' });
}

// ─── Food (§4.2) ──────────────────────────────────────────────────────────────

/** 12:00, no meal logged today. Many eat dal-bhat at 9–10 am, so never "lunch". */
export function foodNoonCopy(seed: { uid: string; date: string }): PushCopy {
  return rotate<PushCopy>([
    { title: 'What did you eat this morning?', body: 'Log it while you remember. A short description is enough.' },
    { title: 'Dal-bhat this morning?', body: 'Add it now. A short description is enough and the numbers come later.' },
    { title: 'Nothing logged today yet', body: "Add your morning meal and tea while they're fresh." },
    { title: "Add what you've eaten so far", body: 'A few words per meal is enough. The estimate comes after.' },
  ], { ...seed, salt: 'food1' });
}

export interface ProteinFood {
  /** As written in a message. */
  text: string;
  protein: number;
  diet: Diet;
}

/** Rounded estimates (§5). No beef and no pork. */
export const PROTEIN_FOODS: readonly ProteinFood[] = [
  { text: '2 boiled eggs', protein: 12, diet: 'egg' },
  { text: 'a 2-egg omelette', protein: 12, diet: 'egg' },
  { text: 'a cup of curd', protein: 9, diet: 'veg' },
  { text: 'a glass of milk', protein: 8, diet: 'veg' },
  { text: 'an extra cup of thick dal', protein: 10, diet: 'veg' },
  { text: 'a cup of chickpeas', protein: 14, diet: 'veg' },
  { text: 'a cup of kidney beans', protein: 15, diet: 'veg' },
  { text: 'a cup of kwati', protein: 10, diet: 'veg' },
  { text: 'half a cup of roasted soybeans', protein: 16, diet: 'veg' },
  { text: '100 g of paneer', protein: 18, diet: 'veg' },
  { text: 'a handful of peanuts', protein: 7, diet: 'veg' },
  { text: '100 g of chicken (sekuwa, choila or curry)', protein: 25, diet: 'nonveg' },
  { text: '100 g of fish', protein: 20, diet: 'nonveg' },
  { text: '100 g of mutton', protein: 25, diet: 'nonveg' },
  { text: 'a handful of buff sukuti', protein: 15, diet: 'nonveg' },
];

const ALLOWED: Record<Diet, readonly Diet[]> = { veg: ['veg'], egg: ['veg', 'egg'], nonveg: ['veg', 'egg', 'nonveg'] };

/** Until the user picks a diet: vegetarian and eggs. */
export const DEFAULT_DIET: Diet = 'egg';

export function foodsFor(diet: Diet | null | undefined): ProteinFood[] {
  const allowed = ALLOWED[diet ?? DEFAULT_DIET];
  return PROTEIN_FOODS.filter(f => allowed.includes(f.diet));
}

const withGrams = (f: { text: string; protein: number }) => `${f.text} (~${Math.round(f.protein)} g protein)`;

/** A meal the user logs again and again (§8), from the stats doc's daily top meals. */
export interface UsualMeal {
  name: string;
  protein: number;
  times: number;
}

/**
 * Meals that were a day's highest-protein meal at least twice in the 30 days
 * before `today`, most often first. `days` is the nutrition stats doc's map.
 */
export function usualMeals(days: Record<string, { top?: { name?: unknown; protein?: unknown } }>, today: string): UsualMeal[] {
  const from = dayNumber(today) - 30;
  const to = dayNumber(today);
  const byKey = new Map<string, { name: string; protein: number; times: number; last: number }>();
  for (const [date, day] of Object.entries(days)) {
    const top = day?.top;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !top || typeof top.name !== 'string' || typeof top.protein !== 'number') continue;
    const n = dayNumber(date);
    if (n < from || n >= to) continue;
    const key = top.name.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!key) continue;
    const cur = byKey.get(key);
    if (!cur) byKey.set(key, { name: top.name.trim(), protein: top.protein, times: 1, last: n });
    else {
      cur.times++;
      if (n > cur.last) Object.assign(cur, { name: top.name.trim(), protein: top.protein, last: n });
    }
  }
  return [...byKey.values()]
    .filter(m => m.times >= 2)
    .sort((a, b) => b.times - a.times || b.protein - a.protein)
    .map(({ name, protein, times }) => ({ name, protein: Math.round(protein), times }));
}

export interface ProteinInput {
  eaten: number;
  target: number;
  diet: Diet | null | undefined;
  usual: UsualMeal[];
}

/** 19:30 with protein at least 10 g short (§5). */
export function proteinCopy(p: ProteinInput, seed: { uid: string; date: string }): PushCopy {
  const gap = Math.round(p.target - p.eaten);
  const title = rotate([
    `${gap} g of protein to go`,
    `Protein: ${Math.round(p.eaten)} of ${Math.round(p.target)} g`,
    'A bit short on protein today',
  ], { ...seed, salt: 'protein-title' });

  const foods = foodsFor(p.diet);
  const fits = (f: { protein: number }) => f.protein <= gap + 5;
  const firstPool = gap >= 30 ? foods.filter(f => f.protein >= 15) : foods.filter(fits);
  const pool = firstPool.length > 0 ? firstPool : foods;

  const usual = p.usual.find(m => m.protein >= 8 && m.protein <= gap + 10);
  if (usual) {
    const second = rotate(foods.filter(fits).length > 0 ? foods.filter(fits) : foods, { ...seed, salt: 'protein-2' });
    const meal = `${inSentence(usual.name)} (~${usual.protein} g protein)`;
    const body = usual.protein >= gap ? `Your usual ${meal} would cover it.`
      : usual.protein >= gap / 2 ? `Your usual ${meal} would get you over halfway.`
        : `Your usual ${meal} and ${withGrams(second)} would help.`;
    return { title, body };
  }

  const food1 = rotate(pool, { ...seed, salt: 'protein-1' });
  const rest = foods.filter(f => f !== food1 && (gap >= 30 || fits(f)));
  const food2 = rest.length > 0 ? rotate(rest, { ...seed, salt: 'protein-2' }) : null;
  if (!food2) return { title, body: `${capitalize(withGrams(food1))} with dinner would help.` };
  const bodies = [
    `With dinner: ${withGrams(food1)} or ${withGrams(food2)}.`,
    `Easy adds tonight: ${withGrams(food1)} and ${withGrams(food2)}.`,
  ];
  if (food1.protein >= 0.6 * gap) bodies.push(`${capitalize(withGrams(food1))} with dinner would cover most of it.`);
  return { title, body: rotate(bodies, { ...seed, salt: 'protein-body' }) };
}

export interface EveningInput {
  /** Live meals today. */
  meals: number;
  pending: number;
  /** A meal was created after 15:00 local. */
  loggedSinceAfternoon: boolean;
  /** Protein is shown to the user and they have a target; null otherwise. */
  protein: ProteinInput | null;
}

/** 19:30: protein short, else meals waiting, else nothing since 15:00, else nothing (§4.2). */
export function foodEveningCopy(e: EveningInput, seed: { uid: string; date: string }): PushCopy | null {
  if (e.protein && e.meals > 0 && e.pending === 0 && e.protein.target - e.protein.eaten >= 10) {
    return proteinCopy(e.protein, seed);
  }
  if (e.pending > 0) {
    return {
      title: e.pending === 1 ? '1 meal waiting for an estimate' : `${e.pending} meals waiting for an estimate`,
      body: "Estimate them to see today's protein and calories.",
    };
  }
  if (!e.loggedSinceAfternoon) {
    return rotate<PushCopy>([
      { title: 'Log the rest of today', body: 'Add your afternoon snack now and dinner after you eat.' },
      { title: 'Afternoon snack?', body: 'Add it now. Dinner can go in after you eat.' },
      { title: "Catch up on today's food", body: 'A few words per meal is enough. The estimate comes after.' },
    ], { ...seed, salt: 'food2' });
  }
  return null;
}

// ─── Comments (§6) ────────────────────────────────────────────────────────────

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "today's food", "yesterday's food", "Tuesday's food" within the week, else "your food on 18 Dec". */
export function dayFoodLabel(date: string, today: string): string {
  const diff = dayNumber(today) - dayNumber(date);
  if (diff === 0) return "today's food";
  if (diff === 1) return "yesterday's food";
  const [y, m, d] = date.split('-').map(Number);
  if (diff > 1 && diff < 7) return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}'s food`;
  return `your food on ${d} ${MONTHS[m - 1]}`;
}

export type CommentOn = { kind: 'session'; workoutName: string } | { kind: 'day'; label: string };

/** One comment, or the latest of a burst: `count` comments within 10 minutes, `sameAuthor` when one coach wrote them all. */
export function commentCopy(
  author: string, on: CommentOn, text: string, burst: { count: number; sameAuthor: boolean } = { count: 1, sameAuthor: true },
): PushCopy {
  const coach = author.trim() || 'Your coach';
  const body = cut(text);
  if (burst.count > 1) {
    return {
      title: burst.sameAuthor ? `${coach} left ${burst.count} comments` : `${burst.count} new comments from your coaches`,
      body,
    };
  }
  const what = on.kind === 'session' ? (on.workoutName.trim() || 'your workout') : on.label;
  return { title: `${coach} commented on ${what}`, body };
}
