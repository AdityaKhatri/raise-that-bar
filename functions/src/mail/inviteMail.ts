import '../setup.js';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { inlineImageFromDataUrl, inviteEmail, inviteReplyTo } from '../shared/inviteEmail.js';
import type { Org } from '../types.js';
import { APP_URL, MAIL_REPLY_TO, sendMail } from './send.js';

// Emailing a new invite (docs/spec/invite-email.md §4). Called after the
// invite is committed, never inside its transaction (which can retry). The
// token exists only here and in the inviter's response: it is never stored.

/** Invite emails a day per inviter (UTC day); admins have no limit. */
export const DAILY_INVITE_EMAILS = 30;

export interface CreatedInvite {
  inviteId: string;
  token: string;
  linkExpiresAt: number;
}

export interface InviteFacts {
  role: 'trainee' | 'trainer' | 'personal';
  inviterName: string;
  orgId: string | null;
  modules: { workout: boolean; nutrition: boolean } | null;
  accessExpiresAt: number | null;
  sender: { uid: string; admin: boolean };
}

export type WithEmail = CreatedInvite & { emailed?: boolean; emailError?: string };

const quotaRef = (uid: string) => getFirestore().collection('mailQuota').doc(uid);

/** Takes one from today's allowance; false when it is used up. */
async function reserve(uid: string, today: string): Promise<boolean> {
  return getFirestore().runTransaction(async tx => {
    const snap = await tx.get(quotaRef(uid));
    const count = snap.get('date') === today ? Number(snap.get('count')) || 0 : 0;
    if (count >= DAILY_INVITE_EMAILS) return false;
    tx.set(quotaRef(uid), { date: today, count: count + 1 });
    return true;
  });
}

/**
 * The created invite, emailed to `to` when the inviter asked for it. A failed
 * email never fails the invite: the inviter still has the link to share.
 */
export async function withEmail(sendEmail: unknown, to: string | undefined, created: CreatedInvite, f: InviteFacts): Promise<WithEmail> {
  if (sendEmail !== true) return created;
  if (!to) return { ...created, emailed: false, emailError: 'Enter their email address to send it.' };

  const today = new Date().toISOString().slice(0, 10);
  if (!f.sender.admin && !(await reserve(f.sender.uid, today))) {
    return { ...created, emailed: false, emailError: "You've sent the most invite emails for today. Share the link instead." };
  }

  const org = f.orgId ? ((await getFirestore().collection('orgs').doc(f.orgId).get()).data() as Org | undefined) : undefined;
  const logo = inlineImageFromDataUrl(org?.logo, 'team-logo');
  const appUrl = APP_URL.value().replace(/\/$/, '');
  const link = `${appUrl}/#invite=${created.inviteId}.${created.token}`;
  const mail = inviteEmail({
    role: f.role,
    inviterName: f.inviterName,
    teamName: org?.name ?? null,
    modules: f.modules,
    accessExpiresAt: f.accessExpiresAt,
    linkExpiresAt: created.linkExpiresAt,
    to,
    link,
    appUrl,
    teamLogoSrc: logo ? `cid:${logo.contentId}` : null,
  });
  const result = await sendMail({ ...mail, to, replyTo: inviteReplyTo(org?.contactEmail, MAIL_REPLY_TO.value()), tag: 'invite', ...(logo ? { inline: [logo] } : {}) });
  if (result.ok) return { ...created, emailed: true };
  // Not sent: give the allowance back.
  if (!f.sender.admin) await quotaRef(f.sender.uid).update({ count: FieldValue.increment(-1) }).catch(() => {});
  return { ...created, emailed: false, emailError: result.error };
}
