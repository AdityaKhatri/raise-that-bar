import { useEffect, useState } from 'react';
import { pushConfigured, pushSupport } from '../../lib/push';
import { REMINDER_SLOTS } from '../../../functions/src/shared/push';
import type { PushSettings } from '../../access/push';
import { getProfile, setProfile } from '../../db/profile';
import type { Diet } from '../../types';

// Profile → Notifications (docs/spec/notifications.md §3). Account mode only;
// the Firebase side is loaded on demand so legacy installs never download it.

const loadPush = () => import('../../access/push');

type Key = keyof PushSettings;

const DIETS: { value: Diet; label: string }[] = [
  { value: 'veg', label: 'Veg' },
  { value: 'egg', label: 'Veg + eggs' },
  { value: 'nonveg', label: 'Non-veg' },
];

/** "12:00 and 19:30" */
function slotTimes(category: 'water' | 'food'): string {
  const times = REMINDER_SLOTS.filter(s => s.category === category).map(s => s.time);
  return times.length > 1 ? `${times.slice(0, -1).join(', ')} and ${times[times.length - 1]}` : times.join('');
}

export function NotificationsCard({ uid, nutrition, coached }: {
  uid: string;
  /** The nutrition module is on: water and food reminders apply. */
  nutrition: boolean;
  /** A client of a team: coach comments apply. */
  coached: boolean;
}) {
  const [support] = useState(pushSupport);
  const [onHere, setOnHere] = useState<boolean | null>(null);
  const [settings, setSettings] = useState<PushSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  /** For protein ideas (§5); unset reads as vegetarian + eggs. */
  const [diet, setDiet] = useState<Diet | null>(null);
  const blocked = support === 'supported' && Notification.permission === 'denied';

  useEffect(() => {
    if (!pushConfigured() || support !== 'supported') return;
    let live = true;
    loadPush()
      .then(async push => {
        const on = push.pushOnHere();
        const s = await push.readPushSettings(uid);
        if (live) { setOnHere(on); setSettings(s); }
      })
      .catch(() => { if (live) setOnHere(false); });
    return () => { live = false; };
  }, [uid, support]);

  useEffect(() => {
    let live = true;
    getProfile().then(p => { if (live) setDiet(p.diet ?? null); }).catch(() => { /* stays unset */ });
    return () => { live = false; };
  }, []);

  if (!pushConfigured() || (!nutrition && !coached)) return null;

  const chooseDiet = (value: Diet) => run(async () => {
    const prev = diet;
    setDiet(value);
    try {
      const { id: _id, ...rest } = await getProfile();
      void _id;
      await setProfile({ ...rest, diet: value });
    } catch (e) {
      setDiet(prev);
      throw e;
    }
  });

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const turnOn = () => run(async () => {
    const push = await loadPush();
    await push.enablePush();
    setOnHere(true);
    setSettings(await push.readPushSettings(uid));
  });

  const turnOff = () => run(async () => {
    await (await loadPush()).disablePush();
    setOnHere(false);
  });

  const test = () => run(async () => {
    const { sent } = await (await loadPush()).sendTestPush();
    setNote(sent > 0 ? 'Sent. It should show up in a few seconds.' : 'Could not reach your devices. Turn notifications off and on again.');
  });

  const toggle = (key: Key) => {
    if (!settings) return;
    const value = !settings[key];
    const prev = settings;
    setSettings({ ...settings, [key]: value });
    run(async () => {
      try {
        await (await loadPush()).setPushSettings({ [key]: value });
      } catch (e) {
        setSettings(prev);
        throw e;
      }
    });
  };

  let body;
  if (support === 'needs-install') {
    body = (
      <div className="profile-field last profile-field--stack">
        <span className="profile-field-text">Add Raise That Bar to your Home Screen to get notifications.</span>
        <span className="profile-field-hint">In Safari, tap Share, then Add to Home Screen, and open the app from there.</span>
      </div>
    );
  } else if (support === 'unsupported') {
    body = (
      <div className="profile-field last">
        <span className="profile-field-hint">This browser can't show notifications.</span>
      </div>
    );
  } else if (blocked) {
    body = (
      <div className="profile-field last">
        <span className="profile-field-hint">Notifications are blocked for this site. Allow them in your browser's settings.</span>
      </div>
    );
  } else if (onHere === null) {
    body = <div className="profile-field last"><span className="profile-field-hint">Loading…</span></div>;
  } else if (!onHere || !settings) {
    const what = [nutrition && 'water and food reminders', coached && "your coach's comments"].filter(Boolean).join(', and ');
    body = (
      <div className="profile-field last profile-field--stack">
        <span className="profile-field-hint">Get {what} on this device.</span>
        <div className="profile-actions">
          <button className="btn btn-sm" onClick={turnOn} disabled={busy}>{busy ? 'Turning on…' : 'Turn on notifications'}</button>
        </div>
      </div>
    );
  } else {
    const off = !settings.enabled;
    body = (
      <>
        <Switch label="All notifications" checked={settings.enabled} onChange={() => toggle('enabled')} disabled={busy}
          hint={off ? 'Off on all your devices. Your choices below are kept.' : undefined} />
        {nutrition && <Switch label="Water reminders" hint={`At ${slotTimes('water')}, only when you're behind`}
          checked={settings.water} onChange={() => toggle('water')} disabled={busy || off} />}
        {nutrition && <Switch label="Food reminders" hint={`At ${slotTimes('food')}, only when there's something to log`}
          checked={settings.food} onChange={() => toggle('food')} disabled={busy || off} />}
        {nutrition && settings.food && !off && (
          <div className="profile-field profile-field--stack">
            <div className="profile-field-row">
              <span className="profile-field-label">Diet, for protein ideas</span>
              <div className="profile-unit-toggle" role="group" aria-label="Diet">
                {DIETS.map(d => (
                  <button key={d.value} type="button" disabled={busy} aria-pressed={(diet ?? 'egg') === d.value}
                    className={`profile-unit-btn${(diet ?? 'egg') === d.value ? ' active' : ''}`}
                    onClick={() => chooseDiet(d.value)}>{d.label}</button>
                ))}
              </div>
            </div>
            {!diet && <span className="profile-field-hint">Until you choose, ideas are vegetarian and eggs.</span>}
          </div>
        )}
        {coached && <Switch label="Comments from your coach" checked={settings.comments}
          onChange={() => toggle('comments')} disabled={busy || off} />}
        <div className="profile-field last profile-field--actions">
          <button className="btn ghost btn-sm" onClick={test} disabled={busy || off}>Send a test</button>
          <button className="btn ghost btn-sm profile-btn-mute" onClick={turnOff} disabled={busy}>Turn off on this device</button>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="profile-settings-group-label">Notifications</div>
      <div className="profile-card profile-card--mb16">
        {body}
        {(error || note) && (
          <div className="profile-field last">
            <span className={`profile-field-hint${error ? ' profile-field-hint--error' : ''}`} role="status">{error ?? note}</span>
          </div>
        )}
      </div>
    </>
  );
}

function Switch({ label, hint, checked, onChange, disabled }: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
}) {
  return (
    <label className={`profile-field profile-switch${disabled ? ' profile-switch--off' : ''}`}>
      <span className="profile-switch-text">
        <span className="profile-field-text">{label}</span>
        {hint && <span className="profile-field-hint">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" className="profile-switch-input" checked={checked} onChange={onChange} disabled={disabled} />
    </label>
  );
}
