/**
 * Runs a workflow: the commands of the compiler for text, relay jobs for images.
 */
import type { HttpClient } from '@flare/core';
import { useFlareWorkflowStore } from '../store/flareWorkflowStore';
import { describeError, executeFlareCommand, generateImage } from '../engine';
import type { FlareNode, ImageGenerationNodeData, TextInputNodeData } from '../types/nodes';
import type { FlareEdge } from '../types/edges';
import { compileGraphToFlare, type CompiledWorkflow } from './graphToFlare';
import { beginNodeRun } from './runController';
import { holdImageUrl, releaseImageUrls } from './imageUrls';
import { logger } from './logger';
import { getOperationById } from '../constants/postProcessing';

export interface ExecuteOptions {
  signal?: AbortSignal;
  httpClient?: HttpClient;
}

const store = () => useFlareWorkflowStore.getState();

/** Throws with the collected messages when any part of the workflow failed. */
export async function executeWorkflow(
  nodes: FlareNode[],
  edges: FlareEdge[],
  options: ExecuteOptions = {}
): Promise<void> {
  // Nothing from an earlier run may look like a result of this one.
  for (const node of nodes) {
    if (node.type === 'output') store().updateNode(node.id, { content: null, imageUrl: undefined, warning: undefined });
    if (node.type === 'modelQuery' || node.type === 'postProcessing') store().updateNode(node.id, { result: undefined });
  }

  const imageNodes = nodes.filter((n) => n.type === 'imageGeneration');
  const hasModels = nodes.some((n) => n.type === 'modelQuery');
  const compiled = hasModels ? compileGraphToFlare(nodes, edges) : null;
  const errors = [...(compiled?.errors ?? [])];
  // The graph runs as a whole or not at all, as the Syntax pane shows it.
  const workflows = errors.length === 0 ? (compiled?.workflows ?? []) : [];

  if (workflows.length === 0 && imageNodes.length === 0) {
    throw new Error(
      errors.join('\n') || 'Incomplete workflow. Add Text Input + Model + Output, or an Image Generation node.'
    );
  }

  const results = await Promise.all([
    runTextWorkflows(workflows, options),
    ...imageNodes.map((node) => runImageNode(node, nodes, edges, options)),
  ]);
  if (options.signal?.aborted) return;

  errors.push(...results.flat());
  if (errors.length > 0) throw new Error([...new Set(errors)].join('\n'));
}

async function runTextWorkflows(workflows: CompiledWorkflow[], options: ExecuteOptions): Promise<string[]> {
  const errors: string[] = [];
  const models = new Map<string, { texts: string[]; errors: string[] }>();
  const ids = (w: CompiledWorkflow) => [...w.modelNodeIds, ...w.postNodeIds, ...w.outputIds];

  workflows.flatMap(ids).forEach((id) => store().setNodeStatus(id, 'loading'));

  await Promise.all(
    workflows.map(async (workflow) => {
      logger.debug('Executing FLARE command:', workflow.text);
      try {
        const { result, modelResponses, operations } = await executeFlareCommand(workflow.text, options);
        if (options.signal?.aborted) return;

        for (const { nodeId, start, count } of workflow.modelSlots) {
          const mine = modelResponses.slice(start, start + count);
          const entry = models.get(nodeId) ?? { texts: [], errors: [] };
          models.set(nodeId, entry);
          for (const r of mine) {
            const value = r.success ? r.response! : `${r.model}: ${r.error}`;
            const list = r.success ? entry.texts : entry.errors;
            // A node shared by two commands shows each distinct answer once.
            if (!list.includes(value)) list.push(value);
          }
        }

        const notices = modelResponses.filter((r) => !r.success).map((r) => `Model ${r.model} failed: ${r.error}`);
        const fallbacks = new Map<string, string>();
        for (const report of operations) {
          if (report.outcome !== 'fallback') continue;
          const name = getOperationById(report.operation)?.name ?? report.operation;
          const message = `${name} failed (model ${report.model}): ${report.error}. Showing the unprocessed answers instead.`;
          fallbacks.set(report.operation, message);
          notices.push(message);
        }

        workflow.postNodeIds.forEach((id, i) => {
          const fallback = fallbacks.get(workflow.postOperations[i]);
          store().setNodeStatus(id, fallback ? 'error' : 'completed', null, fallback);
        });
        const last = workflow.postNodeIds[workflow.postNodeIds.length - 1];
        if (workflow.outputIds.length === 0 && last) store().updateNode(last, { result });
        for (const id of workflow.outputIds) {
          store().updateNode(id, { content: result, warning: notices.join('\n') || undefined });
          store().setNodeStatus(id, 'completed', result);
        }
      } catch (error: unknown) {
        if (options.signal?.aborted) return;
        const message = describeError(error);
        errors.push(message);
        ids(workflow).forEach((id) => store().setNodeStatus(id, 'error', null, message));
      }
    })
  );
  if (options.signal?.aborted) return [];

  for (const [nodeId, { texts, errors: failed }] of models) {
    const text = texts.join('\n\n');
    store().updateNode(nodeId, { result: text || undefined });
    store().setNodeStatus(nodeId, failed.length && !text ? 'error' : 'completed', text, failed.join('\n') || undefined);
  }
  return errors;
}

async function runImageNode(
  node: FlareNode,
  nodes: FlareNode[],
  edges: FlareEdge[],
  options: ExecuteOptions
): Promise<string[]> {
  const data = node.data as ImageGenerationNodeData;
  const source = edges
    .filter((e) => e.target === node.id)
    .map((e) => nodes.find((n) => n.id === e.source))
    .find((n) => n?.type === 'textInput');
  const prompt = source ? (source.data as TextInputNodeData).text : data.prompt;
  const outputIds = edges
    .filter((e) => e.source === node.id && nodes.find((n) => n.id === e.target)?.type === 'output')
    .map((e) => e.target);
  const all = [node.id, ...outputIds];
  const signal = beginNodeRun(node.id, options.signal);

  all.forEach((id) => {
    store().updateNode(id, { imageUrl: undefined });
    store().setNodeStatus(id, 'running');
  });
  try {
    const imageUrl = await generateImage({ ...data, prompt: prompt ?? '' }, { signal, httpClient: options.httpClient });
    if (signal.aborted) {
      URL.revokeObjectURL(imageUrl);
      throw new DOMException('Aborted', 'AbortError');
    }
    holdImageUrl(imageUrl);
    all.forEach((id) => {
      store().updateNode(id, { imageUrl });
      store().setNodeStatus(id, 'completed', { imageUrl });
    });
    const { nodes: current, history } = store();
    releaseImageUrls([{ nodes: current }, ...history.past, ...history.future]);
    return [];
  } catch (error: unknown) {
    if (signal.aborted) {
      // A cancelled run resets its nodes itself; a cancelled node is reset here.
      if (!options.signal?.aborted) all.forEach((id) => store().setNodeStatus(id, 'idle'));
      return [];
    }
    const message = describeError(error);
    all.forEach((id) => store().setNodeStatus(id, 'error', null, message));
    return [message];
  }
}
