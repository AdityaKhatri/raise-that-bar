import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { firebase } from '../lib/firebase';
import { buildInviteUrl } from '../lib/invite';
import { InviteLink } from '../components/InviteLink/InviteLink';
import { addMonthsInput, dateInputFromExpiry, expiryFromDateInput, todayInput } from '../admin/model';
import { inviteState, looksLikeEmail, trainerInvite, trainerRevokeInvite, useOpenTraineeInvites, useSentInvites } from '../access/invites';
import type { CreatedInvite, SentInvite } from '../access/invites';
import type { AccessProfile, Modules } from '../access/types';

interface Props {
  uid: string;
  profile: AccessProfile;
  canWrite: boolean;
}

/** Trainer: invite clients (Phase 4). Shown in the Clients tab's invite dialog. */
export default function TrainerInvites({ uid, profile, canWrite }: Props) {
  const plan: Modules = profile.planModules ?? { workout: false, nutrition: false };
  const ownExpiry = profile.expiresAt ?? 0;
  const [now] = useState(() => Date.now());
  const sent = useSentInvites(uid);
  const { items: invites, loaded, error: listError } = sent;
  const trainees = useTraineeCount(uid);

  const openInvites = useOpenTraineeInvites(uid, now) ?? 0;
  const seatLimit = profile.seatLimit ?? 0;
  const seatsUsed = (trainees ?? 0) + openInvites;
  const seatsFree = Math.max(0, seatLimit - seatsUsed);

  const [modules, setModules] = useState<Modules>(plan);
  const [until, setUntil] = useState(() => defaultUntil(ownExpiry, now));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const [email, setEmail] = useState('');
  const emailHint = email.trim();
  const emailBad = emailHint !== '' && !looksLikeEmail(emailHint);

  async function create() {
    const accessExpiresAt = expiryFromDateInput(until);
    if (accessExpiresAt === null) { setError('Pick an access end date.'); return; }
    setBusy(true);
    setError(null);
    try {
      setCreated(await trainerInvite({
        modules,
        accessExpiresAt: Math.min(accessExpiresAt, ownExpiry),
        ...(emailHint ? { emailHint } : {}),
      }));
      setEmail('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the invite.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="profile-section" style={{ margin: 0 }}>
      <div className="profile-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="profile-field-hint">
          Seats: {trainees === null ? '…' : seatsUsed} of {seatLimit} used
          {openInvites > 0 ? ` (${openInvites} open invite${openInvites === 1 ? '' : 's'})` : ''}
        </div>

        {created ? (
          <InviteLink url={buildInviteUrl(created.inviteId, created.token)} expiresAt={created.linkExpiresAt} onDone={() => setCreated(null)} />
        ) : !canWrite ? (
          <div className="profile-field-hint">Renew your subscription to invite clients.</div>
        ) : seatsFree === 0 ? (
          <div className="profile-field-hint">All seats are in use. Revoke an open invite, or ask the admin for more seats.</div>
        ) : (
          <>
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
              {(['workout', 'nutrition'] as const).filter(m => plan[m]).map(m => (
                <label key={m} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={modules[m]}
                    onChange={e => setModules(prev => ({ ...prev, [m]: e.target.checked }))}
                  />
                  {m === 'workout' ? 'Workouts' : 'Nutrition'}
                </label>
              ))}
            </div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
              <span className="profile-field-hint">Client access until (at most your own: {dateInputFromExpiry(ownExpiry)})</span>
              <input
                type="date"
                value={until}
                min={todayInput(now)}
                max={dateInputFromExpiry(ownExpiry)}
                onChange={e => setUntil(e.target.value)}
                className="profile-input"
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
              <span className="profile-field-hint">
                Client's Google email (optional): they also find the invite in the app after signing in with it
              </span>
              <input
                type="email"
                value={email}
                placeholder="name@example.com"
                autoComplete="off"
                onChange={e => setEmail(e.target.value)}
                className="profile-input"
              />
            </label>
            {emailBad && <div className="profile-field-hint">That doesn't look like an email address.</div>}
            <button
              className="btn primary btn-sm"
              onClick={create}
              disabled={busy || emailBad || (!modules.workout && !modules.nutrition)}
              style={{ alignSelf: 'flex-start' }}
            >
              {busy ? 'Creating…' : 'Create invite link'}
            </button>
          </>
        )}
        {error && <div className="profile-sync-error"><span>{error}</span></div>}
      </div>

      {(invites.length > 0 || listError) && (
        <div className="profile-card" style={{ marginTop: 12 }}>
          {listError && <div className="profile-field"><span className="profile-field-hint">{listError}</span></div>}
          {loaded && invites.map((i, idx) => (
            <InviteRow key={i.id} invite={i} now={now} last={idx === invites.length - 1 && !sent.more} />
          ))}
          {(sent.more || sent.loadingMore) && (
            <div className="profile-field">
              <button className="btn ghost btn-sm" disabled={sent.loadingMore} onClick={sent.loadMore}>
                {sent.loadingMore ? 'Loading…' : 'Show older invites'}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function InviteRow({ invite, now, last }: { invite: SentInvite; now: number; last: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const state = inviteState(invite, now);

  async function revoke() {
    setBusy(true);
    setError(null);
    try {
      await trainerRevokeInvite(invite.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not revoke.');
      setBusy(false);
    }
  }

  return (
    <div className={`profile-field${last ? ' last' : ''}`} style={{ alignItems: 'center' }}>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span style={{ fontFamily: 'var(--body)', fontSize: 12, color: 'var(--fg)' }}>
          {state === 'accepted' ? invite.acceptedEmail ?? 'Accepted' : stateLabel(state)}
        </span>
        <span className="profile-field-hint">
          Sent {new Date(invite.createdAt).toLocaleDateString()} · access until {new Date(invite.accessExpiresAt - 1).toLocaleDateString()}
        </span>
        {error && <span className="profile-field-hint" style={{ color: 'var(--accent)' }}>{error}</span>}
      </div>
      {state === 'open' && (
        <button className="btn ghost btn-sm" onClick={revoke} disabled={busy}>{busy ? 'Revoking…' : 'Revoke'}</button>
      )}
    </div>
  );
}

function stateLabel(state: ReturnType<typeof inviteState>): string {
  switch (state) {
    case 'open': return 'Open invite';
    case 'expired': return 'Expired invite';
    case 'declined': return 'Declined';
    case 'revoked': return 'Revoked';
    default: return 'Accepted';
  }
}

/** One month from now, but never past the trainer's own expiry. */
function defaultUntil(ownExpiry: number, now: number): string {
  const month = addMonthsInput(null, 1, now);
  const own = dateInputFromExpiry(ownExpiry);
  return month < own ? month : own;
}

/** Active trainees of this trainer (rules allow the filtered list). null while loading. */
function useTraineeCount(uid: string): number | null {
  const [count, setCount] = useState<{ uid: string; n: number } | null>(null);
  useEffect(() => onSnapshot(
    query(collection(firebase().db, 'users'), where('role', '==', 'trainee'), where('trainerId', '==', uid)),
    s => setCount({ uid, n: s.size }),
    () => setCount({ uid, n: 0 }),
  ), [uid]);
  return count && count.uid === uid ? count.n : null;
}
