import { useState } from 'react';
import { Modal } from '../components/Modal/Modal';
import { HelpMarkdown } from './HelpMarkdown';
import type { HelpTopicId } from './ids';
import { HELP_TOPICS } from './topics';
import './Help.css';

/** A help topic in the app's popup; closes on the backdrop, Escape or ×. Lazy-loaded. */
export default function HelpSheet({ topic, onClose }: { topic: HelpTopicId; onClose: () => void }) {
  const [stack, setStack] = useState<HelpTopicId[]>([topic]);
  const current = HELP_TOPICS[stack[stack.length - 1]];
  const open = (id: string) => { if (id in HELP_TOPICS) setStack(s => [...s, id as HelpTopicId]); };

  return (
    <Modal open onClose={onClose} title="Help">
      <div>
        {stack.length > 1 && (
          <button type="button" className="help-md__link help-sheet__back" onClick={() => setStack(s => s.slice(0, -1))}>
            ← Back
          </button>
        )}
        <HelpMarkdown source={current.markdown} assets={current.assets} onTopic={open} />
      </div>
    </Modal>
  );
}
