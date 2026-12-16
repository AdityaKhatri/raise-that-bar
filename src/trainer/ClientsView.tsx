import { useEffect, useState } from 'react';
import { Modal } from '../components/Modal/Modal';
import { getAllExercises } from '../db/exercises';
import { useOrg } from '../access/accountContext';
import type { AccessProfile, Modules, OrgDoc } from '../access/types';
import type { AssignedWorkout, Exercise } from '../types';
import { clientName, useOrgMembers } from './data';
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
import { TeamView } from './TeamView';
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
 * The coach's Clients tab (spec §6a, Phases 6 and 7a, ADR 0005): every client
 * of their team, list | detail side by side on wide screens, one at a time on
 * a phone. Lazy-loaded from App, so only trainers download it (and the
 * Firebase code it uses).
 */
export default function ClientsView(props: Props) {
  const org = useOrg();
  if (!props.profile.orgId || !org || org.id !== props.profile.orgId) {
    return (
      <div className="cl-placeholder">
        {props.profile.orgId
          ? 'Loading your team…'
          : 'You are not in a team yet. The admin is moving trainers into teams; your clients will show here once that is done.'}
      </div>
    );
  }
  return <TeamClients {...props} org={org} />;
}

function TeamClients({ uid, profile, canWrite, planWorkoutId, onPlanWorkoutHandled, org }: Props & { org: OrgDoc }) {
  const { clients, coaches, loaded, error } = useOrgMembers(org.id);
  const isManager = profile.orgRole === 'manager';
  const [teamOpen, setTeamOpen] = useState(false);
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

  const plan: Modules = org.planModules;
  const trainer = { uid, name: profile.displayName || profile.email };
  const client = clients.find(c => c.uid === selectedUid) ?? null;

  return (
    <div className={`cl${client || overviewOpen ? ' cl--detail' : ''}`}>
      <aside className="cl-list">
        <ClientList
          clients={clients}
          loaded={loaded}
          error={error}
          seatLimit={org.seatLimit}
          me={uid}
          orgExpiresAt={org.expiresAt}
          teamName={org.name}
          onTeam={() => setTeamOpen(true)}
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
            orgExpiresAt={org.expiresAt}
            coaches={coaches}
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
            orgExpiresAt={org.expiresAt}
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
        <TrainerInvites uid={uid} org={org} clientCount={loaded ? clients.length : null} canWrite={canWrite} isManager={isManager} />
      </Modal>

      <Modal open={teamOpen} onClose={() => setTeamOpen(false)} title="Your team" size="md">
        <TeamView
          org={org}
          me={uid}
          isManager={isManager}
          coaches={coaches}
          clientCount={clients.length}
          canWrite={canWrite}
          onNotice={setNotice}
        />
      </Modal>

      {activePlan && (
        <PlanSheet
          request={activePlan}
          orgId={org.id}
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
          coach={trainer}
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
