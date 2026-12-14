import { useEffect, useState } from 'react';
import { Modal } from '../components/Modal/Modal';
import { getAllExercises } from '../db/exercises';
import type { AccessProfile, Modules } from '../access/types';
import type { AssignedWorkout, Exercise } from '../types';
import { clientName, useClients } from './data';
import { AssignedEditor } from './AssignedEditor';
import { ClientList } from './ClientList';
import { ClientDetail } from './ClientDetail';
import type { ClientFocus } from './ClientDetail';
import { ClientsOverview } from './ClientsOverview';
import { PlanSheet } from './PlanSheet';
import type { PlanRequest } from './PlanSheet';
import { CopyWeekSheet } from './CopyWeekSheet';
import type { CopyWeekRequest } from './CopyWeekSheet';
import TrainerInvites from './TrainerInvites';
import './Clients.css';

interface Props {
  uid: string;
  profile: AccessProfile;
  canWrite: boolean;
  /** From the Workouts tab: open the planning sheet with this workout picked. */
  planWorkoutId?: string | null;
  onPlanWorkoutHandled?: () => void;
}

export interface Notice {
  text: string;
  error?: boolean;
}

/**
 * The trainer's Clients tab (spec §6a, Phases 6 and 7a): client list | client
 * detail side by side on wide screens, one at a time on a phone. Lazy-loaded
 * from App, so only trainers download it (and the Firebase code it uses).
 */
export default function ClientsView({ uid, profile, canWrite, planWorkoutId, onPlanWorkoutHandled }: Props) {
  const { clients, loaded, error } = useClients(uid);
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  /** Opened from the dashboard: the tab (and week) to show first. */
  const [focus, setFocus] = useState<ClientFocus | undefined>(undefined);
  /** Phones: the overview replaces the list (on wide screens it shows whenever no client is picked). */
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [planRequest, setPlanRequest] = useState<PlanRequest | null>(null);
  const [copyRequest, setCopyRequest] = useState<CopyWeekRequest | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [library, setLibrary] = useState<Map<string, Exercise>>(new Map());
  const [editingAssigned, setEditingAssigned] = useState<{ clientUid: string; assigned: AssignedWorkout } | null>(null);

  // Handed over from the Workouts tab ("Plan for clients"): open until the sheet closes.
  const activePlan: PlanRequest | null = planRequest ?? (planWorkoutId ? { clientUids: [], dates: [], workoutId: planWorkoutId } : null);
  const closePlan = () => { setPlanRequest(null); onPlanWorkoutHandled?.(); };

  useEffect(() => {
    getAllExercises().then(all => setLibrary(new Map(all.map(e => [e.id, e]))));
  }, []);

  useEffect(() => {
    if (!notice || notice.error) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const plan: Modules = profile.planModules ?? { workout: false, nutrition: false };
  const trainer = { uid, name: profile.displayName || profile.email };
  const client = clients.find(c => c.uid === selectedUid) ?? null;

  return (
    <div className={`cl${client || overviewOpen ? ' cl--detail' : ''}`}>
      <aside className="cl-list">
        <ClientList
          clients={clients}
          loaded={loaded}
          error={error}
          seatLimit={profile.seatLimit ?? 0}
          selectedUid={client?.uid ?? null}
          canWrite={canWrite}
          canPlan={canWrite && plan.workout}
          onSelect={uid => { setSelectedUid(uid); setFocus(undefined); setOverviewOpen(false); }}
          onOverview={() => { setSelectedUid(null); setOverviewOpen(true); }}
          onInvite={() => setInviteOpen(true)}
          onPlan={() => setPlanRequest({ clientUids: [], dates: [] })}
        />
      </aside>

      <section className="cl-detail">
        {client ? (
          <ClientDetail
            key={`${client.uid}/${focus?.tab ?? ''}/${focus?.week ?? ''}`}
            client={client}
            focus={focus}
            planModules={plan}
            trainer={trainer}
            trainerExpiresAt={profile.expiresAt}
            canWrite={canWrite}
            library={library}
            onBack={() => { setSelectedUid(null); setFocus(undefined); }}
            onPlan={dates => setPlanRequest({ clientUids: [client.uid], dates })}
            onEditAssigned={a => setEditingAssigned({ clientUid: client.uid, assigned: a })}
            onCopyWeek={start => setCopyRequest({ sourceUid: client.uid, weekStart: start })}
            onNotice={setNotice}
          />
        ) : (
          <ClientsOverview
            clients={clients}
            planModules={plan}
            onOpen={(uid, f) => { setSelectedUid(uid); setFocus(f); setOverviewOpen(false); }}
            onBack={() => setOverviewOpen(false)}
          />
        )}
      </section>

      {notice && (
        <div className={`cl-notice${notice.error ? ' cl-notice--error' : ''}`} role="status">
          <span>{notice.text}</span>
          <button className="cl-notice__close" aria-label="Dismiss" onClick={() => setNotice(null)}>×</button>
        </div>
      )}

      <Modal open={inviteOpen} onClose={() => setInviteOpen(false)} title="Invite a client" size="md">
        <TrainerInvites uid={uid} profile={profile} canWrite={canWrite} />
      </Modal>

      {activePlan && (
        <PlanSheet
          request={activePlan}
          clients={clients}
          planModules={plan}
          trainer={trainer}
          library={library}
          onClose={closePlan}
          onNotice={setNotice}
        />
      )}

      {editingAssigned && (
        <AssignedEditor
          key={editingAssigned.assigned.id}
          clientUid={editingAssigned.clientUid}
          clientName={clientName(clients.find(c => c.uid === editingAssigned.clientUid) ?? { displayName: '', email: '' })}
          assigned={editingAssigned.assigned}
          library={library}
          onClose={() => setEditingAssigned(null)}
          onNotice={setNotice}
        />
      )}

      {copyRequest && (
        <CopyWeekSheet
          request={copyRequest}
          clients={clients}
          planModules={plan}
          trainer={trainer}
          onClose={() => setCopyRequest(null)}
          onNotice={setNotice}
        />
      )}
    </div>
  );
}
