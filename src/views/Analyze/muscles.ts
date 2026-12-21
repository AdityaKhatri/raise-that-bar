// Muscle regions and the heat-map colour, without three.js, so Today's
// session screens can use them without loading the 3D code (that stays in
// bodyModel.ts, loaded with the Analyze screen).

/**
 * Muscle regions used throughout the Analyze module.
 */
export const MUSCLE_REGIONS = [
  'chest', 'upper-back', 'lower-back', 'shoulders',
  'biceps', 'triceps', 'forearms', 'core',
  'glutes', 'quads', 'hamstrings', 'calves',
  'neck', 'hip-flexors',
] as const;

export type MuscleRegion = typeof MUSCLE_REGIONS[number];

/**
 * Map broad library muscleGroup values to our 14 fine-grained regions.
 * Secondary muscles also use this mapping.
 * When a group maps to multiple regions, activation is split equally.
 */
export const MUSCLE_GROUP_MAP: Record<string, MuscleRegion[]> = {
  // Broad groups from library.csv
  'chest':      ['chest'],
  'back':       ['upper-back', 'lower-back'],
  'shoulders':  ['shoulders'],
  'arms':       ['biceps', 'triceps', 'forearms'],
  'core':       ['core'],
  'legs':       ['quads', 'hamstrings', 'calves'],
  'glutes':     ['glutes'],
  'full-body':  ['chest', 'upper-back', 'lower-back', 'shoulders', 'biceps', 'triceps', 'core', 'glutes', 'quads', 'hamstrings'],
  // Fine-grained secondaryMuscles values
  'biceps':       ['biceps'],
  'triceps':      ['triceps'],
  'forearms':     ['forearms'],
  'quads':        ['quads'],
  'hamstrings':   ['hamstrings'],
  'calves':       ['calves'],
  'upper-back':   ['upper-back'],
  'lower-back':   ['lower-back'],
  'neck':         ['neck'],
  'hip-flexors':  ['hip-flexors'],
};

/** sRGB hex channel (0-255) to linear, as three.js does with colour management on. */
function toLinear(c255: number): number {
  const c = c255 / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
const linear = (hex: number) => [toLinear(hex >> 16 & 255), toLinear(hex >> 8 & 255), toLinear(hex & 255)];

const UNTRAINED = linear(0xc8c8d0);
const COOL = linear(0xb8b8d0); // soft lavender-grey
const WARM = linear(0xffb374); // warm peach
const HOT = linear(0xff6b6b);  // soft coral

/**
 * The heat-map colour (pastel lavender → warm peach → soft coral) as the
 * three.js body draws it, for the flat SVG body: the same channel values, so
 * both bodies match.
 */
export function heatmapRgb(intensity: number): string {
  const t = Math.max(0, Math.min(1, intensity));
  let c: number[];
  if (t === 0) c = UNTRAINED;
  else if (t <= 0.5) c = COOL.map((v, i) => v + (WARM[i] - v) * t * 2);
  else c = WARM.map((v, i) => v + (HOT[i] - v) * (t - 0.5) * 2);
  const [r, g, b] = c.map(v => Math.round(v * 255));
  return `rgb(${r},${g},${b})`;
}
