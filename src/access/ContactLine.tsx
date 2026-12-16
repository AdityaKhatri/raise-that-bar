import { CONTACT_EMAIL, contactMailto } from '../lib/contact';
import type { OrgDoc } from './types';

type OrgContact = Pick<OrgDoc, 'name' | 'contactName' | 'contactEmail' | 'contactPhone'>;

/**
 * "To keep using Raise That Bar, email <address>." (or "To renew, …"); for
 * 'org', the client's organization's contact person (ADR 0005).
 */
export function ContactLine({ purpose, org }: { purpose: 'keep' | 'renew' | 'org'; org?: OrgContact | null }) {
  if (purpose === 'org') {
    if (!org) return null;
    const who = org.contactName || org.name;
    const email = org.contactEmail;
    const phone = org.contactPhone;
    return (
      <>
        Contact {who}
        {email && <>: <a className="contact-link" href={contactMailto(email, `${org.name}: access`)}>{email}</a></>}
        {phone && <>{email ? ' or ' : ': '}<a className="contact-link" href={`tel:${phone.replace(/[^\d+]/g, '')}`}>{phone}</a></>}
        .
      </>
    );
  }
  const lead = purpose === 'keep' ? 'To keep using Raise That Bar' : 'To renew';
  if (!CONTACT_EMAIL) return <>{lead}, contact us.</>;
  return (
    <>
      {lead}, email <a className="contact-link" href={contactMailto(CONTACT_EMAIL)}>{CONTACT_EMAIL}</a>.
    </>
  );
}
