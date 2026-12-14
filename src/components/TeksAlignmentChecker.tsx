import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  FileSpreadsheet,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react';
import {
  BUNDLED_TEKS_CASE_STANDARDS,
  TEKS_CATALOG_VERSION,
  buildAlignmentMatrix,
  parseTeksCaseCsv,
  retrieveCandidateTeksStandards,
  type ConfirmedAlignmentRecord,
  type QuestionAlignmentSuggestion,
  type TeksCaseStandard,
} from '../lib/teksAlignmentEngine';
import { buildPlainAiBusyMessage } from '../lib/aiRetryPolicy';
import { getOptionalAuthHeader } from '../lib/geminiClient';
import { AnimatedCheckBadge } from './AnimatedCheckBadge';
import { Button, Notice } from './UI';

export interface TeksAlignmentBlueprintState {
  selectedStandardIds?: string[];
  confirmedRecords?: ConfirmedAlignmentRecord[];
  importedStandards?: TeksCaseStandard[];
  standardsVersion?: string;
}

interface Props {
  questions: any[];
  subjectLabel?: string;
  gradeLabel?: string;
  teacherEmail?: string;
  teacherName?: string;
  blueprintTeks?: TeksAlignmentBlueprintState | null;
  disabled?: boolean;
  onUpdateBlueprintTeks: (next: TeksAlignmentBlueprintState) => void;
  onRewriteQuestion: (questionIndex: number, newPrompt: string, standardCode: string) => void;
}

export function TeksAlignmentChecker({
  questions,
  subjectLabel,
  gradeLabel,
  teacherEmail,
  teacherName,
  blueprintTeks,
  disabled = false,
  onUpdateBlueprintTeks,
  onRewriteQuestion,
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const [serverStandards, setServerStandards] = useState<TeksCaseStandard[]>(BUNDLED_TEKS_CASE_STANDARDS);
  const [searchQuery, setSearchQuery] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [csvInput, setCsvInput] = useState('');
  const [gatewayUrlInput, setGatewayUrlInput] = useState('');
  const [importing, setImporting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [statusNotice, setStatusNotice] = useState('');
  const [aiSuggestions, setAiSuggestions] = useState<Record<string, QuestionAlignmentSuggestion>>({});
  const [activeCellKey, setActiveCellKey] = useState<string | null>(null);
  const [lastModelUsed, setLastModelUsed] = useState<string>('papertrail-teks-deterministic-v1');

  useEffect(() => {
    let alive = true;
    fetch('/api/teks/standards')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!alive || !Array.isArray(data?.standards)) return;
        setServerStandards(data.standards);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const importedStandards = useMemo(
    () => (Array.isArray(blueprintTeks?.importedStandards) ? blueprintTeks!.importedStandards! : []),
    [blueprintTeks],
  );

  const fullCatalog = useMemo(() => {
    const byId = new Map<string, TeksCaseStandard>();
    for (const s of BUNDLED_TEKS_CASE_STANDARDS) byId.set(s.id, s);
    for (const s of serverStandards) byId.set(s.id, s);
    for (const s of importedStandards) byId.set(s.id, s);
    return Array.from(byId.values());
  }, [serverStandards, importedStandards]);

  const selectedStandardIds = useMemo(() => {
    if (Array.isArray(blueprintTeks?.selectedStandardIds) && blueprintTeks!.selectedStandardIds!.length > 0) {
      return blueprintTeks!.selectedStandardIds!;
    }
    const subjLower = String(subjectLabel || '').toLowerCase();
    const matched = fullCatalog.filter((s) =>
      subjLower ? s.subject.toLowerCase().includes(subjLower) || subjLower.includes(s.subject.toLowerCase().slice(0, 4)) : false,
    );
    return (matched.length ? matched : fullCatalog).slice(0, 3).map((s) => s.id);
  }, [blueprintTeks, subjectLabel, fullCatalog]);

  const confirmedRecords = useMemo(
    () => (Array.isArray(blueprintTeks?.confirmedRecords) ? blueprintTeks!.confirmedRecords! : []),
    [blueprintTeks],
  );

  const selectedStandards = useMemo(
    () => fullCatalog.filter((s) => selectedStandardIds.includes(s.id)),
    [fullCatalog, selectedStandardIds],
  );

  const indexedQuestions = useMemo(
    () =>
      questions
        .map((q, idx) => ({
          idx,
          id: String(q.id || q.client_id || `q-${idx + 1}`),
          label: String(q.label || idx + 1),
          prompt: String(q.prompt || ''),
          answer_key: String(q.answer_key || ''),
          source: String(q.source || ''),
          question_type: String(q.question_type || 'short'),
          bloom_level: String(q.bloom_level || ''),
          marks: Number(q.marks || 1),
        }))
        .filter((q) => q.question_type !== 'section' && q.question_type !== 'content'),
    [questions],
  );

  const matrix = useMemo(
    () =>
      buildAlignmentMatrix({
        questions: indexedQuestions,
        selectedStandards,
        suggestionsByPairKey: aiSuggestions,
        confirmedRecords,
        assessmentMeta: {
          subject: subjectLabel,
          grade: gradeLabel,
        },
        catalog: fullCatalog,
      }),
    [indexedQuestions, selectedStandards, aiSuggestions, confirmedRecords, subjectLabel, gradeLabel, fullCatalog],
  );

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return fullCatalog;
    return fullCatalog.filter((s) =>
      `${s.code} ${s.subject} ${s.grade} ${s.strand} ${s.expectationText}`.toLowerCase().includes(q),
    );
  }, [fullCatalog, searchQuery]);

  const toggleStandard = (stdId: string) => {
    const exists = selectedStandardIds.includes(stdId);
    const nextIds = exists
      ? selectedStandardIds.filter((id) => id !== stdId)
      : [...selectedStandardIds, stdId].slice(0, 8);
    onUpdateBlueprintTeks({
      ...(blueprintTeks || {}),
      selectedStandardIds: nextIds,
      confirmedRecords,
      importedStandards,
      standardsVersion: TEKS_CATALOG_VERSION,
    });
  };

  const suggestStandardsFromPaper = () => {
    const combinedPrompt = indexedQuestions.map((q) => q.prompt).join(' ');
    const candidates = retrieveCandidateTeksStandards(
      { prompt: combinedPrompt },
      fullCatalog,
      {
        subject: subjectLabel,
        grade: gradeLabel,
        topK: 4,
      },
    );
    const nextIds = candidates.map((c) => c.standard.id);
    onUpdateBlueprintTeks({
      ...(blueprintTeks || {}),
      selectedStandardIds: nextIds,
      confirmedRecords,
      importedStandards,
      standardsVersion: TEKS_CATALOG_VERSION,
    });
    setStatusNotice(`Picked ${nextIds.length} closest TEKS standards from your paper subject and question prompts.`);
  };

  const runAlignmentCheck = useCallback(async () => {
    if (!indexedQuestions.length || !selectedStandards.length) {
      setStatusNotice('Add at least one gradable question and one TEKS standard to check alignment.');
      return;
    }
    setChecking(true);
    setStatusNotice('');
    try {
      const authHeader = await getOptionalAuthHeader();
      const response = await fetch('/api/ai/teks-alignment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader },
        body: JSON.stringify({
          questions: indexedQuestions,
          selectedStandardIds: selectedStandards.map((s) => s.id),
          customCatalog: importedStandards,
          assessmentMeta: {
            subject: subjectLabel,
            grade: gradeLabel,
          },
          useAi: true,
        }),
      });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.suggestions) {
        setAiSuggestions(data.suggestions);
        if (data.modelUsed) setLastModelUsed(String(data.modelUsed));
        if (data.fallbackNotice) {
          setStatusNotice(String(data.fallbackNotice));
        } else {
          setStatusNotice(
            'Alignment check updated. All tags stay marked "Suggested alignment" until you confirm them.',
          );
        }
      } else {
        setStatusNotice(buildPlainAiBusyMessage('alignment', 'teacher'));
      }
    } catch {
      setStatusNotice(buildPlainAiBusyMessage('alignment', 'teacher'));
    } finally {
      setChecking(false);
    }
  }, [indexedQuestions, selectedStandards, importedStandards, subjectLabel, gradeLabel]);

  const handleImportSubmit = async () => {
    if (!csvInput.trim() && !gatewayUrlInput.trim()) {
      setStatusNotice('Paste IMS CASE CSV rows or a Texas Gateway CASE URL first.');
      return;
    }
    setImporting(true);
    setStatusNotice('');
    try {
      let imported: TeksCaseStandard[] = [];
      if (typeof navigator !== 'undefined' && navigator.onLine !== false) {
        const res = await fetch('/api/teks/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            csvText: csvInput.trim() || undefined,
            url: gatewayUrlInput.trim() || undefined,
            subject: subjectLabel,
            grade: gradeLabel,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (csvInput.trim()) {
            imported = parseTeksCaseCsv(csvInput, {
              defaultSubject: subjectLabel || 'General',
              defaultGrade: gradeLabel || 'Grades 6–12',
            });
          } else {
            setStatusNotice(data?.error || 'Could not import from that URL. Try pasting TEKS CSV rows instead.');
            setImporting(false);
            return;
          }
        } else if (Array.isArray(data?.standards)) {
          imported = data.standards;
        }
      } else if (csvInput.trim()) {
        imported = parseTeksCaseCsv(csvInput, {
          defaultSubject: subjectLabel || 'General',
          defaultGrade: gradeLabel || 'Grades 6–12',
        });
      }

      if (!imported.length) {
        setStatusNotice('No valid TEKS rows found. Include code and Student Expectation text columns.');
        setImporting(false);
        return;
      }

      const mergedImported = [
        ...importedStandards.filter((old) => !imported.some((n) => n.id === old.id)),
        ...imported,
      ];
      const nextSelected = Array.from(new Set([...selectedStandardIds, ...imported.slice(0, 3).map((s) => s.id)])).slice(
        0,
        8,
      );
      onUpdateBlueprintTeks({
        ...(blueprintTeks || {}),
        importedStandards: mergedImported,
        selectedStandardIds: nextSelected,
        confirmedRecords,
        standardsVersion: imported[0]?.version || TEKS_CATALOG_VERSION,
      });
      setCsvInput('');
      setGatewayUrlInput('');
      setImportOpen(false);
      setStatusNotice(`Imported ${imported.length} TEKS standard${imported.length === 1 ? '' : 's'} into this paper.`);
    } finally {
      setImporting(false);
    }
  };

  const handleConfirmMapping = (cell: QuestionAlignmentSuggestion) => {
    const actor = String(teacherEmail || teacherName || 'Teacher').trim();
    const filtered = confirmedRecords.filter(
      (r) => !(r.questionId === cell.questionId && r.standardId === cell.standardId),
    );
    const alreadyConfirmed = confirmedRecords.some(
      (r) => r.questionId === cell.questionId && r.standardId === cell.standardId,
    );
    const nextRecords: ConfirmedAlignmentRecord[] = alreadyConfirmed
      ? filtered
      : [
          ...filtered,
          {
            questionId: cell.questionId,
            standardId: cell.standardId,
            standardCode: cell.standardCode,
            confirmedBy: actor,
            confirmedAt: new Date().toISOString(),
            standardsVersion: cell.standardsVersion || TEKS_CATALOG_VERSION,
            modelUsed: cell.modelUsed || lastModelUsed,
          },
        ];
    onUpdateBlueprintTeks({
      ...(blueprintTeks || {}),
      selectedStandardIds,
      confirmedRecords: nextRecords,
      importedStandards,
      standardsVersion: TEKS_CATALOG_VERSION,
    });
  };

  const handleReplaceStandardForQuestion = (oldStdId: string, newStdId: string, qId: string) => {
    if (!newStdId || newStdId === oldStdId) return;
    const nextSelected = selectedStandardIds.includes(newStdId)
      ? selectedStandardIds
      : [...selectedStandardIds.slice(0, 7), newStdId];
    const nextConfirmed = confirmedRecords.filter((r) => !(r.questionId === qId && r.standardId === oldStdId));
    onUpdateBlueprintTeks({
      ...(blueprintTeks || {}),
      selectedStandardIds: nextSelected,
      confirmedRecords: nextConfirmed,
      importedStandards,
      standardsVersion: TEKS_CATALOG_VERSION,
    });
    setActiveCellKey(`${qId}::${newStdId}`);
  };

  const activeCell: QuestionAlignmentSuggestion | null = useMemo(() => {
    if (!activeCellKey) return null;
    for (const row of matrix.rows) {
      for (const cell of Object.values(row.cellsByStandardId)) {
        if (`${cell.questionId}::${cell.standardId}` === activeCellKey) return cell;
      }
    }
    return null;
  }, [activeCellKey, matrix]);

  const coveragePct = matrix.coverage.selectedCount
    ? Math.round((matrix.coverage.suggestedCoveredCount / matrix.coverage.selectedCount) * 100)
    : 0;

  return (
    <section className="teks-checker-card" aria-label="Interactive TEA TEKS rubric alignment checker">
      <div className="teks-checker-head">
        <div className="teks-checker-title">
          <div className="teks-title-row">
            <ClipboardCheck size={17} />
            <strong>TEA / TEKS Alignment Checker</strong>
            <span className="teks-version-tag">{matrix.standardsVersion}</span>
          </div>
          <p className="teks-checker-sub">
            {matrix.coverage.suggestedCoveredCount} of {matrix.coverage.selectedCount} selected standards covered ·{' '}
            <strong>{matrix.coverage.confirmedCoveredCount} teacher-confirmed</strong>
          </p>
        </div>
        <div className="teks-head-actions">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            data-testid="teks-checker-toggle"
          >
            {expanded ? (
              <>
                <ChevronUp size={14} /> Hide matrix
              </>
            ) : (
              <>
                <ChevronDown size={14} /> Check TEKS alignment ({matrix.rows.length} Qs)
              </>
            )}
          </Button>
        </div>
      </div>

      <div className="teks-coverage-meter" aria-label="TEKS standards coverage">
        <div className="teks-coverage-fill" style={{ width: `${coveragePct}%` }} />
      </div>

      {(matrix.coverage.gaps.length > 0 || matrix.coverage.orphanQuestionIds.length > 0) && (
        <div className="teks-gap-strip">
          {matrix.coverage.gaps.length > 0 && (
            <span className="teks-gap-item">
              <AlertTriangle size={13} />
              <strong>Gaps:</strong> {matrix.coverage.gaps.map((g) => g.code).join(', ')}
            </span>
          )}
          {matrix.coverage.orphanQuestionIds.length > 0 && (
            <span className="teks-gap-item">
              <ShieldAlert size={13} />
              <strong>Unmatched Qs:</strong>{' '}
              {matrix.rows
                .filter((r) => r.isOrphanQuestion)
                .map((r) => `Q${r.questionLabel}`)
                .join(', ')}
            </span>
          )}
        </div>
      )}

      {expanded && (
        <div className="teks-checker-body">
          {statusNotice && (
            <Notice onClose={() => setStatusNotice('')}>{statusNotice}</Notice>
          )}

          <div className="teks-toolbar">
            <div className="teks-search-group">
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter TEKS by code, verb, or keyword (e.g. 6.3, essay, justify)…"
                aria-label="Filter TEKS standards"
              />
              <Button type="button" variant="secondary" onClick={suggestStandardsFromPaper} disabled={disabled}>
                <Sparkles size={13} /> Suggest from topic
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setImportOpen((v) => !v)}
                disabled={disabled}
              >
                <FileSpreadsheet size={13} /> Import CASE / CSV
              </Button>
            </div>
            <Button
              type="button"
              onClick={runAlignmentCheck}
              disabled={checking || indexedQuestions.length === 0 || selectedStandards.length === 0}
              data-testid="teks-run-check-btn"
            >
              <RefreshCw size={14} className={checking ? 'spin-icon' : ''} />
              {checking ? 'Checking alignment…' : 'Check suggested alignment'}
            </Button>
          </div>

          {importOpen && (
            <div className="teks-import-panel">
              <div className="teks-import-head">
                <strong>Import Official TEKS (IMS CASE CSV or Texas Gateway URL)</strong>
                <label className="button secondary small" style={{ cursor: 'pointer' }}>
                  <Upload size={13} /> Choose CSV file
                  <input
                    type="file"
                    accept=".csv,.txt"
                    hidden
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      file.text().then((txt) => setCsvInput(txt)).catch(() => {});
                    }}
                  />
                </label>
              </div>
              <input
                type="url"
                value={gatewayUrlInput}
                onChange={(e) => setGatewayUrlInput(e.target.value)}
                placeholder="Optional: https://www.texasgateway.org/... CASE JSON or CSV URL"
              />
              <textarea
                rows={3}
                value={csvInput}
                onChange={(e) => setCsvInput(e.target.value)}
                placeholder="Or paste CSV lines: code,grade,subject,strand,expectationText"
              />
              <div className="teks-import-actions">
                <Button type="button" variant="secondary" onClick={() => setImportOpen(false)}>
                  Cancel
                </Button>
                <Button type="button" onClick={handleImportSubmit} disabled={importing}>
                  {importing ? 'Importing…' : 'Add to paper standards'}
                </Button>
              </div>
            </div>
          )}

          <div className="teks-standards-picker" role="group" aria-label="Target TEKS standards for this assessment">
            {filteredCatalog.slice(0, 12).map((std) => {
              const checked = selectedStandardIds.includes(std.id);
              return (
                <button
                  key={std.id}
                  type="button"
                  className={'teks-std-toggle ' + (checked ? 'selected' : '')}
                  aria-pressed={checked}
                  disabled={disabled}
                  onClick={() => toggleStandard(std.id)}
                  title={`${std.grade} · ${std.subject} — ${std.expectationText}`}
                >
                  <span className="teks-std-code">{std.code}</span>
                  <span className="teks-std-meta">
                    {std.grade} · {std.readinessType}
                  </span>
                </button>
              );
            })}
          </div>

          {matrix.rows.length > 0 && selectedStandards.length > 0 && (
            <div className="teks-matrix-scroll">
              <table className="teks-matrix-table">
                <thead>
                  <tr>
                    <th scope="col">Question</th>
                    {selectedStandards.map((std) => (
                      <th key={std.id} scope="col" title={std.expectationText}>
                        <div className="teks-th-code">{std.code}</div>
                        <small>{std.strand}</small>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {matrix.rows.map((row) => (
                    <tr key={row.questionId} className={row.isOrphanQuestion ? 'is-orphan' : ''}>
                      <th scope="row" className="teks-q-head">
                        <strong>Q{row.questionLabel}</strong>
                        <span>{row.promptPreview}</span>
                      </th>
                      {selectedStandards.map((std) => {
                        const cell = row.cellsByStandardId[std.id];
                        const pairKey = `${row.questionId}::${std.id}`;
                        const isSelectedCell = activeCellKey === pairKey;
                        const statusClass =
                          cell.verdict === 'aligned'
                            ? 'is-good'
                            : cell.verdict === 'not_aligned'
                              ? 'is-miss'
                              : 'is-check';
                        return (
                          <td key={std.id}>
                            <button
                              type="button"
                              className={`teks-cell-btn ${statusClass} ${cell.confirmed ? 'is-confirmed' : ''} ${
                                isSelectedCell ? 'is-active' : ''
                              }`}
                              onClick={() => setActiveCellKey(isSelectedCell ? null : pairKey)}
                              data-testid={`teks-cell-${row.questionLabel}-${std.canonicalCode}`}
                            >
                              <span className="teks-cell-label">{cell.plainLabel}</span>
                              <small className="teks-cell-badge">
                                {cell.confirmed ? (
                                  <AnimatedCheckBadge variant="confirmed" size={12} label="Confirmed" />
                                ) : (
                                  'Suggested alignment'
                                )}
                              </small>
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {activeCell && (
            <div className="teks-detail-drawer" role="region" aria-label="Alignment detail inspector" data-testid="teks-detail-drawer">
              <div className="teks-detail-head">
                <div>
                  <span className={'teks-status-badge ' + (activeCell.confirmed ? 'confirmed' : 'suggested')}>
                    {activeCell.confirmed ? (
                      <AnimatedCheckBadge variant="confirmed" size={13} label="Confirmed by teacher" />
                    ) : (
                      'Suggested alignment'
                    )}
                  </span>
                  <h4>
                    Q{activeCell.questionLabel} × {activeCell.standardCode} · {activeCell.plainLabel}
                  </h4>
                </div>
                <div className="teks-detail-actions">
                  <Button
                    type="button"
                    variant={activeCell.confirmed ? 'secondary' : 'primary'}
                    disabled={disabled}
                    onClick={() => handleConfirmMapping(activeCell)}
                    data-testid="teks-confirm-btn"
                  >
                    <CheckCircle2 size={14} />
                    {activeCell.confirmed ? 'Remove confirmation' : 'Confirm alignment'}
                  </Button>
                </div>
              </div>

              <div className="teks-quote-grid">
                <div className="teks-quote-box">
                  <small>Question phrase</small>
                  <p>“{activeCell.quotedQuestionPhrase}”</p>
                </div>
                <div className="teks-quote-box">
                  <small>Official {activeCell.standardCode} wording ({activeCell.standardsVersion})</small>
                  <p>“{activeCell.quotedStandardPhrase}”</p>
                </div>
              </div>

              <p className="teks-detail-reason">{activeCell.reason}</p>

              <div className="teks-checks-row">
                <span className={activeCell.deterministic.subjectMatch ? 'ok' : 'warn'}>
                  Subject {activeCell.deterministic.subjectMatch ? 'matches' : 'mismatch'}
                </span>
                <span className={activeCell.deterministic.gradeMatch ? 'ok' : 'warn'}>
                  Grade {activeCell.deterministic.gradeMatch ? 'matches' : 'differs'}
                </span>
                <span className={activeCell.deterministic.verbMatch ? 'ok' : 'warn'}>
                  Command verb {activeCell.deterministic.verbMatch ? 'matches' : 'shallower than standard'}
                </span>
                <span className={activeCell.deterministic.formatSuitable ? 'ok' : 'warn'}>
                  Question format {activeCell.deterministic.formatSuitable ? 'suitable' : 'needs constructed response'}
                </span>
              </div>

              <div className="teks-detail-footer">
                <label className="teks-change-std">
                  <span>Change standard:</span>
                  <select
                    value={activeCell.standardId}
                    disabled={disabled}
                    onChange={(e) =>
                      handleReplaceStandardForQuestion(activeCell.standardId, e.target.value, activeCell.questionId)
                    }
                  >
                    {fullCatalog.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code} ({s.grade})
                      </option>
                    ))}
                  </select>
                </label>

                {activeCell.rewriteSuggestion && !disabled && (
                  <Button
                    type="button"
                    variant="secondary"
                    data-testid="teks-rewrite-btn"
                    onClick={() => {
                      const targetRow = indexedQuestions.find((q) => q.id === activeCell.questionId);
                      if (!targetRow) return;
                      onRewriteQuestion(targetRow.idx, activeCell.rewriteSuggestion!, activeCell.standardCode);
                      setStatusNotice(`Updated Q${targetRow.label} prompt to align with ${activeCell.standardCode}.`);
                    }}
                  >
                    <Wand2 size={14} /> Rewrite to align
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
