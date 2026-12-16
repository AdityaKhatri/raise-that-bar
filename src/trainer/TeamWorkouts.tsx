import { useEffect, useState } from 'react';
import { Modal } from '../components/Modal/Modal';
import type { ReactNode } from 'react';
import { SearchBar } from '../components/SearchBar/SearchBar';
import { Topbar } from '../components/Topbar/Topbar';
import { WorkoutEditor, WorkoutViewer } from '../views/Workouts/WorkoutsView';
import type { TeamSlot } from '../views/Workouts/WorkoutsView';
import { blankWorkout, blockCount } from '../views/Workouts/workoutTools';
import { uid as newId } from '../lib/ids';
import type { Workout } from '../types';
import { addMissingExercises, copyToMine, deleteTeamWorkout, saveTeamWorkout, useTeamWorkouts } from './teamWorkouts';
import type { TeamWorkout } from './model';

/**
 * The team's shared workouts (ADR 0005, spec §6a "Team workouts"): any coach
 * of the team views, edits, plans, copies and deletes them. Live from
 * Firestore; lazy-loaded from the Workouts tab.
 */
export default function TeamWorkouts({ team, onPlanForClients, scopeSwitch }: {
  team: TeamSlot;
  onPlanForClients?: (workoutId: string) => void;
  /** "My workouts" | "Team workouts", under the title. */
  scopeSwitch: ReactNode;
}) {
  const { workouts, loaded, error } = useTeamWorkouts(team.orgId);
  const [search, setSearch] = useState('');
  const [viewingId, setViewingId] = useState<string | null>(null);
  /** The workout in the editor; `isNew` until its first save. */
  const [editing, setEditing] = useState<{ workout: Workout; previous: TeamWorkout['exercises']; isNew: boolean } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<TeamWorkout | null>(null);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => {
    if (!notice || notice.error) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  const viewing = workouts.find(w => w.id === viewingId) ?? null;
  const q = search.trim().toLowerCase();
  const shown = workouts.filter(w => !w.archived && (!q || w.name.toLowerCase().includes(q) || (w.tags ?? []).some(t => t.includes(q))));
  const fail = (e: unknown) => setNotice({ text: e instanceof Error ? e.message : 'Something went wrong. Try again.', error: true });

  async function edit(t: TeamWorkout) {
    try {
      // The editor names exercises from the local library: add the team's custom ones first.
      await addMissingExercises(t);
      setEditing({ workout: t, previous: t.exercises, isNew: false });
    } catch (e) { fail(e); }
  }

  async function save(w: Workout) {
    if (!editing) return;
    try {
      const saved = await saveTeamWorkout(team.orgId, w, editing.previous, team.coach);
      setEditing({ workout: saved, previous: saved.exercises, isNew: false });
    } catch (e) { fail(e); }
  }

  function closeEditor(view: boolean) {
    const id = editing?.workout.id ?? null;
    const saved = !editing?.isNew;
    setEditing(null);
    if (view && saved) setViewingId(id);
  }

  async function copyMine(t: TeamWorkout) {
    try {
      await copyToMine(t);
      setNotice({ text: `Copied “${t.name}” to your workouts` });
    } catch (e) { fail(e); }
  }

  async function remove(t: TeamWorkout) {
    setConfirmDelete(null);
    setViewingId(null);
    try {
      await deleteTeamWorkout(team.orgId, t.id);
      setNotice({ text: `Deleted “${t.name}” from ${team.teamName}` });
    } catch (e) { fail(e); }
  }

  const noticeEl = notice && (
    <div className={`workouts-notice${notice.error ? ' workouts-notice--error' : ''}`} role="status" onClick={() => setNotice(null)}>{notice.text}</div>
  );

  if (editing) {
    return (
      <>
        <WorkoutEditor
          workout={editing.workout}
          onSave={save}
          onBack={() => closeEditor(true)}
          onDiscard={() => closeEditor(false)}
          isNew={editing.isNew}
          onDiscardNew={() => {
            // A new team workout is saved on its first Save: remove it if that happened.
            if (workouts.some(w => w.id === editing.workout.id)) void deleteTeamWorkout(team.orgId, editing.workout.id).catch(fail);
            closeEditor(false);
          }}
          hint={`A ${team.teamName} workout: every coach of the team sees and edits it.`}
        />
        {noticeEl}
      </>
    );
  }

  if (viewing) {
    return (
      <>
        <WorkoutViewer
          workout={viewing}
          extraExercises={viewing.exercises}
          onBack={() => setViewingId(null)}
          onEdit={team.canWrite ? () => void edit(viewing) : undefined}
          onPlanForClients={onPlanForClients && (() => onPlanForClients(viewing.id))}
          actions={<>
            <button className="btn outline btn-sm" onClick={() => void copyMine(viewing)}>Copy to my workouts</button>
            {team.canWrite && <button className="btn ghost btn-sm" onClick={() => setConfirmDelete(viewing)}>Delete…</button>}
          </>}
          meta={`Saved by ${viewing.updatedBy === team.coach.uid ? 'you' : viewing.updatedByName || 'a coach'} on ${new Date(viewing.updatedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`}
        />
        <DeleteDialog workout={confirmDelete} teamName={team.teamName} onCancel={() => setConfirmDelete(null)} onConfirm={remove} />
        {noticeEl}
      </>
    );
  }

  return (
    <div className="workouts-view">
      <Topbar
        title="Workouts"
        right={team.canWrite && (
          <button
            className="icon-btn"
            onClick={() => setEditing({ workout: blankWorkout(newId, Date.now()), previous: [], isNew: true })}
            aria-label="New team workout"
            title="New team workout"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </button>
        )}
      />
      {scopeSwitch}
      <div className="workouts-search">
        <SearchBar value={search} onChange={setSearch} placeholder="Search team workouts" />
      </div>
      <div className="workouts-list">
        {error ? (
          <div className="empty-state"><p>Could not load the team's workouts: {error}</p></div>
        ) : !loaded ? (
          <div className="empty-state"><p>Loading…</p></div>
        ) : workouts.length === 0 ? (
          <div className="empty-state">
            <h3>No team workouts yet</h3>
            <p>Every coach of {team.teamName} sees and plans these. Open one of your workouts and tap “Copy to team”, or make a new one.</p>
          </div>
        ) : shown.length === 0 ? (
          <div className="empty-state" style={{ padding: '32px 0' }}><p>No team workouts match "{search}"</p></div>
        ) : shown.map(w => (
          <div key={w.id} className="workout-card" onClick={() => setViewingId(w.id)}>
            <div className="workout-card__info">
              <div className="workout-card__name">{w.name}</div>
              <div className="workout-card__meta">
                {blockCount(w) === 0 ? <span className="workout-card__empty">no exercises</span> : `${blockCount(w)} exercises`}
                {' · '}saved by {w.updatedBy === team.coach.uid ? 'you' : w.updatedByName || 'a coach'}
              </div>
              {(w.tags?.length ?? 0) > 0 && (
                <div className="workout-card__tags">{w.tags!.map(t => <span key={t} className="tag-chip tag-chip--sm">{t}</span>)}</div>
              )}
            </div>
          </div>
        ))}
      </div>
      {noticeEl}
    </div>
  );
}

function DeleteDialog({ workout, teamName, onCancel, onConfirm }: {
  workout: TeamWorkout | null;
  teamName: string;
  onCancel: () => void;
  onConfirm: (w: TeamWorkout) => void;
}) {
  return (
    <Modal open={!!workout} onClose={onCancel} title="Delete team workout?" size="sm">
      {workout && (
        <div className="wk-sheet">
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>
            “{workout.name}” is removed for every coach of {teamName}. Workouts already planned for clients stay as they are.
          </p>
          <div className="wk-sheet__row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn ghost btn-sm" onClick={onCancel}>Cancel</button>
            <button className="btn btn-danger btn-sm" onClick={() => onConfirm(workout)}>Delete</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
