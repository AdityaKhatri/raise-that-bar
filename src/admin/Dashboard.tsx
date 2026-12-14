import { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { LogoMark } from '../components/Logo/Logo';
import { signOut } from '../access/auth';
import { useProfiles, update } from './data';
import {
  addMonthsInput, applyFilters, canBulkExpire, DEFAULT_FILTERS, expiryFromDateInput,
  formatDate, formatExpiry, relativeDays, seatsUsed, sortProfiles,
} from './model';
import type { AdminProfile, Filters } from './model';
import { UserPanel } from './UserPanel';
import { InvitesView } from './Invites';
import { ModuleChips, StateBadge } from './Badges';
import './admin.css';

const TICK_MS = 60_000;

export function Dashboard({ user }: { user: User }) {
  const { profiles, loaded, error } = useProfiles(true);
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [now, setNow] = useState(() => Date.now());
  const [bulkResult, setBulkResult] = useState<{ text: string; failed: boolean } | null>(null);
  const [view, setView] = useState<'users' | 'invites'>('users');

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, []);

  const pendingCount = profiles.filter(p => p.status === 'pending').length;
  const trialCount = profiles.filter(p => p.trial === true).length;
  const visible = useMemo(
    () => sortProfiles(applyFilters(profiles, filters, now), filters.tab),
    [profiles, filters, now],
  );
  const seats = useMemo(() => seatsUsed(profiles), [profiles]);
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

  return (
    <div className="adm">
      <header className="adm-top">
        <div className="adm-brand">
          <LogoMark size={26} accent="var(--accent)" />
          <span className="adm-brand__name">Raise That Bar</span>
          <span className="adm-tag">Admin</span>
        </div>
        <div className="adm-me">
          <span className="adm-me__email">{user.email}</span>
          <button className="btn ghost btn-sm" onClick={() => signOut()}>Sign out</button>
        </div>
      </header>

      <div className={`adm-body ${view === 'invites' ? 'adm-body--single' : ''}`}>
        <main className="adm-main">
          <div className="adm-toolbar">
            <div className="adm-tabs" role="tablist">
              <button
                role="tab"
                aria-selected={view === 'users' && filters.tab === 'pending'}
                className={`adm-tab ${view === 'users' && filters.tab === 'pending' ? 'is-on' : ''}`}
                onClick={() => { setView('users'); setFilter('tab', 'pending'); }}
              >
                Pending <span className="adm-count">{pendingCount}</span>
              </button>
              <button
                role="tab"
                aria-selected={view === 'users' && filters.tab === 'trial'}
                className={`adm-tab ${view === 'users' && filters.tab === 'trial' ? 'is-on' : ''}`}
                onClick={() => { setView('users'); setFilter('tab', 'trial'); }}
              >
                Trials <span className="adm-count">{trialCount}</span>
              </button>
              <button
                role="tab"
                aria-selected={view === 'users' && filters.tab === 'all'}
                className={`adm-tab ${view === 'users' && filters.tab === 'all' ? 'is-on' : ''}`}
                onClick={() => { setView('users'); setFilter('tab', 'all'); }}
              >
                All users <span className="adm-count">{profiles.length}</span>
              </button>
              <button
                role="tab"
                aria-selected={view === 'invites'}
                className={`adm-tab ${view === 'invites' ? 'is-on' : ''}`}
                onClick={() => setView('invites')}
              >
                Invites
              </button>
            </div>
            {view === 'users' && (<>

            <div className="adm-filters">
              <input
                className="adm-input adm-search"
                type="search"
                placeholder="Search name, email or uid"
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
                <option value="trainer">Trainer</option>
                <option value="trainee">Trainee</option>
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
            </>)}
          </div>

          {view === 'invites' ? <InvitesView profiles={profiles} now={now} /> : (<>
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
                  <th>Modules</th>
                  <th>Trainer / seats</th>
                  <th>Joined</th>
                </tr>
              </thead>
              <tbody>
                {visible.map(p => (
                  <Row
                    key={p.uid}
                    p={p}
                    now={now}
                    seatsUsed={seats.get(p.uid) ?? 0}
                    selected={p.uid === selectedUid}
                    checked={checked.has(p.uid)}
                    onSelect={() => setSelectedUid(p.uid)}
                    onCheck={() => toggle(p.uid)}
                  />
                ))}
              </tbody>
            </table>
            {loaded && visible.length === 0 && (
              <p className="adm-empty">
                {filters.tab === 'pending' && !filters.search && filters.role === 'any' && !filters.expiringSoon
                  ? 'No one is waiting for approval.'
                  : filters.tab === 'trial' && !filters.search && filters.role === 'any' && !filters.expiringSoon
                  ? 'No one is on a free trial.'
                  : 'No users match these filters.'}
              </p>
            )}
            {!loaded && <p className="adm-empty">Loading users…</p>}
          </div>
          </>)}
        </main>

        {view === 'users' && (
          <aside className="adm-side">
            {selected
              ? <UserPanel key={selected.uid} p={selected} profiles={profiles} now={now} onSelect={setSelectedUid} />
              : <p className="adm-empty">Select a user to approve or edit them.</p>}
          </aside>
        )}
      </div>
    </div>
  );
}

// ─── Row ─────────────────────────────────────────────────────────────────────

function Row({ p, now, seatsUsed: used, selected, checked, onSelect, onCheck }: {
  p: AdminProfile;
  now: number;
  seatsUsed: number;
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
      <td>
        <div className="adm-user">
          <span className="adm-user__name">{p.displayName || '—'}</span>
          <span className="adm-user__email">{p.email}</span>
        </div>
      </td>
      <td className="adm-cap">{p.role}</td>
      <td><StateBadge p={p} now={now} /></td>
      <td>
        {p.expiresAt === null
          ? <span className="adm-dim">{p.role === 'admin' ? 'No expiry' : 'Not set'}</span>
          : (
            <div className="adm-user">
              <span>{formatExpiry(p.expiresAt)}</span>
              <span className="adm-user__email">{relativeDays(p.expiresAt, now)}</span>
            </div>
          )}
      </td>
      <td><ModuleChips modules={p.modules} /></td>
      <td>
        {p.role === 'trainee' && <span>{p.trainerName || p.trainerId}</span>}
        {p.role === 'trainer' && <span className="mono">{used} / {p.seatLimit ?? 0}</span>}
      </td>
      <td className="adm-dim">{p.createdAt ? formatDate(p.createdAt) : ''}</td>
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
