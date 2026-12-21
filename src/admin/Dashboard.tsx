import { useEffect, useMemo, useState } from 'react';
import type { Firestore } from 'firebase/firestore';
import { useOrgs, useProfiles, update } from './data';
import {
  addMonthsInput, applyFilters, canBulkExpire, DEFAULT_FILTERS, endOf, expiryFromDateInput,
  formatDate, formatExpiry, orgMembers, relativeDays, roleLabel, sortProfiles, unmigratedTrainers,
} from './model';
import type { AdminProfile, Filters, OrgsById } from './model';
import type { OrgDoc } from '../access/types';
import { UserPanel } from './UserPanel';
import { InvitesView } from './Invites';
import { OrgsView } from './Orgs';
import { OrgsContext } from './orgsContext';
import { ModuleChips, StateBadge } from './Badges';

const TICK_MS = 60_000;
/** After this long without the server's answer, the list says to check the connection. */
const SLOW_MS = 10_000;

export function Dashboard({ db }: { db: Firestore }) {
  const { profiles, loaded, error } = useProfiles(db);
  const { orgs, error: orgsError } = useOrgs(db);
  const slow = useSlow(loaded);
  const orgsById: OrgsById = useMemo(() => new Map(orgs.map(o => [o.id, o])), [orgs]);
  const members = useMemo(() => orgMembers(profiles), [profiles]);
  const unmigrated = unmigratedTrainers(profiles);
  const [selectedOrgId, setSelectedOrgId] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [now, setNow] = useState(() => Date.now());
  const [bulkResult, setBulkResult] = useState<{ text: string; failed: boolean } | null>(null);
  const [view, setView] = useState<'users' | 'orgs' | 'invites'>('users');

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, []);

  const pendingCount = profiles.filter(p => p.status === 'pending').length;
  const trialCount = profiles.filter(p => p.trial === true).length;
  const visible = useMemo(
    () => sortProfiles(applyFilters(profiles, filters, now, orgsById), filters.tab),
    [profiles, filters, now, orgsById],
  );
  const selected = profiles.find(p => p.uid === selectedUid) ?? null;

  // Keep the selection to rows that still exist and can still be bulk-edited.
  const checkedProfiles = profiles.filter(p => checked.has(p.uid) && canBulkExpire(p));

  function setFilter<K extends keyof Filters>(key: K, value: Filters[K]) {
    setFilters(f => ({ ...f, [key]: value }));
  }

  function toggle(uid: string) {
    setChecked(s => {
      const next = new Set(s);
      if (next.has(uid)) next.delete(uid); else next.add(uid);
      return next;
    });
  }

  const eligibleVisible = visible.filter(canBulkExpire);
  const allChecked = eligibleVisible.length > 0 && eligibleVisible.every(p => checked.has(p.uid));

  function toggleAll() {
    setChecked(s => {
      const next = new Set(s);
      for (const p of eligibleVisible) {
        if (allChecked) next.delete(p.uid); else next.add(p.uid);
      }
      return next;
    });
  }

  const tabs = (
    <div className="adm-toolbar adm-toolbar--tabs">
      <Tabs view={view} tab={filters.tab} pending={pendingCount} trials={trialCount} users={profiles.length} orgs={orgs.length} unmigrated={unmigrated}
        onUsers={tab => { setView('users'); setFilter('tab', tab); }} onView={setView} />
    </div>
  );

  return (
    <OrgsContext.Provider value={orgsById}>
    <div className="adm-dash">
      {tabs}

      {view === 'orgs' ? (
        <>
          {orgsError && <div className="adm-banner adm-banner--error" role="alert">{orgsError}</div>}
          <OrgsView
            orgs={orgs}
            members={members}
            unmigrated={unmigrated}
            now={now}
            selectedId={selectedOrgId}
            onSelectOrg={setSelectedOrgId}
            onSelectUser={uid => { setView('users'); setFilter('tab', 'all'); setSelectedUid(uid); }}
          />
        </>
      ) : view === 'invites' ? (
        <div className="adm-body adm-body--single">
          <section className="adm-main" aria-label="Invites">
            <InvitesView db={db} profiles={profiles} orgs={orgs} now={now} />
          </section>
        </div>
      ) : (
      <div className={`adm-body${selected ? ' has-panel' : ''}`}>
        <section className="adm-main" aria-label="Users">
          <div className="adm-toolbar">
            <div className="adm-filters">
              <input
                className="adm-input adm-search"
                type="search"
                placeholder="Search name, email, uid or organization"
                value={filters.search}
                onChange={e => setFilter('search', e.target.value)}
              />
              <select
                className="adm-input"
                aria-label="Role"
                value={filters.role}
                onChange={e => setFilter('role', e.target.value as Filters['role'])}
              >
                <option value="any">All roles</option>
                <option value="personal">Personal</option>
                <option value="trainer">Coach</option>
                <option value="trainee">Client</option>
                <option value="admin">Admin</option>
              </select>
              {filters.tab === 'all' && (
                <select
                  className="adm-input"
                  aria-label="Status"
                  value={filters.status}
                  onChange={e => setFilter('status', e.target.value as Filters['status'])}
                >
                  <option value="any">All statuses</option>
                  <option value="active">Active</option>
                  <option value="pending">Pending</option>
                  <option value="disabled">Disabled</option>
                </select>
              )}
              <label className="adm-check">
                <input
                  type="checkbox"
                  checked={filters.expiringSoon}
                  onChange={e => setFilter('expiringSoon', e.target.checked)}
                />
                Expiring in 14 days
              </label>
            </div>
          </div>

          {checkedProfiles.length > 0 && (
            <BulkExpiry
              profiles={checkedProfiles}
              now={now}
              onStart={() => setBulkResult(null)}
              onDone={(failedUids, text) => {
                setChecked(new Set(failedUids));
                setBulkResult({ text, failed: failedUids.length > 0 });
              }}
              onClear={() => setChecked(new Set())}
            />
          )}

          {bulkResult && (
            <div className={`adm-banner ${bulkResult.failed ? 'adm-banner--error' : ''}`} role="status">
              {bulkResult.text}
              <button className="btn ghost btn-sm" onClick={() => setBulkResult(null)}>Dismiss</button>
            </div>
          )}

          {error && <div className="adm-banner adm-banner--error" role="alert">{error}</div>}

          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th className="adm-col-check">
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      checked={allChecked}
                      disabled={eligibleVisible.length === 0}
                      onChange={toggleAll}
                    />
                  </th>
                  <th>User</th>
                  <th>Role</th>
                  <th>State</th>
                  <th>Access until</th>
                  <th className="adm-cell-wide">Modules</th>
                  <th>Organization</th>
                  <th className="adm-cell-wide">Joined</th>
                </tr>
              </thead>
              <tbody>
                {visible.map(p => (
                  <Row
                    key={p.uid}
                    p={p}
                    now={now}
                    org={p.orgId ? orgsById.get(p.orgId) : undefined}
                    end={endOf(p, orgsById)}
                    selected={p.uid === selectedUid}
                    checked={checked.has(p.uid)}
                    onSelect={() => setSelectedUid(p.uid)}
                    onCheck={() => toggle(p.uid)}
                  />
                ))}
              </tbody>
            </table>
            {loaded && !error && visible.length === 0 && (
              <p className="adm-empty">
                {filters.tab === 'pending' && !filters.search && filters.role === 'any' && !filters.expiringSoon
                  ? 'No one is waiting for approval.'
                  : filters.tab === 'trial' && !filters.search && filters.role === 'any' && !filters.expiringSoon
                  ? 'No one is on a free trial.'
                  : 'No users match these filters.'}
              </p>
            )}
            {!loaded && (
              <p className="adm-empty" role="status">
                {slow ? 'Still loading. If this goes on, check your connection.' : 'Loading users…'}
              </p>
            )}
          </div>
        </section>

        {/* Keyed by the pick, so each panel opens at its top. */}
        <aside className="adm-side" key={selectedUid ?? ''}>
          <button className="adm-back" onClick={() => setSelectedUid(null)}>‹ Users</button>
          {selected
            ? (
              <UserPanel
                key={selected.uid}
                p={selected}
                profiles={profiles}
                orgs={orgs}
                now={now}
                onSelect={setSelectedUid}
                onOpenOrg={id => { setSelectedOrgId(id); setView('orgs'); }}
              />
            )
            : <p className="adm-empty">Select a user to approve or edit them.</p>}
        </aside>
      </div>
      )}
    </div>
    </OrgsContext.Provider>
  );
}

/** True once `loaded` has stayed false for SLOW_MS. */
function useSlow(loaded: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (loaded) return;
    const id = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(id);
  }, [loaded]);
  return slow && !loaded;
}

function Tabs({ view, tab, pending, trials, users, orgs, unmigrated, onUsers, onView }: {
  view: 'users' | 'orgs' | 'invites';
  tab: Filters['tab'];
  pending: number;
  trials: number;
  users: number;
  orgs: number;
  unmigrated: number;
  onUsers: (tab: Filters['tab']) => void;
  onView: (v: 'orgs' | 'invites') => void;
}) {
  const userTab = (t: Filters['tab'], label: string, count: number) => (
    <button
      role="tab"
      aria-selected={view === 'users' && tab === t}
      className={`adm-tab ${view === 'users' && tab === t ? 'is-on' : ''}`}
      onClick={() => onUsers(t)}
    >
      {label} <span className="adm-count">{count}</span>
    </button>
  );
  return (
    <div className="adm-tabs" role="tablist">
      {userTab('pending', 'Pending', pending)}
      {userTab('trial', 'Trials', trials)}
      {userTab('all', 'All users', users)}
      <button role="tab" aria-selected={view === 'orgs'} className={`adm-tab ${view === 'orgs' ? 'is-on' : ''}`} onClick={() => onView('orgs')}>
        Organizations <span className={`adm-count${unmigrated > 0 ? ' adm-count--warn' : ''}`}>{orgs}</span>
      </button>
      <button role="tab" aria-selected={view === 'invites'} className={`adm-tab ${view === 'invites' ? 'is-on' : ''}`} onClick={() => onView('invites')}>
        Invites
      </button>
    </div>
  );
}

// ─── Row ─────────────────────────────────────────────────────────────────────

function Row({ p, now, org, end, selected, checked, onSelect, onCheck }: {
  p: AdminProfile;
  now: number;
  org: OrgDoc | undefined;
  /** When access ends (a coach's is their organization's). */
  end: number | null;
  selected: boolean;
  checked: boolean;
  onSelect: () => void;
  onCheck: () => void;
}) {
  return (
    <tr className={selected ? 'is-selected' : ''} onClick={onSelect}>
      <td className="adm-col-check" onClick={e => e.stopPropagation()}>
        <input
          type="checkbox"
          aria-label={`Select ${p.email}`}
          checked={checked}
          disabled={!canBulkExpire(p)}
          onChange={onCheck}
        />
      </td>
      <td className="adm-cell-main">
        <div className="adm-user">
          <span className="adm-user__name">{p.displayName || '—'}</span>
          <span className="adm-user__email">{p.email}</span>
        </div>
      </td>
      <td className="adm-dim">{roleLabel(p.role, p.orgRole)}</td>
      <td><StateBadge p={p} now={now} /></td>
      <td>
        {end === null
          ? <span className="adm-dim">{p.role === 'admin' ? 'No expiry' : 'Not set'}</span>
          : (
            <div className="adm-user">
              <span>{formatExpiry(end)}</span>
              <span className="adm-user__email">{relativeDays(end, now)}</span>
            </div>
          )}
      </td>
      <td className="adm-cell-wide"><ModuleChips modules={p.modules} /></td>
      <td>
        {org ? <span>{org.name}</span> : p.role === 'trainer' ? <span className="adm-dim">No organization yet</span> : null}
      </td>
      <td className="adm-dim adm-cell-wide">{p.createdAt ? formatDate(p.createdAt) : ''}</td>
    </tr>
  );
}

// ─── Bulk expiry ─────────────────────────────────────────────────────────────

function BulkExpiry({ profiles, now, onStart, onDone, onClear }: {
  profiles: AdminProfile[];
  now: number;
  onStart: () => void;
  onDone: (failedUids: string[], message: string) => void;
  onClear: () => void;
}) {
  const [until, setUntil] = useState('');
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);

  async function apply() {
    const expiresAt = expiryFromDateInput(until);
    if (expiresAt === null) return;
    const targets = profiles.filter(p => p.expiresAt !== expiresAt);
    const failed: string[] = [];
    let firstError = '';
    onStart();
    setBusy({ done: 0, total: targets.length });
    // One call per user: each one validates and cascades on its own.
    for (const [i, p] of targets.entries()) {
      try {
        await update({ uid: p.uid, expiresAt });
      } catch (e) {
        failed.push(p.uid);
        if (!firstError) firstError = e instanceof Error ? e.message : String(e);
      }
      setBusy({ done: i + 1, total: targets.length });
    }
    setBusy(null);
    onDone(failed, failed.length
      ? `Access dates: ${targets.length - failed.length} updated, ${failed.length} failed (still selected). ${firstError}`
      : `Access dates updated for ${targets.length} ${targets.length === 1 ? 'user' : 'users'}.`);
  }

  const n = profiles.length;
  return (
    <div className="adm-bulk">
      <span className="adm-bulk__count">{n} selected</span>
      <label className="adm-field-inline">
        Last day of access
        <input className="adm-input" type="date" value={until} onChange={e => setUntil(e.target.value)} />
      </label>
      <button className="btn outline btn-sm" onClick={() => setUntil(addMonthsInput(null, 1, now))}>Today +1 month</button>
      <button className="btn-primary btn btn-sm" disabled={!until || busy !== null} onClick={apply}>
        {busy ? `Updating ${busy.done}/${busy.total}` : `Set for ${n}`}
      </button>
      <button className="btn ghost btn-sm" disabled={busy !== null} onClick={onClear}>Clear</button>
    </div>
  );
}
