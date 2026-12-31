/** A result on the whole screen. */
import { createPortal } from 'react-dom';
import { FiCopy, FiX } from 'react-icons/fi';
import { useDialog } from '../hooks/useDialog';
import { Markdown } from './Markdown';

export function ReadingView({ content, plain, onClose }: { content: string; plain: boolean; onClose: () => void }) {
  const dialog = useDialog<HTMLDivElement>(onClose);
  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label="Result"
        className="dialog reading-view"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dialog-head">
          <h2>Result</h2>
          <div className="tb-group">
            <button
              type="button"
              className="tb-btn outlined"
              onClick={() => navigator.clipboard?.writeText(content).catch(() => {})}
            >
              <FiCopy /> Copy
            </button>
            <button type="button" className="tb-btn icon" autoFocus onClick={onClose} aria-label="Close reading view">
              <FiX />
            </button>
          </div>
        </div>
        <div className="reading-body" tabIndex={0}>
          {plain ? <div className="output-text">{content}</div> : <Markdown className="output-markdown" source={content} />}
        </div>
      </div>
    </div>,
    document.body
  );
}
