// The invite email (docs/spec/invite-email.md §2). Pure TypeScript with no
// imports, so the functions send it and the app's tests check it. Every value
// that comes from a user (names, team names) is escaped.

export interface InviteEmailInput {
  role: 'trainee' | 'trainer' | 'personal';
  inviterName: string;
  /** The team's name for invites into a team. */
  teamName: string | null;
  /** What a client or personal user gets; null for coaches. */
  modules: { workout: boolean; nutrition: boolean } | null;
  /** When their access ends (epoch ms); null when it doesn't apply. */
  accessExpiresAt: number | null;
  /** When the link stops working (epoch ms). */
  linkExpiresAt: number;
  /** The address it goes to. */
  to: string;
  /** `<APP_URL>/#invite=<id>.<token>` */
  link: string;
  /** Where the app is served (`APP_URL`): the logo is `<appUrl>/email/wordmark.png`. */
  appUrl: string;
  /** The team's logo as an image src (`cid:…` for an inline attachment); null without one. */
  teamLogoSrc?: string | null;
}

/** An image sent inside the email, shown with `<img src="cid:<contentId>">`. */
export interface InlineImage {
  filename: string;
  contentType: string;
  /** Base64 bytes. */
  content: string;
  contentId: string;
}

/** A team logo (a PNG, JPEG or WebP data URL) as an inline image; null when it isn't one. */
export function inlineImageFromDataUrl(dataUrl: string | null | undefined, contentId: string): InlineImage | null {
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl ?? '');
  if (!m) return null;
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  return { filename: `${contentId}.${ext}`, contentType: `image/${m[1]}`, content: m[2], contentId };
}

export interface Email {
  subject: string;
  html: string;
  text: string;
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "29 Dec", or "31 Mar 2027" with the year. In UTC: the server doesn't know the reader's time zone. */
export function emailDate(ms: number, withYear = false): string {
  const d = new Date(ms);
  const day = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return withYear ? `${day} ${d.getUTCFullYear()}` : day;
}

/** Replies go to the team's contact for its invites, else to the app's address. */
export function inviteReplyTo(teamContactEmail: string | null | undefined, fallback: string): string {
  const c = teamContactEmail?.trim() ?? '';
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c) ? c : fallback;
}

/** Up to two initials, like the app's OrgLogo. */
export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '·';
}

function modulesText(m: { workout: boolean; nutrition: boolean }): string | null {
  const parts = [m.workout && 'workouts', m.nutrition && 'nutrition'].filter(Boolean) as string[];
  return parts.length ? parts.join(' and ') : null;
}

export function inviteEmail(i: InviteEmailInput): Email {
  const inviter = i.inviterName.trim() || 'Raise That Bar';
  const team = i.teamName?.trim() || 'their team';

  const subject = i.role === 'trainee' ? `${inviter} invited you to ${team} on Raise That Bar`
    : i.role === 'trainer' ? `${inviter} invited you to coach with ${team} on Raise That Bar`
      : "You're invited to Raise That Bar";

  const intro = i.role === 'trainee'
    ? `${inviter} invited you to join ${team} as a client. Your coaches will plan your workouts and follow your progress.`
    : i.role === 'trainer'
      ? `${inviter} invited you to coach with ${team} on Raise That Bar.`
      : "You've been given access to Raise That Bar to plan workouts and track your food and training.";

  const headline = i.role === 'trainee' ? `Join ${team}`
    : i.role === 'trainer' ? `Coach with ${team}`
      : 'Welcome to Raise That Bar';

  const includes = i.modules && i.role !== 'trainer' ? modulesText(i.modules) : null;
  const until = i.accessExpiresAt !== null && i.role !== 'trainer' ? emailDate(i.accessExpiresAt - 1, true) : null;
  const details: [string, string][] = [];
  if (includes) details.push(['Includes', includes]);
  if (until) details.push(['Access until', until]);

  const signIn = `Sign in with Google. Using ${i.to} makes it easiest: the invite also waits in the app for that account.`;
  const once = `This link works once, until ${emailDate(i.linkExpiresAt)}.`;
  const footer = `You got this because ${inviter} entered your email address in Raise That Bar. Not expecting it? Ignore this email and nothing happens.`;

  const text = [
    headline,
    '',
    intro,
    ...(details.length ? ['', ...details.map(([k, v]) => `${k}: ${v}`)] : []),
    '',
    `Accept the invite: ${i.link}`,
    '',
    signIn,
    once,
    '',
    '—',
    footer,
  ].join('\n');

  const e = escapeHtml;
  const app = i.appUrl.replace(/\/$/, '');
  const appHost = app.replace(/^https?:\/\//, '');
  // Brand colours (public/icons/rtb-*.svg): ink, cream, red. Email clients
  // ignore stylesheets and CSS variables, so everything is inline.
  const INK = '#0C0B0A', CREAM = '#EDE6D6', RED = '#FF2D55', TEXT = '#1d1b19', DIM = '#6f6a63';
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const p = (s: string, style = '') => `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:${TEXT};${style}">${s}</p>`;
  // Invites into a team show the team: its logo (else its initial) and name.
  const teamName = i.teamName?.trim() ?? '';
  const badgeImg = i.teamLogoSrc
    ? `<img src="${e(i.teamLogoSrc)}" width="52" height="52" alt="" style="display:block;width:52px;height:52px;border-radius:12px;border:1px solid #e6e1d8;">`
    : `<div style="width:52px;height:52px;border-radius:12px;background:${INK};color:${CREAM};font-size:20px;font-weight:700;line-height:52px;text-align:center;">${e(initials(teamName))}</div>`;
  const badge = teamName && i.role !== 'personal'
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 22px;"><tr>
<td style="vertical-align:middle;padding-right:14px;">${badgeImg}</td>
<td style="vertical-align:middle;"><div style="font-size:16px;font-weight:700;color:${TEXT};line-height:1.3;">${e(teamName)}</div><div style="font-size:13px;color:${DIM};line-height:1.4;">Invited by ${e(inviter)}</div></td>
</tr></table>`
    : '';
  const detailRows = details.map(([k, v]) =>
    `<tr><td style="padding:4px 16px 4px 0;font-size:13px;color:${DIM};white-space:nowrap;">${e(k)}</td>`
    + `<td style="padding:4px 0;font-size:14px;font-weight:600;color:${TEXT};">${e(v)}</td></tr>`).join('');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${e(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f3f0ea;font-family:${font};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${e(intro)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f0ea;padding:32px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e6e1d8;">
<tr><td style="background:${INK};padding:26px 32px 22px;">
<a href="${e(app)}" style="text-decoration:none;"><img src="${e(app)}/email/wordmark.png" width="154" height="70" alt="Raise That Bar" style="display:block;border:0;outline:none;color:${CREAM};font-size:20px;font-weight:700;font-family:${font};"></a>
</td></tr>
<tr><td style="height:4px;line-height:4px;font-size:0;background:${RED};">&nbsp;</td></tr>
<tr><td style="padding:32px 32px 8px;">
${badge}
<h1 style="margin:0 0 12px;font-size:24px;line-height:1.25;font-weight:700;color:${TEXT};">${e(headline)}</h1>
${p(e(intro))}
${details.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 24px;background:#f7f4ee;border-radius:10px;"><tr><td style="padding:12px 18px;"><table role="presentation" cellpadding="0" cellspacing="0">${detailRows}</table></td></tr></table>` : ''}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px;"><tr><td style="border-radius:10px;background:${RED};">
<a href="${e(i.link)}" style="display:inline-block;padding:14px 30px;font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px;">Accept invite</a>
</td></tr></table>
${p(e(signIn), `font-size:14px;color:${DIM};`)}
${p(e(once), `font-size:14px;color:${DIM};`)}
</td></tr>
<tr><td style="padding:0 32px 28px;">
<div style="border-top:1px solid #eee9e0;padding-top:16px;font-size:12px;line-height:1.5;color:${DIM};">
Button not working? Open this link:<br><a href="${e(i.link)}" style="color:${DIM};word-break:break-all;">${e(i.link)}</a>
</div>
</td></tr>
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
<tr><td style="padding:20px 24px 0;font-size:12px;line-height:1.5;color:${DIM};text-align:center;">
${e(footer)}<br><br>
<strong style="color:${TEXT};">Raise That Bar</strong> · <a href="${e(app)}" style="color:${DIM};">${e(appHost)}</a>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  return { subject, html, text };
}
