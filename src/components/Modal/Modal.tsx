import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useFitVisualViewport } from '../../hooks/useFitVisualViewport';
import './Modal.css';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'full';
}

/**
 * The app's popup: a sheet from the bottom on phones, a centred dialog on wide
 * screens. Drawn into document.body so no ancestor can clip it or keep it under
 * the bottom nav (iOS Safari gives a scrolling list, such as Today's, its own
 * stacking context).
 */
export function Modal({ open, onClose, title, headerRight, children, size = 'md' }: ModalProps) {
  const backdropRef = useRef<HTMLDivElement>(null);
  useFitVisualViewport(backdropRef, open);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="modal-backdrop"
      ref={backdropRef}
      onClick={e => { if (e.target === backdropRef.current) onClose(); }}
    >
      <div className={`modal-sheet modal-sheet--${size}`}>
        {title && (
          <div className="modal-header">
            <h3 className="modal-title">{title}</h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {headerRight}
              <button className="btn btn-ghost btn-icon modal-close" onClick={onClose} aria-label="Close">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
          </div>
        )}
        <div className="modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
