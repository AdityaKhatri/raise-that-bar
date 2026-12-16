import './OrgLogo.css';

/** An organization's logo (ADR 0005), or its initials on a tinted square. */
export function OrgLogo({ org, size }: { org: { name: string; logo: string | null }; size: number }) {
  if (org.logo) return <img className="org-logo" src={org.logo} alt="" width={size} height={size} />;
  const initials = org.name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '·';
  return (
    <span className="org-logo org-logo--initials" style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }} aria-hidden="true">
      {initials}
    </span>
  );
}
