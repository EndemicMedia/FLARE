/** Answers as they arrive, in the Output node. */
import { useShallow } from 'zustand/react/shallow';
import { useLive } from '../store/liveStore';
import { useNow } from '../hooks/useNow';
import { formatDuration } from '../utils/runReport';

export function LiveAnswers({ outputId }: { outputId: string }) {
  const entries = useLive(
    useShallow((state) =>
      Object.values(state.commands)
        .filter((c) => c.outputIds.includes(outputId))
        .flatMap((c) => c.entries)
    )
  );
  const now = useNow();
  if (entries.length === 0) return <div className="output-placeholder">Waiting for the answers…</div>;

  return (
    <ul className="live-answers">
      {entries.map((entry) => (
        <li key={entry.key}>
          <div className="run-meta">
            <strong>{entry.label}</strong> {entry.model} ·{' '}
            {entry.failed
              ? 'no answer'
              : entry.durationMs === undefined
                ? formatDuration(Math.floor((now - entry.startedAt) / 1000) * 1000).replace('0 ms', '0 s')
                : `done in ${formatDuration(entry.durationMs)}`}
          </div>
          {entry.text && <div className="output-text">{entry.text}</div>}
        </li>
      ))}
    </ul>
  );
}
