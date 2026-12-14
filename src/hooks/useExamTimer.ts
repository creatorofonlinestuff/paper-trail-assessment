import { useEffect, useMemo, useRef, useState } from 'react';
import {
  computeTimerState,
  isUntimedLimit,
  type ComputedTimerState,
} from '../lib/examTimingEngine';

export interface ComputeRemainingSecondsInput {
  endsAt?: string | null;
  isPaused?: boolean | null;
  pausedRemainingSeconds?: number | null;
  limitMinutes?: number | null;
  isUntimed?: boolean | null;
  serverOffsetMs?: number;
  nowMs?: number;
}

export function computeRemainingSeconds(input: ComputeRemainingSecondsInput): number {
  if (isUntimedLimit(input.limitMinutes, input.isUntimed)) {
    return 0;
  }
  if (input.isPaused) {
    const frozen = Number(input.pausedRemainingSeconds);
    if (Number.isFinite(frozen) && frozen >= 0) {
      return Math.floor(frozen);
    }
  }
  if (!input.endsAt) return 0;
  const endMs = new Date(input.endsAt).getTime();
  if (!Number.isFinite(endMs)) return 0;
  const nowMs = (input.nowMs ?? Date.now()) + Number(input.serverOffsetMs || 0);
  return Math.max(0, Math.floor((endMs - nowMs) / 1000));
}

export interface UseExamTimerOptions {
  endsAt?: string | null;
  startedAt?: string | null;
  limitMinutes?: number | null;
  isUntimed?: boolean | null;
  extraTimeMinutes?: number | null;
  serverOffsetMs?: number;
  isPaused?: boolean | null;
  pausedRemainingSeconds?: number | null;
  submitted: boolean;
  busy?: boolean;
  onTimeExpire: () => void | Promise<void>;
}

export function useExamTimer({
  endsAt,
  startedAt = null,
  limitMinutes = 60,
  isUntimed = false,
  extraTimeMinutes = 0,
  serverOffsetMs = 0,
  isPaused = false,
  pausedRemainingSeconds = null,
  submitted,
  busy = false,
  onTimeExpire,
}: UseExamTimerOptions) {
  const untimed = isUntimedLimit(limitMinutes, isUntimed);
  const [seconds, setSeconds] = useState<number>(() =>
    computeRemainingSeconds({ endsAt, isPaused, pausedRemainingSeconds, limitMinutes, isUntimed, serverOffsetMs }),
  );
  const [nowTickMs, setNowTickMs] = useState<number>(() => Date.now());
  const hasSubmittedRef = useRef(false);
  const onTimeExpireRef = useRef(onTimeExpire);
  onTimeExpireRef.current = onTimeExpire;

  // Reset the auto-submit latch whenever a new deadline is set (e.g. extra time granted) or attempt resets
  useEffect(() => {
    const now = Date.now();
    setNowTickMs(now);
    const next = computeRemainingSeconds({
      endsAt,
      isPaused,
      pausedRemainingSeconds,
      limitMinutes,
      isUntimed,
      serverOffsetMs,
      nowMs: now,
    });
    setSeconds(next);
    if (untimed || next > 0 || isPaused) {
      hasSubmittedRef.current = false;
    }
  }, [endsAt, isPaused, pausedRemainingSeconds, limitMinutes, isUntimed, untimed, serverOffsetMs]);

  // Countdown tick — freezes completely while paused or untimed, and resyncs on wake/online
  useEffect(() => {
    if (submitted || untimed) return;
    if (isPaused) {
      const now = Date.now();
      setNowTickMs(now);
      setSeconds(
        computeRemainingSeconds({
          endsAt,
          isPaused: true,
          pausedRemainingSeconds,
          limitMinutes,
          isUntimed,
          serverOffsetMs,
          nowMs: now,
        }),
      );
      return;
    }
    if (!endsAt) return;
    const tick = () => {
      const now = Date.now();
      setNowTickMs(now);
      setSeconds(
        computeRemainingSeconds({
          endsAt,
          isPaused: false,
          limitMinutes,
          isUntimed,
          serverOffsetMs,
          nowMs: now,
        }),
      );
    };
    tick();
    const timer = setInterval(tick, 1000);
    const onWake = () => tick();
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('online', onWake);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('online', onWake);
    };
  }, [endsAt, isPaused, pausedRemainingSeconds, submitted, untimed, limitMinutes, isUntimed, serverOffsetMs]);

  // Mandatory auto-submit when clock reaches 00:00 (NEVER triggers for untimed papers)
  useEffect(() => {
    if (submitted || isPaused || busy || untimed) return;
    if (!endsAt) return;
    if (seconds <= 0 && !hasSubmittedRef.current) {
      hasSubmittedRef.current = true;
      console.info('[useExamTimer] Exam timer reached 00:00 — forcing final submission.');
      void onTimeExpireRef.current();
    }
  }, [seconds, submitted, isPaused, busy, endsAt, untimed]);

  const timerState: ComputedTimerState = useMemo(
    () =>
      computeTimerState({
        limitMinutes,
        isUntimed: untimed,
        endsAt,
        startedAt,
        isPaused,
        pausedRemainingSeconds,
        extraTimeMinutes,
        serverOffsetMs,
        nowMs: nowTickMs,
      }),
    [limitMinutes, untimed, endsAt, startedAt, isPaused, pausedRemainingSeconds, extraTimeMinutes, serverOffsetMs, nowTickMs],
  );

  return {
    seconds,
    isExpired: !untimed && !isPaused && Boolean(endsAt) && seconds <= 0,
    isPaused: Boolean(isPaused),
    isUntimed: untimed,
    timerState,
  };
}
