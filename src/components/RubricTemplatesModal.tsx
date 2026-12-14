import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  Copy,
  Download,
  FileDown,
  FilePlus2,
  FileSpreadsheet,
  Loader2,
  Package,
  Plus,
  Search,
  Table2,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  RUBRIC_TEMPLATES,
  RubricFramework,
  RubricTagOverride,
  RubricTemplate,
  filterRubricTemplates,
  formatRubricAsMarkdownTable,
  formatRubricForAnswerKey,
  getRubricFrameworks,
  loadCustomRubricTemplates,
  loadRubricTagOverrides,
  mergeRubricTemplatesWithCustom,
  parseUploadedRubricText,
  saveCustomRubricTemplates,
  saveRubricTagOverrides,
} from '../lib/rubricTemplates';
import {
  downloadRubricCsv,
  downloadRubricPackageZip,
  downloadRubricPdf,
} from '../lib/rubricExport';
import { TeaStandardTagSuggestion, suggestRubricTeaTags } from '../lib/geminiClient';
import { useTeacherAvatar } from './TeacherAvatarWidget';
import { Button } from './UI';

interface RubricTemplatesModalProps {
  open: boolean;
  onClose: () => void;
  activeQuestionLabel?: string;
  hasActiveQuestion: boolean;
  onApplyToAnswerKey: (template: RubricTemplate, syncMarks: boolean) => void;
  onInsertRubricBlock: (template: RubricTemplate) => void;
  onInsertIntoPrompt: (template: RubricTemplate) => void;
  onImportCriteriaToPaper?: (template: RubricTemplate) => void;
  onExportSuccess?: (message: string) => void;
}

interface DraftRubricState {
  title: string;
  framework: RubricFramework;
  subject: string;
  gradeBand: string;
  standardCode: string;
  summary: string;
  traitName: string;
  bandsText: string;
  teaCodes: string[];
  learningObjectives: string[];
  tags: string[];
}

const EMPTY_DRAFT: DraftRubricState = {
  title: '',
  framework: 'TEA STAAR',
  subject: 'English / RLA',
  gradeBand: 'Grades 6–10',
  standardCode: '',
  summary: '',
  traitName: 'Primary Assessment Criterion',
  bandsText:
    '4: Exemplary — Thorough, accurate response anchored in specific evidence and clear reasoning.\n' +
    '3: Proficient — Sound understanding with relevant supporting evidence and minor gaps.\n' +
    '2: Developing — Partial understanding; limited or loosely explained evidence.\n' +
    '1: Emerging — Minimal attempt with weak connection to the prompt.\n' +
    '0: Insufficient — Blank, off-topic, or inaccurate.',
  teaCodes: [],
  learningObjectives: [],
  tags: ['custom'],
};

function parseDraftBands(text: string) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const parsed = lines
    .map((line, idx) => {
      const m = line.match(/^(\d+(?:\s*[–-]\s*\d+)?)\s*[:—–-]\s*(.+)$/);
      if (!m) {
        return {
          level: String(Math.max(0, lines.length - idx - 1)),
          points: Math.max(0, lines.length - idx - 1),
          title: `Band ${idx + 1}`,
          descriptor: line,
        };
      }
      const level = m[1].replace(/\s+/g, '');
      const rest = m[2].trim();
      const parts = rest.split(/\s*[—–-]\s+/);
      const numeric = Number(level.split(/[–-]/).pop());
      return {
        level,
        points: Number.isFinite(numeric) ? numeric : Math.max(0, lines.length - idx - 1),
        title: parts.length > 1 ? parts[0].trim() : `Level ${level}`,
        descriptor: parts.length > 1 ? parts.slice(1).join(' — ').trim() : rest,
      };
    })
    .filter((b) => b.descriptor);

  return parsed.length
    ? parsed
    : [
        { level: '2', points: 2, title: 'Complete', descriptor: 'Accurate response with explicit supporting evidence.' },
        { level: '1', points: 1, title: 'Partial', descriptor: 'Partially accurate response or incomplete evidence.' },
        { level: '0', points: 0, title: 'Insufficient', descriptor: 'Incorrect, missing, or off-topic.' },
      ];
}

export function RubricTemplatesModal({
  open,
  onClose,
  activeQuestionLabel,
  hasActiveQuestion,
  onApplyToAnswerKey,
  onInsertRubricBlock,
  onInsertIntoPrompt,
  onImportCriteriaToPaper,
  onExportSuccess,
}: RubricTemplatesModalProps) {
  const teacherAvatar = useTeacherAvatar();
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const [customTemplates, setCustomTemplates] = useState<RubricTemplate[]>(() =>
    loadCustomRubricTemplates(),
  );
  const [tagOverrides, setTagOverrides] = useState<Record<string, RubricTagOverride>>(() =>
    loadRubricTagOverrides(),
  );

  const [query, setQuery] = useState('');
  const [framework, setFramework] = useState<string>('all');
  const [subject, setSubject] = useState<string>('all');
  const [selectedId, setSelectedId] = useState<string>(RUBRIC_TEMPLATES[0].id);
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [syncMarks, setSyncMarks] = useState<boolean>(true);
  const [includeGradingSlip, setIncludeGradingSlip] = useState<boolean>(true);
  const [copiedId, setCopiedId] = useState<string>('');
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);
  const [exportingZip, setExportingZip] = useState<boolean>(false);
  const [exportStatus, setExportStatus] = useState<string>('');

  // Auto-tag state for selected template
  const [taggingId, setTaggingId] = useState<string>('');
  const [tagError, setTagError] = useState<string>('');
  const [suggestionsById, setSuggestionsById] = useState<
    Record<string, { suggestions: TeaStandardTagSuggestion[]; keywords: string[] }>
  >({});
  const [manualCodeInput, setManualCodeInput] = useState<string>('');

  // Create / Upload rubric drawer state
  const [creatingMode, setCreatingMode] = useState<boolean>(false);
  const [draft, setDraft] = useState<DraftRubricState>(EMPTY_DRAFT);
  const [draftTagging, setDraftTagging] = useState<boolean>(false);
  const [draftSuggestions, setDraftSuggestions] = useState<TeaStandardTagSuggestion[]>([]);
  const [draftError, setDraftError] = useState<string>('');

  const allTemplates = useMemo(
    () => mergeRubricTemplatesWithCustom(RUBRIC_TEMPLATES, customTemplates, tagOverrides),
    [customTemplates, tagOverrides],
  );

  const frameworks = useMemo(() => getRubricFrameworks(), []);
  const subjects = useMemo(
    () => Array.from(new Set(allTemplates.map((t) => t.subject))).sort(),
    [allTemplates],
  );

  const filtered = useMemo(
    () => filterRubricTemplates(allTemplates, { query, framework, subject }),
    [allTemplates, query, framework, subject],
  );

  const selectedTemplate = useMemo(
    () => filtered.find((t) => t.id === selectedId) || filtered[0] || null,
    [filtered, selectedId],
  );

  const exportTargets = useMemo(() => {
    if (checkedIds.length > 0) {
      return allTemplates.filter((t) => checkedIds.includes(t.id));
    }
    return selectedTemplate ? [selectedTemplate] : [];
  }, [allTemplates, checkedIds, selectedTemplate]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (creatingMode) setCreatingMode(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, creatingMode, onClose]);

  useEffect(() => {
    if (selectedTemplate && selectedTemplate.id !== selectedId) {
      setSelectedId(selectedTemplate.id);
    }
  }, [selectedTemplate, selectedId]);

  if (!open) return null;

  const toggleChecked = (id: string) => {
    setCheckedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const allVisibleChecked =
    filtered.length > 0 && filtered.every((t) => checkedIds.includes(t.id));

  const toggleAllVisible = () => {
    if (allVisibleChecked) {
      const visibleSet = new Set(filtered.map((t) => t.id));
      setCheckedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setCheckedIds((prev) => Array.from(new Set([...prev, ...filtered.map((t) => t.id)])));
    }
  };

  const showExportFeedback = (msg: string) => {
    setExportStatus(msg);
    onExportSuccess?.(msg);
    window.setTimeout(() => setExportStatus(''), 3400);
  };

  const handleExportCsv = () => {
    if (!exportTargets.length) return;
    const filename = downloadRubricCsv(exportTargets);
    showExportFeedback(
      `Exported ${exportTargets.length} ${exportTargets.length === 1 ? 'rubric' : 'rubrics'} to ${filename}`,
    );
  };

  const handleExportPdf = async () => {
    if (!exportTargets.length || exportingPdf) return;
    setExportingPdf(true);
    try {
      const filename = await downloadRubricPdf(exportTargets, {
        includeGradingSlip,
        teacherAvatar,
      });
      showExportFeedback(`Downloaded standalone PDF packet: ${filename}`);
    } catch {
      showExportFeedback('Could not generate PDF right now. Try CSV export instead.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleDownloadPackage = async () => {
    if (!exportTargets.length || exportingZip) return;
    setExportingZip(true);
    try {
      const filename = await downloadRubricPackageZip(exportTargets, {
        includeGradingSlip,
        teacherAvatar,
      });
      showExportFeedback(
        `Downloaded offline print package (${exportTargets.length} ${exportTargets.length === 1 ? 'rubric' : 'rubrics'}, PDF + CSV): ${filename}`,
      );
    } catch {
      showExportFeedback('Could not build ZIP package right now. Try PDF or CSV export.');
    } finally {
      setExportingZip(false);
    }
  };

  const handleCopyMarkdown = async (tpl: RubricTemplate) => {
    try {
      await navigator.clipboard.writeText(formatRubricAsMarkdownTable(tpl));
      setCopiedId(tpl.id);
      window.setTimeout(() => setCopiedId(''), 1800);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  const applyTagsToTemplate = (
    tplId: string,
    newCodes: string[],
    newObjectives: string[] = [],
    newKeywords: string[] = [],
  ) => {
    const cleanCodes = newCodes.map((c) => c.trim()).filter(Boolean);
    const cleanObjectives = newObjectives.map((o) => o.trim()).filter(Boolean);
    const cleanKeywords = newKeywords.map((k) => k.trim().toLowerCase()).filter(Boolean);

    setTagOverrides((prev) => {
      const existing = prev[tplId] || { teaCodes: [], learningObjectives: [], tags: [] };
      const next: Record<string, RubricTagOverride> = {
        ...prev,
        [tplId]: {
          teaCodes: Array.from(new Set([...existing.teaCodes, ...cleanCodes])),
          learningObjectives: Array.from(
            new Set([...existing.learningObjectives, ...cleanObjectives]),
          ),
          tags: Array.from(new Set([...existing.tags, ...cleanKeywords])),
        },
      };
      saveRubricTagOverrides(next);
      return next;
    });
  };

  const removeCodeFromTemplate = (tplId: string, code: string) => {
    setTagOverrides((prev) => {
      const existing = prev[tplId];
      if (!existing) return prev;
      const next: Record<string, RubricTagOverride> = {
        ...prev,
        [tplId]: {
          ...existing,
          teaCodes: existing.teaCodes.filter((c) => c !== code),
        },
      };
      saveRubricTagOverrides(next);
      return next;
    });
    setCustomTemplates((prev) => {
      const hasCustom = prev.some((t) => t.id === tplId && (t.teaCodes || []).includes(code));
      if (!hasCustom) return prev;
      const next = prev.map((t) =>
        t.id === tplId ? { ...t, teaCodes: (t.teaCodes || []).filter((c) => c !== code) } : t,
      );
      saveCustomRubricTemplates(next);
      return next;
    });
  };

  const handleAutoTagSelected = async (tpl: RubricTemplate) => {
    if (taggingId) return;
    setTaggingId(tpl.id);
    setTagError('');
    try {
      const result = await suggestRubricTeaTags({
        title: tpl.title,
        subject: tpl.subject,
        gradeBand: tpl.gradeBand,
        summary: tpl.summary,
        traits: tpl.traits.map((tr) => ({
          name: tr.name,
          maxPoints: tr.maxPoints,
          bands: tr.bands.map((b) => ({
            level: b.level,
            title: b.title,
            descriptor: b.descriptor,
          })),
        })),
      });
      setSuggestionsById((prev) => ({
        ...prev,
        [tpl.id]: result,
      }));
      if (!result.suggestions.length) {
        setTagError('No specific TEA standard codes were returned for this rubric.');
      }
    } catch (err: any) {
      setTagError(err?.message || 'Could not suggest TEA standard codes right now.');
    } finally {
      setTaggingId('');
    }
  };

  const handleUploadFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setDraftError('');
    try {
      const raw = await file.text();
      const parsed = parseUploadedRubricText(file.name, raw);
      const nextCustom = [parsed, ...customTemplates];
      setCustomTemplates(nextCustom);
      saveCustomRubricTemplates(nextCustom);
      setCreatingMode(false);
      setSelectedId(parsed.id);
      showExportFeedback(`Uploaded "${parsed.title}" to your rubric library.`);
      // Immediately suggest TEA standard codes for the uploaded rubric
      void handleAutoTagSelected(parsed);
    } catch (err: any) {
      setDraftError(err?.message || 'Could not read that rubric file. Use JSON, CSV, or plain text.');
    }
  };

  const handleSuggestDraftTags = async () => {
    if (!draft.title.trim()) {
      setDraftError('Enter a rubric title first so standard codes can be matched.');
      return;
    }
    setDraftTagging(true);
    setDraftError('');
    try {
      const bands = parseDraftBands(draft.bandsText);
      const maxPoints = bands.reduce((m, b) => Math.max(m, b.points), 0) || 4;
      const result = await suggestRubricTeaTags({
        title: draft.title.trim(),
        subject: draft.subject.trim(),
        gradeBand: draft.gradeBand.trim(),
        summary: draft.summary.trim(),
        traits: [
          {
            name: draft.traitName.trim() || 'Primary Assessment Criterion',
            maxPoints,
            bands,
          },
        ],
      });
      setDraftSuggestions(result.suggestions);
      if (result.keywords.length) {
        setDraft((prev) => ({
          ...prev,
          tags: Array.from(new Set([...prev.tags, ...result.keywords.map((k) => k.toLowerCase())])),
        }));
      }
    } catch (err: any) {
      setDraftError(err?.message || 'Could not suggest TEA standard codes right now.');
    } finally {
      setDraftTagging(false);
    }
  };

  const handleSaveDraftRubric = (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft.title.trim()) {
      setDraftError('Please enter a title for your rubric.');
      return;
    }
    const bands = parseDraftBands(draft.bandsText);
    const maxPoints = bands.reduce((m, b) => Math.max(m, b.points), 0) || 4;
    const newTemplate: RubricTemplate = {
      id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      title: draft.title.trim(),
      framework: draft.framework,
      standardCode:
        draft.standardCode.trim() ||
        (draft.teaCodes.length ? draft.teaCodes.slice(0, 2).join(' · ') : 'Custom Rubric'),
      subject: draft.subject.trim() || 'General',
      gradeBand: draft.gradeBand.trim() || 'Grades 6–12',
      totalPoints: maxPoints,
      summary:
        draft.summary.trim() ||
        `Custom educator rubric authored by ${teacherAvatar.displayName || 'Faculty'}.`,
      sourceReference: `Custom library · ${teacherAvatar.displayName || 'Educator'}`,
      tags: Array.from(new Set(['custom', ...draft.tags])),
      teaCodes: draft.teaCodes,
      learningObjectives: draft.learningObjectives,
      isCustom: true,
      traits: [
        {
          name: draft.traitName.trim() || 'Primary Assessment Criterion',
          maxPoints,
          bands,
        },
      ],
    };
    const nextCustom = [newTemplate, ...customTemplates];
    setCustomTemplates(nextCustom);
    saveCustomRubricTemplates(nextCustom);
    setDraft(EMPTY_DRAFT);
    setDraftSuggestions([]);
    setDraftError('');
    setCreatingMode(false);
    setSelectedId(newTemplate.id);
    showExportFeedback(`Saved "${newTemplate.title}" to your rubric library.`);
  };

  const handleDeleteCustomTemplate = (id: string) => {
    const next = customTemplates.filter((t) => t.id !== id);
    setCustomTemplates(next);
    saveCustomRubricTemplates(next);
    setCheckedIds((prev) => prev.filter((item) => item !== id));
    if (selectedId === id) {
      setSelectedId(RUBRIC_TEMPLATES[0].id);
    }
    showExportFeedback('Removed custom rubric template.');
  };

  const exportCountLabel = checkedIds.length > 0 ? ` (${checkedIds.length})` : '';
  const activeSuggestionPack = selectedTemplate ? suggestionsById[selectedTemplate.id] : undefined;

  return (
    <div className="modal-backdrop rubric-lib-backdrop" onClick={onClose}>
      <section
        className="modal-dialog rubric-lib-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="TEA Rubric Templates Library"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="rubric-lib-header">
          <div>
            <span className="rubric-lib-kicker">Standardized Grading Criteria</span>
            <h2>Rubric Templates Library</h2>
            <p>
              Search TEA (STAAR, TEKS, TELPAS) and IB MYP rubrics, auto-tag templates with TEA standard codes, or download an offline print package (ZIP with PDF &amp; CSV).
            </p>
          </div>
          <div className="rubric-lib-header-actions">
            <input
              ref={uploadInputRef}
              type="file"
              accept=".json,.csv,.txt,.md"
              onChange={(e) => void handleUploadFile(e)}
              style={{ display: 'none' }}
              aria-label="Upload rubric file"
            />
            <Button
              type="button"
              variant="quiet"
              onClick={() => uploadInputRef.current?.click()}
              title="Upload a JSON, CSV, or text rubric and auto-tag TEA codes"
            >
              <Upload size={14} /> Upload Rubric
            </Button>
            <Button
              type="button"
              variant={creatingMode ? 'primary' : 'secondary'}
              onClick={() => {
                setCreatingMode((v) => !v);
                setDraftError('');
              }}
            >
              <Plus size={14} /> {creatingMode ? 'Back to Library' : 'New Rubric'}
            </Button>
            <button
              type="button"
              className="icon-button"
              aria-label="Close Rubric Templates Library"
              onClick={onClose}
            >
              <X size={18} />
            </button>
          </div>
        </header>

        <div className="rubric-lib-controls">
          <div className="rubric-lib-search">
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search STAAR SCR, ECR, TEKS code (e.g. §110.36), TELPAS, MYP Criterion A–D…"
              aria-label="Search rubric templates"
              autoFocus
            />
            {query && (
              <button
                type="button"
                className="icon-button"
                aria-label="Clear search"
                onClick={() => setQuery('')}
              >
                <X size={13} />
              </button>
            )}
          </div>

          <select
            className="rubric-lib-subject-select"
            aria-label="Filter by subject"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          >
            <option value="all">All subjects</option>
            {subjects.map((subj) => (
              <option key={subj} value={subj}>
                {subj}
              </option>
            ))}
          </select>

          <div className="rubric-lib-export-strip">
            <Button
              type="button"
              variant="secondary"
              disabled={!exportTargets.length}
              onClick={handleExportCsv}
              title={
                checkedIds.length > 0
                  ? `Export ${checkedIds.length} checked rubrics as CSV`
                  : 'Export active rubric as CSV spreadsheet'
              }
            >
              <FileSpreadsheet size={14} /> CSV{exportCountLabel}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={!exportTargets.length || exportingPdf}
              onClick={() => void handleExportPdf()}
              title={
                checkedIds.length > 0
                  ? `Export ${checkedIds.length} checked rubrics as multi-page PDF packet`
                  : 'Export active rubric as printable PDF'
              }
            >
              <FileDown size={14} /> {exportingPdf ? 'Building PDF…' : `PDF${exportCountLabel}`}
            </Button>
            <Button
              type="button"
              disabled={!exportTargets.length || exportingZip}
              onClick={() => void handleDownloadPackage()}
              title="Download structured ZIP archive containing combined PDF, individual PDFs, CSV sheets, and manifest for offline printing"
            >
              <Package size={14} />{' '}
              {exportingZip ? 'Zipping…' : `Download Package${exportCountLabel}`}
            </Button>
          </div>

          <div className="rubric-lib-tabs" role="tablist" aria-label="Filter by assessment framework">
            <button
              type="button"
              role="tab"
              aria-selected={framework === 'all'}
              className={'rubric-lib-tab ' + (framework === 'all' ? 'active' : '')}
              onClick={() => setFramework('all')}
            >
              All ({allTemplates.length})
            </button>
            {frameworks.map((fw) => (
              <button
                type="button"
                role="tab"
                key={fw}
                aria-selected={framework === fw}
                className={'rubric-lib-tab ' + (framework === fw ? 'active' : '')}
                onClick={() => setFramework(fw)}
              >
                {fw}
              </button>
            ))}
            {exportStatus && (
              <span className="rubric-lib-export-toast" role="status">
                <Download size={12} /> {exportStatus}
              </span>
            )}
          </div>
        </div>

        <div className="rubric-lib-body">
          <aside className="rubric-lib-list" aria-label="Matching rubric templates">
            <div className="rubric-lib-list-head">
              <span className="rubric-lib-list-count tabular-nums">
                {filtered.length} {filtered.length === 1 ? 'template' : 'templates'}
                {checkedIds.length > 0 ? ` · ${checkedIds.length} selected` : ''}
              </span>
              {filtered.length > 0 && (
                <div className="rubric-lib-select-tools">
                  <button type="button" className="text-button" onClick={toggleAllVisible}>
                    {allVisibleChecked ? 'Unselect' : 'Select all'}
                  </button>
                  {checkedIds.length > 0 && (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => setCheckedIds([])}
                    >
                      Clear
                    </button>
                  )}
                </div>
              )}
            </div>
            {filtered.length === 0 ? (
              <div className="rubric-lib-empty">
                <BookOpen size={20} />
                <p>No rubric templates match your filter.</p>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setQuery('');
                    setFramework('all');
                    setSubject('all');
                  }}
                >
                  Reset filters
                </Button>
              </div>
            ) : (
              filtered.map((tpl) => {
                const isSelected = !creatingMode && selectedTemplate?.id === tpl.id;
                const isChecked = checkedIds.includes(tpl.id);
                return (
                  <div
                    key={tpl.id}
                    className={
                      'rubric-lib-item-row ' +
                      (isSelected ? 'is-selected ' : '') +
                      (isChecked ? 'is-checked' : '')
                    }
                  >
                    <input
                      type="checkbox"
                      className="rubric-lib-item-check"
                      checked={isChecked}
                      onChange={() => toggleChecked(tpl.id)}
                      aria-label={`Select ${tpl.title} for batch export`}
                    />
                    <button
                      type="button"
                      className="rubric-lib-item-btn"
                      onClick={() => {
                        setCreatingMode(false);
                        setSelectedId(tpl.id);
                        setTagError('');
                      }}
                    >
                      <div className="rubric-lib-item-meta">
                        <span>
                          {tpl.framework}
                          {tpl.isCustom ? ' · Custom' : ''}
                        </span>
                        <span className="tabular-nums">{tpl.totalPoints} pts</span>
                      </div>
                      <strong>{tpl.title}</strong>
                      <small>
                        {tpl.subject} · {tpl.gradeBand}
                        {tpl.teaCodes && tpl.teaCodes.length > 0
                          ? ` · ${tpl.teaCodes.slice(0, 2).join(', ')}`
                          : ''}
                      </small>
                    </button>
                  </div>
                );
              })
            )}
          </aside>

          <div className="rubric-lib-detail">
            {creatingMode ? (
              <form className="rubric-create-form" onSubmit={handleSaveDraftRubric}>
                <div className="rubric-create-head">
                  <div>
                    <div className="rubric-lib-detail-code">CUSTOM RUBRIC AUTHORING</div>
                    <h3>Create a rubric template</h3>
                    <p>
                      Author your own grading bands or upload a CSV/JSON/text file, then run Auto-Tag TEA Codes to align it with official standards.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => uploadInputRef.current?.click()}
                  >
                    <Upload size={14} /> Import file
                  </Button>
                </div>

                {draftError && (
                  <div className="rubric-lib-rule" role="alert">
                    <AlertCircle size={15} />
                    <span>{draftError}</span>
                  </div>
                )}

                <div className="rubric-create-grid">
                  <label className="rubric-create-field">
                    <span>Rubric title</span>
                    <input
                      required
                      value={draft.title}
                      onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
                      placeholder="e.g. Grade 8 Argumentative Synthesis Essay"
                    />
                  </label>
                  <label className="rubric-create-field">
                    <span>Framework</span>
                    <select
                      value={draft.framework}
                      onChange={(e) =>
                        setDraft((d) => ({ ...d, framework: e.target.value as RubricFramework }))
                      }
                    >
                      {frameworks.map((fw) => (
                        <option key={fw} value={fw}>
                          {fw}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="rubric-create-field">
                    <span>Subject</span>
                    <input
                      value={draft.subject}
                      onChange={(e) => setDraft((d) => ({ ...d, subject: e.target.value }))}
                      placeholder="English / RLA, Mathematics, Sciences…"
                    />
                  </label>
                  <label className="rubric-create-field">
                    <span>Grade band</span>
                    <input
                      value={draft.gradeBand}
                      onChange={(e) => setDraft((d) => ({ ...d, gradeBand: e.target.value }))}
                      placeholder="e.g. Grades 6–8"
                    />
                  </label>
                </div>

                <label className="rubric-create-field">
                  <span>Summary &amp; learning focus</span>
                  <textarea
                    rows={2}
                    value={draft.summary}
                    onChange={(e) => setDraft((d) => ({ ...d, summary: e.target.value }))}
                    placeholder="Briefly describe what this rubric measures…"
                  />
                </label>

                <label className="rubric-create-field">
                  <span>Primary criterion / trait name</span>
                  <input
                    value={draft.traitName}
                    onChange={(e) => setDraft((d) => ({ ...d, traitName: e.target.value }))}
                  />
                </label>

                <label className="rubric-create-field">
                  <span>Score bands (one per line: Score: Title — Descriptor)</span>
                  <textarea
                    rows={5}
                    value={draft.bandsText}
                    onChange={(e) => setDraft((d) => ({ ...d, bandsText: e.target.value }))}
                  />
                </label>

                <div className="rubric-tag-panel">
                  <div className="rubric-tag-panel-head">
                    <div>
                      <strong>TEA Standard Code Metadata</strong>
                      <small>
                        {draft.teaCodes.length > 0
                          ? draft.teaCodes.join(' · ')
                          : 'No codes attached yet — run Auto-Tag to suggest official alignments.'}
                      </small>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={draftTagging}
                      onClick={() => void handleSuggestDraftTags()}
                    >
                      {draftTagging ? <Loader2 size={14} className="spin" /> : <Tag size={14} />}
                      {draftTagging ? 'Analyzing…' : 'Auto-Tag TEA Codes'}
                    </Button>
                  </div>

                  {draftSuggestions.length > 0 && (
                    <div className="rubric-tag-suggestions">
                      {draftSuggestions.map((item) => {
                        const already = draft.teaCodes.includes(item.code);
                        return (
                          <div key={item.code} className="rubric-tag-suggestion-row">
                            <div>
                              <strong className="tabular-nums">{item.code}</strong>
                              <span className="rubric-tag-meta">
                                {' '}
                                · {item.framework} · {item.confidence} match
                              </span>
                              <p>{item.objective}</p>
                            </div>
                            <button
                              type="button"
                              className="text-button"
                              onClick={() => {
                                setDraft((prev) => ({
                                  ...prev,
                                  teaCodes: already
                                    ? prev.teaCodes.filter((c) => c !== item.code)
                                    : [...prev.teaCodes, item.code],
                                  learningObjectives: already
                                    ? prev.learningObjectives
                                    : Array.from(new Set([...prev.learningObjectives, item.objective])),
                                }));
                              }}
                            >
                              {already ? 'Added ✓' : 'Apply'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="rubric-lib-action-btns">
                  <Button type="button" variant="quiet" onClick={() => setCreatingMode(false)}>
                    Cancel
                  </Button>
                  <Button type="submit">
                    <Check size={14} /> Save Rubric Template
                  </Button>
                </div>
              </form>
            ) : selectedTemplate ? (
              <>
                <div className="rubric-lib-detail-head">
                  <div>
                    <div className="rubric-lib-detail-code">
                      {selectedTemplate.standardCode} · {selectedTemplate.gradeBand}
                      {selectedTemplate.isCustom ? ' · Custom template' : ''}
                    </div>
                    <h3>{selectedTemplate.title}</h3>
                    <p>{selectedTemplate.summary}</p>
                    {selectedTemplate.reportedScaleNote && (
                      <p className="rubric-lib-scale-note tabular-nums">
                        {selectedTemplate.reportedScaleNote}
                      </p>
                    )}
                  </div>
                  <div className="rubric-lib-points-box tabular-nums">
                    <span>Max scale</span>
                    <strong>{selectedTemplate.totalPoints} pts</strong>
                  </div>
                </div>

                {/* Quiet TEA Standard Code Metadata & Auto-Tagging Utility */}
                <div className="rubric-tag-panel">
                  <div className="rubric-tag-panel-head">
                    <div className="rubric-tag-summary">
                      <span className="rubric-tag-label">TEA Standard Codes</span>
                      {selectedTemplate.teaCodes && selectedTemplate.teaCodes.length > 0 ? (
                        <div className="rubric-tag-inline-list">
                          {selectedTemplate.teaCodes.map((code, idx) => (
                            <React.Fragment key={code}>
                              {idx > 0 && <span className="rubric-tag-sep">·</span>}
                              <button
                                type="button"
                                className="rubric-tag-code-link"
                                onClick={() => setQuery(code)}
                                title={`Filter library by ${code}`}
                              >
                                {code}
                              </button>
                              <button
                                type="button"
                                className="rubric-tag-remove"
                                aria-label={`Remove tag ${code}`}
                                onClick={() => removeCodeFromTemplate(selectedTemplate.id, code)}
                              >
                                ×
                              </button>
                            </React.Fragment>
                          ))}
                        </div>
                      ) : (
                        <small className="rubric-tag-empty">
                          Not tagged yet — use Auto-Tag to align with TEKS / STAAR / ELPS / MYP codes.
                        </small>
                      )}
                    </div>
                    <div className="rubric-tag-actions">
                      <form
                        className="rubric-tag-manual-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!manualCodeInput.trim()) return;
                          applyTagsToTemplate(selectedTemplate.id, [manualCodeInput.trim()]);
                          setManualCodeInput('');
                        }}
                      >
                        <input
                          type="text"
                          value={manualCodeInput}
                          onChange={(e) => setManualCodeInput(e.target.value)}
                          placeholder="Add code (e.g. TEKS 8.5G)"
                          aria-label="Add TEA standard code manually"
                        />
                        <button type="submit" className="text-button" disabled={!manualCodeInput.trim()}>
                          Add
                        </button>
                      </form>
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={taggingId === selectedTemplate.id}
                        onClick={() => void handleAutoTagSelected(selectedTemplate)}
                      >
                        {taggingId === selectedTemplate.id ? (
                          <Loader2 size={14} className="spin" />
                        ) : (
                          <Tag size={14} />
                        )}
                        {taggingId === selectedTemplate.id ? 'Tagging…' : 'Auto-Tag TEA Codes'}
                      </Button>
                    </div>
                  </div>

                  {tagError && (
                    <div className="rubric-tag-error" role="alert">
                      <AlertCircle size={13} /> {tagError}
                    </div>
                  )}

                  {activeSuggestionPack && activeSuggestionPack.suggestions.length > 0 && (
                    <div className="rubric-tag-suggestions">
                      <div className="rubric-tag-suggestions-bar">
                        <span>
                          Suggested alignments ({activeSuggestionPack.suggestions.length})
                        </span>
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => {
                            applyTagsToTemplate(
                              selectedTemplate.id,
                              activeSuggestionPack.suggestions.map((s) => s.code),
                              activeSuggestionPack.suggestions.map((s) => s.objective),
                              activeSuggestionPack.keywords,
                            );
                            showExportFeedback(
                              `Applied ${activeSuggestionPack.suggestions.length} TEA standard tags.`,
                            );
                          }}
                        >
                          Apply all
                        </button>
                      </div>
                      {activeSuggestionPack.suggestions.map((item) => {
                        const isApplied = (selectedTemplate.teaCodes || []).includes(item.code);
                        return (
                          <div key={item.code} className="rubric-tag-suggestion-row">
                            <div>
                              <strong className="tabular-nums">{item.code}</strong>
                              <span className="rubric-tag-meta">
                                {' '}
                                · {item.framework} · {item.confidence} match
                              </span>
                              <p>{item.objective}</p>
                            </div>
                            <button
                              type="button"
                              className="text-button"
                              disabled={isApplied}
                              onClick={() =>
                                applyTagsToTemplate(
                                  selectedTemplate.id,
                                  [item.code],
                                  [item.objective],
                                  activeSuggestionPack.keywords,
                                )
                              }
                            >
                              {isApplied ? 'Applied ✓' : 'Apply tag'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {selectedTemplate.scoringRule && (
                  <div className="rubric-lib-rule" role="note">
                    <AlertCircle size={15} />
                    <span>{selectedTemplate.scoringRule}</span>
                  </div>
                )}

                <div className="rubric-lib-traits">
                  {selectedTemplate.traits.map((trait) => (
                    <div key={trait.name} className="rubric-lib-trait-card">
                      <div className="rubric-lib-trait-head">
                        <strong>{trait.name}</strong>
                        <span className="tabular-nums">0–{trait.maxPoints} pts</span>
                      </div>
                      <table className="rubric-lib-table">
                        <thead>
                          <tr>
                            <th style={{ width: '74px' }}>Score</th>
                            <th style={{ width: '150px' }}>Performance Level</th>
                            <th>Official Band Descriptor</th>
                          </tr>
                        </thead>
                        <tbody>
                          {trait.bands.map((band) => (
                            <tr key={`${trait.name}-${band.level}`}>
                              <td className="tabular-nums rubric-lib-score-cell">{band.level}</td>
                              <td className="rubric-lib-level-cell">{band.title}</td>
                              <td>{band.descriptor}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </div>

                <div className="rubric-lib-source">
                  <span>Source alignment: {selectedTemplate.sourceReference}</span>
                  {selectedTemplate.isCustom && (
                    <button
                      type="button"
                      className="text-button danger"
                      onClick={() => handleDeleteCustomTemplate(selectedTemplate.id)}
                    >
                      <Trash2 size={13} /> Delete custom rubric
                    </button>
                  )}
                </div>

                <footer className="rubric-lib-actions">
                  <div className="rubric-lib-options-row">
                    {hasActiveQuestion && (
                      <label className="rubric-lib-sync-check">
                        <input
                          type="checkbox"
                          checked={syncMarks}
                          onChange={(e) => setSyncMarks(e.target.checked)}
                        />
                        <span>
                          Sync {activeQuestionLabel || 'question'} marks to {selectedTemplate.totalPoints}
                        </span>
                      </label>
                    )}
                    <label className="rubric-lib-sync-check">
                      <input
                        type="checkbox"
                        checked={includeGradingSlip}
                        onChange={(e) => setIncludeGradingSlip(e.target.checked)}
                      />
                      <span>Include student name &amp; score slip in PDF / ZIP</span>
                    </label>
                  </div>
                  <div className="rubric-lib-action-btns">
                    <Button
                      type="button"
                      variant="quiet"
                      onClick={() => handleCopyMarkdown(selectedTemplate)}
                      title="Copy GitHub-flavored Markdown rubric table"
                    >
                      {copiedId === selectedTemplate.id ? <Check size={14} /> : <Copy size={14} />}
                      {copiedId === selectedTemplate.id ? 'Copied' : 'Copy Table'}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        onInsertRubricBlock(selectedTemplate);
                        onClose();
                      }}
                    >
                      <FilePlus2 size={14} /> Add Rubric Block
                    </Button>
                    {onImportCriteriaToPaper && (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                          onImportCriteriaToPaper(selectedTemplate);
                          onClose();
                        }}
                      >
                        <Plus size={14} /> Import Criteria to Paper
                      </Button>
                    )}
                    {hasActiveQuestion && (
                      <>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => {
                            onInsertIntoPrompt(selectedTemplate);
                            onClose();
                          }}
                        >
                          <Table2 size={14} /> Insert in Prompt
                        </Button>
                        <Button
                          type="button"
                          onClick={() => {
                            onApplyToAnswerKey(selectedTemplate, syncMarks);
                            onClose();
                          }}
                        >
                          <Check size={14} /> Apply to Answer Guide
                        </Button>
                      </>
                    )}
                  </div>
                </footer>
              </>
            ) : (
              <div className="rubric-lib-empty">
                <p>Select a template on the left to inspect its grading bands.</p>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

export { formatRubricAsMarkdownTable, formatRubricForAnswerKey };
