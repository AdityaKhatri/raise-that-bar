import { accessState, isExpiringSoon } from './model';
import type { AdminProfile } from './model';
import { useOrgsById } from './orgsContext';

const STATE_LABEL: Record<string, string> = {
  active: 'Active',
  grace: 'Grace',
  'read-only': 'Expired',
  pending: 'Pending',
  disabled: 'Disabled',
};

export function StateBadge({ p, now }: { p: AdminProfile; now: number }) {
  const orgs = useOrgsById();
  const state = accessState(p, orgs, now);
  const soon = state === 'active' && isExpiringSoon(p, now, orgs);
  // Self-signups on their free trial (ADR 0003); approving or setting an end date clears `trial`.
  const label = p.trial && state === 'active' ? 'Trial' : p.trial && state === 'read-only' ? 'Trial ended' : STATE_LABEL[state] ?? state;
  return <span className={`adm-badge adm-badge--${state}${soon ? ' adm-badge--soon' : ''}`}>{label}</span>;
}

export function ModuleChips({ modules }: { modules: AdminProfile['modules'] | undefined }) {
  return (
    <span className="adm-mods">
      <span className={`adm-mod ${modules?.workout ? 'is-on' : ''}`} title="Workout">W</span>
      <span className={`adm-mod ${modules?.nutrition ? 'is-on' : ''}`} title="Nutrition">N</span>
    </span>
  );
}
