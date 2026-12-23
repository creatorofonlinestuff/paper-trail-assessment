/**
 * React binding for the live exam flight recorder.
 *
 * IndexedDB opens asynchronously, so events that arrive first are buffered and
 * replayed into the session. Everything is non-blocking: storage failures
 * degrade to an in-memory chain and never interrupt typing.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FlightRecorderSession,
  type FlightIntegritySnapshot,
} from '../../lib/security/flightRecorderSession';
import { createFlightRecorderIdbStorage } from '../../lib/sync/flightRecorderIdb';
import type { FlightEventInput } from '../../lib/security/examFlightRecorder';

export interface ExamFlightRecorder {
  integrity: FlightIntegritySnapshot;
  recordAnswerChange: (input: { questionId: string; previousAnswer: unknown; nextAnswer: unknown }) => void;
  recordPaste: (input: { questionId: string; chars: number; windowMs: number }) => void;
  recordQuestionViewed: (questionId: string) => void;
  recordSubmit: () => void;
}

const EMPTY_SNAPSHOT: FlightIntegritySnapshot = {
  eventCount: 0,
  verified: true,
  pasteBurstCount: 0,
  lastEventAtMs: null,
};

export function useExamFlightRecorder(input: { sessionId: string; enabled?: boolean }): ExamFlightRecorder {
  const enabled = input.enabled ?? true;
  const sessionRef = useRef<FlightRecorderSession | null>(null);
  const bufferedRef = useRef<FlightEventInput[]>([]);
  const [integrity, setIntegrity] = useState<FlightIntegritySnapshot>(EMPTY_SNAPSHOT);

  const refresh = useCallback(() => {
    setIntegrity(sessionRef.current?.snapshot() ?? EMPTY_SNAPSHOT);
  }, []);

  useEffect(() => {
    if (!enabled || !input.sessionId) return;
    let alive = true;
    let session: FlightRecorderSession | null = null;

    void createFlightRecorderIdbStorage()
      .then(async (storage) => {
        if (!alive) return;
        session = new FlightRecorderSession({ sessionId: input.sessionId, storage });
        sessionRef.current = session;
        await session.init();
        for (const buffered of bufferedRef.current) session.record(buffered);
        bufferedRef.current = [];
        if (alive) refresh();
      })
      .catch(() => undefined);

    return () => {
      alive = false;
      session?.dispose();
      sessionRef.current = null;
    };
  }, [enabled, input.sessionId, refresh]);

  const push = useCallback(
    (event: FlightEventInput) => {
      if (sessionRef.current) sessionRef.current.record(event);
      else bufferedRef.current.push(event);
      refresh();
    },
    [refresh],
  );

  const recordAnswerChange = useCallback<ExamFlightRecorder['recordAnswerChange']>(
    (change) => {
      if (sessionRef.current) sessionRef.current.recordAnswerChange(change);
      else {
        bufferedRef.current.push({
          kind: 'answer_change',
          atMs: Date.now(),
          payload: {
            questionId: change.questionId,
            previousLength: String(change.previousAnswer ?? '').length,
            nextLength: String(change.nextAnswer ?? '').length,
          },
        });
      }
      refresh();
    },
    [refresh],
  );

  const recordPaste = useCallback<ExamFlightRecorder['recordPaste']>(
    (paste) => {
      if (sessionRef.current) {
        sessionRef.current.recordPaste(paste);
      } else {
        bufferedRef.current.push({
          kind: 'answer_change',
          atMs: Date.now(),
          payload: { questionId: paste.questionId, chars: paste.chars, windowMs: paste.windowMs, paste: true },
        });
      }
      refresh();
    },
    [refresh],
  );

  const recordQuestionViewed = useCallback<ExamFlightRecorder['recordQuestionViewed']>(
    (questionId) => push({ kind: 'question_viewed', atMs: Date.now(), payload: { questionId } }),
    [push],
  );

  const recordSubmit = useCallback<ExamFlightRecorder['recordSubmit']>(() => {
    push({ kind: 'attempt_submitted', atMs: Date.now() });
    void sessionRef.current?.flush();
  }, [push]);

  useEffect(() => {
    if (!enabled) return;
    const onVisibility = () =>
      push({
        kind: document.visibilityState === 'hidden' ? 'visibility_hidden' : 'visibility_visible',
        atMs: Date.now(),
      });
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [enabled, push]);

  return { integrity, recordAnswerChange, recordPaste, recordQuestionViewed, recordSubmit };
}
