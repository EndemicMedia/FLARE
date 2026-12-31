/** Status, per-model results, operations, usage and timing of one run. */
import type { RunDetails as Details } from '../types/run';
import { getOperationById } from '../constants/postProcessing';
import { formatCalls, formatDuration, runMeta, stepSummary } from '../utils/runReport';
import { Markdown } from './Markdown';

export const StatusBadge = ({ status }: { status: Details['status'] }) => (
  <span className={`status-badge ${status}`}>{status === 'ok' ? 'OK' : 'Degraded'}</span>
);

export function RunDetails({ details }: { details: Details }) {
  const { status, calls, tokens, promptTokens, completionTokens, durationMs, models, first, steps, notes } = details;
  return (
    <details className="run-details nodrag">
      <summary>
        <StatusBadge status={status} />
        <span>
          {formatCalls(calls)} · {tokens} tokens · {formatDuration(durationMs)}
        </span>
      </summary>
      <div className="run-details-body selectable nowheel" tabIndex={0}>
        {first && (
          <>
            <h4>Asked first</h4>
            <ul>
              {first.map((run, i) => (
                <li key={i} className={run.ok ? '' : 'failed'}>
                  <div className="run-row">
                    <strong>{run.model}</strong>
                    {run.substituted && <span className="failed-badge">Another model</span>}
                  </div>
                  <div className="run-meta">{run.ok ? runMeta(run) : run.error}</div>
                  {run.text && (
                    <details>
                      <summary>Answer</summary>
                      <Markdown source={run.text} />
                    </details>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        <h4>Models</h4>
        <ul>
          {models.map((run, i) => (
            <li key={i} className={run.ok || run.skipped ? '' : 'failed'}>
              <div className="run-row">
                <strong>
                  {i + 1}. {run.model}
                </strong>
                {run.winner && <span className="winner-badge">Vote winner</span>}
                {!run.ok && <span className="failed-badge">{run.notNeeded ? 'Not needed' : run.skipped || run.dropped ? 'Not waited for' : 'Failed'}</span>}
                {run.substituted && <span className="failed-badge">Another model</span>}
              </div>
              <div className="run-meta">{run.ok ? runMeta(run) : run.error}</div>
              {run.text && (
                <details>
                  <summary>Answer</summary>
                  <Markdown source={run.text} />
                </details>
              )}
              {run.partial && (
                <details>
                  <summary>Partial answer, not used</summary>
                  <Markdown source={run.partial} />
                </details>
              )}
            </li>
          ))}
        </ul>
        {steps.length > 0 && (
          <>
            <h4>Operations</h4>
            <ul>
              {steps.map((step, i) => (
                <li key={i} className={step.outcome === 'fallback' ? 'failed' : ''}>
                  <div className="run-row">
                    <strong>{getOperationById(step.operation)?.name ?? step.operation}</strong>
                    {step.model && <span className="run-meta">{step.model}</span>}
                  </div>
                  <div className="run-meta">{stepSummary(step)}</div>
                  <div className="run-meta">{runMeta({ ...step, model: step.model ?? '' })}</div>
                </li>
              ))}
            </ul>
          </>
        )}
        {notes.length > 0 && (
          <>
            <h4>Notes</h4>
            <ul>
              {notes.map((note, i) => (
                <li key={i} className={`note-${note.severity}`}>
                  {note.message}
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="run-meta">
          Tokens: {promptTokens} prompt, {completionTokens} answer, as reported by the relay.
        </p>
      </div>
    </details>
  );
}
