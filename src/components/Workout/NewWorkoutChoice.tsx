import { Modal } from '../Modal/Modal';
import './Workout.css';

/** "New workout": build it by hand or import it with AI (Workouts, Plan and Today). */
export function NewWorkoutChoice({ open, onClose, onManual, onAi }: {
  open: boolean;
  onClose: () => void;
  onManual: () => void;
  onAi: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title="New workout">
      <div className="choice-list">
        <button className="choice-action" onClick={() => { onClose(); onManual(); }}>
          <span className="choice-action__icon" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <rect x="3" y="4" width="18" height="18" rx="2" />
              <line x1="12" y1="9" x2="12" y2="17" /><line x1="8" y1="13" x2="16" y2="13" />
            </svg>
          </span>
          Build manually
        </button>
        <button className="choice-action" onClick={() => { onClose(); onAi(); }}>
          <span className="choice-action__icon" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M12 2a4 4 0 0 1 4 4v1h1a3 3 0 0 1 0 6h-1v1a4 4 0 0 1-8 0v-1H7a3 3 0 0 1 0-6h1V6a4 4 0 0 1 4-4z" />
              <line x1="9" y1="12" x2="15" y2="12" /><line x1="12" y1="9" x2="12" y2="15" />
            </svg>
          </span>
          Import with AI
        </button>
      </div>
    </Modal>
  );
}
