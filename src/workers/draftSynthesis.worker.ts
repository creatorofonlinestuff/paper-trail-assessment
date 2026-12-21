/**
 * Web Worker entry for offline draft synthesis.
 *
 * `handleDraftWorkerMessage` is pure so it can be unit-tested in Node; the
 * bottom guard only wires `onmessage` when a real worker scope exists.
 */

import {
  synthesizeDraftQuestion,
  type DraftQuestion,
  type SynthesisRequest,
} from '../lib/questionBank/backgroundSynthesis.ts';

export interface DraftWorkerRequest {
  type: 'synthesize';
  requests: SynthesisRequest[];
}

export interface DraftWorkerSuccessResponse {
  type: 'drafts';
  drafts: DraftQuestion[];
}

export interface DraftWorkerErrorResponse {
  type: 'error';
  message: string;
}

export type DraftWorkerResponse = DraftWorkerSuccessResponse | DraftWorkerErrorResponse;

const MAX_WORKER_REQUESTS = 64;

export function handleDraftWorkerMessage(message: DraftWorkerRequest): DraftWorkerResponse {
  try {
    if (!message || typeof message !== 'object' || message.type !== 'synthesize') {
      return { type: 'error', message: 'Unsupported worker message.' };
    }
    const requests = Array.isArray(message.requests) ? message.requests.slice(0, MAX_WORKER_REQUESTS) : [];
    if (!requests.length) return { type: 'error', message: 'No synthesis requests were provided.' };
    const drafts: DraftQuestion[] = [];
    for (const request of requests) {
      if (!request || typeof request !== 'object') continue;
      drafts.push(synthesizeDraftQuestion(request));
    }
    if (!drafts.length) return { type: 'error', message: 'No valid synthesis requests were provided.' };
    return { type: 'drafts', drafts };
  } catch (error) {
    return {
      type: 'error',
      message: error instanceof Error ? error.message.slice(0, 300) : 'Draft synthesis failed.',
    };
  }
}

interface DraftWorkerScope {
  postMessage(data: unknown): void;
  onmessage: ((event: MessageEvent) => void) | null;
}

const workerScope: DraftWorkerScope | null =
  typeof self === 'undefined' ? null : (self as unknown as DraftWorkerScope);

if (workerScope && typeof workerScope.postMessage === 'function' && 'onmessage' in workerScope) {
  workerScope.onmessage = (event: MessageEvent) => {
    workerScope.postMessage(handleDraftWorkerMessage(event?.data));
  };
}
