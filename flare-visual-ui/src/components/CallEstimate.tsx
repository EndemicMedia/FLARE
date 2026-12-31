/** The calls a run plans, and the most it can make, shown beside Run. */
import { callCeiling, type RunEstimate } from '../utils/estimate';
import { formatCalls } from '../utils/runReport';

export function CallEstimate({ estimate, maxCalls }: { estimate: RunEstimate | null; maxCalls: number }) {
  // Holds its place, so that the toolbar does not move when the estimate comes and goes.
  if (!estimate) return <span className="call-estimate" />;
  const { calls, largest, commands, images } = estimate;
  const over = largest > maxCalls;
  const most = callCeiling(estimate, maxCalls);
  const parts = [
    calls > 0 ? (most > calls ? `${formatCalls(calls)}, max ${most}` : `≤ ${formatCalls(calls)}`) : null,
    images > 0 ? `${images} image ${images === 1 ? 'job' : 'jobs'}` : null,
  ].filter(Boolean);

  return (
    <span
      className={`call-estimate ${over ? 'over' : ''}`}
      aria-label="Estimated calls"
      title={
        over
          ? `A command can make at most ${maxCalls} model calls. Remove models or raise the limit in Settings.`
          : `One call per model and operation${commands > 1 ? `, across ${commands} commands` : ''}. An unusable answer is asked for again, up to ${most} calls in all.`
      }
    >
      {over ? `${formatCalls(largest)}, limit ${maxCalls}` : parts.join(' + ')}
    </span>
  );
}
