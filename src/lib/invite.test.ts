import { describe, expect, it } from 'vitest';
import { buildInviteUrl, parseInviteFragment } from './invite';

const ID = 'Ab12Cd34Ef56Gh78Ij90';
const TOKEN = 'q8Zx-_' + 'a'.repeat(37);

describe('invite links', () => {
  it('round-trips through the fragment', () => {
    const url = buildInviteUrl(ID, TOKEN, 'https://app.raisethatbar.com/');
    expect(url).toBe(`https://app.raisethatbar.com/#invite=${ID}.${TOKEN}`);
    expect(parseInviteFragment(new URL(url).hash)).toEqual({ inviteId: ID, token: TOKEN });
  });

  it('rejects other fragments and malformed invites', () => {
    expect(parseInviteFragment('#import=abc')).toBeNull();
    expect(parseInviteFragment('#invite=')).toBeNull();
    expect(parseInviteFragment(`#invite=${ID}`)).toBeNull();
    expect(parseInviteFragment(`#invite=bad/id.${TOKEN}`)).toBeNull();
    expect(parseInviteFragment(`#invite=${ID}.short`)).toBeNull();
  });
});
