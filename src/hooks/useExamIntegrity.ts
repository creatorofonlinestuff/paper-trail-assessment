import { useCallback, useEffect, useRef, useState } from 'react';

export interface IntegrityEvent {
  type: 'tab_blur' | 'window_blur' | 'large_paste' | 'lockdown_enter' | 'lockdown_exit';
  timestamp: string;
  questionId?: string;
  detail?: string;
}

export interface ExamIntegrityTelemetry {
  tabSwitches: number;
  largePastes: number;
  timePerQuestionSec: Record<string, number>;
  events: IntegrityEvent[];
  lockdownActive: boolean;
}

const DEFAULT_TELEMETRY: ExamIntegrityTelemetry = {
  tabSwitches: 0,
  largePastes: 0,
  timePerQuestionSec: {},
  events: [],
  lockdownActive: false,
};

function loadStoredTelemetry(storageKey: string): ExamIntegrityTelemetry {
  if (!storageKey || typeof window === 'undefined') return DEFAULT_TELEMETRY;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return DEFAULT_TELEMETRY;
    const parsed = JSON.parse(raw);
    return {
      tabSwitches: Number(parsed?.tabSwitches || 0),
      largePastes: Number(parsed?.largePastes || 0),
      timePerQuestionSec:
        parsed?.timePerQuestionSec && typeof parsed.timePerQuestionSec === 'object'
          ? parsed.timePerQuestionSec
          : {},
      events: Array.isArray(parsed?.events) ? parsed.events.slice(-100) : [],
      lockdownActive: Boolean(parsed?.lockdownActive),
    };
  } catch {
    return DEFAULT_TELEMETRY;
  }
}

export function useExamIntegrity(options: {
  enabled: boolean;
  storageKey: string;
  activeQuestionId: string;
  lockdownPreferred?: boolean;
}) {
  const { enabled, storageKey, activeQuestionId, lockdownPreferred = false } = options;

  const [telemetry, setTelemetry] = useState<ExamIntegrityTelemetry>(() =>
    loadStoredTelemetry(storageKey),
  );
  const lastBlurAtRef = useRef<number>(0);

  // Re-hydrate when storageKey changes (e.g., new attempt loaded)
  useEffect(() => {
    setTelemetry(loadStoredTelemetry(storageKey));
  }, [storageKey]);

  // Persist telemetry to localStorage
  useEffect(() => {
    if (!storageKey || typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(telemetry));
    } catch {
      // ignore quota errors
    }
  }, [storageKey, telemetry]);

  const appendEvent = useCallback((ev: IntegrityEvent, incrementField?: 'tabSwitches' | 'largePastes') => {
    setTelemetry((prev) => ({
      ...prev,
      tabSwitches: incrementField === 'tabSwitches' ? prev.tabSwitches + 1 : prev.tabSwitches,
      largePastes: incrementField === 'largePastes' ? prev.largePastes + 1 : prev.largePastes,
      events: [...prev.events.slice(-99), ev],
    }));
  }, []);

  // Silent tab-blur / window-focus tracking
  useEffect(() => {
    if (!enabled) return;

    const recordSwitch = (type: 'tab_blur' | 'window_blur', detail: string) => {
      const now = Date.now();
      if (now - lastBlurAtRef.current < 500) return;
      lastBlurAtRef.current = now;
      appendEvent(
        {
          type,
          timestamp: new Date(now).toISOString(),
          questionId: activeQuestionId || undefined,
          detail,
        },
        'tabSwitches',
      );
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        recordSwitch('tab_blur', 'Document visibility hidden');
      }
    };
    const onWindowBlur = () => {
      recordSwitch('window_blur', 'Window focus lost');
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [enabled, activeQuestionId, appendEvent]);

  // Silent large external paste tracking (>= 35 chars)
  useEffect(() => {
    if (!enabled) return;

    const onPaste = (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData('text/plain') || '';
      if (text.trim().length >= 35) {
        appendEvent(
          {
            type: 'large_paste',
            timestamp: new Date().toISOString(),
            questionId: activeQuestionId || undefined,
            detail: `Pasted ${text.trim().length} characters`,
          },
          'largePastes',
        );
      }
    };

    document.addEventListener('paste', onPaste, true);
    return () => document.removeEventListener('paste', onPaste, true);
  }, [enabled, activeQuestionId, appendEvent]);

  // Active time spent per question (1s tick when tab is visible)
  useEffect(() => {
    if (!enabled || !activeQuestionId) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setTelemetry((prev) => ({
        ...prev,
        timePerQuestionSec: {
          ...prev.timePerQuestionSec,
          [activeQuestionId]: (prev.timePerQuestionSec[activeQuestionId] || 0) + 1,
        },
      }));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [enabled, activeQuestionId]);

  const enterLockdownMode = useCallback(async () => {
    setTelemetry((prev) => ({
      ...prev,
      lockdownActive: true,
      events: [
        ...prev.events.slice(-99),
        { type: 'lockdown_enter', timestamp: new Date().toISOString(), detail: 'Papertrail Lockdown enabled' },
      ],
    }));
    if (lockdownPreferred && typeof document !== 'undefined' && document.documentElement.requestFullscreen) {
      try {
        if (!document.fullscreenElement) {
          await document.documentElement.requestFullscreen();
        }
      } catch {
        // Fullscreen may be blocked if not triggered by direct gesture; lockdown telemetry still active
      }
    }
  }, [lockdownPreferred]);

  const exitLockdownMode = useCallback(async () => {
    setTelemetry((prev) => ({
      ...prev,
      lockdownActive: false,
      events: [
        ...prev.events.slice(-99),
        { type: 'lockdown_exit', timestamp: new Date().toISOString(), detail: 'Papertrail Lockdown exited' },
      ],
    }));
    if (typeof document !== 'undefined' && document.fullscreenElement && document.exitFullscreen) {
      try {
        await document.exitFullscreen();
      } catch {
        // ignore
      }
    }
  }, []);

  return {
    telemetry,
    enterLockdownMode,
    exitLockdownMode,
  };
}
