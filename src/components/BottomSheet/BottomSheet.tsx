import { useEffect, useRef } from 'react';
import { useFitVisualViewport } from '../../hooks/useFitVisualViewport';
import './BottomSheet.css';

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  /** Extra class on the sheet, e.g. for a taller, scrolling sheet. */
  className?: string;
  children: React.ReactNode;
}

export function BottomSheet({ open, onClose, title, className, children }: BottomSheetProps) {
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

  return (
    <div className="bottom-sheet-backdrop" ref={backdropRef} onClick={onClose}>
      <div className={`bottom-sheet${className ? ` ${className}` : ''}`} role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}>
        <div className="bottom-sheet__header">
          {title && <span className="bottom-sheet__title">{title}</span>}
          <button className="sheet-close-btn" style={{ position: 'static' }} onClick={onClose} aria-label="Close">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
