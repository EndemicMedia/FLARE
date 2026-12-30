/**
 * Image and audio jobs: start, poll, download, cancel.
 */
import type { HttpClient } from '../transport/types.js';
import type { ProviderConfig } from './provider.js';
import { FlareApiError } from './errors.js';
import { abortReason, relayRequest, sleep } from './request.js';

export type JobKind = 'image' | 'audio';

export interface JobRequest {
  prompt: string;
  /** Default 'auto'. */
  model?: string;
  /** Model parameters (width, height, seed, voice, format, publish, ...). Unknown keys are a 400. */
  [param: string]: unknown;
}

export interface JobHandle {
  id: string;
  /** Path on the relay. */
  pollUrl: string;
  status: string;
  model?: string;
}

export interface JobArtifact {
  id: string;
  mime?: string;
  name?: string;
  bytes?: number;
  url?: string | null;
  public_url?: string;
}

export interface Job {
  id: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  model?: string;
  artifacts?: JobArtifact[];
  error?: { code?: string; message?: string } | null;
  progress?: unknown;
  /** Failures of earlier tries, present once the relay is retrying. */
  attempt_errors?: Array<{ code?: string; message?: string }>;
}

export interface WaitOptions {
  signal?: AbortSignal;
  /** Called with every polled state. */
  onProgress?: (job: Job) => void;
  /** Overall limit, default 15 minutes. */
  timeoutMs?: number;
  /** First poll interval (default 2000), growing to maxIntervalMs (default 5000). */
  intervalMs?: number;
  maxIntervalMs?: number;
}

function badResponse(message: string): FlareApiError {
  return new FlareApiError({ code: 'invalid_response', message });
}

export async function startJob(
  httpClient: HttpClient,
  provider: ProviderConfig,
  kind: JobKind,
  body: JobRequest,
  options: { signal?: AbortSignal } = {}
): Promise<JobHandle> {
  const response = await relayRequest(httpClient, provider, {
    method: 'POST',
    path: `/v1/${kind}`,
    body,
    model: body.model,
    signal: options.signal,
    idempotent: false,
  });
  const data = response.data as { id?: string; poll_url?: string; status?: string; model?: string } | null;
  if (!data?.id) throw badResponse('The relay did not return a job id');
  // Only a path is accepted, so the key is never sent to another host.
  const pollUrl =
    data.poll_url?.startsWith('/') && !data.poll_url.startsWith('//')
      ? data.poll_url
      : `/v1/media/jobs/${encodeURIComponent(data.id)}`;
  return { id: data.id, pollUrl, status: data.status ?? 'queued', model: data.model };
}

export async function cancelJob(httpClient: HttpClient, provider: ProviderConfig, id: string): Promise<void> {
  try {
    await relayRequest(httpClient, provider, {
      method: 'POST',
      path: `/v1/media/jobs/${encodeURIComponent(id)}/cancel`,
    });
  } catch (error: unknown) {
    // Already finished: nothing left to stop.
    if ((error as FlareApiError).code !== 'job_not_cancellable') throw error;
  }
}

/**
 * Poll until the job succeeds. Throws FlareApiError with code job_failed (or the
 * job's own error code), job_cancelled or job_timeout. Aborting the signal
 * rejects with the abort reason and asks the relay to cancel the job.
 */
export async function waitForJob(
  httpClient: HttpClient,
  provider: ProviderConfig,
  handle: JobHandle,
  options: WaitOptions = {}
): Promise<Job> {
  const { signal, onProgress, timeoutMs = 15 * 60_000, maxIntervalMs = 5000 } = options;
  let interval = options.intervalMs ?? 2000;
  const deadline = Date.now() + timeoutMs;

  try {
    for (;;) {
      await sleep(interval, signal);
      const response = await relayRequest(httpClient, provider, {
        method: 'GET',
        path: handle.pollUrl,
        model: handle.model,
        signal,
      });
      const job = response.data as Job | null;
      if (!job?.status) throw badResponse('The relay returned an invalid job');
      onProgress?.(job);

      if (job.status === 'succeeded') return job;
      if (job.status === 'failed' || job.status === 'cancelled') {
        throw new FlareApiError({
          code: job.error?.code ?? (job.status === 'failed' ? 'job_failed' : 'job_cancelled'),
          message: job.error?.message ?? `The job ${job.status}`,
          model: job.model ?? handle.model,
        });
      }
      // A used-up daily allowance will not recover during the relay's retries.
      const spent = job.attempt_errors?.find((e) => e.code === 'QUOTA_EXHAUSTED');
      if (spent) {
        cancelJob(httpClient, provider, handle.id).catch(() => {});
        throw new FlareApiError({
          code: 'QUOTA_EXHAUSTED',
          message: spent.message ?? 'The daily allowance of this model is used up',
          model: job.model ?? handle.model,
        });
      }
      if (Date.now() >= deadline) {
        // Nobody will collect the result, so stop it from using the GPU.
        cancelJob(httpClient, provider, handle.id).catch(() => {});
        throw new FlareApiError({
          code: 'job_timeout',
          message: `The job did not finish within ${Math.round(timeoutMs / 1000)} seconds`,
          model: handle.model,
        });
      }
      interval = Math.min(interval * 1.25, maxIntervalMs);
    }
  } catch (error: unknown) {
    if (signal?.aborted) {
      cancelJob(httpClient, provider, handle.id).catch(() => {});
      throw abortReason(signal);
    }
    throw error;
  }
}

/** Download a result with the same auth as the other calls. */
export async function fetchArtifact(
  httpClient: HttpClient,
  provider: ProviderConfig,
  id: string,
  options: { signal?: AbortSignal } = {}
): Promise<Blob> {
  const response = await relayRequest(httpClient, provider, {
    method: 'GET',
    path: `/v1/media/artifacts/${encodeURIComponent(id)}`,
    signal: options.signal,
    timeout: 300000,
    responseType: 'blob',
  });
  return response.data as Blob;
}
