/**
 * ExecutionMonitor
 *
 * A small panel over the canvas (bottom left) that shows live node execution
 * status while the workflow is running. Auto-hides when idle.
 */

import { FiX } from 'react-icons/fi';
import type { ModelRun, RunWait } from '../types/run';
import { useFlareWorkflowStore } from '../store/flareWorkflowStore';
import { nodeTypeName } from '../constants/nodeTypes';
import { formatCalls, formatDuration } from '../utils/runReport';
import { useAnswersSoFar as goOn, useLive } from '../store/liveStore';
import { useNow } from '../hooks/useNow';

// Node data keys that are internal/noise — not useful as operation parameters.
const HIDDEN_PARAM_KEYS = new Set([
  'status',
  'error',
  'label',
  'placeholder',
  'subGraph',
  'compiled',
  'content',
  'result',
  'imageUrl',
  'warning',
  'report',
  'details',
  'imageUrls',
  'ranCommand',
]);

/** Format a single param value for compact display. */
function formatParamValue(value: unknown): string {
  if (value == null) return '—';
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'string') return value.length > 60 ? `${value.slice(0, 60)}…` : value;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** Extract displayable operation parameters from a node's data. */
function getNodeParams(data: Record<string, unknown>): Array<[string, string]> {
  return Object.entries(data)
    .filter(([key, value]) => !HIDDEN_PARAM_KEYS.has(key) && value !== undefined && value !== '')
    .map(([key, value]) => [key, formatParamValue(value)] as [string, string]);
}

function Elapsed() {
  const startedAt = useLive((s) => s.startedAt);
  const now = useNow();
  if (startedAt === null) return null;
  return <span className="monitor-elapsed">{Math.max(0, Math.floor((now - startedAt) / 1000))} s</span>;
}

/** Counts down, so that waiting for the relay does not look like a hang. */
function Waiting({ waiting }: { waiting: RunWait[] }) {
  const now = useNow();

  return (
    <ul className="monitor-waiting">
      {waiting.map(({ key, model, next, until, status }) => (
        <li key={key}>
          {next ? (
            `No usable answer from ${model} yet: asking ${next === model ? 'it again' : next}`
          ) : (
            <>
              {status === 429 ? 'Rate limited' : 'No answer'}: retrying {model} in{' '}
              {Math.max(0, Math.ceil((until - now) / 1000))} s
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

export function ExecutionMonitor() {
  const executionState = useFlareWorkflowStore((s) => s.executionState);
  const executionProgress = useFlareWorkflowStore((s) => s.executionProgress);
  const nodes = useFlareWorkflowStore((s) => s.nodes);
  const resetExecution = useFlareWorkflowStore((s) => s.resetExecution);
  const progress = useFlareWorkflowStore((s) => s.runProgress);
  const summary = useFlareWorkflowStore((s) => s.runSummary);
  const canGoOn = useLive((s) => Object.values(s.commands).some((c) => c.finish));

  if (executionState === 'idle' && Object.keys(executionProgress).length === 0) {
    return null;
  }

  const activeEntries = nodes.filter(
    (n) => n.data.status && n.data.status !== 'idle'
  );

  // A panel with nothing to list says nothing: the message about why is elsewhere.
  if (activeEntries.length === 0 && executionState !== 'running') {
    return null;
  }

  const degraded = summary?.status === 'degraded';

  return (
    <div className="execution-monitor" role="status" aria-live="polite">
      <div className="monitor-head">
        <strong>Execution</strong>
        {executionState === 'running' && <span className="monitor-state running">Running</span>}
        {executionState === 'running' && <Elapsed />}
        {executionState === 'completed' && (
          <span className={`monitor-state ${degraded ? 'degraded' : 'done'}`}>{degraded ? 'Done, degraded' : 'Done'}</span>
        )}
        {executionState === 'error' && <span className="monitor-state error">Error</span>}
        {executionState !== 'running' && (
          <button type="button" aria-label="Close execution panel" onClick={resetExecution}>
            <FiX />
          </button>
        )}
      </div>

      {executionState === 'running' && progress && progress.total > 0 && (
        <div className="mb-2">
          <div
            role="progressbar"
            aria-label="Model calls"
            aria-valuemin={0}
            aria-valuemax={progress.total}
            aria-valuenow={progress.done}
            className="monitor-bar"
          >
            <div style={{ width: `${(100 * progress.done) / progress.total}%` }} />
          </div>
          <p className="monitor-note">
            {progress.done} of {formatCalls(progress.total)} finished
          </p>
        </div>
      )}

      {executionState === 'running' && canGoOn && (
        <button
          type="button"
          className="tb-btn outlined monitor-go"
          onClick={goOn}
          title="Stop waiting for the other models and finish with the answers that have arrived"
        >
          Use the answers so far
        </button>
      )}

      {executionState === 'running' && progress?.waiting?.length ? <Waiting waiting={progress.waiting} /> : null}

      <ul className="monitor-list">
        {activeEntries.map((node) => {
          const data = node.data as Record<string, unknown>;
          // A model node none of whose models were needed did not complete anything.
          const runs = node.type === 'modelQuery' && Array.isArray(data.report) ? (data.report as ModelRun[]) : [];
          const done = node.data.status === 'completed' && runs.length > 0;
          const unused = done && runs.every((run) => run.notNeeded || run.skipped);
          const skipped = unused && runs.some((run) => run.skipped);
          const status = unused ? 'idle' : node.data.status || 'idle';
          const asked = Array.isArray(data.models) ? data.models.join(', ') : '';
          const label = data.label || data.text || asked || nodeTypeName(node.type);
          const params = getNodeParams(data);
          const error = typeof data.error === 'string' ? data.error : null;

          return (
            <li key={node.id} tabIndex={0}>
              <span className={`monitor-dot ${status}`} aria-hidden="true" />
              <span className="monitor-name">{String(label)}</span>
              <span className="monitor-status">{skipped ? 'skipped' : unused ? 'not needed' : status === 'loading' ? 'running' : status}</span>

              {/* Hover info box: all operation parameters */}
              <div className="monitor-params" role="tooltip">
                <strong>{nodeTypeName(node.type)}</strong>
                {params.length > 0 ? (
                  <dl>
                    {params.map(([key, value]) => (
                      <div key={key}>
                        <dt>{key}:</dt>
                        <dd>{value}</dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p>No parameters</p>
                )}
                {error && <p className="field-error">{error}</p>}
              </div>
            </li>
          );
        })}
      </ul>

      {executionState !== 'running' && summary && (
        <p className="monitor-total">
          {formatCalls(summary.calls)} · {summary.tokens} tokens · {formatDuration(summary.durationMs)}
        </p>
      )}

      {activeEntries.length === 0 && executionState === 'running' && <p className="monitor-note">Starting…</p>}
    </div>
  );
}
