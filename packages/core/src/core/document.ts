/**
 * The commands of one text, run together: `let:name` names a result, `{$name}`
 * uses it, commands that do not depend on each other run in parallel, and one
 * call budget holds for all of them.
 */
import type { FlareContext } from '../config/context.js';
import type { FlareSpec } from '../types/index.js';
import { runDefaults } from '../config/defaults.js';
import { findFlareCommands, replaceFlareCommandsInText } from '../parser/parseUtils.js';
import { parseFlare } from '../parser/parseFlare.js';
import { toFlareSpec } from '../parser/spec.js';
import { createAllowance } from '../models/recover.js';
import { abortReason } from '../relay/request.js';
import { estimateCalls, type CallEstimate } from './estimate.js';
import { FlareBudgetError, FlareReferenceError } from './errors.js';
import { createLimiter } from './limiter.js';
import { executeFlareCommand } from './executeFlareCommand.js';
import type { FlareEvent, FlareExecutionResult, RunOptions, RunUsage } from './types.js';

/** One command of a document, before anything runs. */
export interface PlannedCommand {
  command: string;
  /** Offsets in the text. */
  start: number;
  end: number;
  spec?: FlareSpec;
  estimate?: CallEstimate;
  /** Positions of the commands whose results this one uses. */
  needs: number[];
  /** Why it cannot run: a parse, budget or reference error. */
  error?: Error;
}

export interface DocumentCommandResult {
  command: string;
  start: number;
  end: number;
  name?: string;
  success: boolean;
  execution?: FlareExecutionResult;
  error?: Error;
  /** False when the command was refused before any of its requests. */
  ran: boolean;
}

export interface FlareDocumentResult {
  /**
   * The text with each result in place of its command. A command refused before
   * it ran stays; one that failed is replaced by an error note.
   */
  text: string;
  commands: DocumentCommandResult[];
  status: 'ok' | 'degraded';
  usage: RunUsage;
}

export interface DocumentOptions extends Omit<RunOptions, 'onEvent' | 'variables'> {
  /** Most model calls over all commands. Default 60. */
  maxTotalCalls?: number;
  /** As for one command, with the position of the command in the text. */
  onEvent?: (event: FlareEvent & { command: number }) => void;
}

/** Parse, cost and link every command of a text. Sends nothing. */
export function planFlareDocument(text: string, limits: { maxCalls?: number } = {}): PlannedCommand[] {
  const maxCalls = limits.maxCalls ?? runDefaults.maxCalls;
  const plan: PlannedCommand[] = findFlareCommands(text).map(({ start, end, text: command }) => {
    const entry: PlannedCommand = { command, start, end, needs: [] };
    try {
      entry.spec = toFlareSpec(parseFlare(command));
      entry.estimate = estimateCalls(entry.spec);
      if (!(entry.estimate.total <= maxCalls)) throw new FlareBudgetError(entry.estimate.total, maxCalls);
    } catch (error) {
      entry.error = error as Error;
    }
    return entry;
  });

  const named = new Map<string, number[]>();
  plan.forEach(({ spec }, i) => {
    if (spec?.name !== undefined) named.set(spec.name, [...(named.get(spec.name) ?? []), i]);
  });
  plan.forEach((entry) => {
    const { name, refs = [] } = entry.spec ?? {};
    if (name !== undefined && named.get(name)!.length > 1) {
      entry.error ??= new FlareReferenceError('duplicate_name', name, `Two commands are named ${name}`);
    }
    for (const ref of refs) {
      const found = named.get(ref.name);
      if (found) entry.needs.push(...found.filter((i) => !entry.needs.includes(i)));
      else {
        const message = `No command in this text is named ${ref.name}`;
        entry.error ??= new FlareReferenceError('unknown_reference', ref.name, message);
      }
    }
  });

  // A command is in a cycle when it needs itself, directly or through others.
  const cyclic = plan.map((entry, i) => {
    const seen = new Set<number>();
    const queue = [...entry.needs];
    while (queue.length > 0) {
      const next = queue.pop()!;
      if (next === i) return true;
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(...plan[next].needs);
    }
    return false;
  });
  plan.forEach((entry, i) => {
    const name = entry.spec?.name;
    if (cyclic[i]) entry.error ??= new FlareReferenceError('cyclic_reference', name!, `${name} depends on its own result`);
  });

  for (let changed = true; changed; ) {
    changed = false;
    for (const entry of plan) {
      const broken = entry.needs.find((i) => plan[i].error);
      if (entry.error || broken === undefined) continue;
      const name = plan[broken].spec!.name!;
      entry.error = new FlareReferenceError('dependency_failed', name, `${name} cannot run`);
      changed = true;
    }
  }
  return plan;
}

/**
 * Run every command of a text. Rejects, before any request, with
 * FlareBudgetError when the runnable commands together could exceed
 * `maxTotalCalls`, and with the abort reason when the signal aborts. A command
 * that fails does not stop the others; those that use its result do not run.
 */
export async function executeFlareDocument(
  text: string,
  context: FlareContext,
  options: DocumentOptions = {}
): Promise<FlareDocumentResult> {
  const { maxTotalCalls = runDefaults.maxDocumentCalls, onEvent, ...rest } = options;
  const set = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined));
  const run: FlareContext = { ...context, ...set };
  const plan = planFlareDocument(text, run);
  const total = plan.reduce((sum, e) => sum + (e.error ? 0 : e.estimate!.total), 0);
  if (!(total <= maxTotalCalls)) throw new FlareBudgetError(total, maxTotalCalls);

  const limiter = run.limiter ?? createLimiter(run.concurrency ?? runDefaults.concurrency);
  // What the estimate leaves of the document's budget is all recovery may use.
  const callAllowance = run.callAllowance ?? createAllowance(maxTotalCalls - total);
  const running: Promise<DocumentCommandResult>[] = [];

  const start = (i: number): Promise<DocumentCommandResult> =>
    (running[i] ??= (async () => {
      const { command, start: from, end, spec, needs, error } = plan[i];
      const base = { command, start: from, end, ...(spec?.name === undefined ? {} : { name: spec.name }) };
      if (error) return { ...base, success: false, ran: false, error };
      const inputs = await Promise.all(needs.map(start));
      const broken = inputs.find((input) => !input.success);
      if (broken) {
        const name = broken.name!;
        const failed = new FlareReferenceError('dependency_failed', name, `${name} failed: ${broken.error!.message}`);
        return { ...base, success: false, ran: false, error: failed };
      }
      if (run.signal?.aborted) throw abortReason(run.signal);
      const variables: Record<string, string> = Object.create(null);
      for (const input of inputs) variables[input.name!] = input.execution!.result;
      const listen = onEvent ?? context.onEvent;
      try {
        const execution = await executeFlareCommand(spec!, run, {
          limiter,
          callAllowance,
          variables,
          ...(listen ? { onEvent: (event: FlareEvent) => listen({ ...event, command: i }) } : {}),
        });
        return { ...base, success: true, ran: true, execution };
      } catch (cause) {
        if (run.signal?.aborted) throw abortReason(run.signal);
        return { ...base, success: false, ran: true, error: cause as Error };
      }
    })());

  const commands = await Promise.all(plan.map((_, i) => start(i)));
  const replaced = commands.map((c, i) => {
    if (c.success) return c.execution!.result;
    // Refused while planning: it stays in the text.
    return plan[i].error ? undefined : `[Error processing FLARE command: ${c.error!.message}]`;
  });
  const usage: RunUsage = { calls: 0, tokens: 0, promptTokens: 0, completionTokens: 0 };
  for (const { execution } of commands) {
    if (!execution) continue;
    for (const key of Object.keys(usage) as (keyof RunUsage)[]) usage[key] += execution.usage[key];
  }
  return {
    text: commands.length ? replaceFlareCommandsInText(text, replaced) : text,
    commands,
    status: commands.some((c) => !c.success || c.execution!.status === 'degraded') ? 'degraded' : 'ok',
    usage,
  };
}
