/** How runs treat slow models and earlier answers. Set in Settings, kept in this browser. */
import { create } from 'zustand';
import { createMemoryCache, type AnswerCache, type RunOptions } from '@flare/core';

const STORAGE_KEY = 'flare_run_settings';

export interface RunSettings {
  waitForAll: boolean;
  /** Answers after which the rest are not waited for long; 0 means most. */
  quorum: number;
  /** Seconds the rest get after that; 0 means automatic. */
  graceSeconds: number;
  /** Reuse a model's answer to the same question and settings. */
  reuse: boolean;
}

const defaults: RunSettings = { waitForAll: false, quorum: 0, graceSeconds: 0, reuse: false };

const whole = (value: unknown, max: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(0, Math.round(value))) : 0;

const clean = (saved: Partial<RunSettings>): RunSettings => ({
  waitForAll: saved.waitForAll === true,
  quorum: whole(saved.quorum, 100),
  graceSeconds: whole(saved.graceSeconds, 600),
  reuse: saved.reuse === true,
});

function read(): RunSettings {
  try {
    return clean(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<RunSettings>);
  } catch {
    return defaults;
  }
}

interface RunSettingsState extends RunSettings {
  update: (changes: Partial<RunSettings>) => void;
}

export const useRunSettings = create<RunSettingsState>()((set, get) => ({
  ...read(),
  update: (changes) => {
    const next = clean({ ...get(), ...changes });
    set(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Kept for this visit only.
    }
  },
}));

/** Answers of this visit; never written to storage. */
let answers: AnswerCache = createMemoryCache();
export const forgetAnswers = () => {
  answers = createMemoryCache();
};

/** The settings as the engine takes them. */
export function runSettingOptions(): Pick<RunOptions, 'stragglers' | 'cache'> {
  const { waitForAll, quorum, graceSeconds, reuse } = useRunSettings.getState();
  return {
    ...(waitForAll
      ? { stragglers: false as const }
      : quorum || graceSeconds
        ? { stragglers: { ...(quorum ? { quorum } : {}), ...(graceSeconds ? { graceMs: graceSeconds * 1000 } : {}) } }
        : {}),
    ...(reuse ? { cache: answers } : {}),
  };
}
