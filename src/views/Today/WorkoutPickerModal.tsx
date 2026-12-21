import { useEffect, useState } from 'react';
import { deleteWorkout, getAllWorkouts, putWorkout } from '../../db/workouts';
import { blankWorkout } from '../Workouts/workoutTools';
import { WorkoutEditor } from '../Workouts/WorkoutsView';
import { AIImportSheet } from '../../components/AIImportSheet/AIImportSheet';
import { Modal } from '../../components/Modal/Modal';
import { NewWorkoutChoice } from '../../components/Workout/NewWorkoutChoice';
import { SearchBar } from '../../components/SearchBar/SearchBar';
import { uid } from '../../lib/ids';
import type { Workout } from '../../types';
import './Today.css';

/** "+ Workout" on Today: pick a template to start or plan. */
export function WorkoutPickerModal({ open, onClose, onPick }: {
  open: boolean;
  onClose: () => void;
  onPick: (workoutId: string) => void;
}) {
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [search, setSearch] = useState('');
  const [createChoiceOpen, setCreateChoiceOpen] = useState(false);
  const [aiImporting, setAiImporting] = useState(false);
  const [editingWorkout, setEditingWorkout] = useState<Workout | null>(null);
  const [editingNew, setEditingNew] = useState(false);

  useEffect(() => {
    if (open) getAllWorkouts().then(all => setWorkouts(all.filter(w => !w.archived)));
  }, [open]);

  const filtered = workouts
    .filter(w => !search || w.name.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => b.updatedAt - a.updatedAt);

  function createNewWorkout() {
    // Not saved until the first Save (see discardNewWorkout).
    const w = blankWorkout(uid, Date.now());
    setEditingNew(true);
    setEditingWorkout(w);
  }

  async function saveEditingWorkout(w: Workout) {
    const updated = { ...w, updatedAt: Date.now() };
    await putWorkout(updated);
    setWorkouts(prev => prev.some(x => x.id === updated.id) ? prev.map(x => x.id === updated.id ? updated : x) : [...prev, updated]);
    setEditingWorkout(updated);
  }

  // A workout made with "Build manually" left without exercises: thrown away (deleted if it was saved).
  async function discardNewWorkout() {
    if (editingWorkout && workouts.some(x => x.id === editingWorkout.id)) {
      await deleteWorkout(editingWorkout.id);
      setWorkouts(prev => prev.filter(x => x.id !== editingWorkout.id));
    }
    setEditingWorkout(null);
    setEditingNew(false);
  }

  if (editingWorkout) {
    return (
      <WorkoutEditor
        workout={editingWorkout}
        onSave={saveEditingWorkout}
        onBack={() => { setEditingWorkout(null); setEditingNew(false); }}
        onDiscard={() => { setEditingWorkout(null); setEditingNew(false); }}
        isNew={editingNew}
        onDiscardNew={discardNewWorkout}
      />
    );
  }

  return (
    <>
      <Modal
        open={open && !createChoiceOpen && !aiImporting}
        onClose={() => { onClose(); setSearch(''); }}
        title="Start workout"
        size="full"
        headerRight={
          <button className="btn outline btn-sm" onClick={() => setCreateChoiceOpen(true)}>
            + New
          </button>
        }
      >
        <div className="workout-picker">
          <SearchBar value={search} onChange={setSearch} placeholder="Search workouts…" />
          {filtered.length === 0 ? (
            <div className="empty-state workout-picker__empty">
              <p>{search ? `No workouts match "${search}"` : 'No workout templates yet. Tap "+ New" to create one.'}</p>
            </div>
          ) : (
            <div className="workout-picker__list">
              {filtered.map(w => (
                <button
                  key={w.id}
                  className="exercise-picker-row"
                  onClick={() => { onPick(w.id); setSearch(''); }}
                >
                  <div>
                    <div className="workout-picker__name">{w.name}</div>
                    <div className="workout-picker__meta">
                      {w.groups.length} group{w.groups.length !== 1 ? 's' : ''} · {w.groups.reduce((a, g) => a + g.blocks.length, 0)} exercises
                    </div>
                  </div>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--fg-mute)" strokeWidth="2">
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </button>
              ))}
            </div>
          )}
        </div>
      </Modal>

      <NewWorkoutChoice open={createChoiceOpen} onClose={() => setCreateChoiceOpen(false)} onManual={createNewWorkout} onAi={() => setAiImporting(true)} />

      {aiImporting && (
        <AIImportSheet
          onDone={() => {
            setAiImporting(false);
            getAllWorkouts().then(all => setWorkouts(all.filter(w => !w.archived)));
          }}
          onCancel={() => setAiImporting(false)}
        />
      )}
    </>
  );
}
