import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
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
import { Calendar, Check, Eye, Minus, Palette, RotateCcw, TrendingDown, TrendingUp, X } from 'lucide-react';
import {
  RawStudentAttempt,
  SAMPLE_TEA_TREND_ATTEMPTS,
  TREND_DATE_RANGE_OPTIONS,
  TREND_SERIES_COLORS,
  TrendDateRange,
  buildSubjectTrendsModel,
  isValidHexColor,
  readSubjectColorMap,
  writeSubjectColorMap,
} from '../lib/subjectTrends';

interface SubjectTrendsWidgetProps {
  attempts: RawStudentAttempt[];
  studentId?: string;
}

const MODAL_COLOR_SWATCHES = [
  '#E5A93C', // Warm Gold
  '#60C3B4', // Seafoam Teal
  '#AD5C91', // Plum Orchid
  '#419433', // Botanical Green
  '#BB7135', // Burnished Copper
  '#68A3C0', // Harbor Blue
  '#EC9393', // Soft Coral
  '#0C767D', // Deep Petrol
  '#C464C2', // Velvet Orchid
  '#DEE87D', // Citron Silk
];

export function SubjectTrendsWidget({ attempts, studentId = 'local' }: SubjectTrendsWidgetProps) {
  const [selectedSubject, setSelectedSubject] = useState<string>('all');
  const [dateRange, setDateRange] = useState<TrendDateRange>('all');
  const [customStart, setCustomStart] = useState<string>('2026-09-01');
  const [customEnd, setCustomEnd] = useState<string>('2026-12-06');
  const [previewSample, setPreviewSample] = useState(false);
  const [colorModalOpen, setColorModalOpen] = useState(false);
  const [colorMap, setColorMap] = useState<Record<string, string>>(() => readSubjectColorMap(studentId));
  const [draftColors, setDraftColors] = useState<Record<string, string>>({});
  const [draftHexInputs, setDraftHexInputs] = useState<Record<string, string>>({});

  useEffect(() => {
    setColorMap(readSubjectColorMap(studentId));
  }, [studentId]);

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
        customStart: dateRange === 'custom' ? customStart : undefined,
        customEnd: dateRange === 'custom' ? customEnd : undefined,
        colorMap,
        // Anchor sample preview to Dec 6, 2026 so date ranges always show meaningful slices
        nowMs: showingSample ? Date.UTC(2026, 11, 6, 12, 0, 0) : Date.now(),
      }),
    [activeSource, dateRange, customStart, customEnd, colorMap, showingSample],
  );

  const openColorModal = () => {
    const initialDraft: Record<string, string> = {};
    const initialInputs: Record<string, string> = {};
    model.allSubjects.forEach((subject, idx) => {
      const hex = (colorMap[subject] || TREND_SERIES_COLORS[idx % TREND_SERIES_COLORS.length]).toUpperCase();
      initialDraft[subject] = hex;
      initialInputs[subject] = hex;
    });
    setDraftColors(initialDraft);
    setDraftHexInputs(initialInputs);
    setColorModalOpen(true);
  };

  useEffect(() => {
    if (!colorModalOpen) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setColorModalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [colorModalOpen]);

  const setDraftSubjectHex = (subject: string, rawValue: string) => {
    const upper = rawValue.trim().toUpperCase();
    const withHash = upper && !upper.startsWith('#') ? `#${upper}` : upper;
    setDraftHexInputs((prev) => ({ ...prev, [subject]: withHash }));
    if (isValidHexColor(withHash)) {
      setDraftColors((prev) => ({ ...prev, [subject]: withHash }));
    }
  };

  const resetDraftColors = () => {
    const defaults: Record<string, string> = {};
    model.allSubjects.forEach((subject, idx) => {
      defaults[subject] = TREND_SERIES_COLORS[idx % TREND_SERIES_COLORS.length].toUpperCase();
    });
    setDraftColors(defaults);
    setDraftHexInputs(defaults);
  };

  const saveColorTheme = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const next: Record<string, string> = { ...colorMap };
    model.allSubjects.forEach((subject, idx) => {
      const defaultHex = TREND_SERIES_COLORS[idx % TREND_SERIES_COLORS.length].toUpperCase();
      const chosen = (draftColors[subject] || defaultHex).toUpperCase();
      if (isValidHexColor(chosen)) {
        if (chosen === defaultHex) {
          delete next[subject];
        } else {
          next[subject] = chosen;
        }
      }
    });
    setColorMap(next);
    writeSubjectColorMap(studentId, next);
    setColorModalOpen(false);
  };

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

  const rangeLabel = useMemo(() => {
    if (dateRange === 'custom') {
      if (customStart && customEnd) return `${customStart} → ${customEnd}`;
      if (customStart) return `From ${customStart}`;
      if (customEnd) return `Until ${customEnd}`;
      return 'Custom Range';
    }
    return TREND_DATE_RANGE_OPTIONS.find((opt) => opt.id === dateRange)?.label || 'All time';
  }, [dateRange, customStart, customEnd]);

  const hasInvalidDraftHex = useMemo(
    () =>
      model.allSubjects.some((subject) => {
        const val = draftHexInputs[subject];
        return val !== undefined && !isValidHexColor(val);
      }),
    [draftHexInputs, model.allSubjects],
  );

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

              {dateRange === 'custom' && (
                <div className="trends-custom-range" aria-label="Custom date range inputs">
                  <label className="trends-date-field">
                    <span>From</span>
                    <input
                      type="date"
                      value={customStart}
                      onChange={(e) => setCustomStart(e.target.value)}
                      aria-label="Custom range start date"
                    />
                  </label>
                  <label className="trends-date-field">
                    <span>To</span>
                    <input
                      type="date"
                      value={customEnd}
                      onChange={(e) => setCustomEnd(e.target.value)}
                      aria-label="Custom range end date"
                    />
                  </label>
                </div>
              )}

              <button
                type="button"
                className={`button secondary small trends-color-toggle ${colorModalOpen ? 'active' : ''}`}
                aria-haspopup="dialog"
                aria-expanded={colorModalOpen}
                onClick={openColorModal}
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

      {colorModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="modal-backdrop"
            style={{ position: 'fixed', inset: 0, zIndex: 1200 }}
            role="presentation"
            onClick={() => setColorModalOpen(false)}
          >
          <form
            className="modal-dialog trends-color-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Configure TEA subject colors"
            onClick={(e) => e.stopPropagation()}
            onSubmit={saveColorTheme}
          >
            <div className="modal-head">
              <div>
                <div className="eyebrow" style={{ marginBottom: 4 }}>CHART APPEARANCE</div>
                <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Palette size={17} /> Subject color theme
                </h2>
                <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                  Assign custom hex colors to each TEA subject line. Saved automatically for your profile.
                </p>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Close subject color configuration modal"
                onClick={() => setColorModalOpen(false)}
              >
                <X size={16} />
              </button>
            </div>

            <div className="trends-color-modal-list">
              {model.allSubjects.map((subject, idx) => {
                const defaultHex = TREND_SERIES_COLORS[idx % TREND_SERIES_COLORS.length].toUpperCase();
                const activeHex = draftColors[subject] || defaultHex;
                const rawInput = draftHexInputs[subject] ?? activeHex;
                const valid = isValidHexColor(rawInput);
                return (
                  <div key={subject} className="trends-color-modal-row">
                    <div className="trends-color-modal-meta">
                      <span
                        className="trends-color-preview-chip"
                        style={{ backgroundColor: activeHex }}
                        aria-hidden="true"
                      />
                      <div>
                        <strong className="trends-color-modal-subject">{subject}</strong>
                        <span className="muted" style={{ fontSize: 11.5, display: 'block' }}>
                          Default {defaultHex}
                        </span>
                      </div>
                    </div>

                    <div className="trends-color-modal-controls">
                      <div className="trends-swatch-list" role="group" aria-label={`Preset colors for ${subject}`}>
                        {MODAL_COLOR_SWATCHES.map((swatch) => (
                          <button
                            key={swatch}
                            type="button"
                            className={`trends-swatch-btn ${activeHex.toUpperCase() === swatch.toUpperCase() ? 'selected' : ''}`}
                            style={{ backgroundColor: swatch }}
                            title={`Set ${subject} to ${swatch}`}
                            aria-label={`Set ${subject} color to ${swatch}`}
                            onClick={() => setDraftSubjectHex(subject, swatch)}
                          />
                        ))}
                      </div>

                      <div className="trends-hex-input-group">
                        <label className="trends-color-picker-wrap" title={`Pick custom color for ${subject}`}>
                          <input
                            type="color"
                            value={activeHex}
                            aria-label={`Color picker for ${subject}`}
                            onChange={(e) => setDraftSubjectHex(subject, e.target.value)}
                          />
                        </label>
                        <input
                          type="text"
                          className={`trends-hex-text-input ${valid ? '' : 'invalid'}`}
                          value={rawInput}
                          maxLength={7}
                          spellCheck={false}
                          aria-label={`Hex color code for ${subject}`}
                          placeholder="#E5A93C"
                          onChange={(e) => setDraftSubjectHex(subject, e.target.value)}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {hasInvalidDraftHex && (
              <p className="trends-hex-error" role="alert">
                Enter valid 6-digit hex codes like <code>#E5A93C</code> or <code>#60C3B4</code>.
              </p>
            )}

            <div className="modal-actions trends-color-modal-actions">
              <button
                type="button"
                className="button quiet small"
                onClick={resetDraftColors}
              >
                <RotateCcw size={13} /> Reset defaults
              </button>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => setColorModalOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="button primary"
                  disabled={hasInvalidDraftHex}
                >
                  <Check size={14} /> Save colors
                </button>
              </div>
            </div>
          </form>
        </div>,
          document.body,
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
