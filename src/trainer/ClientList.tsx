import { useState } from 'react';
import { formatDisplayDate, toISODate } from '../lib/date';
import { clientName, useLastWorkout } from './data';
import type { Client } from './data';
import { accessSummary } from './model';

interface Props {
  clients: Client[];
  loaded: boolean;
  error: string | null;
  seatLimit: number;
  selectedUid: string | null;
  canWrite: boolean;
  canPlan: boolean;
  onSelect: (uid: string) => void;
  onOverview: () => void;
  onInvite: () => void;
  onPlan: () => void;
}

export function ClientList({
  clients, loaded, error, seatLimit, selectedUid, canWrite, canPlan, onSelect, onOverview, onInvite, onPlan,
}: Props) {
  const [now] = useState(() => Date.now());
  return (
    <>
      <div className="cl-list__head">
        <div>
          <div className="cl-title">Clients</div>
          <div className="cl-sub">{clients.length} of {seatLimit} seat{seatLimit === 1 ? '' : 's'} used</div>
        </div>
        <div className="cl-list__actions">
          {clients.length > 0 && <button className="btn ghost btn-sm" onClick={onOverview}>Dashboard</button>}
          <button className="btn outline btn-sm" onClick={onInvite}>Invite</button>
          {canPlan && clients.length > 0 && (
            <button className="btn btn-primary btn-sm" onClick={onPlan}>Plan workouts</button>
          )}
        </div>
      </div>

      {!canWrite && (
        <div className="cl-hint">Your subscription has ended: you can see your clients, but not plan or change anything.</div>
      )}
      {error && <div className="cl-hint cl-hint--error">{error}</div>}

      <div className="cl-rows">
        {clients.map(c => (
          <ClientRow key={c.uid} client={c} now={now} selected={c.uid === selectedUid} onSelect={() => onSelect(c.uid)} />
        ))}
        {loaded && clients.length === 0 && (
          <div className="cl-empty">
            <p>No clients yet.</p>
            <p>Send an invite link: when someone accepts it, they appear here and you can plan their workouts.</p>
            <button className="btn btn-primary btn-sm" onClick={onInvite}>Invite a client</button>
          </div>
        )}
        {!loaded && <div className="cl-empty">Loading clients…</div>}
      </div>
    </>
  );
}

function ClientRow({ client, now, selected, onSelect }: { client: Client; now: number; selected: boolean; onSelect: () => void }) {
  const recent = useLastWorkout(client.uid, toISODate(new Date(now)));
  const access = accessSummary(client, now);
  const lastWeek = recent?.lastWeek ?? 0;
  const last = recent?.last ? { date: recent.last } : null;

  return (
    <button className={`cl-row${selected ? ' is-selected' : ''}`} onClick={onSelect}>
      <div className="cl-row__main">
        <span className="cl-row__name">{clientName(client)}</span>
        {client.displayName && <span className="cl-row__email">{client.email}</span>}
        <span className="cl-row__meta">
          {recent === null ? '…' : last ? `Last workout ${formatDisplayDate(last.date)}` : 'No workouts yet'}
          {lastWeek > 0 ? ` · ${lastWeek} in the last 7 days` : ''}
        </span>
      </div>
      <span className={`cl-badge cl-badge--${access.tone}`}>{access.short}</span>
    </button>
  );
}
