import { CONTACT_EMAIL, contactMailto } from '../lib/contact';

/** "To keep using Raise That Bar, email <address>." (or "To renew, …"). */
export function ContactLine({ purpose }: { purpose: 'keep' | 'renew' }) {
  const lead = purpose === 'keep' ? 'To keep using Raise That Bar' : 'To renew';
  if (!CONTACT_EMAIL) return <>{lead}, contact us.</>;
  return (
    <>
      {lead}, email <a className="contact-link" href={contactMailto(CONTACT_EMAIL)}>{CONTACT_EMAIL}</a>.
    </>
  );
}
