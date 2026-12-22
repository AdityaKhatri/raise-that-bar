import '../setup.js';
import { defineSecret, defineString } from 'firebase-functions/params';
import { logger } from 'firebase-functions';
import type { InlineImage } from '../shared/inviteEmail.js';

// Sending email (ADR 0007): one HTTPS call to Resend, no SDK. Switching
// provider means rewriting this file. Never throws: callers get a short reason
// they can show, and the invite (or whatever sent it) stands either way.

/** Sending access only. "off" until the provider is set up (docs/spec/invite-email.md §5). */
export const RESEND_API_KEY = defineSecret('RESEND_API_KEY');
/** Where links in emails point. Server config: never taken from a caller. Override in functions/.env. */
export const APP_URL = defineString('APP_URL', { default: 'https://app.raisethatbar.com' });
export const MAIL_FROM = defineString('MAIL_FROM', { default: 'Raise That Bar <noreply@raisethatbar.com>' });
export const MAIL_REPLY_TO = defineString('MAIL_REPLY_TO', { default: 'hello@raisethatbar.com' });

export interface OutgoingMail {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo: string;
  /** What kind of email, for the provider's logs: letters, digits, "-" and "_". */
  tag: string;
  /** Images inside the email (a team's logo), referenced as `cid:<contentId>`. */
  inline?: InlineImage[];
}

export type MailResult = { ok: true } | { ok: false; error: string };

const NOT_SET_UP = "Email isn't set up yet.";
const UNAVAILABLE = 'The email service is not responding. Try again later.';

export async function sendMail(m: OutgoingMail): Promise<MailResult> {
  // The emulators send nothing: log what would have gone out.
  if (process.env.FUNCTIONS_EMULATOR === 'true') {
    logger.info('email (emulator, not sent)', { to: m.to, subject: m.subject, replyTo: m.replyTo, tag: m.tag, inline: m.inline?.length ?? 0 });
    return { ok: true };
  }
  let key: string;
  try {
    key = RESEND_API_KEY.value().trim();
  } catch {
    key = '';
  }
  if (!key || key === 'off') return { ok: false, error: NOT_SET_UP };

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: MAIL_FROM.value(),
        to: [m.to],
        subject: m.subject,
        html: m.html,
        text: m.text,
        reply_to: m.replyTo,
        tags: [{ name: 'type', value: m.tag }],
        ...(m.inline?.length ? {
          attachments: m.inline.map(a => ({ filename: a.filename, content: a.content, content_type: a.contentType, content_id: a.contentId })),
        } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return { ok: true };
    // No address in the logs: the status and the provider's reason are enough.
    const reason = (await res.text().catch(() => '')).slice(0, 300);
    logger.warn('email refused', { status: res.status, reason, tag: m.tag });
    if (res.status === 422) return { ok: false, error: 'The email address was refused.' };
    if (res.status === 401 || res.status === 403) return { ok: false, error: NOT_SET_UP };
    return { ok: false, error: UNAVAILABLE };
  } catch (e) {
    logger.warn('email failed', { error: String(e), tag: m.tag });
    return { ok: false, error: UNAVAILABLE };
  }
}
