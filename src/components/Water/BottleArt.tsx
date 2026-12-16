import { BOTTLE_COLORS } from '../../lib/hydration';
import type { BottleColor, BottleKind } from '../../types';

// A drawing per bottle kind (docs/spec/nutrition.md §6.1), in the bottle's
// colour: `fill` for the body, `deep` for cap, handle and outline. Drawn in a
// 64 × 96 box standing on its base, so a taller `height` scales it whole.

const SHAPES: Record<BottleKind, (c: { fill: string; deep: string }) => React.ReactNode> = {
  bottle: ({ fill, deep }) => (
    <>
      <rect x="25" y="3" width="14" height="9" rx="2.5" fill={deep} />
      <path d="M27 12h10v5q0 4 7 8.5q6 4 6 12V84q0 9-9 9H23q-9 0-9-9V37.5q0-8 6-12q7-4.5 7-8.5z" fill={fill} stroke={deep} strokeWidth="2" />
      <rect x="14" y="50" width="36" height="16" fill={deep} opacity=".25" />
    </>
  ),
  tumbler: ({ fill, deep }) => (
    <>
      <path d="M41 14L47 1" stroke={deep} strokeWidth="3.5" strokeLinecap="round" />
      <rect x="11" y="10" width="42" height="9" rx="4" fill={deep} />
      <path d="M14 19h36l-4.5 69q-.5 5-5.5 5H24q-5 0-5.5-5z" fill={fill} stroke={deep} strokeWidth="2" />
    </>
  ),
  cup: ({ fill, deep }) => (
    <>
      <path d="M17 11h30l3 9H14z" fill={deep} />
      <path d="M16 20h32l-5 70q-.3 3-3.3 3H24.3q-3 0-3.3-3z" fill={fill} stroke={deep} strokeWidth="2" />
      <path d="M18.2 44h27.6l-1.5 22H19.7z" fill={deep} opacity=".35" />
    </>
  ),
  mug: ({ fill, deep }) => (
    <>
      <path d="M46 44h5a11 11 0 0 1 0 22h-5" fill="none" stroke={deep} strokeWidth="5" />
      <rect x="8" y="30" width="40" height="63" rx="7" fill={fill} stroke={deep} strokeWidth="2" />
      <rect x="8" y="30" width="40" height="7" rx="3" fill={deep} opacity=".45" />
    </>
  ),
  glass: ({ fill, deep }) => (
    <>
      <path d="M11 22h42l-6 67q-.4 4-4.4 4H21.4q-4 0-4.4-4z" fill={fill} fillOpacity=".3" stroke={deep} strokeWidth="2" />
      <path d="M13.4 46h37.2l-4.1 43q-.3 2.5-2.8 2.5H20.3q-2.5 0-2.8-2.5z" fill={fill} />
    </>
  ),
  shaker: ({ fill, deep }) => (
    <>
      <rect x="27" y="3" width="10" height="7" rx="2" fill={deep} />
      <path d="M15 24q0-14 17-14t17 14z" fill={deep} />
      <rect x="14" y="24" width="36" height="69" rx="6" fill={fill} stroke={deep} strokeWidth="2" />
      <path d="M38 40h8M40 52h6M38 64h8M40 76h6" stroke={deep} strokeWidth="2" strokeLinecap="round" opacity=".55" />
    </>
  ),
  flask: ({ fill, deep }) => (
    <>
      <rect x="21" y="2" width="22" height="15" rx="4" fill={deep} />
      <rect x="18" y="15" width="28" height="78" rx="12" fill={fill} stroke={deep} strokeWidth="2" />
      <rect x="18" y="26" width="28" height="4" fill={deep} opacity=".35" />
    </>
  ),
};

/** Where the shine goes on each kind (a soft white stripe). */
const SHINE: Record<BottleKind, string> = {
  bottle: 'M20 42v34', tumbler: 'M21 26l2 52', cup: 'M22 26l2 14', mug: 'M15 42v40',
  glass: 'M18 28l3 52', shaker: 'M20 32v52', flask: 'M24 34v46',
};

export function BottleArt({ kind, color, height = 72, className }: {
  kind: BottleKind;
  color: BottleColor;
  height?: number;
  className?: string;
}) {
  const c = BOTTLE_COLORS[color];
  return (
    <svg
      className={className}
      width={(height * 64) / 96}
      height={height}
      viewBox="0 0 64 96"
      aria-hidden="true"
      focusable="false"
    >
      {SHAPES[kind](c)}
      <path d={SHINE[kind]} stroke="#fff" strokeOpacity=".45" strokeWidth="3.5" strokeLinecap="round" fill="none" />
    </svg>
  );
}

