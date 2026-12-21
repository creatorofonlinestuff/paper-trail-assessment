import React, { useMemo } from 'react';
import { Activity, Database, HardDrive, Radar } from 'lucide-react';
import { Badge, Popover, StatTile, Table, TBody, TD, TH, THead, TR } from './ui/pt-ui';
import { CountMinSketch, HyperLogLog, TDigest } from '../lib/math/streamingSketches';
import { buildGradebookMatrix } from '../lib/math/gradebookMatrix';
import { csrStats } from '../lib/math/csrMatrix';
import { createPcg64 } from '../lib/math/pcg64';

const CRITERIA = ['Knowledge', 'Analysis', 'Application', 'Evaluation', 'Communication'];

function cohortScores(): number[] {
  const generator = createPcg64('cohort-2026');
  return Array.from({ length: 96 }, () => {
    const gaussian = Math.sqrt(-2 * Math.log(Math.max(generator.next(), 1e-9))) * Math.cos(2 * Math.PI * generator.next());
    return Number(Math.max(12, Math.min(98, 62 + gaussian * 14)).toFixed(1));
  });
}

const MISCONCEPTIONS: Array<[string, number]> = [
  ['Confuses osmosis with diffusion', 47],
  ['Sign error in water potential', 31],
  ['Forgets ATP hydrolysis products', 22],
  ['Swaps hypertonic / hypotonic', 38],
  ['Ignores surface-area-to-volume ratio', 17],
  ['Treats active transport as passive', 12],
];

export function TeacherCohortTelemetry({
  databaseMode = 'degraded',
  outboxDepth = 3,
  className,
}: {
  databaseMode?: 'live' | 'degraded';
  outboxDepth?: number;
  className?: string;
}) {
  const scores = useMemo(cohortScores, []);

  const digest = useMemo(() => {
    const sketch = new TDigest({ compression: 120 });
    for (const score of scores) sketch.add(score);
    return sketch;
  }, [scores]);

  const curve = useMemo(
    () =>
      Array.from({ length: 50 }, (_, index) => {
        const q = (index + 1) / 50;
        return { q, value: digest.quantile(q) };
      }),
    [digest],
  );

  const misconceptions = useMemo(() => {
    const sketch = new CountMinSketch({ epsilon: 0.01, delta: 0.01, seed: 11 });
    for (const [label, count] of MISCONCEPTIONS) sketch.add(label, count);
    return MISCONCEPTIONS.map(([label]) => ({ label, estimate: sketch.estimate(label) })).sort(
      (left, right) => right.estimate - left.estimate || left.label.localeCompare(right.label),
    );
  }, []);

  const uniqueTakers = useMemo(() => {
    const hll = new HyperLogLog(10);
    for (const score of scores) hll.add(`student-${score}`);
    for (let index = 0; index < 20; index += 1) hll.add(`student-${scores[index % scores.length]}`);
    return { estimate: hll.estimate(), bytes: hll.byteLength() };
  }, [scores]);

  const gradebook = useMemo(() => {
    const generator = createPcg64('gradebook-wire');
    const students = Array.from({ length: 60 }, (_, student) => ({
      id: `student-${student}`,
      scores: Object.fromEntries(
        CRITERIA.map((criterion) => [criterion, generator.next() < 0.62 ? Math.round(generator.next() * 8) : 0]),
      ),
    }));
    return csrStats(buildGradebookMatrix(students, CRITERIA));
  }, []);

  const width = 360;
  const height = 110;
  const minScore = Math.min(...curve.map((point) => point.value));
  const maxScore = Math.max(...curve.map((point) => point.value));
  const span = maxScore - minScore || 1;
  const points = curve
    .map((point) => `${(point.q * width).toFixed(1)},${(height - ((point.value - minScore) / span) * (height - 14) - 7).toFixed(1)}`)
    .join(' ');

  return (
    <section className={`section-card ${className || ''}`} aria-label="Teacher cohort and sync diagnostics">
      <div className="section-heading">
        <div>
          <div className="eyebrow">
            <Radar size={13} /> COHORT &amp; SYNC DIAGNOSTICS
          </div>
          <h2>Where the class is, in one screen</h2>
          <p>Streaming sketches keep this panel sub-linear: no raw score arrays or student lists are shipped.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Badge tone={databaseMode === 'live' ? 'success' : 'warning'} title="Database connection mode">
            <Database size={11} /> DB {databaseMode}
          </Badge>
          <Badge tone={outboxDepth > 0 ? 'warning' : 'success'} title="Pending delta-outbox writes">
            <HardDrive size={11} /> Outbox {outboxDepth}
          </Badge>
          <Popover ariaLabel="How the telemetry is calculated" align="end" trigger={<button type="button" className="text-button">How this is calculated</button>}>
            <div className="pt-how-calc">
              <strong>Sketch-first telemetry</strong>
              <p>
                Grade percentiles come from a t-Digest (dense tails, ~1 KB), misconception counts from a Count-Min
                Sketch (never under-counts), unique takers from HyperLogLog (&lt;1.5 KB), and the gradebook payload from
                CSR compression. Database mode and outbox depth are read live; degraded mode keeps the rest of the panel.
              </p>
            </div>
          </Popover>
        </div>
      </div>

      <div className="pt-stat-row" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }}>
        <StatTile label="Median" value={digest.percentile(50).toFixed(1)} hint="t-Digest p50" tone="accent" />
        <StatTile label="p90" value={digest.percentile(90).toFixed(1)} hint="top decile" />
        <StatTile label="p99" value={digest.percentile(99).toFixed(1)} hint="tail" />
        <StatTile label="CSR payload" value={`${gradebook.bytes} B`} hint={`${gradebook.reductionPercent}% smaller`} tone="success" />
        <StatTile label="Unique takers" value={Math.round(uniqueTakers.estimate)} hint={`HLL ${uniqueTakers.bytes} B`} />
        <StatTile label="Cohort size" value={scores.length} hint="raw scores never leave" />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 18, marginTop: 16 }}>
        <div>
          <div className="eyebrow">
            <Activity size={12} /> SCORE DISTRIBUTION
          </div>
          <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} role="img" aria-label="Cohort score distribution from the t-Digest">
            <title>Cohort score distribution from the t-Digest</title>
            <line x1="0" y1={height - 7} x2={width} y2={height - 7} stroke="currentColor" opacity="0.2" strokeWidth="1" />
            <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
          </svg>
          <p className="muted small-note">
            Min {minScore.toFixed(1)} · max {maxScore.toFixed(1)} · {digest.centroidCount} centroids · median {digest.percentile(50).toFixed(1)}
          </p>
        </div>
        <div>
          <div className="eyebrow">TOP MISCONCEPTIONS</div>
          <Table>
            <THead>
              <TR>
                <TH>Misconception</TH>
                <TH>Est.</TH>
              </TR>
            </THead>
            <TBody>
              {misconceptions.slice(0, 5).map((entry) => (
                <TR key={entry.label}>
                  <TD>{entry.label}</TD>
                  <TD>
                    <Badge tone={entry.estimate >= 30 ? 'danger' : entry.estimate >= 20 ? 'warning' : 'neutral'}>{entry.estimate}</Badge>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <p className="muted small-note">Count-Min estimates are upper bounds; collisions only over-count.</p>
        </div>
      </div>
    </section>
  );
}
