import React, { useEffect, useMemo, useState } from 'react';
import * as d3 from 'd3';
import { AlertTriangle, BarChart3, RefreshCw, TrendingUp } from 'lucide-react';
import { WorkspaceClient } from '../lib/cloudClient';
import { messageOf } from '../lib/storageUtils';
import { Button, Empty, Notice, Stat } from './UI';

function D3BarChart({
  data,
  height = 220,
  valueSuffix = '',
  barColor = 'var(--action)',
  onSelectBar,
}: {
  data: Array<{ label: string; value: number; id?: string; sublabel?: string }>;
  height?: number;
  valueSuffix?: string;
  barColor?: string;
  onSelectBar?: (item: { label: string; value: number; id?: string }) => void;
}) {
  const width = 620;
  const margin = { top: 18, right: 16, bottom: 44, left: 40 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;

  const { xScale, yScale } = useMemo(() => {
    const xs = d3
      .scaleBand()
      .domain(data.map((d) => d.label))
      .range([0, innerW])
      .padding(0.28);
    const maxVal = Math.max(10, d3.max(data, (d) => d.value) || 100);
    const ys = d3.scaleLinear().domain([0, maxVal]).nice().range([innerH, 0]);
    return { xScale: xs, yScale: ys };
  }, [data, innerW, innerH]);

  if (!data.length) return null;
  const ticks = yScale.ticks(4);

  return (
    <svg
      className="analytics-d3-svg"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="Score distribution bar chart"
    >
      <g transform={`translate(${margin.left},${margin.top})`}>
        {ticks.map((t) => (
          <g key={t} transform={`translate(0,${yScale(t)})`}>
            <line x1={0} x2={innerW} stroke="var(--line)" strokeDasharray="3 3" />
            <text x={-8} y={4} textAnchor="end" fontSize="11" fill="var(--muted)">
              {t}
              {valueSuffix}
            </text>
          </g>
        ))}

        {data.map((d) => {
          const x = xScale(d.label) || 0;
          const bw = xScale.bandwidth();
          const y = yScale(d.value);
          const bh = Math.max(2, innerH - y);
          return (
            <g
              key={d.label}
              transform={`translate(${x},0)`}
              style={{ cursor: onSelectBar ? 'pointer' : 'default' }}
              onClick={() => onSelectBar?.(d)}
            >
              <rect x={0} y={y} width={bw} height={bh} rx={6} fill={barColor} opacity={0.9} />
              <text x={bw / 2} y={y - 5} textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--ink)">
                {d.value}
                {valueSuffix}
              </text>
              <text x={bw / 2} y={innerH + 18} textAnchor="middle" fontSize="11" fill="var(--muted)">
                {d.label.length > 14 ? d.label.slice(0, 13) + '…' : d.label}
              </text>
            </g>
          );
        })}
      </g>
    </svg>
  );
}

export function AnalyticsPanel({
  workspace,
  role,
  onOpenAssessment,
}: {
  workspace: WorkspaceClient;
  role: 'teacher' | 'student';
  onOpenAssessment?: (assessmentId: string) => void;
}) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = role === 'teacher' ? await workspace.getTeacherAnalytics() : await workspace.getStudentAnalytics();
      setData(res);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [workspace, role]);

  if (loading) {
    return (
      <div className="loading">
        <span className="spinner" /> Computing analytics…
      </div>
    );
  }

  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data) return <Empty title="No analytics available" text="Complete and grade assessments to unlock mastery charts." />;

  const summary = data.summary || {};
  const confidence = summary.sampleConfidence || { level: 'empty', cautionNote: '' };
  const distBars = (data.distribution || []).map((b: any) => ({
    label: b.range,
    value: Number(b.count || 0),
  }));

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">{role === 'teacher' ? 'COHORT INSIGHTS' : 'PERSONAL PROGRESS'}</div>
          <h1>{role === 'teacher' ? 'Examination Analytics' : 'My Learning Analytics'}</h1>
          <p>
            {role === 'teacher'
              ? 'Cohort score distributions, assessment averages, criterion strengths, and toughest question hotspots.'
              : 'Track your published score trajectory, subject mastery averages, and areas to revisit.'}
          </p>
        </div>
        <Button type="button" variant="secondary" onClick={load}>
          <RefreshCw size={15} /> Refresh
        </Button>
      </div>

      {confidence.cautionNote && (
        <div className={'analytics-confidence-banner ' + confidence.level}>
          <AlertTriangle size={15} />
          <span>{confidence.cautionNote}</span>
        </div>
      )}

      <div className="stat-row">
        {role === 'teacher' ? (
          <>
            <Stat value={summary.assessmentCount ?? 0} label="Assessments" icon={BarChart3} detail="Created papers" />
            <Stat value={summary.submittedCount ?? 0} label="Submitted scripts" icon={BarChart3} detail="Student submissions" />
            <Stat value={summary.gradedCount ?? 0} label="Graded scripts" icon={BarChart3} detail="Evaluated papers" />
            <Stat value={summary.averagePercent != null ? `${summary.averagePercent}%` : '—'} label="Cohort mean" icon={BarChart3} detail="Overall average" />
          </>
        ) : (
          <>
            <Stat value={summary.completedCount ?? 0} label="Completed papers" icon={BarChart3} detail="Submitted attempts" />
            <Stat value={summary.gradedVisibleCount ?? 0} label="Published results" icon={BarChart3} detail="Released marks" />
            <Stat value={summary.averagePercent != null ? `${summary.averagePercent}%` : '—'} label="Average score" icon={BarChart3} detail="Overall percentage" />
          </>
        )}
      </div>

      <div className="analytics-charts-grid">
        <section className="section-card">
          <div className="section-heading">
            <h3><BarChart3 size={16} /> Score Band Distribution</h3>
          </div>
          <D3BarChart data={distBars} barColor="var(--action)" />
        </section>

        {role === 'teacher' ? (
          <section className="section-card">
            <div className="section-heading">
              <h3><TrendingUp size={16} /> Average % by Assessment</h3>
            </div>
            {(data.byAssessment || []).filter((a: any) => a.average_percent != null).length > 0 ? (
              <D3BarChart
                data={(data.byAssessment || [])
                  .filter((a: any) => a.average_percent != null)
                  .slice(0, 8)
                  .map((a: any) => ({
                    id: a.id,
                    label: a.title,
                    value: Number(a.average_percent || 0),
                  }))}
                valueSuffix="%"
                barColor="var(--green)"
                onSelectBar={(item) => item.id && onOpenAssessment?.(item.id)}
              />
            ) : (
              <Empty title="No graded papers yet" text="Grade student responses to see assessment averages." />
            )}
          </section>
        ) : (
          <section className="section-card">
            <div className="section-heading">
              <h3><TrendingUp size={16} /> Subject Mastery</h3>
            </div>
            {(data.bySubject || []).length > 0 ? (
              <D3BarChart
                data={(data.bySubject || []).map((s: any) => ({
                  label: s.subject,
                  value: Number(s.average_percent || 0),
                }))}
                valueSuffix="%"
                barColor="var(--green)"
              />
            ) : (
              <Empty title="No subject mastery data yet" text="Published scores by subject will appear here." />
            )}
          </section>
        )}
      </div>

      {role === 'teacher' && (data.byCriterion || []).length > 0 && (
        <section className="section-card">
          <h3>Criterion Mastery Breakdown</h3>
          <div className="analytics-criterion-list">
            {(data.byCriterion || []).map((c: any) => (
              <div key={c.name} className="analytics-criterion-row">
                <div className="analytics-criterion-head">
                  <strong>{c.name}</strong>
                  <span>{c.average_percent}% ({c.entries} graded entries)</span>
                </div>
                <div className="analytics-meter-track">
                  <div className="analytics-meter-fill" style={{ width: `${Math.min(100, c.average_percent)}%` }} />
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {role === 'teacher' && (data.questionHeatmap || []).length > 0 && (
        <section className="section-card">
          <h3>Hardest Questions (Lowest Mastery First)</h3>
          <div className="analytics-heatmap-list">
            {(data.questionHeatmap || []).map((q: any) => (
              <div key={q.question_id} className="analytics-heat-row">
                <div>
                  <strong>{q.assessment_title} · Q {q.label}</strong>
                  <p className="muted">{q.prompt}</p>
                </div>
                <div className="analytics-heat-badge">
                  <strong>{q.average_percent}%</strong>
                  <span>{q.graded_count} graded · {q.max_marks}m</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
