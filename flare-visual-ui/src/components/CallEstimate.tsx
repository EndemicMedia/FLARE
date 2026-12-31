/** The most calls a run can make, shown beside Run. */
import type { RunEstimate } from '../utils/estimate';
import { formatCalls } from '../utils/runReport';

export function CallEstimate({ estimate, maxCalls }: { estimate: RunEstimate | null; maxCalls: number }) {
  // Holds its place, so that the toolbar does not move when the estimate comes and goes.
  if (!estimate) return <span className="call-estimate" />;
  const { calls, largest, commands, images } = estimate;
  const over = largest > maxCalls;
  const parts = [
    calls > 0 ? `≤ ${formatCalls(calls)}` : null,
    images > 0 ? `${images} image ${images === 1 ? 'job' : 'jobs'}` : null,
  ].filter(Boolean);

  return (
    <span
      className={`call-estimate ${over ? 'over' : ''}`}
      aria-label="Estimated calls"
      title={
        over
          ? `A command can make at most ${maxCalls} model calls. Remove models or raise the limit in Settings.`
          : `The most model calls this run can make${commands > 1 ? `, across ${commands} commands` : ''}. Limit: ${maxCalls} per command.`
      }
    >
      {over ? `${formatCalls(largest)}, limit ${maxCalls}` : parts.join(' + ')}
    </span>
  );
}
