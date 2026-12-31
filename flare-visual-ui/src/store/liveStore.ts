/** What a run shows while it goes on: text as it arrives. Never saved, not part of undo. */
import { create } from 'zustand';

export interface LiveEntry {
  key: string;
  /** "Answer 1", "Vote", ... */
  label: string;
  model: string;
  text: string;
  startedAt: number;
  /** Set when the call is over. */
  durationMs?: number;
  failed?: boolean;
}

export interface LiveCommand {
  outputIds: string[];
  entries: LiveEntry[];
  /** Set while there are answers to go on with and models still to wait for. */
  finish?: () => void;
}

interface LiveState {
  startedAt: number | null;
  commands: Record<number, LiveCommand>;
}

export const useLive = create<LiveState>()(() => ({ startedAt: null, commands: {} }));

export const resetLive = (startedAt: number | null = null) => useLive.setState({ startedAt, commands: {} });

export function setLiveCommand(index: number, command: LiveCommand): void {
  useLive.setState((state) => ({ commands: { ...state.commands, [index]: command } }));
}

/** Go on with what has arrived, in every command that can. */
export function useAnswersSoFar(): void {
  Object.values(useLive.getState().commands).forEach((command) => command.finish?.());
}
