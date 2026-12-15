import { lazy, Suspense, useState } from 'react';
import type { ReactNode } from 'react';
import type { HelpTopicId } from './ids';
import './HelpButton.css';

const HelpSheet = lazy(() => import('./HelpSheet'));

function useHelpSheet(topic: HelpTopicId) {
  const [open, setOpen] = useState(false);
  const sheet = open && (
    <Suspense fallback={null}>
      <HelpSheet topic={topic} onClose={() => setOpen(false)} />
    </Suspense>
  );
  return { show: () => setOpen(true), sheet };
}

/** An ⓘ button that opens a help topic. */
export function HelpButton({ topic, label }: { topic: HelpTopicId; label: string }) {
  const { show, sheet } = useHelpSheet(topic);
  return (
    <>
      <button type="button" className="help-btn" onClick={show} aria-label={label} title={label}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <circle cx="12" cy="12" r="10" /><line x1="12" y1="11" x2="12" y2="17" /><circle cx="12" cy="7.5" r="0.6" fill="currentColor" />
        </svg>
      </button>
      {sheet}
    </>
  );
}

/** Inline text that opens a help topic. */
export function HelpLink({ topic, children }: { topic: HelpTopicId; children: ReactNode }) {
  const { show, sheet } = useHelpSheet(topic);
  return (
    <>
      <button type="button" className="help-link" onClick={show}>{children}</button>
      {sheet}
    </>
  );
}
