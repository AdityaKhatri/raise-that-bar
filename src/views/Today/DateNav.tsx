import { addDays, formatDisplayDate, today } from '../../lib/date';
import './Today.css';

const TODAY = today();

/** Today's ‹ date › switcher; never past today. */
export function DateNav({ date, onChange }: { date: string; onChange: (d: string) => void }) {
  const isToday = date === TODAY;

  function shift(delta: number) {
    const next = addDays(date, delta);
    if (next <= TODAY) onChange(next);
  }

  const label = isToday ? 'Today' : formatDisplayDate(date);

  return (
    <div className="date-nav">
      <button className="icon-btn date-nav__arrow" onClick={() => shift(-1)} aria-label="Previous day">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <polyline points="15 18 9 12 15 6" />
        </svg>
      </button>
      <span className="date-nav__label">{label}</span>
      <div className="date-nav__right">
        {!isToday && (
          <button className="btn outline btn-sm date-nav__today" onClick={() => onChange(TODAY)}>
            Today
          </button>
        )}
        <button className="icon-btn date-nav__arrow" onClick={() => shift(1)} disabled={isToday} aria-label="Next day">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
      </div>
    </div>
  );
}
