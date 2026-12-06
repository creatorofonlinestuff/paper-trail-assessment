import React, { useEffect, useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Calendar, Eye, Minus, Palette, RotateCcw, TrendingDown, TrendingUp } from 'lucide-react';
import {
  RawStudentAttempt,
  SAMPLE_TEA_TREND_ATTEMPTS,
  TREND_DATE_RANGE_OPTIONS,
  TREND_SERIES_COLORS,
  TrendDateRange,
  buildSubjectTrendsModel,
  readSubjectColorMap,
  writeSubjectColorMap,
} from '../lib/subjectTrends';

interface SubjectTrendsWidgetProps {
  attempts: RawStudentAttempt[];
  studentId?: string;
}

export function SubjectTrendsWidget({ attempts, studentId = 'local' }: SubjectTrendsWidgetProps) {
  const [selectedSubject, setSelectedSubject] = useState<string>('all');
  const [dateRange, setDateRange] = useState<TrendDateRange>('all');
  const [previewSample, setPreviewSample] = useState(false);
  const [colorConfigOpen, setColorConfigOpen] = useState(false);
  const [colorMap, setColorMap] = useState<Record<string, string>>(() => readSubjectColorMap(studentId));

  useEffect(() => {
    setColorMap(readSubjectColorMap(studentId));
  }, [studentId]);

  const updateSubjectColor = (subject: string, hex: string) => {
    const normalized = hex.toUpperCase();
    setColorMap((prev) => {
      const next = { ...prev, [subject]: normalized };
      writeSubjectColorMap(studentId, next);
      return next;
    });
  };

  const resetSubjectColors = () => {
    setColorMap({});
    writeSubjectColorMap(studentId, {});
  };

  const realAllModel = useMemo(
    () => buildSubjectTrendsModel(attempts, { dateRange: 'all', colorMap }),
    [attempts, colorMap],
  );
  const showingSample = realAllModel.isEmpty && previewSample;
  const activeSource = showingSample ? SAMPLE_TEA_TREND_ATTEMPTS : attempts;

  const model = useMemo(
    () =>
      buildSubjectTrendsModel(activeSource, {
        dateRange,
        colorMap,
        // Anchor sample preview to Dec 6, 2026 so date ranges always show meaningful slices
        nowMs: showingSample ? Date.UTC(2026, 11, 6, 12, 0, 0) : Date.now(),
      }),
    [activeSource, dateRange, colorMap, showingSample],
  );

  useEffect(() => {
    if (selectedSubject !== 'all' && !model.subjects.some((s) => s.subject === selectedSubject)) {
      setSelectedSubject('all');
    }
  }, [model.subjects, selectedSubject]);

  const visibleSubjects = useMemo(() => {
    if (selectedSubject === 'all') return model.subjects;
    return model.subjects.filter((s) => s.subject === selectedSubject);
  }, [model.subjects, selectedSubject]);

  const activeSummary = useMemo(() => {
    if (selectedSubject === 'all') {
      return {
        avg: model.overallAveragePct,
        delta: model.overallDeltaPct,
        count: model.totalGraded,
      };
    }
    const found = model.subjects.find((s) => s.subject === selectedSubject);
    return found
      ? { avg: found.averagePct, delta: found.deltaPct, count: found.count }
      : { avg: model.overallAveragePct, delta: model.overallDeltaPct, count: model.totalGraded };
  }, [model, selectedSubject]);

  const rangeLabel =
    TREND_DATE_RANGE_OPTIONS.find((opt) => opt.id === dateRange)?.label || 'All time';

  return (
    <section className="section-card trends-widget" aria-label="TEA Subject Performance Trends">
      <div className="trends-widget-head">
        <div>
          <div className="eyebrow">PERFORMANCE TRENDS · TEA SUBJECTS</div>
          <h2 style={{ margin: '2px 0 4px' }}>Progress over time</h2>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            {showingSample
              ? `Sample trend (${rangeLabel}) · ${activeSummary.count} attempts · complete graded assessments to plot your own marks.`
              : model.isEmpty
                ? 'Your published assessment marks will appear here grouped by subject.'
                : model.isEmptyAfterFilter
                  ? `No graded attempts in "${rangeLabel}". Try expanding the date range.`
                  : `${rangeLabel} · ${activeSummary.count} graded ${activeSummary.count === 1 ? 'attempt' : 'attempts'} · ${activeSummary.avg}% average · ${
                      activeSummary.delta > 0
                        ? `+${activeSummary.delta}% improvement`
                        : activeSummary.delta < 0
                          ? `${activeSummary.delta}% change`
                          : 'steady pace'
                    }${model.bestSubject && selectedSubject === 'all' ? ` · strongest in ${model.bestSubject.subject}` : ''}`}
          </p>
        </div>

        <div className="trends-head-controls">
          {!model.isEmpty && (
            <>
              <label className="trends-range-select-wrap" aria-label="Select performance trend date range">
                <Calendar size={13} aria-hidden="true" />
                <select
                  className="trends-range-select"
                  value={dateRange}
                  onChange={(e) => setDateRange(e.target.value as TrendDateRange)}
                >
                  {TREND_DATE_RANGE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                className={`button secondary small trends-color-toggle ${colorConfigOpen ? 'active' : ''}`}
                aria-expanded={colorConfigOpen}
                onClick={() => setColorConfigOpen((prev) => !prev)}
              >
                <Palette size={13} /> Subject colors
              </button>
            </>
          )}

          {realAllModel.isEmpty && (
            <button
              type="button"
              className="button secondary small"
              onClick={() => {
                setPreviewSample((prev) => !prev);
                setSelectedSubject('all');
                setDateRange('all');
              }}
            >
              <Eye size={14} /> {previewSample ? 'Hide sample' : 'Preview sample trend'}
            </button>
          )}
        </div>
      </div>

      {colorConfigOpen && model.allSubjects.length > 0 && (
        <div className="trends-color-panel" role="region" aria-label="Customize TEA subject colors">
          <div className="trends-color-panel-head">
            <strong>Customize subject line colors</strong>
            <button
              type="button"
              className="button quiet small"
              onClick={resetSubjectColors}
              disabled={Object.keys(colorMap).length === 0}
            >
              <RotateCcw size={12} /> Reset defaults
            </button>
          </div>
          <div className="trends-color-grid">
            {model.allSubjects.map((subject, idx) => {
              const activeHex =
                colorMap[subject] || TREND_SERIES_COLORS[idx % TREND_SERIES_COLORS.length];
              return (
                <div key={subject} className="trends-color-row">
                  <div className="trends-color-subject">
                    <span className="trends-dot" style={{ backgroundColor: activeHex }} aria-hidden="true" />
                    <span>{subject}</span>
                  </div>
                  <div className="trends-swatch-list">
                    {TREND_SERIES_COLORS.slice(0, 6).map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        className={`trends-swatch-btn ${activeHex.toUpperCase() === swatch.toUpperCase() ? 'selected' : ''}`}
                        style={{ backgroundColor: swatch }}
                        title={`Set ${subject} to ${swatch}`}
                        aria-label={`Set ${subject} color to ${swatch}`}
                        onClick={() => updateSubjectColor(subject, swatch)}
                      />
                    ))}
                    <label className="trends-color-picker-wrap" title={`Pick custom color for ${subject}`}>
                      <input
                        type="color"
                        value={activeHex}
                        aria-label={`Custom hex color for ${subject}`}
                        onChange={(e) => updateSubjectColor(subject, e.target.value)}
                      />
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {model.isEmpty ? (
        <div className="trends-empty-state">
          <p style={{ margin: 0, fontWeight: 600 }}>No graded marks yet</p>
          <span className="muted" style={{ fontSize: 12.5 }}>
            Finish a practice paper or open assessment and wait for published results to track subject growth.
          </span>
        </div>
      ) : model.isEmptyAfterFilter ? (
        <div className="trends-empty-state">
          <p style={{ margin: 0, fontWeight: 600 }}>No graded attempts in {rangeLabel}</p>
          <span className="muted" style={{ fontSize: 12.5 }}>
            You have {model.totalUnfiltered} graded {model.totalUnfiltered === 1 ? 'attempt' : 'attempts'} outside this window.
          </span>
          <div style={{ marginTop: 8 }}>
            <button type="button" className="button secondary small" onClick={() => setDateRange('all')}>
              Show all time
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="trends-filter-row" role="tablist" aria-label="Filter by TEA subject">
            <button
              type="button"
              role="tab"
              aria-selected={selectedSubject === 'all'}
              className={`trends-filter-btn ${selectedSubject === 'all' ? 'active' : ''}`}
              onClick={() => setSelectedSubject('all')}
            >
              All subjects ({model.totalGraded})
            </button>
            {model.subjects.map((sub) => (
              <button
                key={sub.subject}
                type="button"
                role="tab"
                aria-selected={selectedSubject === sub.subject}
                className={`trends-filter-btn ${selectedSubject === sub.subject ? 'active' : ''}`}
                onClick={() => setSelectedSubject(sub.subject)}
              >
                <span className="trends-dot" style={{ backgroundColor: sub.color }} aria-hidden="true" />
                {sub.subject}
                <span className="trends-filter-delta">
                  {sub.deltaPct > 0 ? `+${sub.deltaPct}%` : `${sub.averagePct}%`}
                </span>
              </button>
            ))}
          </div>

          <div className="trends-chart-frame">
            <ResponsiveContainer width="100%" height={250}>
              <LineChart data={model.points} margin={{ top: 14, right: 16, left: -12, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: 'var(--muted)', fontSize: 11.5 }}
                  axisLine={{ stroke: 'var(--line)' }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 100]}
                  ticks={[0, 25, 50, 75, 100]}
                  tickFormatter={(v) => `${v}%`}
                  tick={{ fill: 'var(--muted)', fontSize: 11.5 }}
                  axisLine={false}
                  tickLine={false}
                />
                <ReferenceLine
                  y={70}
                  stroke="var(--line-strong)"
                  strokeDasharray="4 4"
                  label={{
                    value: 'Target 70%',
                    position: 'insideTopRight',
                    fill: 'var(--muted)',
                    fontSize: 10.5,
                  }}
                />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload || !payload.length) return null;
                    const row = payload[0]?.payload;
                    if (!row) return null;
                    return (
                      <div className="trends-tooltip">
                        <div className="trends-tooltip-title">{row.assessmentTitle}</div>
                        <div className="trends-tooltip-meta">
                          {row.subject} · {row.fullDate}
                        </div>
                        <div className="trends-tooltip-score">{row.pct}%</div>
                      </div>
                    );
                  }}
                />
                {visibleSubjects.map((sub) => (
                  <Line
                    key={sub.subject}
                    type="monotone"
                    dataKey={sub.subject}
                    name={sub.subject}
                    stroke={sub.color}
                    strokeWidth={2.5}
                    connectNulls
                    dot={{ r: 4, fill: sub.color, stroke: 'var(--surface)', strokeWidth: 2 }}
                    activeDot={{ r: 6, stroke: 'var(--surface)', strokeWidth: 2 }}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>

          <div className="trends-subject-strip">
            {model.subjects.map((sub) => (
              <div key={sub.subject} className="trends-subject-stat">
                <div className="trends-subject-name">
                  <span className="trends-dot" style={{ backgroundColor: sub.color }} aria-hidden="true" />
                  <strong>{sub.subject}</strong>
                </div>
                <div className="trends-subject-numbers">
                  <span>{sub.latestPct}% latest</span>
                  <span aria-hidden="true">·</span>
                  <span>{sub.averagePct}% avg</span>
                  <span aria-hidden="true">·</span>
                  <span className={`trends-delta-label ${sub.direction}`}>
                    {sub.direction === 'improving' ? (
                      <TrendingUp size={12} />
                    ) : sub.direction === 'needs_focus' ? (
                      <TrendingDown size={12} />
                    ) : (
                      <Minus size={12} />
                    )}
                    {sub.deltaPct > 0 ? `+${sub.deltaPct}%` : `${sub.deltaPct}%`}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
