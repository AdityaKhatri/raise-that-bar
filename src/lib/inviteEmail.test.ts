import { describe, expect, it } from 'vitest';
import { emailDate, escapeHtml, initials, inlineImageFromDataUrl, inviteEmail, inviteReplyTo } from '../../functions/src/shared/inviteEmail';
import type { InviteEmailInput } from '../../functions/src/shared/inviteEmail';

const LINK = 'https://app.raisethatbar.com/#invite=abcdefghij1234.tok_tok_tok_tok_tok_tok';
const base: InviteEmailInput = {
  role: 'trainee',
  inviterName: 'Subina',
  teamName: "Subina's team",
  modules: { workout: true, nutrition: true },
  accessExpiresAt: Date.UTC(2027, 2, 31, 18, 15),
  linkExpiresAt: Date.UTC(2026, 11, 29, 10, 0),
  to: 'asha@example.com',
  link: LINK,
  appUrl: 'https://app.raisethatbar.com/',
};

describe('inviteEmail', () => {
  it('writes the client invite', () => {
    const m = inviteEmail(base);
    expect(m.subject).toBe("Subina invited you to Subina's team on Raise That Bar");
    expect(m.text).toContain('Subina invited you to join Subina\'s team as a client.');
    expect(m.text).toContain('Includes: workouts and nutrition');
    expect(m.text).toContain('Access until: 31 Mar 2027');
    expect(m.text).toContain(`Accept the invite: ${LINK}`);
    expect(m.text).toContain('Using asha@example.com makes it easiest');
    expect(m.text).toContain('This link works once, until 29 Dec.');
    expect(m.html).toContain(`href="${LINK}"`);
    expect(m.text.split('\n')[0]).toBe("Join Subina's team");
  });

  it('shows the logo from the app, with alt text when images are blocked', () => {
    const m = inviteEmail(base);
    expect(m.html).toContain('src="https://app.raisethatbar.com/email/wordmark.png"');
    expect(m.html).toContain('alt="Raise That Bar"');
  });

  it('writes the coach and personal invites', () => {
    const coach = inviteEmail({ ...base, role: 'trainer', modules: null, accessExpiresAt: null });
    expect(coach.subject).toBe("Subina invited you to coach with Subina's team on Raise That Bar");
    expect(coach.text).not.toContain('Includes');
    const personal = inviteEmail({ ...base, role: 'personal', inviterName: 'Raise That Bar', teamName: null, modules: { workout: false, nutrition: true } });
    expect(personal.subject).toBe("You're invited to Raise That Bar");
    expect(personal.text).toContain('Includes: nutrition');
  });

  it('escapes names in the HTML', () => {
    const m = inviteEmail({ ...base, inviterName: '<script>alert(1)</script>', teamName: 'A & B "team"' });
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;script&gt;');
    expect(m.html).toContain('A &amp; B &quot;team&quot;');
  });

  it("shows the team's logo and name, or its initials without a logo", () => {
    const withLogo = inviteEmail({ ...base, teamLogoSrc: 'cid:team-logo' });
    expect(withLogo.html).toContain('src="cid:team-logo"');
    expect(withLogo.html).toContain('Invited by Subina');
    const without = inviteEmail(base);
    expect(without.html).not.toContain('cid:');
    expect(without.html).toContain('>ST</div>');
    const personal = inviteEmail({ ...base, role: 'personal', teamName: null, teamLogoSrc: null });
    expect(personal.html).not.toContain('Invited by');
  });

  it('never mentions where the inviter can be reached', () => {
    expect(inviteEmail(base).text).not.toMatch(/subina@/i);
  });
});

describe('helpers', () => {
  it('turns a logo data URL into an inline image', () => {
    expect(inlineImageFromDataUrl('data:image/webp;base64,AAAA', 'team-logo')).toEqual({
      filename: 'team-logo.webp', contentType: 'image/webp', content: 'AAAA', contentId: 'team-logo',
    });
    expect(inlineImageFromDataUrl('data:image/jpeg;base64,QUJD', 'x')?.filename).toBe('x.jpg');
    expect(inlineImageFromDataUrl('data:image/svg+xml;base64,AAAA', 'x')).toBeNull();
    expect(inlineImageFromDataUrl(null, 'x')).toBeNull();
  });
  it('makes initials', () => {
    expect(initials("Subina's team")).toBe('ST');
    expect(initials('  ')).toBe('·');
  });
  it('escapes HTML', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  });
  it('formats dates in UTC', () => {
    expect(emailDate(Date.UTC(2026, 11, 29, 23, 59))).toBe('29 Dec');
    expect(emailDate(Date.UTC(2027, 0, 1), true)).toBe('1 Jan 2027');
  });
  it('replies to the team contact when it is an address', () => {
    expect(inviteReplyTo('coach@team.com', 'hello@raisethatbar.com')).toBe('coach@team.com');
    expect(inviteReplyTo('', 'hello@raisethatbar.com')).toBe('hello@raisethatbar.com');
    expect(inviteReplyTo('call us', 'hello@raisethatbar.com')).toBe('hello@raisethatbar.com');
    expect(inviteReplyTo(undefined, 'hello@raisethatbar.com')).toBe('hello@raisethatbar.com');
  });
});
