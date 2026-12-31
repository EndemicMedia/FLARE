/** Limits of a run, set in Settings and kept in this browser. */
import { create } from 'zustand';
import { runDefaults } from '@flare/core';

const STORAGE_KEY = 'flare_run_limits';
export const LIMIT_RANGES = { maxCalls: [1, 100], concurrency: [1, 16] } as const;

export interface RunLimits {
  /** Most model calls one command may make. */
  maxCalls: number;
  /** Most model calls in flight, across all commands of a run. */
  concurrency: number;
}

function clamp(name: keyof RunLimits, value: unknown): number {
  const [min, max] = LIMIT_RANGES[name];
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.round(value)))
    : runDefaults[name];
}

function read(): RunLimits {
  let saved: Partial<RunLimits> = {};
  try {
    saved = (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<RunLimits> | null) ?? {};
  } catch {
    // Unreadable or unavailable storage: the defaults apply.
  }
  return { maxCalls: clamp('maxCalls', saved.maxCalls), concurrency: clamp('concurrency', saved.concurrency) };
}

interface RunLimitsState extends RunLimits {
  setLimit: (name: keyof RunLimits, value: number) => void;
  reset: () => void;
}

export const useRunLimits = create<RunLimitsState>()((set, get) => ({
  ...read(),
  setLimit: (name, value) => {
    set({ [name]: clamp(name, value) });
    const { maxCalls, concurrency } = get();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ maxCalls, concurrency }));
    } catch {
      // Kept for this visit only.
    }
  },
  reset: () => {
    set({ ...runDefaults });
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Nothing to remove.
    }
  },
}));
