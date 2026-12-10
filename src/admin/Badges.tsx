import { accessState, isExpiringSoon } from './model';
import type { AdminProfile } from './model';

const STATE_LABEL: Record<string, string> = {
  active: 'Active',
  grace: 'Grace',
  'read-only': 'Expired',
  pending: 'Pending',
  disabled: 'Disabled',
};

export function StateBadge({ p, now }: { p: AdminProfile; now: number }) {
  const state = accessState(p, now);
  const soon = state === 'active' && isExpiringSoon(p, now);
  return <span className={`adm-badge adm-badge--${state}${soon ? ' adm-badge--soon' : ''}`}>{STATE_LABEL[state] ?? state}</span>;
}

export function ModuleChips({ modules }: { modules: AdminProfile['modules'] | undefined }) {
  return (
    <span className="adm-mods">
      <span className={`adm-mod ${modules?.workout ? 'is-on' : ''}`} title="Workout">W</span>
      <span className={`adm-mod ${modules?.nutrition ? 'is-on' : ''}`} title="Nutrition">N</span>
    </span>
  );
}
