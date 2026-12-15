import { useState } from 'react';
import { createPortal } from 'react-dom';
import { BottomSheet } from '../components/BottomSheet/BottomSheet';
import { HelpMarkdown } from './HelpMarkdown';
import type { HelpTopicId } from './ids';
import { HELP_TOPICS } from './topics';
import './Help.css';

/** A help topic in a sheet from the bottom; closes on the backdrop, Escape or ×. Lazy-loaded. */
export default function HelpSheet({ topic, onClose }: { topic: HelpTopicId; onClose: () => void }) {
  const [stack, setStack] = useState<HelpTopicId[]>([topic]);
  const current = HELP_TOPICS[stack[stack.length - 1]];
  const open = (id: string) => { if (id in HELP_TOPICS) setStack(s => [...s, id as HelpTopicId]); };

  return createPortal(
    <BottomSheet open onClose={onClose} title="Help" className="help-sheet">
      <div className="help-sheet__body">
        {stack.length > 1 && (
          <button type="button" className="help-md__link help-sheet__back" onClick={() => setStack(s => s.slice(0, -1))}>
            ← Back
          </button>
        )}
        <HelpMarkdown source={current.markdown} assets={current.assets} onTopic={open} />
      </div>
    </BottomSheet>,
    document.body,
  );
}
