import { useEffect, useRef, useState } from 'react';

export interface ComputeRemainingSecondsInput {
  endsAt?: string | null;
  isPaused?: boolean | null;
  pausedRemainingSeconds?: number | null;
  nowMs?: number;
}

export function computeRemainingSeconds(input: ComputeRemainingSecondsInput): number {
  if (input.isPaused) {
    const frozen = Number(input.pausedRemainingSeconds);
    if (Number.isFinite(frozen) && frozen >= 0) {
      return Math.floor(frozen);
    }
  }
  if (!input.endsAt) return 0;
  const endMs = new Date(input.endsAt).getTime();
  if (!Number.isFinite(endMs)) return 0;
  const nowMs = input.nowMs ?? Date.now();
  return Math.max(0, Math.floor((endMs - nowMs) / 1000));
}

export interface UseExamTimerOptions {
  endsAt?: string | null;
  isPaused?: boolean | null;
  pausedRemainingSeconds?: number | null;
  submitted: boolean;
  busy?: boolean;
  onTimeExpire: () => void | Promise<void>;
}

export function useExamTimer({
  endsAt,
  isPaused = false,
  pausedRemainingSeconds = null,
  submitted,
  busy = false,
  onTimeExpire,
}: UseExamTimerOptions) {
  const [seconds, setSeconds] = useState<number>(() =>
    computeRemainingSeconds({ endsAt, isPaused, pausedRemainingSeconds }),
  );
  const hasSubmittedRef = useRef(false);
  const onTimeExpireRef = useRef(onTimeExpire);
  onTimeExpireRef.current = onTimeExpire;

  // Reset the auto-submit latch whenever a new deadline is set (e.g. extra time granted) or attempt resets
  useEffect(() => {
    const next = computeRemainingSeconds({ endsAt, isPaused, pausedRemainingSeconds });
    setSeconds(next);
    if (next > 0 || isPaused) {
      hasSubmittedRef.current = false;
    }
  }, [endsAt, isPaused, pausedRemainingSeconds]);

  // Countdown tick — freezes completely while paused by the teacher
  useEffect(() => {
    if (submitted) return;
    if (isPaused) {
      setSeconds(computeRemainingSeconds({ endsAt, isPaused: true, pausedRemainingSeconds }));
      return;
    }
    if (!endsAt) return;
    const tick = () => {
      setSeconds(computeRemainingSeconds({ endsAt, isPaused: false }));
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [endsAt, isPaused, pausedRemainingSeconds, submitted]);

  // Mandatory auto-submit when clock reaches 00:00 (including mid-Socratic Interrogation dialogue)
  useEffect(() => {
    if (submitted || isPaused || busy) return;
    if (!endsAt) return;
    if (seconds <= 0 && !hasSubmittedRef.current) {
      hasSubmittedRef.current = true;
      console.info('[useExamTimer] Exam timer reached 00:00 — forcing final submission.');
      void onTimeExpireRef.current();
    }
  }, [seconds, submitted, isPaused, busy, endsAt]);

  return {
    seconds,
    isExpired: !isPaused && Boolean(endsAt) && seconds <= 0,
    isPaused: Boolean(isPaused),
  };
}
