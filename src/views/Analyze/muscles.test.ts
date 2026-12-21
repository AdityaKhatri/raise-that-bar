import { describe, expect, it } from 'vitest';
import { getHeatmapColor } from './bodyModel';
import { heatmapRgb } from './muscles';

describe('heatmapRgb', () => {
  it('matches the three.js colour the body model uses', () => {
    for (const t of [0, 0.1, 0.25, 0.5, 0.6, 0.9, 1, 2]) {
      const c = getHeatmapColor(t);
      expect(heatmapRgb(t)).toBe(`rgb(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)})`);
    }
  });
});
