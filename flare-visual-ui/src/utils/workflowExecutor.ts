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
  const imageNodes = nodes.filter((n) => n.type === 'imageGeneration');
  const hasModels = nodes.some((n) => n.type === 'modelQuery');
  const compiled = hasModels ? compileGraphToFlare(nodes, edges) : null;
  const workflows = compiled?.workflows ?? [];
  const errors = [...(compiled?.errors ?? [])];

  if (workflows.length === 0 && imageNodes.length === 0) {
    throw new Error(
      errors[0] ?? 'Incomplete workflow. Add Text Input + Model + Output, or an Image Generation node.'
    );
  }

  // Clear the previous results of everything about to run.
  for (const workflow of workflows) {
    workflow.outputIds.forEach((id) => store().updateNode(id, { content: null, imageUrl: undefined }));
    workflow.modelNodeIds.forEach((id) => store().updateNode(id, { result: undefined }));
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
  const answers = new Map<string, string[]>();
  const failures = new Map<string, string>();
  const errors: string[] = [];
  const ids = (w: CompiledWorkflow) => [...w.modelNodeIds, ...w.postNodeIds, ...w.outputIds];

  workflows.flatMap(ids).forEach((id) => store().setNodeStatus(id, 'loading'));

  await Promise.all(
    workflows.map(async (workflow) => {
      logger.debug('Executing FLARE command:', workflow.text);
      try {
        const { result, modelResponses } = await executeFlareCommand(workflow.text, options);
        if (options.signal?.aborted) return;

        for (const nodeId of workflow.modelNodeIds) {
          const node = store().getNode(nodeId);
          const data = node?.data as { model?: string; models?: string[] } | undefined;
          const own = data?.models?.length ? data.models : [data?.model];
          const mine = modelResponses.filter((r) => own.includes(r.model));
          const failed = mine.find((r) => !r.success);
          const text = mine.filter((r) => r.success).map((r) => r.response).join('\n\n');
          store().updateNode(nodeId, { result: text || undefined });
          store().setNodeStatus(nodeId, failed && !text ? 'error' : 'completed', text, failed ? `${failed.model}: ${failed.error}` : undefined);
        }
        workflow.postNodeIds.forEach((id) => store().setNodeStatus(id, 'completed'));
        for (const id of workflow.outputIds) answers.set(id, [...(answers.get(id) ?? []), result]);
      } catch (error: unknown) {
        if (options.signal?.aborted) return;
        const message = describeError(error);
        errors.push(message);
        [...workflow.modelNodeIds, ...workflow.postNodeIds].forEach((id) => store().setNodeStatus(id, 'error', null, message));
        workflow.outputIds.forEach((id) => failures.set(id, message));
      }
    })
  );
  if (options.signal?.aborted) return [];

  for (const id of new Set(workflows.flatMap((w) => w.outputIds))) {
    const content = answers.get(id)?.join('\n\n---\n\n') ?? null;
    const error = failures.get(id);
    store().updateNode(id, { content });
    store().setNodeStatus(id, error ? 'error' : 'completed', content, error);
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
