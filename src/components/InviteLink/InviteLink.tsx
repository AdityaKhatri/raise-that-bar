import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import './InviteLink.css';

interface Props {
  url: string;
  /** When the link stops working, epoch ms. */
  expiresAt: number;
  onDone?: () => void;
  /** Where it was emailed, when it was (docs/spec/invite-email.md §1). */
  emailedTo?: string;
  /** Why the email didn't go out, when one was asked for. */
  emailError?: string;
}

/**
 * A freshly created invite link: QR code, copy and share. The token is not
 * stored anywhere, so this is the only time the link can be shown.
 */
export function InviteLink({ url, expiresAt, onDone, emailedTo, emailError }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [copied, setCopied] = useState(false);
  const [qrError, setQrError] = useState(false);
  const canShare = typeof navigator.share === 'function';

  useEffect(() => {
    if (!canvasRef.current) return;
    QRCode.toCanvas(canvasRef.current, url, { width: 220, margin: 2, color: { dark: '#000000', light: '#ffffff' } })
      .catch(() => setQrError(true));
  }, [url]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="invite-link">
      {emailedTo && <p className="invite-link__mail" role="status">Emailed to {emailedTo}.</p>}
      {emailError && <p className="invite-link__mail invite-link__mail--error" role="alert">Couldn't email it: {emailError} Share the link instead.</p>}
      {!qrError && <canvas ref={canvasRef} className="invite-link__qr" aria-label="Invite QR code" />}
      <input className="invite-link__url" value={url} readOnly onFocus={e => e.currentTarget.select()} aria-label="Invite link" />
      <div className="invite-link__actions">
        <button type="button" className="btn primary btn-sm" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
        {canShare && (
          <button type="button" className="btn outline btn-sm" onClick={() => navigator.share({ title: 'Raise That Bar invite', url }).catch(() => {})}>
            Share
          </button>
        )}
        {onDone && <button type="button" className="btn ghost btn-sm" onClick={onDone}>Done</button>}
      </div>
      <p className="invite-link__note">
        Works once, until {new Date(expiresAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}.
        Send it now: for safety it can't be shown again.
      </p>
    </div>
  );
}
