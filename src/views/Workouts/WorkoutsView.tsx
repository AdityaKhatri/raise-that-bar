import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { getAllWorkouts, putWorkout, deleteWorkout } from '../../db/workouts';
import { useDataChanged } from '../../hooks/useDataChanged';
import { getAllExercises } from '../../db/exercises';
import { useTrainingSummaries } from '../../hooks/useStats';
import { workoutUsage } from '../../stats/derive';
import { Modal } from '../../components/Modal/Modal';
import { SearchBar } from '../../components/SearchBar/SearchBar';
import { CategoryIcon, CATEGORY_COLOR, CATEGORY_LABEL } from '../../components/CategoryIcon/CategoryIcon';
import { ToastContainer, useToast } from '../../components/Toast/Toast';
import { ShareModal } from '../../components/ShareModal/ShareModal';
import { ScanModal } from '../../components/ScanModal/ScanModal';
import { ImportSheet } from '../../components/ImportSheet/ImportSheet';
import { AIImportSheet } from '../../components/AIImportSheet/AIImportSheet';
import { Topbar } from '../../components/Topbar/Topbar';
import { decodeWorkoutPayload, previewImport } from '../../lib/share';
import type { SharePayload, ImportPreview } from '../../lib/share';
import { extractYouTubeId } from '../../lib/youtube';
import { uid } from '../../lib/ids';
import type { Workout, WorkoutGroup, WorkoutBlock, Exercise } from '../../types';
import { FilterChips } from '../../components/FilterChips/FilterChips';
import { TagInput } from './TagInput';
import { DuplicateSheet, TagSheet } from './WorkoutSheets';
import { addTags, blankWorkout, blockCount, duplicates, isEmptyWorkout, removeTags, tagCounts } from './workoutTools';
import './Workouts.css';

/** A coach's team (ADR 0005): their shared workouts, beside their own. */
export interface TeamSlot {
  orgId: string;
  teamName: string;
  coach: { uid: string; name: string };
  canWrite: boolean;
}

// Firebase code: loaded only when a coach opens the team's workouts.
const TeamWorkouts = lazy(() => import('../../trainer/TeamWorkouts'));

const GROUP_CLASS: Record<string, string> = {
  warmup: 'g-warmup', mobility: 'g-mobility', activation: 'g-activation',
  main: 'g-main', accessory: 'g-accessory', cardio: 'g-cardio', cooldown: 'g-cooldown',
};

/** The same updatedAt on every changed workout (one bulk action). */
function stampAll(ws: Workout[]): Workout[] {
  const now = Date.now();
  return ws.map(w => ({ ...w, updatedAt: now }));
}

export function WorkoutsView({ onPlanForClients, team }: {
  /** Trainers: open the Clients tab's planning sheet with this workout picked. */
  onPlanForClients?: (workoutId: string) => void;
  /** Coaches: "My workouts" | "Team workouts". */
  team?: TeamSlot;
} = {}) {
  const [scope, setScope] = useState<'mine' | 'team'>('mine');
  if (team && scope === 'team') {
    const scopeSwitch = <ScopeSwitch scope={scope} onChange={setScope} teamName={team.teamName} />;
    return (
      <Suspense fallback={<div className="workouts-view"><Topbar title="Workouts" />{scopeSwitch}</div>}>
        <TeamWorkouts team={team} onPlanForClients={onPlanForClients} scopeSwitch={scopeSwitch} />
      </Suspense>
    );
  }
  return <MyWorkouts onPlanForClients={onPlanForClients} team={team} scopeSwitch={team && <ScopeSwitch scope={scope} onChange={setScope} teamName={team.teamName} />} />;
}

function ScopeSwitch({ scope, onChange, teamName }: { scope: 'mine' | 'team'; onChange: (s: 'mine' | 'team') => void; teamName: string }) {
  return (
    <div className="workouts-scope" role="tablist" aria-label="Whose workouts">
      <button role="tab" aria-selected={scope === 'mine'} className={`chip${scope === 'mine' ? ' active' : ''}`} onClick={() => onChange('mine')}>My workouts</button>
      <button role="tab" aria-selected={scope === 'team'} className={`chip${scope === 'team' ? ' active' : ''}`} onClick={() => onChange('team')} title={teamName}>Team workouts</button>
    </div>
  );
}

function MyWorkouts({ onPlanForClients, team, scopeSwitch }: {
  onPlanForClients?: (workoutId: string) => void;
  team?: TeamSlot;
  scopeSwitch?: ReactNode;
}) {
  const [allWorkouts, setAllWorkouts] = useState<Workout[]>([]);
  const summaries = useTrainingSummaries();
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [viewing, setViewing] = useState<Workout | null>(null);
  const [editing, setEditing] = useState<Workout | null>(null);
  const [sharing, setSharing] = useState<Workout | null>(null);
  const [scanning, setScanning] = useState(false);
  const [importState, setImportState] = useState<{ payload: SharePayload; preview: ImportPreview } | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [confirmArchive, setConfirmArchive] = useState<string | null>(null);
  const [aiImporting, setAiImporting] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  /** The workout in the editor was just made with "Build manually" (not saved until Save). */
  const [editingNew, setEditingNew] = useState(false);
  const [tagFilter, setTagFilter] = useState('');
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [tagSheetOpen, setTagSheetOpen] = useState(false);
  const [duplicating, setDuplicating] = useState<Workout | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const tagList = useMemo(() => tagCounts(allWorkouts), [allWorkouts]);
  const allTags = useMemo(() => tagList.map(([t]) => t), [tagList]);
  const emptyWorkouts = useMemo(() => allWorkouts.filter(w => !w.archived && isEmptyWorkout(w)), [allWorkouts]);
  const selectedWorkouts = allWorkouts.filter(w => selected.has(w.id));

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  // Finished sessions per workoutId, all history
  const usageCount = useMemo(() => workoutUsage(summaries ?? []), [summaries]);

  const matches = useCallback((w: Workout) => {
    if (tagFilter && !(w.tags ?? []).includes(tagFilter)) return false;
    if (!search) return true;
    const q = search.toLowerCase();
    return w.name.toLowerCase().includes(q) || (w.tags ?? []).some(t => t.includes(q));
  }, [search, tagFilter]);

  const activeWorkouts = useMemo(() => allWorkouts.filter(w => !w.archived && matches(w)), [allWorkouts, matches]);
  const archivedWorkouts = useMemo(() => allWorkouts.filter(w => w.archived && matches(w)), [allWorkouts, matches]);

  const handleArchive = useCallback(async (id: string) => {
    const w = allWorkouts.find(x => x.id === id);
    if (!w) return;
    const updated = { ...w, archived: !w.archived, updatedAt: Date.now() };
    await putWorkout(updated);
    setAllWorkouts(prev => prev.map(x => x.id === id ? updated : x));
  }, [allWorkouts]);

  async function handleDelete(id: string) {
    await deleteWorkout(id);
    setConfirmDelete(null);
    setAllWorkouts(prev => prev.filter(w => w.id !== id));
  }

  async function handleScanDetected(raw: string) {
    setScanning(false);
    setScanError(null);
    try {
      const hashIdx = raw.indexOf('#import=');
      if (hashIdx === -1) { setScanError('Not a Raise That Bar QR code'); return; }
      const encoded = raw.slice(hashIdx + '#import='.length);
      const payload = await decodeWorkoutPayload(encoded);
      const preview = await previewImport(payload);
      setImportState({ payload, preview });
    } catch {
      setScanError('Could not read QR code — make sure it was generated by Raise That Bar');
    }
  }

  useEffect(() => {
    getAllWorkouts().then(w => {
      setAllWorkouts(w);
      setLoading(false);
    });
  }, []);
  // Workouts made, changed or deleted on another device.
  useDataChanged(['workouts'], () => { getAllWorkouts().then(setAllWorkouts); });

  // Not saved until the first Save: backing out of an empty one leaves nothing behind.
  function createWorkout() {
    setEditing(blankWorkout(uid, Date.now()));
    setEditingNew(true);
  }

  async function saveWorkout(w: Workout) {
    const updated = { ...w, updatedAt: Date.now() };
    await putWorkout(updated);
    setAllWorkouts(prev => prev.some(x => x.id === updated.id) ? prev.map(x => x.id === updated.id ? updated : x) : [...prev, updated]);
    setEditing(updated);
  }

  function closeEditor(view: boolean) {
    const saved = editing && allWorkouts.find(x => x.id === editing.id);
    setEditing(null);
    setEditingNew(false);
    if (view && saved) setViewing(saved);
  }

  async function discardNew() {
    if (editing && allWorkouts.some(x => x.id === editing.id)) {
      await deleteWorkout(editing.id);
      setAllWorkouts(prev => prev.filter(x => x.id !== editing.id));
    }
    closeEditor(false);
  }

  /** Saves changed workouts and updates the list. */
  async function putMany(changed: Workout[]) {
    const stamped = stampAll(changed);
    for (const w of stamped) await putWorkout(w);
    const byId = new Map(stamped.map(w => [w.id, w]));
    setAllWorkouts(prev => prev.map(w => byId.get(w.id) ?? w));
  }

  function endSelect() {
    setSelectMode(false);
    setSelected(new Set());
  }

  function toggleSelected(id: string) {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function bulkArchive(archive: boolean) {
    const n = selectedWorkouts.length;
    await putMany(selectedWorkouts.map(w => ({ ...w, archived: archive })));
    setNotice(`${archive ? 'Archived' : 'Unarchived'} ${n} workout${n === 1 ? '' : 's'}`);
    endSelect();
  }

  async function bulkDelete() {
    const ids = [...selected];
    for (const id of ids) await deleteWorkout(id);
    setAllWorkouts(prev => prev.filter(w => !selected.has(w.id)));
    setConfirmBulkDelete(false);
    setNotice(`Deleted ${ids.length} workout${ids.length === 1 ? '' : 's'}`);
    endSelect();
  }

  async function createDuplicates(source: Workout, names: string[]) {
    const copies = duplicates(source, names, () => uid('w'), Date.now());
    for (const w of copies) await putWorkout(w);
    setAllWorkouts(prev => [...prev, ...copies]);
    setDuplicating(null);
    setNotice(`Created ${copies.length} cop${copies.length === 1 ? 'y' : 'ies'} of “${source.name}”`);
    endSelect();
  }

  if (editing) {
    return (
      <WorkoutEditor
        workout={editing}
        onSave={saveWorkout}
        onBack={() => closeEditor(true)}
        onDiscard={() => closeEditor(false)}
        isNew={editingNew}
        onDiscardNew={discardNew}
        tagSuggestions={allTags}
      />
    );
  }

  if (viewing) {
    return (
      <>
        <WorkoutViewer
          workout={viewing}
          onBack={() => setViewing(null)}
          onEdit={() => { setEditing(viewing); setViewing(null); }}
          onDuplicate={() => setDuplicating(viewing)}
          onPlanForClients={onPlanForClients && (() => onPlanForClients(viewing.id))}
          actions={team?.canWrite && <CopyToTeam workout={viewing} team={team} onDone={setNotice} />}
        />
        {notice && <div className="workouts-notice" role="status">{notice}</div>}
        {duplicating && (
          <DuplicateSheet source={duplicating} onClose={() => setDuplicating(null)}
            onCreate={names => { void createDuplicates(duplicating, names).then(() => setViewing(null)); }} />
        )}
      </>
    );
  }

  return (
    <div className="workouts-view">
      <Topbar
        title="Workouts"
        right={
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            {allWorkouts.length > 0 && (
              <button className="btn ghost btn-sm" onClick={() => (selectMode ? endSelect() : setSelectMode(true))} aria-pressed={selectMode}>
                {selectMode ? 'Done' : 'Select'}
              </button>
            )}
            <button className="icon-btn" onClick={() => setScanning(true)} aria-label="Scan QR code" title="Scan QR code">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="3" width="7" height="7" rx="1" />
                <rect x="14" y="3" width="7" height="7" rx="1" />
                <rect x="3" y="14" width="7" height="7" rx="1" />
                <rect x="14" y="14" width="3" height="3" rx="0.5" />
                <rect x="18" y="14" width="3" height="3" rx="0.5" />
                <rect x="14" y="18" width="3" height="3" rx="0.5" />
                <rect x="18" y="18" width="3" height="3" rx="0.5" />
              </svg>
            </button>
            <button className="icon-btn" onClick={() => setAddOpen(true)} aria-label="New workout" title="New workout">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
              </svg>
            </button>
          </div>
        }
      />

      {scopeSwitch}

      {/* Add popup sheet */}
      {addOpen && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 400, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }}
          onClick={() => setAddOpen(false)}
        >
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.45)' }} />
          <div
            style={{
              position: 'relative',
              background: 'var(--surface)',
              borderRadius: '12px 12px 0 0',
              paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 8px)',
              overflow: 'hidden',
            }}
            onClick={e => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'center', padding: '12px 0 4px' }}>
              <div style={{ width: 36, height: 4, borderRadius: 2, background: 'var(--line-2)' }} />
            </div>
            <button
              onClick={() => { setAddOpen(false); createWorkout(); }}
              style={{
                width: '100%', display: 'flex', alignItems: 'center', gap: 16,
                padding: '16px 20px', background: 'none', border: 'none',
                borderBottom: '1px solid var(--line-1)', color: 'var(--fg)',
                fontFamily: 'var(--body)', fontSize: 14,
                cursor: 'pointer', textAlign: 'left',
              }}
            >
              <span style={{ color: 'var(--fg-mute)' }}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <rect x="3" y="4" width="18" height="18" rx="2" />
                  <line x1="12" y1="9" x2="12" y2="17" /><line x1="8" y1="13" x2="16" y2="13" />
                </svg>
              </span>
              Build manually
            </button>
            <button
              onClick={() => { setAddOpen(false); setAiImporting(true); }}
              style={{
                width: '100%', display: 'flex', alignItems: 'center', gap: 16,
                padding: '16px 20px', background: 'none', border: 'none',
                color: 'var(--fg)',
                fontFamily: 'var(--body)', fontSize: 14,
                cursor: 'pointer', textAlign: 'left',
              }}
            >
              <span style={{ color: 'var(--fg-mute)' }}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <path d="M12 2a4 4 0 0 1 4 4v1h1a3 3 0 0 1 0 6h-1v1a4 4 0 0 1-8 0v-1H7a3 3 0 0 1 0-6h1V6a4 4 0 0 1 4-4z"/>
                  <line x1="9" y1="12" x2="15" y2="12"/><line x1="12" y1="9" x2="12" y2="15"/>
                </svg>
              </span>
              Import with AI
            </button>
            <div style={{ height: 8 }} />
          </div>
        </div>
      )}

      {sharing && (
        <ShareModal workout={sharing} onClose={() => setSharing(null)} />
      )}

      {scanning && (
        <ScanModal onDetected={handleScanDetected} onClose={() => setScanning(false)} />
      )}

      {aiImporting && (
        <AIImportSheet
          onDone={names => {
            setAiImporting(false);
            setImportSuccess(names.length === 1 ? names[0] : `${names.length} workouts`);
            getAllWorkouts().then(setAllWorkouts);
            setTimeout(() => setImportSuccess(null), 4000);
          }}
          onCancel={() => setAiImporting(false)}
        />
      )}

      {importState && (
        <ImportSheet
          payload={importState.payload}
          preview={importState.preview}
          onDone={name => {
            setImportState(null);
            setImportSuccess(name);
            getAllWorkouts().then(setAllWorkouts);
            setTimeout(() => setImportSuccess(null), 4000);
          }}
          onCancel={() => setImportState(null)}
        />
      )}

      {scanError && (
        <div
          style={{
            position: 'fixed', bottom: 'calc(80px + env(safe-area-inset-bottom, 0px))',
            left: 16, right: 16, background: 'rgba(229,62,62,0.9)', color: '#fff',
            borderRadius: 4, padding: '10px 14px', fontFamily: 'var(--body)',
            fontSize: 12, fontWeight: 600, zIndex: 200,
            cursor: 'pointer',
          }}
          onClick={() => setScanError(null)}
        >
          {scanError}
        </div>
      )}

      {importSuccess && (
        <div style={{
          position: 'fixed', bottom: 'calc(80px + env(safe-area-inset-bottom, 0px))',
          left: 16, right: 16, background: 'var(--grp-cardio)', color: '#fff',
          borderRadius: 4, padding: '10px 14px', fontFamily: 'var(--body)',
          fontSize: 12, fontWeight: 600, zIndex: 200,
          display: 'flex', alignItems: 'center', gap: 8,
        }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <polyline points="20 6 9 17 4 12" />
          </svg>
          "{importSuccess}" added to Workouts
        </div>
      )}

      {/* Search */}
      <div className="workouts-search">
        <SearchBar value={search} onChange={setSearch} placeholder="Search workouts or tags…" />
      </div>
      {tagList.length > 0 && (
        <div className="workouts-tags" aria-label="Filter by tag">
          <FilterChips
            options={tagList.map(([t, n]) => ({ value: t, label: `${t} · ${n}` }))}
            value={tagFilter}
            onChange={setTagFilter}
          />
        </div>
      )}
      {emptyWorkouts.length > 0 && !selectMode && (
        <div className="workouts-empty-note" role="status">
          <span>
            {emptyWorkouts.length === 1 ? `“${emptyWorkouts[0].name}” has` : `${emptyWorkouts.length} workouts have`} no exercises.
            Created by accident?
          </span>
          <button className="btn outline btn-sm" onClick={() => { setSelectMode(true); setSelected(new Set(emptyWorkouts.map(w => w.id))); }}>
            Review
          </button>
        </div>
      )}

      <div className="workouts-list">
        {loading ? (
          <div className="empty-state"><p>Loading…</p></div>
        ) : activeWorkouts.length === 0 && !search ? (
          <div className="empty-state">
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M6.5 6.5h11" /><path d="M6.5 17.5h11" />
              <path d="M3 9.5h18" /><path d="M3 14.5h18" />
              <rect x="2" y="6.5" width="2" height="11" rx="1" /><rect x="20" y="6.5" width="2" height="11" rx="1" />
            </svg>
            <h3>No workout templates</h3>
            <p>Create your first template to start planning sessions.</p>
            <button className="btn primary" style={{ flex: 'none' }} onClick={createWorkout}>Create workout</button>
          </div>
        ) : (
          <>
            {activeWorkouts.length === 0 && search && (
              <div className="empty-state" style={{ padding: '32px 0' }}><p>No workouts match "{search}"</p></div>
            )}
            {activeWorkouts.map(w => {
              const count = usageCount.get(w.id) ?? 0;
              const isOn = selected.has(w.id);
              return (
                <div
                  key={w.id}
                  className={`workout-card${selectMode ? ' workout-card--selectable' : ''}${isOn ? ' is-selected' : ''}`}
                  onClick={() => (selectMode ? toggleSelected(w.id) : setViewing(w))}
                  role={selectMode ? 'checkbox' : undefined}
                  aria-checked={selectMode ? isOn : undefined}
                >
                  {selectMode && <span className="workout-card__check" aria-hidden="true">{isOn ? '✓' : ''}</span>}
                  <div className="workout-card__info">
                    <div className="workout-card__name">{w.name}</div>
                    <div className="workout-card__meta">
                      {w.groups.length} group{w.groups.length !== 1 ? 's' : ''} ·{' '}
                      {blockCount(w) === 0 ? <span className="workout-card__empty">no exercises</span> : `${blockCount(w)} exercises`}
                      {count > 0 && <> · {count} session{count !== 1 ? 's' : ''}</>}
                    </div>
                    {(w.tags?.length ?? 0) > 0 && (
                      <div className="workout-card__tags">{w.tags!.map(t => <span key={t} className="tag-chip tag-chip--sm">{t}</span>)}</div>
                    )}
                  </div>
                  {!selectMode && <>
                  <button
                    className="icon-btn"
                    aria-label="Share workout"
                    onClick={e => { e.stopPropagation(); setSharing(w); }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/>
                      <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/>
                      <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>
                    </svg>
                  </button>
                  <button
                    className="icon-btn"
                    aria-label="Archive workout"
                    onClick={e => { e.stopPropagation(); setConfirmArchive(w.id); }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <polyline points="21 8 21 21 3 21 3 8" /><rect x="1" y="3" width="22" height="5" /><line x1="10" y1="12" x2="14" y2="12" />
                    </svg>
                  </button>
                  <button
                    className="icon-btn"
                    aria-label="Delete workout"
                    onClick={e => { e.stopPropagation(); setConfirmDelete(w.id); }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/>
                    </svg>
                  </button>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--fg-mute)" strokeWidth="2">
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                  </>}
                </div>
              );
            })}

            {/* Archived section */}
            {archivedWorkouts.length > 0 && (
              <>
                <button
                  className="workouts-archived-toggle"
                  onClick={() => setShowArchived(p => !p)}
                >
                  <svg
                    width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
                    style={{ transform: showArchived ? 'rotate(90deg)' : 'none', transition: 'transform 150ms ease' }}
                  >
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                  Archived ({archivedWorkouts.length})
                </button>
                {showArchived && archivedWorkouts.map(w => {
                  const count = usageCount.get(w.id) ?? 0;
                  const isOn = selected.has(w.id);
                  return (
                    <div
                      key={w.id}
                      className={`workout-card workout-card--archived${selectMode ? ' workout-card--selectable' : ''}${isOn ? ' is-selected' : ''}`}
                      onClick={() => (selectMode ? toggleSelected(w.id) : setViewing(w))}
                      role={selectMode ? 'checkbox' : undefined}
                      aria-checked={selectMode ? isOn : undefined}
                    >
                      {selectMode && <span className="workout-card__check" aria-hidden="true">{isOn ? '✓' : ''}</span>}
                      <div className="workout-card__info">
                        <div className="workout-card__name">{w.name}</div>
                        <div className="workout-card__meta">
                          {w.groups.length} group{w.groups.length !== 1 ? 's' : ''} ·{' '}
                          {blockCount(w)} exercises
                          {count > 0 && <> · {count} session{count !== 1 ? 's' : ''}</>}
                        </div>
                        {(w.tags?.length ?? 0) > 0 && (
                          <div className="workout-card__tags">{w.tags!.map(t => <span key={t} className="tag-chip tag-chip--sm">{t}</span>)}</div>
                        )}
                      </div>
                      {!selectMode && <>
                      <button
                        className="icon-btn"
                        aria-label="Unarchive workout"
                        onClick={e => { e.stopPropagation(); setConfirmArchive(w.id); }}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <polyline points="21 8 21 21 3 21 3 8" /><rect x="1" y="3" width="22" height="5" /><line x1="10" y1="12" x2="14" y2="12" />
                        </svg>
                      </button>
                      <button
                        className="icon-btn"
                        aria-label="Delete workout"
                        onClick={e => { e.stopPropagation(); setConfirmDelete(w.id); }}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/>
                        </svg>
                      </button>
                      </>}
                    </div>
                  );
                })}
              </>
            )}
          </>
        )}
      </div>

      {selectMode && (() => {
        const n = selectedWorkouts.length;
        const allArchived = n > 0 && selectedWorkouts.every(w => w.archived);
        const visible = [...activeWorkouts, ...(showArchived ? archivedWorkouts : [])];
        return (
          <div className="workouts-bulkbar" role="toolbar" aria-label="Selected workouts">
            <div className="workouts-bulkbar__top">
              <span className="workouts-bulkbar__count">{n} selected</span>
              <button className="btn ghost btn-sm" onClick={() => setSelected(new Set(n === visible.length ? [] : visible.map(w => w.id)))}>
                {n === visible.length && n > 0 ? 'Select none' : 'Select all'}
              </button>
            </div>
            <div className="workouts-bulkbar__actions">
              <button className="btn outline btn-sm" disabled={!n} onClick={() => setTagSheetOpen(true)}>Tags</button>
              <button className="btn outline btn-sm" disabled={n !== 1} onClick={() => setDuplicating(selectedWorkouts[0])}>Duplicate</button>
              {onPlanForClients && (
                <button className="btn outline btn-sm" disabled={n !== 1} onClick={() => onPlanForClients(selectedWorkouts[0].id)}>Plan for clients</button>
              )}
              <button className="btn outline btn-sm" disabled={!n} onClick={() => void bulkArchive(!allArchived)}>{allArchived ? 'Unarchive' : 'Archive'}</button>
              <button className="btn btn-sm btn-danger" disabled={!n} onClick={() => setConfirmBulkDelete(true)}>Delete</button>
            </div>
          </div>
        );
      })()}

      <TagSheet
        open={tagSheetOpen}
        selected={selectedWorkouts}
        allTags={allTags}
        onAdd={tag => void putMany(selectedWorkouts.filter(w => !(w.tags ?? []).includes(tag)).map(w => ({ ...w, tags: addTags(w.tags, [tag]) })))}
        onRemove={tag => void putMany(selectedWorkouts.filter(w => (w.tags ?? []).includes(tag)).map(w => ({ ...w, tags: removeTags(w.tags, [tag]) })))}
        onClose={() => setTagSheetOpen(false)}
      />

      {duplicating && (
        <DuplicateSheet source={duplicating} onClose={() => setDuplicating(null)} onCreate={names => void createDuplicates(duplicating, names)} />
      )}

      {confirmBulkDelete && (
        <div className="confirm-overlay" onClick={() => setConfirmBulkDelete(false)}>
          <div className="confirm-sheet" role="dialog" aria-label="Delete workouts?" onClick={e => e.stopPropagation()}>
            <h3>Delete {selectedWorkouts.length} workout{selectedWorkouts.length === 1 ? '' : 's'}?</h3>
            <p>
              {selectedWorkouts.slice(0, 5).map(w => `“${w.name}”`).join(', ')}
              {selectedWorkouts.length > 5 ? ` and ${selectedWorkouts.length - 5} more` : ''} will be permanently removed. This cannot be undone.
            </p>
            <div className="confirm-actions">
              <button className="btn outline btn-full" onClick={() => setConfirmBulkDelete(false)}>Cancel</button>
              <button className="btn btn-full btn-danger" onClick={() => void bulkDelete()}>Delete</button>
            </div>
          </div>
        </div>
      )}

      {notice && <div className="workouts-notice" role="status">{notice}</div>}

      {/* Archive confirm sheet */}
      {confirmArchive && (() => {
        const w = allWorkouts.find(x => x.id === confirmArchive);
        const isArchived = w?.archived;
        return (
          <div className="confirm-overlay" onClick={() => setConfirmArchive(null)}>
            <div className="confirm-sheet" onClick={e => e.stopPropagation()}>
              <button className="sheet-close-btn" onClick={() => setConfirmArchive(null)} aria-label="Close">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
              </button>
              <h3>{isArchived ? 'Unarchive' : 'Archive'} workout?</h3>
              <p>
                {isArchived
                  ? `"${w?.name}" will be moved back to your active workouts.`
                  : `"${w?.name}" will be moved to the archived section.`}
              </p>
              <div className="confirm-actions">
                <button className="btn outline btn-full" onClick={() => setConfirmArchive(null)}>Cancel</button>
                <button
                  className="btn primary btn-full"
                  onClick={() => { handleArchive(confirmArchive); setConfirmArchive(null); }}
                >
                  {isArchived ? 'Unarchive' : 'Archive'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Delete confirm sheet */}
      {confirmDelete && (() => {
        const w = allWorkouts.find(x => x.id === confirmDelete);
        return (
          <div className="confirm-overlay" onClick={() => setConfirmDelete(null)}>
            <div className="confirm-sheet" onClick={e => e.stopPropagation()}>
              <button className="sheet-close-btn" onClick={() => setConfirmDelete(null)} aria-label="Close">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
              </button>
              <h3>Delete workout?</h3>
              <p>"{w?.name}" will be permanently removed. This cannot be undone.</p>
              <div className="confirm-actions">
                <button className="btn outline btn-full" onClick={() => setConfirmDelete(null)}>Cancel</button>
                <button
                  className="btn btn-full"
                  style={{ background: '#E53E3E', borderColor: '#E53E3E', color: '#fff' }}
                  onClick={() => handleDelete(confirmDelete)}
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

/** "Copy to team": the workout, under a new id, in the team's workouts. */
function CopyToTeam({ workout, team, onDone }: { workout: Workout; team: TeamSlot; onDone: (msg: string) => void }) {
  const [busy, setBusy] = useState(false);
  async function copy() {
    setBusy(true);
    try {
      const { copyToTeam } = await import('../../trainer/teamWorkouts');
      await copyToTeam(team.orgId, workout, team.coach);
      onDone(`Copied “${workout.name}” to ${team.teamName}`);
    } catch (e) {
      onDone(e instanceof Error ? `Not copied: ${e.message}` : 'Not copied. Try again.');
    } finally {
      setBusy(false);
    }
  }
  return <button className="btn outline btn-sm" disabled={busy} onClick={copy}>{busy ? 'Copying…' : 'Copy to team'}</button>;
}

// ─── Workout Viewer (read-only) ───────────────────────────────────────────────

export function WorkoutViewer({ workout, onBack, onEdit, onDuplicate, onPlanForClients, extraExercises, actions, meta }: {
  workout: Workout;
  onBack: () => void;
  /** Absent: no edit button (read-only). */
  onEdit?: () => void;
  onDuplicate?: () => void;
  onPlanForClients?: () => void;
  /** Exercises the local library may lack (a team workout's snapshots). */
  extraExercises?: readonly Exercise[];
  /** More action buttons, after the standard ones. */
  actions?: ReactNode;
  /** A line under the actions, e.g. who saved it last. */
  meta?: ReactNode;
}) {
  const [exerciseMap, setExerciseMap] = useState<Map<string, Exercise>>(new Map());
  const [miniVideoUrl, setMiniVideoUrl] = useState<string | null>(null);

  useEffect(() => {
    getAllExercises().then(all => setExerciseMap(new Map([...(extraExercises ?? []), ...all].map(e => [e.id, e]))));
  }, [extraExercises]);

  return (
    <div className="workout-editor">
      <Topbar
        title={workout.name}
        onBack={onBack}
        right={onEdit && (
          <button className="icon-btn" onClick={onEdit} aria-label="Edit workout" title="Edit">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
            </svg>
          </button>
        )}
      />

      <div className="workout-editor__body">
        <div className="workout-viewer__actions">
          {onDuplicate && <button className="btn outline btn-sm" onClick={onDuplicate}>Duplicate…</button>}
          {onPlanForClients && <button className="btn outline btn-sm" onClick={onPlanForClients}>Plan for clients</button>}
          {actions}
        </div>
        {meta && <div className="workout-viewer__meta">{meta}</div>}
        {(workout.tags?.length ?? 0) > 0 && (
          <div className="workout-viewer__tags">{workout.tags!.map(t => <span key={t} className="tag-chip tag-chip--sm">{t}</span>)}</div>
        )}
        {workout.notes && (
          <div style={{ padding: '0 20px 16px', color: 'var(--fg-dim)', fontSize: 14, lineHeight: 1.55 }}>
            {workout.notes}
          </div>
        )}
        {workout.groups.map(group => {
          const groupClass = GROUP_CLASS[group.groupType] ?? 'g-main';
          return (
            <div key={group.id} className={`group ${groupClass} group-editor`}>
              <div className="group-head group-editor__header">
                <span className="gname">{group.name}</span>
                <span className="gmeta" style={{ marginLeft: 'auto' }}>{group.blocks.length} exercise{group.blocks.length !== 1 ? 's' : ''}</span>
              </div>
              {group.blocks.length === 0 && (
                <div style={{ color: 'var(--fg-mute)', fontFamily: 'var(--body)', fontSize: 11, padding: '6px 0 8px' }}>
                  No exercises
                </div>
              )}
              {group.blocks.map(block => {
                const ex = exerciseMap.get(block.exerciseId);
                const videoId = ex?.videoUrl ? extractYouTubeId(ex.videoUrl) : null;
                return (
                  <div key={block.id} className="viewer-block-row">
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span className="block-row__name">{ex?.name ?? block.exerciseId}</span>
                        {videoId && (
                          <button
                            className="video-play-btn"
                            onClick={() => setMiniVideoUrl(miniVideoUrl === ex!.videoUrl ? null : ex!.videoUrl!)}
                            aria-label="Play video"
                          >
                            <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor">
                              <polygon points="5,3 19,12 5,21" />
                            </svg>
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="viewer-block-row__targets">
                      {block.targetSets != null && <span className="viewer-target">{block.targetSets} sets</span>}
                      {block.targetReps != null && <span className="viewer-target">{block.targetReps} reps</span>}
                      {block.targetWeight != null && <span className="viewer-target">{block.targetWeight} kg</span>}
                      {block.targetTime != null && <span className="viewer-target">{block.targetTime}s</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      {/* Mini video player */}
      {miniVideoUrl && (() => {
        const videoId = extractYouTubeId(miniVideoUrl);
        if (!videoId) return null;
        return (
          <div className="mini-player">
            <div className="mini-player__video">
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1`}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 'none' }}
              />
            </div>
            <button className="mini-player__close" onClick={() => setMiniVideoUrl(null)} aria-label="Close video">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        );
      })()}
    </div>
  );
}

// ─── Exercise Picker Modal ────────────────────────────────────────────────────

function ExercisePicker({ open, onClose, onPick }: {
  open: boolean;
  onClose: () => void;
  onPick: (exercise: Exercise) => void;
}) {
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (open) {
      getAllExercises().then(all => setExercises(all.filter(e => !e.archived)));
    }
  }, [open]);

  const filtered = exercises
    .filter(e => !search || e.name.toLowerCase().includes(search.toLowerCase()) || e.muscleGroup.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <Modal open={open} onClose={onClose} title="Pick exercise" size="full">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <SearchBar value={search} onChange={setSearch} placeholder="Search exercises…" />
        {filtered.length === 0 ? (
          <div className="empty-state" style={{ padding: '32px 0' }}>
            <p>No exercises found. Import the library from the Library tab.</p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {filtered.map(ex => {
              const iconColor = CATEGORY_COLOR[ex.category] ?? 'var(--fg-mute)';
              return (
                <button
                  key={ex.id}
                  className="exercise-picker-row"
                  onClick={() => { onPick(ex); onClose(); }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div style={{ width: 28, height: 28, display: 'grid', placeItems: 'center', background: 'var(--bg)', borderRadius: 4, flexShrink: 0, color: iconColor }}>
                      <CategoryIcon category={ex.category} size={14} color={iconColor} />
                    </div>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 14, textAlign: 'left' }}>{ex.name}</div>
                      <div style={{ fontFamily: 'var(--body)', fontSize: 10, color: 'var(--fg-mute)', marginTop: 3, textAlign: 'left' }}>
                        {CATEGORY_LABEL[ex.category] ?? ex.category} · {ex.muscleGroup}
                      </div>
                    </div>
                  </div>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--fg-mute)" strokeWidth="2">
                    <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

// ─── Block row with targets ───────────────────────────────────────────────────

function BlockRow({ block, exerciseName, onRemove, onChange }: {
  block: WorkoutBlock;
  exerciseName: string;
  onRemove: () => void;
  onChange: (updated: WorkoutBlock) => void;
}) {
  return (
    <div className="block-row">
      <span className="block-row__drag">
        <svg width="10" height="14" viewBox="0 0 10 14" fill="none" stroke="currentColor" strokeWidth="1.5">
          <circle cx="3" cy="3" r="1" fill="currentColor" stroke="none" />
          <circle cx="7" cy="3" r="1" fill="currentColor" stroke="none" />
          <circle cx="3" cy="7" r="1" fill="currentColor" stroke="none" />
          <circle cx="7" cy="7" r="1" fill="currentColor" stroke="none" />
          <circle cx="3" cy="11" r="1" fill="currentColor" stroke="none" />
          <circle cx="7" cy="11" r="1" fill="currentColor" stroke="none" />
        </svg>
      </span>
      <div className="block-row__name">{exerciseName}</div>
      <input
        className="ed-tiny block-row__input"
        type="number"
        min={1}
        placeholder="sets"
        aria-label={`${exerciseName}: sets`}
        value={block.targetSets ?? ''}
        onChange={e => onChange({ ...block, targetSets: e.target.value ? Number(e.target.value) : null })}
      />
      <input
        className="ed-tiny block-row__input"
        type="text"
        placeholder="reps"
        aria-label={`${exerciseName}: reps`}
        value={block.targetReps ?? ''}
        onChange={e => onChange({ ...block, targetReps: e.target.value || null })}
      />
      <input
        className="ed-tiny block-row__input"
        type="number"
        placeholder="kg"
        aria-label={`${exerciseName}: weight (kg)`}
        value={block.targetWeight ?? ''}
        onChange={e => onChange({ ...block, targetWeight: e.target.value ? Number(e.target.value) : null })}
      />
      <button
        className="icon-btn"
        style={{ width: 18, height: 18, borderRadius: 2, border: 0, background: 'transparent', color: 'var(--fg-mute)' }}
        onClick={onRemove}
        aria-label="Remove"
      >
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
          <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
    </div>
  );
}

// ─── Workout Editor ───────────────────────────────────────────────────────────

export function WorkoutEditor({ workout, onSave, onBack, onDiscard, isNew = false, onDiscardNew, hint, tagSuggestions }: {
  workout: Workout;
  onSave: (w: Workout) => Promise<void>;
  onBack: () => void;
  onDiscard: () => void;
  /**
   * Made just now ("Build manually"). Leaving it with no exercises asks
   * whether it was made by accident; onDiscardNew then throws it away.
   */
  isNew?: boolean;
  onDiscardNew?: () => void;
  /** A line under the name, e.g. whose copy is being edited. */
  hint?: string;
  /** Tags used on other workouts. Omit to hide tags (e.g. a trainer's planned copy). */
  tagSuggestions?: string[];
}) {
  const [name, setName] = useState(workout.name);
  const [notes, setNotes] = useState(workout.notes);
  const [groups, setGroups] = useState<WorkoutGroup[]>(workout.groups);
  const [tags, setTags] = useState<string[]>(workout.tags ?? []);
  const [askDiscard, setAskDiscard] = useState(false);
  const showTags = tagSuggestions !== undefined;
  const [pickerForGroup, setPickerForGroup] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exerciseMap, setExerciseMap] = useState<Map<string, string>>(new Map());
  const { toasts, show: showToast, dismiss } = useToast();

  useEffect(() => {
    getAllExercises().then(all => {
      setExerciseMap(new Map(all.map(e => [e.id, e.name])));
    });
  }, []);
  // Track initial values to detect changes
  const initialRef = useRef({ name: workout.name, notes: workout.notes, groups: JSON.stringify(workout.groups), tags: JSON.stringify(workout.tags ?? []) });

  // Mark dirty whenever state drifts from last-saved snapshot
  useEffect(() => {
    const changed =
      name !== initialRef.current.name ||
      notes !== initialRef.current.notes ||
      JSON.stringify(groups) !== initialRef.current.groups ||
      JSON.stringify(tags) !== initialRef.current.tags;
    setDirty(changed);
  }, [name, notes, groups, tags]);

  /** Leaving: an empty new workout was most likely made by accident, so ask first. */
  function leave(go: () => void) {
    if (isNew && onDiscardNew && groups.every(g => g.blocks.length === 0)) setAskDiscard(true);
    else go();
  }

  async function save() {
    setSaving(true);
    try {
      await onSave({ ...workout, name, notes, groups, ...(showTags ? { tags } : {}) });
      initialRef.current = { name, notes, groups: JSON.stringify(groups), tags: JSON.stringify(tags) };
      setDirty(false);
      showToast('Saved', 'ok');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Save failed', 'err');
    } finally {
      setSaving(false);
    }
  }

  function addGroup() {
    setGroups(prev => [...prev, {
      id: uid('g'),
      name: 'New Group',
      groupType: 'main',
      blocks: [],
    }]);
  }

  function addBlockToGroup(groupIndex: number, exercise: Exercise) {
    const block: WorkoutBlock = {
      id: uid('b'),
      exerciseId: exercise.id,
      targetSets: 3,
      targetReps: '8-10',
      targetWeight: null,
      targetTime: null,
      targetDistance: null,
      restSec: null,
      notes: '',
    };
    setGroups(prev => prev.map((g, i) =>
      i === groupIndex ? { ...g, blocks: [...g.blocks, block] } : g
    ));
  }

  function updateBlock(groupIndex: number, blockIndex: number, updated: WorkoutBlock) {
    setGroups(prev => prev.map((g, gi) =>
      gi === groupIndex
        ? { ...g, blocks: g.blocks.map((b, bi) => bi === blockIndex ? updated : b) }
        : g
    ));
  }

  function removeBlock(groupIndex: number, blockIndex: number) {
    setGroups(prev => prev.map((g, gi) =>
      gi === groupIndex
        ? { ...g, blocks: g.blocks.filter((_, bi) => bi !== blockIndex) }
        : g
    ));
  }

  function removeGroup(groupIndex: number) {
    setGroups(prev => prev.filter((_, i) => i !== groupIndex));
  }

  return (
    <div className="workout-editor">
      <Topbar
        title={name || 'Workout'}
        onBack={() => leave(onBack)}
        right={dirty ? (
          <span style={{ fontFamily: 'var(--body)', fontSize: 10, color: 'var(--accent)' }}>
            UNSAVED
          </span>
        ) : undefined}
      />

      <div className="workout-editor__body">
        <div className="editor-name-wrap">
          <input
            className="ed-input"
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="Workout name"
          />
          <textarea
            className="ed-tiny"
            value={notes}
            onChange={e => setNotes(e.target.value)}
            rows={2}
            placeholder="Notes…"
            style={{ marginTop: 10, resize: 'none' }}
          />
          {hint && <div className="editor-hint">{hint}</div>}
          {showTags && <TagInput tags={tags} suggestions={tagSuggestions ?? []} onChange={setTags} />}
        </div>

        {groups.map((group, gi) => {
          const groupClass = GROUP_CLASS[group.groupType] ?? 'g-main';
          return (
            <div key={group.id} className={`group ${groupClass} group-editor`}>
              <div className="group-head group-editor__header">
                <input
                  className="ed-input"
                  style={{ fontSize: 16, flex: 1 }}
                  value={group.name}
                  onChange={e => setGroups(prev => prev.map((g, i) => i === gi ? { ...g, name: e.target.value } : g))}
                />
                <select
                  className="ed-tiny"
                  style={{ width: 'auto', flexShrink: 0 }}
                  value={group.groupType}
                  onChange={e => setGroups(prev => prev.map((g, i) => i === gi ? { ...g, groupType: e.target.value as WorkoutGroup['groupType'] } : g))}
                >
                  {['warmup','mobility','activation','main','accessory','cardio','cooldown'].map(t => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
                <button
                  className="icon-btn"
                  onClick={() => removeGroup(gi)}
                  aria-label="Remove group"
                  style={{ flexShrink: 0 }}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>

              {group.blocks.length === 0 && (
                <div style={{ color: 'var(--fg-mute)', fontFamily: 'var(--body)', fontSize: 11, padding: '6px 0 8px' }}>
                  No exercises yet
                </div>
              )}

              {group.blocks.map((block, bi) => (
                <BlockRow
                  key={block.id}
                  block={block}
                  exerciseName={exerciseMap.get(block.exerciseId) ?? block.exerciseId}
                  onChange={updated => updateBlock(gi, bi, updated)}
                  onRemove={() => removeBlock(gi, bi)}
                />
              ))}

              <button
                className="add-block"
                style={{ marginTop: 10 }}
                onClick={() => setPickerForGroup(gi)}
              >
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
                </svg>
                Add exercise
              </button>
            </div>
          );
        })}

        <div style={{ padding: '12px 16px 0' }}>
          <button className="add-block" onClick={addGroup}>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            Add group
          </button>
        </div>
      </div>

      <div className="workout-editor__footer">
        <button className="btn btn-full" onClick={() => leave(dirty ? onDiscard : onBack)} disabled={saving}>
          {dirty ? 'Discard' : 'Done'}
        </button>
        <button
          className="btn primary btn-full"
          onClick={save}
          disabled={!dirty || saving}
          style={{ opacity: dirty ? 1 : 0.35, transition: 'opacity 200ms ease' }}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>

      <ExercisePicker
        open={pickerForGroup !== null}
        onClose={() => setPickerForGroup(null)}
        onPick={ex => {
          if (pickerForGroup !== null) addBlockToGroup(pickerForGroup, ex);
        }}
      />
      {askDiscard && (
        <div className="confirm-overlay" onClick={() => setAskDiscard(false)}>
          <div className="confirm-sheet" role="dialog" aria-label="Discard this workout?" onClick={e => e.stopPropagation()}>
            <h3>Discard this workout?</h3>
            <p>“{name || 'New Workout'}” has no exercises yet. It looks like it was created by accident.</p>
            <div className="confirm-actions">
              <button className="btn outline btn-full" onClick={() => setAskDiscard(false)}>Keep editing</button>
              <button className="btn btn-full btn-danger" onClick={() => { setAskDiscard(false); onDiscardNew?.(); }}>Discard</button>
            </div>
          </div>
        </div>
      )}
      <ToastContainer toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}
