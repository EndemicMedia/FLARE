import { useEffect, useRef, useState } from 'react';
import { FiX } from 'react-icons/fi';
import { setApiKey, clearApiKey, getApiKey } from '../engine';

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

  useEffect(() => inputRef.current?.focus(), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        className="bg-white dark:bg-gray-900 rounded-lg shadow-xl w-full max-w-md mx-4 p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 id="settings-title" className="text-lg font-bold text-gray-900 dark:text-gray-100">
            Settings
          </h2>
          <button
            onClick={onClose}
            className="text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 transition-colors"
            title="Close settings"
            aria-label="Close settings"
          >
            <FiX size={20} />
          </button>
        </div>

        <label htmlFor="relay-api-key" className="block text-sm font-medium text-gray-700 dark:text-gray-200 mb-1">
          Relay API key (optional)
        </label>
        <input
          ref={inputRef}
          id="relay-api-key"
          type="password"
          value={keyInput}
          onChange={(e) => setKeyInput(e.target.value)}
          placeholder="rk_..."
          className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 rounded text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
        />

        {rejected && (
          <p role="alert" className="text-xs text-red-700 dark:text-red-300 mt-2">
            A relay key starts with rk_. Nothing was saved.
          </p>
        )}
        <p className="text-xs text-gray-600 dark:text-gray-400 mt-2">
          {hasKey ? 'Using your key' : 'No key: requests are sent keyless'}
        </p>

        <div className="flex gap-2 mt-4">
          <button
            onClick={handleSave}
            disabled={!keyInput.trim()}
            className={`px-4 py-2 rounded text-sm font-medium transition-colors ${
              keyInput.trim() ? 'bg-blue-600 text-white hover:bg-blue-700' : 'bg-gray-200 text-gray-500 cursor-not-allowed'
            }`}
          >
            Save
          </button>
          <button
            onClick={handleClear}
            className="px-4 py-2 bg-gray-100 text-gray-700 rounded hover:bg-gray-200 transition-colors text-sm font-medium"
          >
            Clear
          </button>
          <div className="flex-1"></div>
          <button
            onClick={onClose}
            className="px-4 py-2 bg-white text-gray-700 border border-gray-300 rounded hover:bg-gray-50 transition-colors text-sm font-medium"
          >
            Done
          </button>
        </div>

        <p className="text-xs text-gray-600 dark:text-gray-400 mt-4">
          Without a key this works only where the relay has registered the site. Your key is stored only in
          your browser (localStorage) and sent only to the relay.
        </p>
      </div>
    </div>
  );
}
