import type { ReactNode } from 'react';
import { Modal } from './Modal';

/** A yes / no question in the app's popup: what will happen, then Cancel and the action. */
export function ConfirmDialog({ title, children, confirmLabel, cancelLabel = 'Cancel', danger = false, onConfirm, onCancel }: {
  title: string;
  /** What will happen. */
  children: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** The action deletes or discards something: a red button. */
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal open onClose={onCancel} title={title} size="sm">
      <div className="confirm-dialog">
        <div className="confirm-dialog__text">{children}</div>
        <div className="confirm-actions">
          <button className="btn outline btn-full" onClick={onCancel}>{cancelLabel}</button>
          <button className={`btn btn-full ${danger ? 'btn-danger' : 'primary'}`} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </Modal>
  );
}
