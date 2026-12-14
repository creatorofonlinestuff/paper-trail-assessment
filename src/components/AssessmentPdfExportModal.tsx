import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  FileDown,
  FileText,
  Grid3X3,
  ImagePlus,
  Link2,
  Printer,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  AssessmentPdfPreset,
  generateFormattedAssessmentPdf,
  triggerPdfDownload,
} from '../lib/assessmentPdfExport';
import {
  AchievementBand,
  AchievementScaleDefinition,
  BUILT_IN_ACHIEVEMENT_SCALES,
  evaluatePointsVsAchievement,
  getAchievementScaleById,
  loadSavedAchievementScale,
  persistAchievementScale,
  validateAchievementBands,
} from '../lib/achievementScale';
import {
  ACADEMIC_EMBLEM_OPTIONS,
  type AcademicEmblemId,
  convertLogoFileToPngDataUrl,
  loadSavedSchoolBranding,
  persistSchoolBranding,
} from '../lib/schoolBranding';
import { AcademicLogoMark } from './AcademicLogoMark';
import { Button, Field, Notice, Toggle } from './UI';

const PRESETS: Array<{
  id: AssessmentPdfPreset;
  label: string;
  detail: string;
  icon: React.ComponentType<{ size?: number }>;
}> = [
  {
    id: 'student_copy',
    label: 'Clean student copy',
    detail: 'Questions, candidate box & lined answer spaces only.',
    icon: FileText,
  },
  {
    id: 'teacher_copy',
    label: 'Teacher copy',
    detail: 'Questions, answer key, mark scheme & rubric mapping.',
    icon: CheckCircle2,
  },
  {
    id: 'results_report',
    label: 'Results report',
    detail: 'Separate Raw Points report & Achievement-Level report.',
    icon: Award,
  },
  {
    id: 'matrix_only',
    label: 'Matrix only',
    detail: 'Compact printable landscape grading matrix.',
    icon: Grid3X3,
  },
  {
    id: 'branded_export',
    label: 'Branded export',
    detail: 'Full paper, mark scheme, matrix & custom accent colour.',
    icon: Sparkles,
  },
];

export function AssessmentPdfExportModal({
  open,
  onClose,
  assessment,
  questions,
  criteria = [],
  attempts = [],
  defaultPreset = 'teacher_copy',
  authorName = '',
  institutionName = 'Papertrail Academic Studio',
  onExported,
}: {
  open: boolean;
  onClose: () => void;
  assessment: Record<string, any> | null;
  questions: Array<Record<string, any>>;
  criteria?: Array<Record<string, any>>;
  attempts?: Array<Record<string, any>>;
  defaultPreset?: AssessmentPdfPreset;
  authorName?: string;
  institutionName?: string;
  onExported?: (filename: string) => void;
}) {
  const [savedBranding] = useState(() => loadSavedSchoolBranding(institutionName));
  const [preset, setPreset] = useState<AssessmentPdfPreset>(defaultPreset);
  const [scale, setScale] = useState<AchievementScaleDefinition>(() =>
    loadSavedAchievementScale(assessment?.id),
  );
  const [showBandEditor, setShowBandEditor] = useState(false);
  const [sampleScorePct, setSampleScorePct] = useState(68);
  const [versionLabel, setVersionLabel] = useState('v1.0');
  const [brandName, setBrandName] = useState(savedBranding.schoolName);
  const [departmentLine, setDepartmentLine] = useState(savedBranding.departmentLine);
  const [emblemId, setEmblemId] = useState<AcademicEmblemId>(savedBranding.emblemId);
  const [logoDataUrl, setLogoDataUrl] = useState(savedBranding.logoDataUrl);
  const [accentHex, setAccentHex] = useState(savedBranding.accentHex || '#1C2E4A');
  const [showGovernanceFooter, setShowGovernanceFooter] = useState(savedBranding.showGovernanceFooter);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [permittedMaterials, setPermittedMaterials] = useState(
    'Blue/black pen, ruler, calculator (where permitted by subject rules).',
  );
  const [invigilatorNotes, setInvigilatorNotes] = useState('');
  const [teacherComment, setTeacherComment] = useState('');
  const [strengths, setStrengths] = useState('');
  const [gaps, setGaps] = useState('');
  const [nextActions, setNextActions] = useState('');
  const [includeDigitalLink, setIncludeDigitalLink] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setPreset(defaultPreset);
      setScale(loadSavedAchievementScale(assessment?.id));
      const latest = loadSavedSchoolBranding(institutionName);
      setBrandName(latest.schoolName);
      setDepartmentLine(latest.departmentLine);
      setEmblemId(latest.emblemId);
      setLogoDataUrl(latest.logoDataUrl);
      setAccentHex(latest.accentHex);
      setShowGovernanceFooter(latest.showGovernanceFooter);
      setError('');
    }
  }, [open, assessment?.id, defaultPreset, institutionName]);

  useEffect(() => {
    persistSchoolBranding({
      schoolName: brandName,
      departmentLine,
      emblemId,
      logoDataUrl,
      accentHex,
      showGovernanceFooter,
    });
  }, [brandName, departmentLine, emblemId, logoDataUrl, accentHex, showGovernanceFooter]);

  const totalPoints = useMemo(() => {
    const sum = questions.reduce((acc, q) => acc + (Number(q?.marks ?? q?.max_marks ?? 0) || 0), 0);
    return Number(assessment?.total_marks ?? assessment?.marks ?? sum) || sum || 25;
  }, [assessment, questions]);

  const bandIssues = useMemo(() => validateAchievementBands(scale.bands), [scale.bands]);
  const sampleEarned = Math.round((sampleScorePct / 100) * totalPoints);
  const sampleEval = useMemo(
    () => evaluatePointsVsAchievement(sampleEarned, totalPoints, scale),
    [sampleEarned, totalPoints, scale],
  );

  const digitalUrl = useMemo(() => {
    if (typeof window === 'undefined') return '';
    const code = assessment?.code ? `/?code=${encodeURIComponent(String(assessment.code))}` : '';
    return `${window.location.origin}${code}`;
  }, [assessment?.code]);

  if (!open || !assessment) return null;

  const updateBand = (index: number, patch: Partial<AchievementBand>) => {
    setScale((prev) => ({
      ...prev,
      bands: prev.bands.map((b, i) => (i === index ? { ...b, ...patch } : b)),
    }));
  };

  const handleSaveScale = () => {
    if (bandIssues.length > 0) {
      setError(bandIssues[0]);
      return;
    }
    persistAchievementScale(scale, assessment?.id);
    setError('');
  };

  const handleExport = async () => {
    if (bandIssues.length > 0) {
      setError(`Fix achievement band mapping first: ${bandIssues[0]}`);
      return;
    }
    setBusy(true);
    setError('');
    try {
      persistAchievementScale(scale, assessment?.id);
      const { bytes, filename } = await generateFormattedAssessmentPdf(assessment, questions, {
        preset,
        scale,
        versionLabel,
        institutionName: brandName,
        departmentLine,
        emblemId,
        logoDataUrl,
        showGovernanceFooter,
        authorName,
        accentHex,
        permittedMaterials,
        invigilatorNotes,
        teacherComment,
        strengths,
        gaps,
        nextActions,
        includeDigitalLink,
        digitalUrl,
        criteria: criteria.map((c) => ({
          id: c.id,
          name: c.name || c.title,
          max_marks: Number(c.max_marks ?? c.max_score ?? 8),
          weighting: c.weighting || 'Equal',
          descriptor: c.descriptor || c.description || '',
        })),
        attempts: attempts.map((a) => ({
          id: a.id,
          student_name: a.student_name || a.display_name || a.guest_name || 'Student',
          marks_awarded: Number(a.marks_awarded ?? a.total_score ?? a.score ?? 0),
          total_marks: Number(a.total_marks ?? totalPoints),
          status: a.status || 'submitted',
          comment: a.teacher_comment || '',
        })),
      });
      triggerPdfDownload(bytes, filename);
      onExported?.(filename);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build PDF.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="pt-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Export formatted PDF"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="pt-modal-sheet pt-pdf-export-modal">
        <div className="pt-modal-header">
          <div>
            <div className="eyebrow">PRINT-READY DOCUMENT EXPORT</div>
            <h2>Export assessment &amp; grading matrix as PDF</h2>
            <p className="muted-copy">
              {assessment.title || 'Untitled Assessment'} · {questions.length} Qs · {totalPoints} raw points
            </p>
          </div>
          <button type="button" className="icon-button" aria-label="Close export modal" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {error && (
          <Notice tone="error" onClose={() => setError('')}>
            {error}
          </Notice>
        )}

        <div className="pt-modal-body">
          <div className="eyebrow">1 · CHOOSE EXPORT PRESET</div>
          <div className="pdf-preset-grid">
            {PRESETS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  type="button"
                  key={item.id}
                  className={'pdf-preset-card ' + (preset === item.id ? 'selected' : '')}
                  onClick={() => setPreset(item.id)}
                >
                  <div className="pdf-preset-top">
                    <Icon size={16} />
                    <strong>{item.label}</strong>
                  </div>
                  <span>{item.detail}</span>
                </button>
              );
            })}
          </div>

          <div className="dual-score-callout">
            <div className="dual-score-callout-head">
              <div>
                <div className="eyebrow">2 · POINTS VS. ACHIEVEMENT LEVELS (ALWAYS SEPARATE)</div>
                <strong>Transparent mapping preview</strong>
                <p className="muted-copy">
                  Points are raw marks earned on the paper. Achievement levels interpret those marks against qualitative
                  criteria — never silently merged.
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setShowBandEditor((v) => !v)}
              >
                <SlidersHorizontal size={14} />
                {showBandEditor ? 'Hide band rules' : 'Edit mapping'}
              </Button>
            </div>

            <div className="dual-score-controls">
              <Field label="Achievement scale">
                <select
                  value={scale.id}
                  onChange={(e) => setScale(getAchievementScaleById(e.target.value))}
                >
                  {BUILT_IN_ACHIEVEMENT_SCALES.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={`Test score preview (${sampleScorePct}%)`}>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={sampleScorePct}
                  onChange={(e) => setSampleScorePct(Number(e.target.value))}
                />
              </Field>
            </div>

            <div className="dual-score-readout">
              <div className="dual-score-box">
                <small>RAW POINTS</small>
                <strong>{sampleEval.rawPointsLabel}</strong>
                <span>{sampleEval.percentageLabel} proportional</span>
              </div>
              <div className="dual-score-arrow" aria-hidden="true">→</div>
              <div className="dual-score-box">
                <small>ACHIEVEMENT LEVEL</small>
                <strong>
                  {sampleEval.achievementLabel} ({sampleEval.gradeCode})
                </strong>
                <span>{sampleEval.band?.descriptor || 'Select total marks > 0'}</span>
              </div>
            </div>
            <div className="dual-score-rule-note">{sampleEval.mappingRule}</div>

            {showBandEditor && (
              <div className="band-editor-wrap">
                <table className="quota-audit-table">
                  <thead>
                    <tr>
                      <th>Level label</th>
                      <th>Grade / Band</th>
                      <th>Min %</th>
                      <th>Max %</th>
                      <th>Descriptor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scale.bands.map((b, idx) => (
                      <tr key={b.id}>
                        <td>
                          <input
                            type="text"
                            value={b.label}
                            onChange={(e) => updateBand(idx, { label: e.target.value })}
                          />
                        </td>
                        <td>
                          <input
                            type="text"
                            value={b.gradeCode}
                            style={{ width: 78 }}
                            onChange={(e) => updateBand(idx, { gradeCode: e.target.value })}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={b.minPct}
                            style={{ width: 64 }}
                            onChange={(e) => updateBand(idx, { minPct: Number(e.target.value) })}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={b.maxPct}
                            style={{ width: 64 }}
                            onChange={(e) => updateBand(idx, { maxPct: Number(e.target.value) })}
                          />
                        </td>
                        <td>
                          <input
                            type="text"
                            value={b.descriptor}
                            onChange={(e) => updateBand(idx, { descriptor: e.target.value })}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {bandIssues.length > 0 && (
                  <p className="band-issue-text">{bandIssues.join(' · ')}</p>
                )}
                <div style={{ marginTop: '0.5rem', display: 'flex', justifyContent: 'flex-end' }}>
                  <Button type="button" variant="secondary" onClick={handleSaveScale}>
                    Save mapping for this assessment
                  </Button>
                </div>
              </div>
            )}
          </div>

          <div className="eyebrow" style={{ marginTop: '0.9rem' }}>
            3 · SCHOOL NAME, ACADEMIC LOGO HEADER &amp; PRINT DETAILS
          </div>

          <div
            className="pdf-letterhead-preview"
            data-testid="pdf-letterhead-preview"
            style={{ borderTopColor: /^#[0-9a-fA-F]{6}$/.test(accentHex) ? accentHex : '#1C2E4A' }}
          >
            <div className="pdf-letterhead-left">
              <AcademicLogoMark
                emblemId={emblemId}
                schoolName={brandName}
                accentHex={/^#[0-9a-fA-F]{6}$/.test(accentHex) ? accentHex : '#1C2E4A'}
                logoDataUrl={logoDataUrl}
                size={40}
              />
              <div className="pdf-letterhead-titles">
                <strong style={{ color: /^#[0-9a-fA-F]{6}$/.test(accentHex) ? accentHex : '#1C2E4A' }}>
                  {(brandName || 'Papertrail Academic Studio').toUpperCase()}
                </strong>
                {departmentLine && <span>{departmentLine}</span>}
              </div>
            </div>
            <div className="pdf-letterhead-right">
              <strong style={{ color: /^#[0-9a-fA-F]{6}$/.test(accentHex) ? accentHex : '#1C2E4A' }}>
                {PRESETS.find((p) => p.id === preset)?.label.toUpperCase()}
              </strong>
              <span>
                {[authorName, versionLabel || 'v1.0', 'Page 1'].filter(Boolean).join(' · ')}
              </span>
            </div>
          </div>

          <div className="pdf-meta-grid-2" style={{ marginTop: '0.65rem' }}>
            <Field label="School / academy name">
              <input
                type="text"
                data-testid="pdf-school-name-input"
                value={brandName}
                onChange={(e) => setBrandName(e.target.value)}
                placeholder="e.g. Westlake Preparatory Academy"
              />
            </Field>
            <Field label="Department / header subtitle">
              <input
                type="text"
                data-testid="pdf-department-input"
                value={departmentLine}
                onChange={(e) => setDepartmentLine(e.target.value)}
                placeholder="e.g. Department of Assessment & Sciences"
              />
            </Field>
          </div>

          <div className="pdf-logo-picker-block">
            <div className="pdf-logo-picker-head">
              <div>
                <strong>Academic logo header</strong>
                <small className="muted-copy">
                  Pick a vector school crest or upload your campus crest (PNG, JPG, WebP, or SVG). Saved automatically.
                </small>
              </div>
              <div className="pdf-logo-upload-actions">
                <label className="button secondary small" style={{ cursor: uploadingLogo ? 'wait' : 'pointer' }}>
                  <ImagePlus size={14} />
                  {uploadingLogo ? 'Processing…' : logoDataUrl ? 'Replace logo image' : 'Upload school logo'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    hidden
                    disabled={uploadingLogo}
                    data-testid="pdf-logo-upload-input"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      setUploadingLogo(true);
                      setError('');
                      try {
                        const pngUrl = await convertLogoFileToPngDataUrl(file);
                        setLogoDataUrl(pngUrl);
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Could not load school logo image.');
                      } finally {
                        setUploadingLogo(false);
                      }
                    }}
                  />
                </label>
                {logoDataUrl && (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setLogoDataUrl('')}
                    data-testid="pdf-logo-clear-btn"
                  >
                    <Trash2 size={13} /> Use vector crest
                  </Button>
                )}
              </div>
            </div>

            <div className="pdf-crest-grid" role="radiogroup" aria-label="Built-in academic emblem">
              {ACADEMIC_EMBLEM_OPTIONS.map((opt) => {
                const selected = !logoDataUrl && emblemId === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`pdf-crest-chip ${selected ? 'selected' : ''}`}
                    onClick={() => {
                      setLogoDataUrl('');
                      setEmblemId(opt.id);
                    }}
                    title={opt.description}
                  >
                    <AcademicLogoMark
                      emblemId={opt.id}
                      schoolName={brandName}
                      accentHex={/^#[0-9a-fA-F]{6}$/.test(accentHex) ? accentHex : '#1C2E4A'}
                      size={24}
                    />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pdf-meta-grid" style={{ marginTop: '0.65rem' }}>
            <Field label="Version label">
              <input
                type="text"
                value={versionLabel}
                onChange={(e) => setVersionLabel(e.target.value)}
                placeholder="v1.0"
              />
            </Field>
            <Field label="Print accent hex">
              <div className="hex-input-combo">
                <input
                  type="color"
                  value={/^#[0-9a-fA-F]{6}$/.test(accentHex) ? accentHex : '#1C2E4A'}
                  onChange={(e) => setAccentHex(e.target.value.toUpperCase())}
                />
                <input
                  type="text"
                  value={accentHex}
                  onChange={(e) => setAccentHex(e.target.value)}
                />
              </div>
            </Field>
            <Field label="Oversight footer">
              <Toggle
                label="Show human-confirmed note"
                checked={showGovernanceFooter}
                onChange={setShowGovernanceFooter}
              />
            </Field>
          </div>

          {(preset === 'student_copy' || preset === 'teacher_copy' || preset === 'branded_export') && (
            <div className="pdf-meta-grid-2">
              <Field label="Permitted materials">
                <input
                  type="text"
                  value={permittedMaterials}
                  onChange={(e) => setPermittedMaterials(e.target.value)}
                />
              </Field>
              {preset !== 'student_copy' && (
                <Field label="Invigilator notes (hidden on student copy)">
                  <input
                    type="text"
                    value={invigilatorNotes}
                    onChange={(e) => setInvigilatorNotes(e.target.value)}
                    placeholder="e.g. 5 min reading time before writing begins"
                  />
                </Field>
              )}
            </div>
          )}

          {(preset === 'results_report' || preset === 'branded_export' || preset === 'matrix_only') && (
            <div className="pdf-meta-grid-2">
              <Field label="Teacher summary comment (optional)">
                <input
                  type="text"
                  value={teacherComment}
                  onChange={(e) => setTeacherComment(e.target.value)}
                  placeholder="Overall performance overview..."
                />
              </Field>
              <Field label="Strengths (optional)">
                <input
                  type="text"
                  value={strengths}
                  onChange={(e) => setStrengths(e.target.value)}
                  placeholder="e.g. Strong evidence selection on Q2"
                />
              </Field>
              <Field label="Priority gaps (optional)">
                <input
                  type="text"
                  value={gaps}
                  onChange={(e) => setGaps(e.target.value)}
                  placeholder="e.g. Unit conversions & second-derivative check"
                />
              </Field>
              <Field label="Next learning actions (optional)">
                <input
                  type="text"
                  value={nextActions}
                  onChange={(e) => setNextActions(e.target.value)}
                  placeholder="e.g. Complete 10-min Chain Rule sprint"
                />
              </Field>
            </div>
          )}

          <div className="pdf-link-toggle">
            <Toggle
              label="Include QR badge & short link to digital version"
              checked={includeDigitalLink}
              onChange={setIncludeDigitalLink}
            />
            {includeDigitalLink && digitalUrl && (
              <small className="muted-copy">
                <Link2 size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                {digitalUrl}
              </small>
            )}
          </div>
        </div>

        <div className="pt-modal-footer">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="primary" disabled={busy || bandIssues.length > 0} onClick={handleExport}>
            {busy ? <Printer size={15} /> : <FileDown size={15} />}
            {busy ? 'Generating PDF…' : `Download ${PRESETS.find((p) => p.id === preset)?.label} PDF`}
          </Button>
        </div>
      </div>
    </div>
  );
}
