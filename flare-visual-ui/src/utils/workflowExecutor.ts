/**
 * Runs a workflow: the commands of the compiler for text, relay jobs for images.
 */
import {
  createLimiter,
  estimateCalls,
  FlareApiError,
  FlareBudgetError,
  FlareStrictError,
  type HttpClient,
} from '@flare/core';
import { useFlareWorkflowStore } from '../store/flareWorkflowStore';
import { describeError, executeFlareCommand, generateImage, imageCount, type FlareEvent } from '../engine';
import { useRunLimits } from '../store/runLimitsStore';
import type { ModelRun, RunWait, StepRun } from '../types/run';
import { describeFailure } from '../engine/errorMessage';
import { fallbackEffect, toModelRun, toRunDetails, toStepRun } from './runReport';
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
    if (node.type === 'output') {
      store().updateNode(node.id, {
        content: null,
        imageUrl: undefined,
        imageUrls: undefined,
        warning: undefined,
        details: undefined,
        ranCommand: undefined,
      });
    }
    if (node.type === 'modelQuery' || node.type === 'postProcessing') {
      store().updateNode(node.id, { result: undefined, report: undefined });
    }
  }

  const imageNodes = nodes.filter((n) => n.type === 'imageGeneration');
  const hasModels = nodes.some((n) => n.type === 'modelQuery');
  const compiled = hasModels ? compileGraphToFlare(nodes, edges) : null;
  const errors = [...(compiled?.errors ?? [])];
  // The graph runs as a whole or not at all, as the Syntax pane shows it.
  const workflows = errors.length === 0 ? (compiled?.workflows ?? []) : [];

  if (workflows.length === 0 && imageNodes.length === 0) {
    throw new Error(
      errors.join('\n') || 'Incomplete workflow. Add a Prompt, a Model and an Output, or an Image node.'
    );
  }

  // A command over the call limit stops the whole run before anything is sent.
  const { maxCalls } = useRunLimits.getState();
  for (const workflow of workflows) {
    const { total } = estimateCalls(workflow.text);
    if (total > maxCalls) {
      throw new Error(`${new FlareBudgetError(total, maxCalls).message}. Remove models or raise the limit in Settings.`);
    }
  }

  const results = await Promise.all([
    runTextWorkflows(workflows, options),
    ...imageNodes.map((node) => runImageNode(node, nodes, edges, options)),
  ]);
  if (options.signal?.aborted) return;

  errors.push(...results.flat());
  if (errors.length > 0) throw new Error([...new Set(errors)].join('\n'));
}

/** What one Model Query node shows: its answers from every command it is part of. */
interface ModelNodeState {
  pending: number;
  running: number;
  texts: string[];
  errors: string[];
  runs: ModelRun[];
}

const runKey = (run: ModelRun) => [run.model, run.text ?? '', run.error ?? ''].join('\n');

function publishModelNode(nodeId: string, state: ModelNodeState): void {
  const text = state.texts.join('\n\n');
  store().updateNode(nodeId, { result: text || undefined, report: [...state.runs] });
  const status =
    state.pending > 0 ? (state.running > 0 ? 'loading' : 'queued') : state.errors.length && !text ? 'error' : 'completed';
  store().setNodeStatus(nodeId, status, text, state.errors.join('\n') || undefined);
}

/** A node shared by two commands shows each distinct answer once. */
function addModelRun(state: ModelNodeState, run: ModelRun): ModelRun {
  const known = state.runs.find((r) => runKey(r) === runKey(run));
  if (known) return Object.assign(known, run);
  state.runs.push(run);
  if (run.ok) state.texts.push(run.text ?? '');
  else {
    const error = run.error ?? 'Failed';
    state.errors.push(error.includes(run.model) ? error : `${run.model}: ${error}`);
  }
  return run;
}

const operationName = (operation: string) => getOperationById(operation)?.name ?? operation;

function fallbackMessage(operation: string, model: string | undefined, error: string | undefined): string {
  const reason = (error ?? 'no reason given').replace(/\.$/, '');
  return `${operationName(operation)} failed (model ${model}): ${reason}. ${fallbackEffect(operation)}`;
}

/** One sentence about a command that produced nothing, and what the nodes after the failure say. */
function describeStop(error: unknown, answers: (ModelRun | undefined)[], models: number) {
  if (error instanceof FlareStrictError) {
    const { operation, model } = error.report;
    const reason = describeFailure(error.report).replace(/\.$/, '');
    return {
      message: `Strict mode: ${operation} failed (model ${model}): ${reason}.`,
      notRun: `Not run: ${operationName(operation)} failed and Strict is on.`,
    };
  }
  const failed = answers.filter((run): run is ModelRun => run !== undefined && !run.ok);
  if (error instanceof FlareApiError && failed.length === models) {
    const reasons = [...new Set(failed.map((run) => run.error))];
    return {
      message: reasons.length === 1 ? `All models failed: ${reasons[0]}` : 'All models failed. Each Model node says why.',
      notRun: 'Not run: no model answered.',
    };
  }
  const message = describeError(error);
  return { message, notRun: message };
}

async function runTextWorkflows(workflows: CompiledWorkflow[], options: ExecuteOptions): Promise<string[]> {
  if (workflows.length === 0) return [];
  const errors: string[] = [];
  const { maxCalls, concurrency } = useRunLimits.getState();
  // One limiter, so that the limit holds across all commands of the run.
  const limiter = createLimiter(concurrency);
  const startedAt = Date.now();
  const progress = { done: 0, total: workflows.reduce((sum, w) => sum + estimateCalls(w.text).total, 0) };
  const summary = { degraded: false, calls: 0, tokens: 0 };
  /** Calls waiting to be sent again, so that a rate limit does not look like a hang. */
  const waits = new Map<string, RunWait>();
  const tick = () =>
    store().setRunReport({ progress: { ...progress, ...(waits.size > 0 ? { waiting: [...waits.values()] } : {}) } });

  const models = new Map<string, ModelNodeState>();
  const steps = new Map<string, StepRun[]>();
  for (const workflow of workflows) {
    for (const { nodeId, count } of workflow.modelSlots) {
      const state = models.get(nodeId) ?? { pending: 0, running: 0, texts: [], errors: [], runs: [] };
      state.pending += count;
      models.set(nodeId, state);
    }
  }
  models.forEach((_, id) => store().setNodeStatus(id, 'queued'));
  workflows.flatMap((w) => w.postNodeIds).forEach((id) => store().setNodeStatus(id, 'queued'));
  workflows.flatMap((w) => w.outputIds).forEach((id) => store().setNodeStatus(id, 'loading'));
  tick();

  await Promise.all(
    workflows.map(async (workflow, command) => {
      logger.debug('Executing FLARE command:', workflow.text);
      /** By position in the model list, so that `vote` can mark its choice. */
      const answers: (ModelRun | undefined)[] = [];
      const startTimes = new Map<string, number>();
      const elapsed = (key: string) => Date.now() - (startTimes.get(key) ?? Date.now());
      const slotOf = (index: number) =>
        workflow.modelSlots.find((s) => index >= s.start && index < s.start + s.count)!;
      const postAt = (step: number) => workflow.postNodeIds[workflow.postSteps.indexOf(step)];
      const addStep = (nodeId: string, run: StepRun) => {
        const list = [...(steps.get(nodeId) ?? [])];
        const key = JSON.stringify(run);
        if (!list.some((r) => JSON.stringify(r) === key)) list.push(run);
        steps.set(nodeId, list);
        store().updateNode(nodeId, { report: list });
      };

      const onEvent = (event: FlareEvent) => {
        if (options.signal?.aborted) return;
        const callKey = (kind: string, index: number) => `${command}:${kind}:${index}`;
        if (event.type === 'retry') {
          const key = callKey(event.kind, event.index);
          waits.set(key, { key, model: event.model, until: Date.now() + event.delayMs, status: event.status });
          tick();
        } else if (event.type === 'recovery') {
          const key = callKey(event.kind, event.index);
          waits.set(key, { key, model: event.model, next: event.next, until: Date.now(), status: 200 });
          tick();
        } else if (event.type === 'model-start') {
          const { nodeId } = slotOf(event.index);
          const state = models.get(nodeId)!;
          state.running++;
          startTimes.set(`m${event.index}`, Date.now());
          publishModelNode(nodeId, state);
        } else if (event.type === 'model-end') {
          waits.delete(callKey('model', event.index));
          const { nodeId } = slotOf(event.index);
          const state = models.get(nodeId)!;
          state.running--;
          state.pending--;
          answers[event.index] = addModelRun(state, toModelRun(event.response, elapsed(`m${event.index}`)));
          progress.done++;
          summary.calls += event.response.recovery?.length ?? 1;
          publishModelNode(nodeId, state);
          tick();
        } else if (event.type === 'operation-start') {
          startTimes.set(`o${event.index}`, Date.now());
          const id = postAt(event.index);
          if (id) store().setNodeStatus(id, 'loading');
        } else if (event.type === 'operation-end') {
          const { report, index } = event;
          waits.delete(callKey('operation', index));
          if (report.model) {
            progress.done++;
            summary.calls += report.recovery?.length ?? 1;
            tick();
          }
          // A failed vote chose nothing: the first answer is only what is left.
          const chosen = report.outcome === 'fallback' ? undefined : report.choice?.modelIndex;
          if (chosen !== undefined && answers[chosen]) {
            answers[chosen]!.winner = true;
            const { nodeId } = slotOf(chosen);
            publishModelNode(nodeId, models.get(nodeId)!);
          }
          const id = postAt(index);
          if (!id) return;
          const step = toStepRun(report, startTimes.has(`o${index}`) ? elapsed(`o${index}`) : undefined);
          const failed = report.outcome === 'fallback';
          // The step's own line says what happened: no second message on the node.
          addStep(id, failed && workflow.command.strict ? { ...step, strict: true } : step);
          store().setNodeStatus(id, failed ? 'error' : 'completed');
        }
      };

      try {
        const execution = await executeFlareCommand(workflow.text, { ...options, maxCalls, limiter, onEvent });
        if (options.signal?.aborted) return;
        const { result, operations, diagnostics, usage } = execution;
        const details = toRunDetails(execution, Date.now() - startedAt);
        summary.degraded ||= execution.status === 'degraded';
        summary.tokens += usage.tokens;

        const notices = execution.modelResponses
          .filter((r) => !r.success)
          .map((r) => `Model ${r.model} failed: ${describeFailure(r)}`);
        for (const report of operations) {
          if (report.outcome !== 'fallback') continue;
          notices.push(fallbackMessage(report.operation, report.model, describeFailure(report)));
        }
        notices.push(...diagnostics.filter((d) => d.code === 'answer_truncated').map((d) => d.message));

        // A step without a model call of its own reports only here.
        workflow.postNodeIds.forEach((id) => {
          if (store().getNode(id)?.data.status !== 'error') store().setNodeStatus(id, 'completed');
        });
        const last = workflow.postNodeIds[workflow.postNodeIds.length - 1];
        if (workflow.outputIds.length === 0 && last) store().updateNode(last, { result });
        for (const id of workflow.outputIds) {
          const warning = notices.join('\n') || undefined;
          store().updateNode(id, { content: result, warning, details, ranCommand: workflow.text });
          store().setNodeStatus(id, 'completed', result);
        }
      } catch (error: unknown) {
        if (options.signal?.aborted) return;
        const { message, notRun } = describeStop(error, answers, workflow.models.length);
        errors.push(message);
        summary.degraded = true;
        for (const { nodeId, count } of workflow.modelSlots) {
          const state = models.get(nodeId)!;
          // A refusal before the run started leaves no events behind.
          if (state.runs.length === 0) state.pending = Math.max(0, state.pending - count);
          // Answers that arrived before a later step failed stay visible, and a model
          // that failed keeps its own reason.
          if (state.texts.length === 0 && state.errors.length === 0) {
            store().setNodeStatus(nodeId, 'error', null, message);
          }
        }
        for (const id of workflow.postNodeIds) {
          const status = store().getNode(id)?.data.status;
          // A step that ran, or failed, already says so itself.
          if (status !== 'completed' && status !== 'error') store().setNodeStatus(id, 'idle', null, notRun);
        }
        workflow.outputIds.forEach((id) => store().setNodeStatus(id, 'error', null, notRun));
      }
    })
  );
  if (options.signal?.aborted) return [];

  store().setRunReport({
    summary: {
      status: summary.degraded ? 'degraded' : 'ok',
      calls: summary.calls,
      tokens: summary.tokens,
      durationMs: Date.now() - startedAt,
    },
  });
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
    store().updateNode(id, { imageUrl: undefined, imageUrls: undefined });
    store().setNodeStatus(id, 'running');
  });
  const count = imageCount(data.count);
  // Without different seeds several jobs could answer with the same picture.
  const seedFor = (i: number) => (count === 1 ? data.seed : (data.seed ?? 0) + i);
  try {
    const settled = await Promise.allSettled(
      Array.from({ length: count }, (_, i) =>
        generateImage(
          { ...data, seed: seedFor(i), prompt: prompt ?? '' },
          { signal, httpClient: options.httpClient }
        )
      )
    );
    const urls = settled.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const failures = settled.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
    if (signal.aborted) {
      urls.forEach((url) => URL.revokeObjectURL(url));
      throw new DOMException('Aborted', 'AbortError');
    }
    if (urls.length === 0) throw failures[0];
    urls.forEach(holdImageUrl);
    const shown = { imageUrl: urls[0], imageUrls: urls.length > 1 ? urls : undefined };
    const failed = failures.length
      ? `${failures.length} of ${count} images failed: ${describeError(failures[0])}`
      : undefined;
    all.forEach((id) => {
      store().updateNode(id, shown);
      store().setNodeStatus(id, 'completed', { imageUrl: urls[0] }, failed);
    });
    const { nodes: current, history } = store();
    releaseImageUrls([{ nodes: current }, ...history.past, ...history.future]);
    return failed ? [failed] : [];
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
