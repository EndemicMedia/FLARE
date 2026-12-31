import { useEffect, useRef, useState } from 'react';
import { FiX } from 'react-icons/fi';
import { setApiKey, clearApiKey, getApiKey } from '../engine';
import { LIMIT_RANGES, useRunLimits, type RunLimits } from '../store/runLimitsStore';
import { useDialog } from '../hooks/useDialog';
import { forgetAnswers, useRunSettings } from '../store/runSettingsStore';

const LIMIT_FIELDS: { name: keyof RunLimits; label: string; help: string }[] = [
  {
    name: 'maxCalls',
    label: 'Most model calls per command',
    help: 'A command that could need more is refused before anything is sent.',
  },
  { name: 'concurrency', label: 'Calls at the same time', help: 'Shared by all commands of a run.' },
];

/** A number field that can be emptied and typed again; out of range is corrected on leaving it. */
function LimitInput({ name }: { name: keyof RunLimits }) {
  const value = useRunLimits((state) => state[name]);
  const setLimit = useRunLimits((state) => state.setLimit);
  /** What is being typed; null shows the limit in force. */
  const [draft, setDraft] = useState<string | null>(null);
  const [min, max] = LIMIT_RANGES[name];
  return (
    <input
      type="number"
      min={min}
      max={max}
      value={draft ?? value}
      onChange={(e) => {
        setDraft(e.target.value);
        if (e.target.value) setLimit(name, Number(e.target.value));
      }}
      onBlur={() => setDraft(null)}
    />
  );
}

function RunLimitFields() {
  const reset = useRunLimits((state) => state.reset);
  return (
    <details className="run-limits">
      <summary>Run limits</summary>
      {LIMIT_FIELDS.map(({ name, label, help }) => (
        <label key={name} className="field">
          {label}
          <LimitInput name={name} />
          <span className="field-help">{help}</span>
        </label>
      ))}
      <button type="button" onClick={reset} className="link-button mt-3">
        Restore the defaults
      </button>
    </details>
  );
}

function RunBehaviourFields() {
  const { waitForAll, quorum, graceSeconds, reuse, update } = useRunSettings();
  const number = (name: 'quorum' | 'graceSeconds', value: number, placeholder: string) => (
    <input
      type="number"
      min={0}
      placeholder={placeholder}
      value={value || ''}
      onChange={(e) => update({ [name]: Number(e.target.value) })}
    />
  );
  return (
    <details className="run-limits">
      <summary>Slow models and reuse</summary>
      <label className="checkbox-label">
        <input type="checkbox" checked={waitForAll} onChange={(e) => update({ waitForAll: e.target.checked })} />
        <span>Wait for every model</span>
      </label>
      <p className="field-help">
        Otherwise a vote, summary or expansion goes on shortly after most models have answered.
      </p>
      {!waitForAll && (
        <>
          <label className="field">
            Answers needed before going on
            {number('quorum', quorum, 'Most of them')}
          </label>
          <label className="field">
            Seconds the others then get
            {number('graceSeconds', graceSeconds, 'Automatic')}
          </label>
        </>
      )}
      <label className="checkbox-label">
        <input
          type="checkbox"
          checked={reuse}
          onChange={(e) => {
            if (!e.target.checked) forgetAnswers();
            update({ reuse: e.target.checked });
          }}
        />
        <span>Reuse answers when a question is run again</span>
      </label>
      <p className="field-help">
        Change the operation without paying for the same answers again. Kept until you reload the page.
      </p>
    </details>
  );
}

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function SettingsModal({ isOpen, onClose }: SettingsModalProps) {
  // Mounted only while open, so the fields start fresh each time.
  return isOpen ? <SettingsDialog onClose={onClose} /> : null;
}

function SettingsDialog({ onClose }: { onClose: () => void }) {
  const [keyInput, setKeyInput] = useState('');
  const [hasKey, setHasKey] = useState(() => getApiKey() !== '');
  const [rejected, setRejected] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialog = useDialog<HTMLDivElement>(onClose);

  useEffect(() => inputRef.current?.focus(), []);

  const handleSave = () => {
    if (!keyInput.trim()) return;
    const saved = setApiKey(keyInput);
    setRejected(!saved);
    if (saved) {
      setHasKey(true);
      setKeyInput('');
    }
  };

  const handleClear = () => {
    clearApiKey();
    setKeyInput('');
    setHasKey(false);
    setRejected(false);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        className="dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dialog-head">
          <h2 id="settings-title">Settings</h2>
          <button onClick={onClose} className="tb-btn icon" title="Close settings" aria-label="Close settings">
            <FiX />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSave();
          }}
        >
          <label htmlFor="relay-api-key" className="field">
            Relay API key (optional)
          </label>
          <div className="field">
            <input
              ref={inputRef}
              id="relay-api-key"
              type="password"
              autoComplete="off"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              placeholder="rk_..."
            />
          </div>

          {rejected && (
            <p role="alert" className="field-error">
              A relay key starts with rk_. Nothing was saved.
            </p>
          )}
          <p className="field-help mt-2">{hasKey ? 'Using your key' : 'No key: requests are sent keyless'}</p>

          <div className="dialog-actions">
            <button type="submit" disabled={!keyInput.trim()} className="tb-btn primary">
              Save
            </button>
            <button type="button" onClick={handleClear} className="tb-btn outlined">
              Clear
            </button>
            <span className="spacer" />
            <button type="button" onClick={onClose} className="tb-btn outlined">
              Done
            </button>
          </div>
        </form>

        <p className="field-help">
          Without a key this works only where the relay has registered the site. Your key is stored only in
          your browser (localStorage) and sent only to the relay.
        </p>

        <RunLimitFields />
        <RunBehaviourFields />
      </div>
    </div>
  );
}
