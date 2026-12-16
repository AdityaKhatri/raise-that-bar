import { useRef } from 'react';
import { WorkoutEditor } from '../views/Workouts/WorkoutsView';
import { formatDisplayDate } from '../lib/date';
import type { AssignedWorkout, Exercise, Workout } from '../types';
import { editedAssigned, saveAssigned } from './data';
import type { Notice } from './ClientsView';

/**
 * Edits one planned workout for one client and day, in the same editor as
 * templates. Saving rewrites that assignedWorkouts doc only: the template and
 * other clients' copies stay as they are. Full screen, over the Clients tab.
 */
export function AssignedEditor({ clientUid, clientName, coach, assigned, library, onClose, onNotice }: {
  clientUid: string;
  clientName: string;
  /** The coach saving (any coach of the org may edit; ADR 0005). */
  coach: { uid: string; name: string };
  assigned: AssignedWorkout;
  library: Map<string, Exercise>;
  onClose: () => void;
  onNotice: (n: Notice) => void;
}) {
  const asWorkout: Workout = {
    id: assigned.id,
    name: assigned.workout.name,
    notes: assigned.workout.notes ?? '',
    groups: assigned.workout.groups,
    archived: false,
    updatedAt: assigned.updatedAt,
  };
  // The last saved version: saving again builds on it (snapshotted exercises, names).
  const latest = useRef(assigned);

  async function save(w: Workout) {
    latest.current = editedAssigned(latest.current, w, library, Date.now(), coach);
    // Shows at once through the local cache; a refusal comes back as a notice.
    saveAssigned(clientUid, latest.current).catch((e: Error) => onNotice({ text: `Not saved: ${e.message}`, error: true }));
  }

  return (
    <div className="cl-editor-layer" role="dialog" aria-label={`Edit ${assigned.workout.name} for ${clientName}`}>
      <WorkoutEditor
        workout={asWorkout}
        onSave={save}
        onBack={onClose}
        onDiscard={onClose}
        hint={`${clientName}'s workout on ${formatDisplayDate(assigned.date)}. Changes apply to this day only, not to the template.`}
      />
    </div>
  );
}
