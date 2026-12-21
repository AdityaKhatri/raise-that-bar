import type { Session } from '../../types';

/** A session's length: its clock time, or the sum of its timed sets when that is longer. */
export function effectiveSessionDuration(session: Session): number | null {
  const sessionMs = session.durationMs ?? 0;
  let timedSetsTotalSec = 0;
  for (const g of session.groups) {
    for (const b of g.blocks) {
      if (b.skipped) continue;
      for (const s of b.sets) {
        if (s.completed && s.time != null) timedSetsTotalSec += s.time;
      }
    }
  }
  const timedMs = timedSetsTotalSec * 1000;
  const result = Math.max(sessionMs, timedMs);
  return result > 0 ? result : null;
}
