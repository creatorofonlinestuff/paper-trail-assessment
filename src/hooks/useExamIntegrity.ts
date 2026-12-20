import { useCallback, useEffect, useRef, useState } from 'react';
import type { WorkspaceClient } from '../lib/cloudClient';
import { loadIntegrityEngine, typescriptIntegrityEngine, type IntegrityEngine } from '../lib/integrity/integrityEngine';
import { scoreAnomaly, type AnomalyReport, type KeystrokeSample } from '../lib/integrity/keystrokeChain';

const MAX_SNAPSHOTS = 200;
const MAX_SAMPLES = 500;

export interface IntegritySummary {
  engine: IntegrityEngine['name'];
  snapshots: number;
  anomaly: AnomalyReport;
}

export interface IntegrityReport extends IntegritySummary {
  headHash: string | null;
  chainVerified: boolean;
}

/**
 * Local authorship-integrity telemetry for an exam attempt.
 *
 * Snapshots are hash-chained locally and a single compact proctoring event is
 * sent on submission - no per-keystroke network traffic.
 */
export function useExamIntegrity(options: {
  attemptId: string;
  workspace: WorkspaceClient;
  enabled?: boolean;
}): {
  summary: IntegritySummary;
  recordAnswerSnapshot: (snapshot: unknown) => void;
  recordInputSample: (addedChars: number, removedChars?: number) => void;
  recordPaste: (chars: number) => void;
  noteRemappedKeystroke: () => void;
  flushIntegrityReport: () => Promise<IntegrityReport>;
} {
  const { attemptId, workspace, enabled = true } = options;
  const engineRef = useRef<IntegrityEngine>(typescriptIntegrityEngine);
  const snapshotsRef = useRef<string[]>([]);
  const samplesRef = useRef<KeystrokeSample[]>([]);
  const lastSampleAtRef = useRef<number>(Date.now());
  const pendingRemapRef = useRef<number>(0);
  const [summary, setSummary] = useState<IntegritySummary>({
    engine: 'typescript',
    snapshots: 0,
    anomaly: scoreAnomaly([]),
  });

  useEffect(() => {
    let alive = true;
    loadIntegrityEngine().then((engine) => {
      if (!alive) return;
      engineRef.current = engine;
      setSummary((current) => ({ ...current, engine: engine.name }));
    });
    return () => {
      alive = false;
    };
  }, []);

  const refresh = useCallback(() => {
    setSummary({
      engine: engineRef.current.name,
      snapshots: snapshotsRef.current.length,
      anomaly: engineRef.current.scoreAnomaly(samplesRef.current),
    });
  }, []);

  const recordAnswerSnapshot = useCallback(
    (snapshot: unknown) => {
      if (!enabled) return;
      const text = typeof snapshot === 'string' ? snapshot : JSON.stringify(snapshot ?? null);
      if (!text || text.length < 2) return;
      snapshotsRef.current.push(text.slice(0, 20_000));
      if (snapshotsRef.current.length > MAX_SNAPSHOTS) snapshotsRef.current.shift();
      refresh();
    },
    [enabled, refresh],
  );

  /**
   * Called by the key-remap hook for every hardware-remapped keystroke. The
   * next small input sample is tagged as remapped so W1 keystroke dynamics
   * never treat a mechanical substitution as biometric drift.
   */
  const noteRemappedKeystroke = useCallback(() => {
    pendingRemapRef.current = Math.min(64, pendingRemapRef.current + 1);
  }, []);

  const recordInputSample = useCallback(
    (addedChars: number, removedChars = 0) => {
      if (!enabled) return;
      const now = Date.now();
      const elapsedMs = Math.max(0, now - lastSampleAtRef.current);
      lastSampleAtRef.current = now;
      const safeAdded = Math.max(0, Math.round(addedChars));
      const remapped = pendingRemapRef.current > 0 && safeAdded <= 3;
      if (remapped) pendingRemapRef.current -= 1;
      samplesRef.current.push({
        addedChars: safeAdded,
        removedChars: Math.max(0, Math.round(removedChars)),
        elapsedMs,
        ...(remapped ? { remapped: true } : {}),
      });
      if (samplesRef.current.length > MAX_SAMPLES) samplesRef.current.shift();
      refresh();
    },
    [enabled, refresh],
  );

  const recordPaste = useCallback(
    (chars: number) => {
      if (!enabled) return;
      samplesRef.current.push({ addedChars: Math.max(1, Math.round(chars)), removedChars: 0, elapsedMs: 40 });
      if (samplesRef.current.length > MAX_SAMPLES) samplesRef.current.shift();
      refresh();
    },
    [enabled, refresh],
  );

  const flushIntegrityReport = useCallback(async (): Promise<IntegrityReport> => {
    const engine = engineRef.current;
    const chain = await engine.buildChain(snapshotsRef.current);
    const chainVerified = await engine.verifyChain(snapshotsRef.current, chain);
    const anomaly = engine.scoreAnomaly(samplesRef.current);
    const report: IntegrityReport = {
      engine: engine.name,
      snapshots: snapshotsRef.current.length,
      anomaly,
      headHash: chain.at(-1) ?? null,
      chainVerified,
    };
    if (enabled && attemptId) {
      try {
        await workspace.logProctorEvent(attemptId, {
          event_type: 'integrity_chain',
          duration_seconds: 0,
          detail: `engine=${report.engine}; snapshots=${report.snapshots}; verified=${report.chainVerified}; paste=${report.anomaly.pasteBurst}; anomaly=${report.anomaly.score}; remapped=${report.anomaly.remappedSamples}; head=${String(report.headHash).slice(0, 16)}`,
        });
      } catch {
        // Integrity telemetry must never block a submission.
      }
    }
    return report;
  }, [attemptId, enabled, workspace]);

  return {
    summary,
    recordAnswerSnapshot,
    recordInputSample,
    recordPaste,
    noteRemappedKeystroke,
    flushIntegrityReport,
  };
}
