import { LEAVES, arcPath, leavesOf, plateOf, sectorPath } from '../../lib/plate';
import type { Targets, Totals } from '../../lib/plate';
import { NUTRIENT_COLOR } from '../../lib/nutrients';
import type { NutrientSet } from '../../lib/nutrients';
import './Plate.css';

// The plate (docs/spec/nutrition.md §7.2), drawn in a 280 × 280 box: wedges
// for protein, carbs and fat filled from the centre, a spill arc past a target,
// fiber leaves on the rim and the centre for a number.

const C = 140;
const R_RIM = 136;
const R_WELL = 118;
const R_IN = 58;
const R_OUT = 112;
const R_SPILL = 127;
const GAP = 3; // degrees between wedges
const LEAF = 'M0 -8 C6 -4 6 4 0 8 C-6 4 -6 -4 0 -8 Z';

export function PlateSvg({ totals, targets, shown, size = 280, leaves = true, label, children }: {
  totals: Totals;
  targets: Targets;
  shown: NutrientSet;
  size?: number;
  /** Fiber leaves on the rim (the big plate only). */
  leaves?: boolean;
  /** Spoken summary; omit for a decorative plate. */
  label?: string;
  /** Drawn in the centre (text in the 280 box). */
  children?: React.ReactNode;
}) {
  const plate = plateOf(totals, targets, shown);
  const filled = leaves && shown.fiber ? leavesOf(totals.fiber, targets.fiber) : 0;
  const gap = plate.wedges.length > 1 ? GAP : 0;
  return (
    <svg
      className="plate"
      width={size}
      height={size}
      viewBox="0 0 280 280"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <circle className="plate__rim" cx={C} cy={C} r={R_RIM} />
      <circle className="plate__well" cx={C} cy={C} r={R_WELL} />
      {plate.wedges.map(w => {
        const a0 = w.start + gap / 2;
        const a1 = w.end - gap / 2;
        const color = NUTRIENT_COLOR[w.n];
        const rf = R_IN + (R_OUT - R_IN) * Math.min(1, w.fill);
        const spill = w.fill > 1.02 ? Math.min(a1 - a0 - 4, (a1 - a0 - 4) * (w.fill - 1) * 4) : 0;
        return (
          <g key={w.n}>
            {plate.mode === 'target' && <path d={sectorPath(C, R_IN, R_OUT, a0, a1)} style={{ fill: color }} fillOpacity={0.16} />}
            {w.fill > 0 && <path className="plate__fill" d={sectorPath(C, R_IN, rf, a0, a1)} style={{ fill: color }} />}
            {spill > 0 && <path d={arcPath(C, R_SPILL, a0 + 2, a0 + 2 + spill)} fill="none" style={{ stroke: color }} strokeWidth={6} strokeLinecap="round" />}
          </g>
        );
      })}
      {leaves && shown.fiber && Array.from({ length: LEAVES }, (_, i) => (
        <path
          key={i}
          className={i < filled ? 'plate__leaf --on' : 'plate__leaf'}
          d={LEAF}
          transform={`rotate(${i * 60 + 30} ${C} ${C}) translate(${C} ${C - R_SPILL}) rotate(90)`}
        />
      ))}
      <circle className="plate__centre" cx={C} cy={C} r={R_IN - 4} />
      {children}
    </svg>
  );
}
