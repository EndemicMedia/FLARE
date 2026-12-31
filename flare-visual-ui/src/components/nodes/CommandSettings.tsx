/**
 * Settings of the whole command: temperature, max tokens, system prompt and
 * strict and exact. Folded away; the header shows what differs from the defaults.
 */
import { useState } from 'react';
import { FiChevronDown, FiChevronRight } from 'react-icons/fi';
import { useFlareWorkflowStore } from '../../store/flareWorkflowStore';
import { modelNodesOf, temperatureFromParameter } from '../../utils/graphToFlare';
import type { FlareNode, TextInputNodeData } from '../../types/nodes';
import type { FlareEdge } from '../../types/edges';
import { SingleModelSelector } from './SingleModelSelector';

/** Cheap models to start from; any can be chosen. */
const FIRST = { agree: ['auto:fast', 'auto:small'], check: 'auto:small' };

/** `first:`: try a cheaper way before asking the connected models. */
function Escalation({ id, data }: { id: string; data: TextInputNodeData }) {
  const updateNode = useFlareWorkflowStore((state) => state.updateNode);
  const mode = !data.first ? 'off' : data.check === undefined ? 'agree' : 'check';
  const choose = (next: string) =>
    updateNode(id, {
      first: next === 'off' ? undefined : next === 'agree' ? FIRST.agree : [data.first?.[0] ?? FIRST.agree[0]],
      check: next === 'check' ? FIRST.check : undefined,
    });
  const setFirst = (index: number, model: string) =>
    updateNode(id, { first: data.first!.map((old, i) => (i === index ? model : old)) });

  return (
    <div className="param-row">
      <label className="param-label" htmlFor={`${id}-escalation`}>
        Ask the connected models
      </label>
      <select id={`${id}-escalation`} className="param-input" value={mode} onChange={(e) => choose(e.target.value)}>
        <option value="off">Always</option>
        <option value="agree">Only if two quick models disagree</option>
        <option value="check">Only if a check rejects a quick answer</option>
      </select>
      {data.first?.map((model, i) => (
        <div key={i}>
          <span className="param-help">{mode === 'check' ? 'Quick model' : `Quick model ${i + 1}`}</span>
          <SingleModelSelector selectedModel={model} onModelChange={(next) => setFirst(i, next)} />
        </div>
      ))}
      {data.check !== undefined && (
        <div>
          <span className="param-help">Checked by</span>
          <SingleModelSelector selectedModel={data.check} onModelChange={(check) => updateNode(id, { check })} />
        </div>
      )}
      {mode === 'agree' && <span className="param-help">Suits short answers: they must be the same.</span>}
    </div>
  );
}

const stopPropagation = (e: React.MouseEvent) => e.stopPropagation();

/** The temperature the command of this prompt is written with, if any. */
function writtenTemperature(nodes: FlareNode[], edges: FlareEdge[], inputId: string): number | undefined {
  const imposed = temperatureFromParameter(nodes, edges, inputId);
  if (imposed !== undefined) return imposed;
  const own = (nodes.find((n) => n.id === inputId)?.data as TextInputNodeData | undefined)?.temperature;
  if (own !== undefined) return own;
  // Old workflows set it on the Model Query nodes.
  const legacy = modelNodesOf(nodes, edges, inputId)
    .map((n) => (n.data as { temperature?: number }).temperature)
    .filter((t) => t !== undefined);
  return new Set(legacy).size === 1 ? legacy[0] : undefined;
}

export function CommandSettings({ id, data }: { id: string; data: TextInputNodeData }) {
  const [open, setOpen] = useState(false);
  const updateNode = useFlareWorkflowStore((state) => state.updateNode);
  const setTemperature = useFlareWorkflowStore((state) => state.setCommandTemperature);
  const imposed = useFlareWorkflowStore((state) => temperatureFromParameter(state.nodes, state.edges, id));
  const temperature = useFlareWorkflowStore((state) => writtenTemperature(state.nodes, state.edges, id));

  // Old workflows with different temperatures on their Model nodes cannot run.
  const conflict = useFlareWorkflowStore((state) => {
    if (writtenTemperature(state.nodes, state.edges, id) !== undefined) return '';
    const own = modelNodesOf(state.nodes, state.edges, id)
      .map((n) => (n.data as { temperature?: number }).temperature)
      .filter((t) => t !== undefined);
    const distinct = [...new Set(own)];
    return distinct.length > 1 ? distinct.join(', ') : '';
  });

  const chips = [
    temperature === undefined ? null : `temp ${temperature}`,
    data.maxTokens === undefined ? null : `max ${data.maxTokens}`,
    data.system ? 'system' : null,
    data.strict ? 'strict' : null,
    data.exact ? 'exact' : null,
    data.name ? `name ${data.name}` : null,
    data.first ? 'quick first' : null,
  ].filter(Boolean);

  return (
    <div className="node-section advanced-section">
      <button
        type="button"
        className="advanced-toggle nodrag"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        onMouseDown={stopPropagation}
      >
        {open ? <FiChevronDown size={14} /> : <FiChevronRight size={14} />}
        <span>Command options</span>
        {conflict && <span className="setting-chip conflict">temperature conflict</span>}
        {chips.map((chip) => (
          <span key={chip} className="setting-chip">
            {chip}
          </span>
        ))}
      </button>

      {open && (
        <div className="advanced-params nodrag nowheel">
          <div className="param-row">
            <label className="param-label" htmlFor={`${id}-temperature`}>
              Temperature: {temperature ?? 1}
              <span className="param-hint">
                {imposed !== undefined ? 'Set by the Temperature node' : temperature === undefined ? 'Not set' : ''}
              </span>
            </label>
            <input
              id={`${id}-temperature`}
              type="range"
              min="0"
              max="2"
              step="0.01"
              value={temperature ?? 1}
              onChange={(e) => setTemperature(id, parseFloat(e.target.value))}
              onMouseDown={stopPropagation}
              className="temperature-slider nodrag"
              disabled={imposed !== undefined}
            />
            {conflict && (
              <span className="node-warning">
                The Model nodes have different temperatures ({conflict}). Move the slider to set one.
              </span>
            )}
            {temperature !== undefined && imposed === undefined && (
              <button type="button" className="link-button" onClick={() => setTemperature(id, undefined)}>
                Use the default
              </button>
            )}
          </div>

          <label className="param-row">
            <span className="param-label">Max tokens per answer</span>
            <input
              type="number"
              min="1"
              step="100"
              className="param-input"
              placeholder="No limit"
              value={data.maxTokens ?? ''}
              onChange={(e) => {
                const value = Math.floor(Number(e.target.value));
                updateNode(id, { maxTokens: value > 0 && Number.isSafeInteger(value) ? value : undefined });
              }}
            />
            <span className="param-help">Reasoning models think within this limit: allow several hundred.</span>
          </label>

          <label className="param-row">
            <span className="param-label">System prompt</span>
            <textarea
              className="node-textarea"
              rows={2}
              placeholder="e.g. Answer in German."
              value={data.system ?? ''}
              onChange={(e) => updateNode(id, { system: e.target.value || undefined })}
            />
          </label>

          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={Boolean(data.strict)}
              onChange={(e) => updateNode(id, { strict: e.target.checked || undefined })}
            />
            <span>Strict: fail instead of falling back when a vote or summary fails</span>
          </label>

          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={Boolean(data.exact)}
              onChange={(e) => updateNode(id, { exact: e.target.checked || undefined })}
            />
            <span>Only these models: never send the prompt to a fallback model</span>
          </label>

          <label className="param-row">
            <span className="param-label">Name of the result</span>
            <input
              type="text"
              className="param-input"
              placeholder="e.g. risks"
              value={data.name ?? ''}
              onChange={(e) => updateNode(id, { name: e.target.value.replace(/[^A-Za-z0-9_-]/g, '') || undefined })}
            />
            <span className="param-help">
              {data.name
                ? `Another prompt can use it as {$${data.name}}. It runs after this one.`
                : 'Lets another prompt use this result.'}
            </span>
          </label>

          <Escalation id={id} data={data} />
        </div>
      )}
    </div>
  );
}
