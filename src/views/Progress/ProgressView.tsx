import { useCallback, useEffect, useState } from 'react';
import { Topbar } from '../../components/Topbar/Topbar';
import { getAllCalorieGoals } from '../../db/calorieGoalLog';
import { getAllExercises } from '../../db/exercises';
import { getProfile } from '../../db/profile';
import type { CalorieGoalLog, Exercise } from '../../types';
import { useModules } from '../../access/accountContext';
import { useBodyweightSeries, useNutritionDays, useTrainingSummaries } from '../../hooks/useStats';
import { useDataChanged } from '../../hooks/useDataChanged';
import {
  exercisePoints, personalRecords, trainingTotals, usedExerciseIds,
} from '../../stats/derive';
import type { BodyweightPoint, DaySummary, SessionSummary } from '../../stats/derive';
import type { Modules } from '../../access/types';
import './Progress.css';
import { useNutrients } from '../../hooks/useNutrients';
import { NUTRIENT_COLOR, NUTRIENT_LABEL, shownList } from '../../lib/nutrients';
import type { Nutrient } from '../../lib/nutrients';
import { getAllWaterLogs } from '../../db/waterLog';
import { formatMl, totalsByDate, waterGoalFor } from '../../lib/hydration';
import { ensureHistory } from '../../sync/history';

interface Props {
  onBack: () => void;
}

// ─── SVG Line Chart ───────────────────────────────────────────────────────────

function LineChart({ points, color }: {
  points: { label: string; value: number }[];
  color: string;
}) {
  if (points.length === 0) {
    return (
      <div className="prog-empty-chart">
        <span>No data</span>
      </div>
    );
  }

  const W = 300, H = 100;
  const PAD = { top: 10, right: 8, bottom: 22, left: 34 };
  const iW = W - PAD.left - PAD.right;
  const iH = H - PAD.top - PAD.bottom;
  const vals = points.map(p => p.value);
  const minV = Math.min(...vals);
  const maxV = Math.max(...vals);
  const range = maxV - minV || 1;

  const toX = (i: number) => PAD.left + (points.length === 1 ? iW / 2 : (i / (points.length - 1)) * iW);
  const toY = (v: number) => PAD.top + iH - ((v - minV) / range) * iH;

  const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(p.value).toFixed(1)}`).join(' ');
  const fill = `${d} L${toX(points.length - 1).toFixed(1)},${(PAD.top + iH).toFixed(1)} L${toX(0).toFixed(1)},${(PAD.top + iH).toFixed(1)} Z`;

  // Show up to 4 x-axis labels
  const n = points.length;
  const labelIdx = n <= 4
    ? points.map((_, i) => i)
    : [0, Math.round(n / 3), Math.round(2 * n / 3), n - 1];

  const fmt = (v: number) => v >= 1000 ? `${(v / 1000).toFixed(1)}k` : v % 1 === 0 ? String(v) : v.toFixed(1);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="prog-chart-svg">
      {/* grid */}
      <line x1={PAD.left} y1={PAD.top} x2={PAD.left + iW} y2={PAD.top} className="prog-grid-line" />
      <line x1={PAD.left} y1={PAD.top + iH} x2={PAD.left + iW} y2={PAD.top + iH} className="prog-grid-line" />
      {/* y labels */}
      <text x={PAD.left - 4} y={PAD.top + 4} className="prog-axis-label" textAnchor="end">{fmt(maxV)}</text>
      <text x={PAD.left - 4} y={PAD.top + iH + 1} className="prog-axis-label" textAnchor="end">{fmt(minV)}</text>
      {/* area */}
      <path d={fill} fill={color} opacity="0.12" />
      {/* line */}
      <path d={d} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
      {/* dots */}
      {points.map((_, i) => (
        <circle key={i} cx={toX(i)} cy={toY(_.value)} r="2.5" fill={color} />
      ))}
      {/* x labels */}
      {labelIdx.map(i => (
        <text key={i} x={toX(i)} y={H - 3} className="prog-axis-label" textAnchor="middle">
          {points[i].label}
        </text>
      ))}
    </svg>
  );
}

// ─── SVG Bar Chart ────────────────────────────────────────────────────────────

function BarChart({ bars, color, goalLine }: {
  bars: { label: string; value: number }[];
  color: string;
  goalLine?: number;
}) {
  if (bars.length === 0) {
    return <div className="prog-empty-chart"><span>No data</span></div>;
  }

  const W = 300, H = 100;
  const PAD = { top: 10, right: 8, bottom: 22, left: 34 };
  const iW = W - PAD.left - PAD.right;
  const iH = H - PAD.top - PAD.bottom;
  const maxV = Math.max(...bars.map(b => b.value), goalLine ?? 0) || 1;
  const barW = (iW / bars.length) * 0.65;
  const gap = iW / bars.length;

  const toX = (i: number) => PAD.left + i * gap + gap / 2;
  const toH = (v: number) => (v / maxV) * iH;
  const fmt = (v: number) => v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v);

  // Show up to 5 x-axis labels
  const n = bars.length;
  const labelIdx = n <= 5 ? bars.map((_, i) => i) : [0, Math.round(n / 4), Math.round(n / 2), Math.round(3 * n / 4), n - 1];

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="prog-chart-svg">
      <line x1={PAD.left} y1={PAD.top + iH} x2={PAD.left + iW} y2={PAD.top + iH} className="prog-grid-line" />
      <text x={PAD.left - 4} y={PAD.top + 4} className="prog-axis-label" textAnchor="end">{fmt(maxV)}</text>
      {goalLine != null && (
        <line
          x1={PAD.left} y1={PAD.top + iH - toH(goalLine)}
          x2={PAD.left + iW} y2={PAD.top + iH - toH(goalLine)}
          stroke="var(--accent)" strokeWidth="1" strokeDasharray="4,3" opacity="0.7"
        />
      )}
      {bars.map((b, i) => (
        <rect
          key={i}
          x={toX(i) - barW / 2}
          y={PAD.top + iH - toH(b.value)}
          width={barW}
          height={toH(b.value)}
          fill={color}
          rx="1.5"
        />
      ))}
      {labelIdx.map(i => (
        <text key={i} x={toX(i)} y={H - 3} className="prog-axis-label" textAnchor="middle">
          {bars[i].label}
        </text>
      ))}
    </svg>
  );
}

// ─── SVG Net (diverging) Bar Chart ────────────────────────────────────────────
// One bar per day around a zero line (= maintenance / TDEE).
// value < 0 → deficit (bar drops below zero); value > 0 → surplus (rises above).
// deficitGood flips the colour mapping: cutting → deficit green, bulking → surplus green.

function NetBarChart({ bars, deficitGood }: {
  bars: { label: string; value: number }[];
  deficitGood: boolean;
}) {
  if (bars.length === 0) {
    return <div className="prog-empty-chart"><span>No data</span></div>;
  }

  const W = 300, H = 120;
  const PAD = { top: 12, right: 8, bottom: 22, left: 38 };
  const iW = W - PAD.left - PAD.right;
  const iH = H - PAD.top - PAD.bottom;
  const maxAbs = Math.max(...bars.map(b => Math.abs(b.value)), 1);
  const half = iH / 2;
  const zeroY = PAD.top + half;
  const barW = (iW / bars.length) * 0.65;
  const gap = iW / bars.length;

  const toX = (i: number) => PAD.left + i * gap + gap / 2;
  const toLen = (v: number) => (Math.abs(v) / maxAbs) * half;
  const fmt = (v: number) => {
    const a = Math.abs(v);
    const s = a >= 1000 ? `${(a / 1000).toFixed(1)}k` : String(Math.round(a));
    return v < 0 ? `−${s}` : `+${s}`;
  };

  const deficitColor = deficitGood ? 'var(--color-success)' : 'var(--color-danger)';
  const surplusColor = deficitGood ? 'var(--color-danger)' : 'var(--color-success)';

  const n = bars.length;
  const labelIdx = n <= 5 ? bars.map((_, i) => i) : [0, Math.round(n / 4), Math.round(n / 2), Math.round(3 * n / 4), n - 1];

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="prog-chart-svg">
      <text x={PAD.left - 4} y={PAD.top + 4} className="prog-axis-label" textAnchor="end">{fmt(maxAbs)}</text>
      <text x={PAD.left - 4} y={PAD.top + iH} className="prog-axis-label" textAnchor="end">{fmt(-maxAbs)}</text>
      <line x1={PAD.left} y1={zeroY} x2={PAD.left + iW} y2={zeroY} className="prog-grid-line" />
      <text x={PAD.left - 4} y={zeroY + 3} className="prog-axis-label" textAnchor="end">0</text>
      {bars.map((b, i) => {
        const len = toLen(b.value);
        const isDeficit = b.value < 0;
        return (
          <rect
            key={i}
            x={toX(i) - barW / 2}
            y={isDeficit ? zeroY : zeroY - len}
            width={barW}
            height={Math.max(len, 0.5)}
            fill={isDeficit ? deficitColor : surplusColor}
            rx="1.5"
          />
        );
      })}
      {labelIdx.map(i => (
        <text key={i} x={toX(i)} y={H - 3} className="prog-axis-label" textAnchor="middle">
          {bars[i].label}
        </text>
      ))}
    </svg>
  );
}

/** Maintenance (TDEE) in effect on `date` = calculatedMaintenance of the latest goal set on/before it. */
function maintenanceForDate(goals: CalorieGoalLog[], date: string): number | null {
  let result: number | null = null;
  for (const g of goals) {            // goals are sorted ascending by date
    if (g.date <= date) result = g.calculatedMaintenance;
    else break;
  }
  return result;
}

// ─── Tab: Training ────────────────────────────────────────────────────────────

function formatDurationShort(ms: number): string {
  const totalMin = Math.round(ms / 60_000);
  if (totalMin < 60) return `${totalMin}m`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function TrainingTab({ summaries, exercises }: { summaries: SessionSummary[]; exercises: Exercise[] }) {
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showDropdown, setShowDropdown] = useState(false);

  // Summaries exist only for finished sessions.
  const finished = summaries;

  // ── Overview metrics ─────────────────────────────────────────────────────
  const { sessions: totalSessions, volume: totalVolume, durationMs: totalDuration, kcal: totalKcal } = trainingTotals(finished);

  // Weekly consistency — last 12 weeks
  const now = new Date();
  const weekBars: { label: string; value: number }[] = [];
  for (let i = 11; i >= 0; i--) {
    const weekStart = new Date(now);
    weekStart.setDate(now.getDate() - now.getDay() - i * 7);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 7);
    const startISO = weekStart.toISOString().slice(0, 10);
    const endISO = weekEnd.toISOString().slice(0, 10);
    const count = finished.filter(s => s.date >= startISO && s.date < endISO).length;
    const label = i === 0 ? 'Now' : `${weekStart.toLocaleDateString('en', { month: 'short', day: 'numeric' }).replace(' ', '')}`;
    weekBars.push({ label, value: count });
  }

  // Find exercises that appear in at least one finished session
  const exerciseMap = new Map(exercises.map(e => [e.id, e]));
  const usedIds = usedExerciseIds(finished);
  const usedExercises = [...usedIds]
    .map(id => exerciseMap.get(id))
    .filter(Boolean) as Exercise[];

  const filtered = usedExercises
    .filter(e => !search || e.name.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));

  const selectedName = selectedId ? exerciseMap.get(selectedId)?.name ?? selectedId : '';

  // Per-session points for the selected exercise
  const points = selectedId ? exercisePoints(finished, selectedId) : [];

  return (
    <div className="prog-tab-content">
      {/* Overview stats */}
      <div className="prog-section">
        <div className="prog-bw-stats">
          <div className="prog-bw-stat">
            <span className="prog-bw-stat-val">{totalSessions}</span>
            <span className="prog-bw-stat-label">Sessions</span>
          </div>
          <div className="prog-bw-stat">
            <span className="prog-bw-stat-val">{totalVolume >= 1000 ? `${(totalVolume / 1000).toFixed(1)}k` : totalVolume}</span>
            <span className="prog-bw-stat-label">Total vol (kg)</span>
          </div>
          <div className="prog-bw-stat">
            <span className="prog-bw-stat-val">{formatDurationShort(totalDuration)}</span>
            <span className="prog-bw-stat-label">Total time</span>
          </div>
          {totalKcal > 0 && (
            <div className="prog-bw-stat">
              <span className="prog-bw-stat-val">{totalKcal >= 1000 ? `${(totalKcal / 1000).toFixed(1)}k` : Math.round(totalKcal)}</span>
              <span className="prog-bw-stat-label">Kcal burned</span>
            </div>
          )}
        </div>
      </div>

      {/* Weekly consistency */}
      <div className="prog-section">
        <div className="prog-chart-label">Weekly sessions — last 12 weeks</div>
        <BarChart bars={weekBars} color="var(--accent)" />
      </div>

      {/* Exercise search */}
      <div className="prog-section">
        <div className="prog-section-label">Exercise</div>
        <div style={{ position: 'relative' }}>
          <input
            className="prog-search"
            placeholder="Search exercises…"
            value={search || selectedName}
            onChange={e => { setSearch(e.target.value); setSelectedId(null); setShowDropdown(true); }}
            onFocus={() => setShowDropdown(true)}
            onBlur={() => setTimeout(() => setShowDropdown(false), 150)}
          />
          {showDropdown && filtered.length > 0 && (
            <div className="prog-dropdown">
              {filtered.slice(0, 12).map(e => (
                <button key={e.id} className="prog-dropdown-row" onMouseDown={() => {
                  setSelectedId(e.id); setSearch(''); setShowDropdown(false);
                }}>
                  {e.name}
                  <span className="prog-dropdown-meta">{e.muscleGroup}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {selectedId && points.length === 0 && (
        <div className="prog-empty"><span>No logged sets for this exercise yet.</span></div>
      )}

      {points.length > 0 && (
        <>
          <div className="prog-section">
            <div className="prog-chart-label">Top set weight (kg)</div>
            <LineChart points={points.map(p => ({ label: p.label, value: p.topWeight }))} color="var(--accent)" />
          </div>
          <div className="prog-section">
            <div className="prog-chart-label">Estimated 1RM — Epley (kg)</div>
            <LineChart points={points.map(p => ({ label: p.label, value: Math.round(p.est1RM) }))} color="#7c6af5" />
          </div>
          <div className="prog-section">
            <div className="prog-chart-label">Volume (kg × reps)</div>
            <LineChart points={points.map(p => ({ label: p.label, value: Math.round(p.volume) }))} color="var(--grp-cardio)" />
          </div>
        </>
      )}

      {!selectedId && (
        <div className="prog-empty"><span>Select an exercise to see your training history.</span></div>
      )}
    </div>
  );
}

// ─── Tab: Records (PRs) ───────────────────────────────────────────────────────

function RecordsTab({ summaries, exercises }: { summaries: SessionSummary[]; exercises: Exercise[] }) {
  const exerciseMap = new Map(exercises.map(e => [e.id, e]));
  // Per exercise: best set by estimated 1RM
  const prs = personalRecords(summaries, id => exerciseMap.get(id)?.name);

  if (prs.length === 0) {
    return (
      <div className="prog-tab-content">
        <div className="prog-empty"><span>Log some workouts to see your personal records.</span></div>
      </div>
    );
  }

  return (
    <div className="prog-tab-content">
      <div className="prog-section">
        <div className="prog-section-label">Best lifts by estimated 1RM</div>
        {prs.map((pr, i) => (
          <div key={pr.exerciseId} className="prog-pr-row">
            <div className="prog-pr-rank">{i + 1}</div>
            <div className="prog-pr-info">
              <div className="prog-pr-name">{pr.exerciseName}</div>
              <div className="prog-pr-meta">{pr.date} · {pr.weight} kg × {pr.reps} reps</div>
            </div>
            <div className="prog-pr-e1rm">
              <span className="prog-pr-e1rm-val">{Math.round(pr.est1RM)}</span>
              <span className="prog-pr-e1rm-unit">kg e1RM</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Tab: Bodyweight ──────────────────────────────────────────────────────────

function BodyTab({ bodyweightEntries }: { bodyweightEntries: BodyweightPoint[] }) {
  const entries = [...bodyweightEntries].sort((a, b) => a.date.localeCompare(b.date)).slice(-60);

  if (entries.length === 0) {
    return (
      <div className="prog-tab-content">
        <div className="prog-empty"><span>No bodyweight entries yet. Log your weight from the Today tab.</span></div>
      </div>
    );
  }

  const latest = entries[entries.length - 1];
  const unit = latest.unit;
  const points = entries.map(e => ({ label: e.date.slice(5).replace('-', '/'), value: e.weight }));

  // 7-day moving average (or all-time if fewer)
  const avg7 = entries.slice(-7).reduce((s, e) => s + e.weight, 0) / Math.min(7, entries.length);

  // Trend: compare last 7 days avg to prev 7 days avg
  let trend: string | null = null;
  if (entries.length >= 14) {
    const prev7avg = entries.slice(-14, -7).reduce((s, e) => s + e.weight, 0) / 7;
    const diff = avg7 - prev7avg;
    trend = `${diff >= 0 ? '+' : ''}${diff.toFixed(1)} ${unit} vs prior week`;
  }

  return (
    <div className="prog-tab-content">
      <div className="prog-section">
        <div className="prog-bw-stats">
          <div className="prog-bw-stat">
            <span className="prog-bw-stat-val">{latest.weight} {unit}</span>
            <span className="prog-bw-stat-label">Current</span>
          </div>
          <div className="prog-bw-stat">
            <span className="prog-bw-stat-val">{avg7.toFixed(1)} {unit}</span>
            <span className="prog-bw-stat-label">7-day avg</span>
          </div>
          {trend && (
            <div className="prog-bw-stat">
              <span className="prog-bw-stat-val" style={{ fontSize: 13 }}>{trend}</span>
              <span className="prog-bw-stat-label">Trend</span>
            </div>
          )}
        </div>
      </div>
      <div className="prog-section">
        <div className="prog-chart-label">Weight over time ({unit})</div>
        <LineChart points={points} color="var(--accent)" />
      </div>
    </div>
  );
}

// ─── Tab: Nutrition ───────────────────────────────────────────────────────────

const NUTRITION_WINDOW_DAYS = 30;

function NutritionTab({ nutritionDays, goals, unit, water }: {
  nutritionDays: Map<string, DaySummary>;
  goals: CalorieGoalLog[];
  unit: 'kg' | 'lb';
  water?: WaterData;
}) {
  const today = new Date();
  const shown = shownList(useNutrients());
  // `pending` = day has meals still awaiting AI estimates → its totals are incomplete
  const days: ({ date: string; label: string; kcal: number; pending: boolean } & Record<Nutrient, number>)[] = [];
  for (let i = NUTRITION_WINDOW_DAYS - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const iso = d.toISOString().slice(0, 10);
    const label = i === 0 ? 'Today' : `${d.getMonth() + 1}/${d.getDate()}`;
    const day = nutritionDays.get(iso);
    days.push({
      date: iso, label, kcal: day?.kcal ?? 0,
      // Days summarised before fat and fiber were logged have none.
      protein: day?.protein ?? 0, carbs: day?.carbs ?? 0, fat: day?.fat ?? 0, fiber: day?.fiber ?? 0,
      pending: (day?.pending ?? 0) > 0,
    });
  }

  // ── Energy balance (deficit / surplus) ──────────────────────────────────────
  // Only days with logged food AND a known maintenance (TDEE) for that date count.
  const hasAnyMaintenance = goals.length > 0;
  const netDays = days
    .filter(d => d.kcal > 0 && !d.pending)
    .map(d => ({ label: d.label, maintenance: maintenanceForDate(goals, d.date), kcal: d.kcal }))
    .filter((d): d is { label: string; maintenance: number; kcal: number } => d.maintenance != null)
    .map(d => ({ label: d.label, value: d.kcal - d.maintenance }));   // value<0 = deficit

  const netTotal = netDays.reduce((s, d) => s + d.value, 0);
  const kcalPerWeightUnit = unit === 'kg' ? 7700 : 3500;
  const weightDelta = netTotal / kcalPerWeightUnit;   // negative = loss

  // Direction: cutting if the latest goal targets below maintenance.
  const latestGoal = goals[goals.length - 1] ?? null;
  const deficitGood = latestGoal ? latestGoal.targetCalories <= latestGoal.calculatedMaintenance : true;

  const completeDays = days.filter(d => !d.pending);
  const pendingDays = days.filter(d => d.pending).length;
  const daysWithKcal = completeDays.filter(d => d.kcal > 0);
  const avgKcal = daysWithKcal.length > 0
    ? Math.round(daysWithKcal.reduce((s, d) => s + d.kcal, 0) / daysWithKcal.length)
    : 0;
  // Per visible nutrient: the complete days with any of it logged, their average and chart.
  const series = shown.map(n => {
    const logged = completeDays.filter(d => d[n] > 0);
    return {
      n,
      avg: logged.length > 0 ? Math.round(logged.reduce((s, d) => s + d[n], 0) / logged.length) : 0,
      points: logged.map(d => ({ label: d.label, value: d[n] })),
    };
  }).filter(x => x.points.length > 0);

  // Water a day (docs/spec/nutrition.md §6.4): the days with any logged.
  const waterBars = water ? days.map(d => ({ label: d.label, value: water.totals.get(d.date) ?? 0 })) : [];
  const waterDays = waterBars.filter(b => b.value > 0);
  const avgWater = waterDays.length ? Math.round(waterDays.reduce((s, b) => s + b.value, 0) / waterDays.length) : 0;
  const waterSection = waterDays.length > 0 && (
    <div className="prog-section">
      <div className="prog-chart-label">
        Water — last 30 days · avg {formatMl(avgWater)}/day{water?.goalMl ? ` · goal ${formatMl(water.goalMl)}` : ''}
      </div>
      <BarChart bars={waterBars} color="#3b9cf0" goalLine={water?.goalMl ?? undefined} />
    </div>
  );

  if (nutritionDays.size === 0) {
    if (waterSection) return <div className="prog-tab-content">{waterSection}</div>;
    return (
      <div className="prog-tab-content">
        <div className="prog-empty"><span>No nutrition logs yet. Log meals from the Today tab.</span></div>
      </div>
    );
  }

  return (
    <div className="prog-tab-content">
      <div className="prog-section">
        <div className="prog-bw-stats">
          <div className="prog-bw-stat">
            <span className="prog-bw-stat-val">{avgKcal}</span>
            <span className="prog-bw-stat-label">Avg kcal/day</span>
          </div>
          {series.map(({ n, avg }) => (
            <div key={n} className="prog-bw-stat">
              <span className="prog-bw-stat-val">{avg}g</span>
              <span className="prog-bw-stat-label">Avg {NUTRIENT_LABEL[n].toLowerCase()}/day</span>
            </div>
          ))}
          <div className="prog-bw-stat">
            <span className="prog-bw-stat-val">{daysWithKcal.length}</span>
            <span className="prog-bw-stat-label">Days logged</span>
          </div>
        </div>
      </div>
      <div className="prog-section">
        <div className="prog-chart-label">Energy balance — last 30 days</div>
        {!hasAnyMaintenance ? (
          <div className="prog-empty-chart"><span>Set your calorie goal in Profile to see deficit / surplus.</span></div>
        ) : netDays.length === 0 ? (
          <div className="prog-empty-chart"><span>No meals logged in the last 30 days.</span></div>
        ) : (
          <>
            <div className="prog-net-headline">
              <div className="prog-net-row">
                <span className={`prog-net-value${(netTotal < 0) === deficitGood ? ' --good' : ' --bad'}`}>
                  {netTotal < 0 ? '−' : '+'}{Math.abs(Math.round(netTotal)).toLocaleString()}
                </span>
                <span className="prog-net-unit">kcal {netTotal <= 0 ? 'deficit' : 'surplus'}</span>
              </div>
              <span className="prog-net-sub">
                {netDays.length} of {NUTRITION_WINDOW_DAYS} days logged{pendingDays > 0 ? ` (${pendingDays} awaiting estimates)` : ''} · ≈ {weightDelta < 0 ? '−' : '+'}{Math.abs(weightDelta).toFixed(1)} {unit}
              </span>
            </div>
            <NetBarChart bars={netDays} deficitGood={deficitGood} />
          </>
        )}
      </div>
      <div className="prog-section">
        <div className="prog-chart-label">Daily calories — last 30 days</div>
        <BarChart
          bars={days.map(d => ({ label: d.label, value: d.kcal }))}
          color="var(--grp-main)"
        />
      </div>
      {series.map(({ n, points }) => (
        <div key={n} className="prog-section">
          <div className="prog-chart-label">Daily {NUTRIENT_LABEL[n].toLowerCase()} (g) — logged days</div>
          <LineChart points={points} color={NUTRIENT_COLOR[n]} />
        </div>
      ))}
      {waterSection}
    </div>
  );
}

// ─── Progress View ────────────────────────────────────────────────────────────

type Tab = 'training' | 'records' | 'body' | 'nutrition';

const TABS: { id: Tab; label: string; module: keyof Modules | null }[] = [
  { id: 'training', label: 'Training', module: 'workout' },
  { id: 'records', label: 'Records', module: 'workout' },
  { id: 'body', label: 'Body', module: null },
  { id: 'nutrition', label: 'Nutrition', module: 'nutrition' },
];

export interface ProgressData {
  /** One per finished session, all history (src/stats/derive.ts). */
  summaries: SessionSummary[];
  exercises: Exercise[];
  bodyweight: BodyweightPoint[];
  /** Food totals per date. */
  nutritionDays: Map<string, DaySummary>;
  /** Sorted by date. */
  calorieGoals: CalorieGoalLog[];
  unit: 'kg' | 'lb';
  /** The user's own water (Progress); absent for a client's (their coach sees it on the Nutrition tab). */
  water?: WaterData;
}

interface WaterData {
  /** ml per date. */
  totals: Map<string, number>;
  goalMl: number | null;
}

/**
 * The Progress tabs and charts for any user's data: the signed-in user's own
 * (ProgressView) or a client's (trainer Clients tab).
 */
export function ProgressTabs({ data, modules, loading = false }: {
  data: ProgressData;
  modules: Modules;
  loading?: boolean;
}) {
  const tabs = TABS.filter(t => !t.module || modules[t.module]);
  const [requestedTab, setTab] = useState<Tab>(tabs[0].id);
  const tab = tabs.some(t => t.id === requestedTab) ? requestedTab : tabs[0].id;

  return (
    <>
      {/* Tab bar */}
      <div className="prog-tabbar">
        {tabs.map(t => (
          <button
            key={t.id}
            className={`prog-tab${tab === t.id ? ' active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="progress-content">
        {loading ? (
          <div className="prog-empty"><span>Loading…</span></div>
        ) : tab === 'training' ? (
          <TrainingTab summaries={data.summaries} exercises={data.exercises} />
        ) : tab === 'records' ? (
          <RecordsTab summaries={data.summaries} exercises={data.exercises} />
        ) : tab === 'body' ? (
          <BodyTab bodyweightEntries={data.bodyweight} />
        ) : (
          <NutritionTab nutritionDays={data.nutritionDays} goals={data.calorieGoals} unit={data.unit} water={data.water} />
        )}
      </div>
    </>
  );
}

export function ProgressView({ onBack }: Props) {
  const modules = useModules();
  const summaries = useTrainingSummaries();
  const nutritionDays = useNutritionDays();
  const bodyweight = useBodyweightSeries();
  const [rest, setRest] = useState<Pick<ProgressData, 'exercises' | 'calorieGoals' | 'unit' | 'water'> | null>(null);

  const load = useCallback(() => {
    Promise.all([getAllExercises(), getAllCalorieGoals(), getProfile(), getAllWaterLogs()]).then(([exercises, calorieGoals, p, waterLogs]) => {
      const todayIso = new Date().toISOString().slice(0, 10);
      const active = calorieGoals.filter(g => g.date <= todayIso).at(-1) ?? null;
      setRest({
        exercises, calorieGoals, unit: p.unit,
        water: { totals: totalsByDate(waterLogs), goalMl: waterGoalFor(active, p)?.ml ?? null },
      });
    });
  }, []);
  useEffect(load, [load]);
  useDataChanged(['exercises', 'calorieGoalLog', 'profile', 'waterLog'], load);
  // The water chart covers 30 days; a new device may hold fewer (account sync).
  useEffect(() => {
    const from = new Date(Date.now() - NUTRITION_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
    ensureHistory(['waterLog'], from).catch(() => undefined);
  }, []);

  const data: ProgressData | null = summaries && nutritionDays && bodyweight && rest
    ? { summaries, nutritionDays, bodyweight, ...rest }
    : null;

  return (
    <div className="progress-view">
      <Topbar title="Progress" onBack={onBack} />
      <ProgressTabs data={data ?? EMPTY_DATA} modules={modules} loading={!data} />
    </div>
  );
}

const EMPTY_DATA: ProgressData = {
  summaries: [], exercises: [], bodyweight: [], nutritionDays: new Map(), calorieGoals: [], unit: 'kg',
};
