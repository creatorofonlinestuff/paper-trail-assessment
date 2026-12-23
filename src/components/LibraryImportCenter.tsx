import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileJson,
  FileSpreadsheet,
  FileUp,
  FolderUp,
  History,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { WorkspaceClient } from '../lib/cloudClient';
import {
  BulkResourceCategory,
  ClassifiedUploadItem,
  ImportAuditEntry,
  ImportedAssessmentDraft,
  appendImportAuditLog,
  buildSafeCsvTemplate,
  buildSafeJsonTemplate,
  classifyUploadedFile,
  loadImportAuditLog,
  parseBulkAssessmentsCsv,
  parseBulkAssessmentsJson,
} from '../lib/bulkImportEngine';
import { BUILT_IN_ACHIEVEMENT_SCALES, getAchievementScaleById, persistAchievementScale } from '../lib/achievementScale';
import { extractStudyFileText, messageOf } from '../lib/storageUtils';
import { Button, Field, Notice } from './UI';
import { ZipBatchImportPanel } from './ZipBatchImportPanel';

const CATEGORY_OPTIONS: Array<[BulkResourceCategory, string]> = [
  ['question_paper', 'Past Paper / Exam'],
  ['mark_scheme', 'Mark Scheme'],
  ['syllabus', 'Syllabus / Guide'],
  ['rubric', 'Rubric / Criteria'],
  ['video', 'Video Lecture'],
  ['audio', 'Audio / Listening'],
  ['slides_notes', 'Notes / Slides'],
  ['resource', 'Study Resource'],
];

function downloadTextFile(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function LibraryImportCenter({
  workspace,
  subjects,
  existingAssessments,
  actorName,
  onImported,
  onOpenAiStudio,
}: {
  workspace: WorkspaceClient;
  subjects: Array<{ id: string; name: string }>;
  existingAssessments: Array<{ id: string; title: string }>;
  actorName: string;
  onImported: () => Promise<void> | void;
  onOpenAiStudio?: () => void;
}) {
  const [subTab, setSubTab] = useState<'bulk' | 'folder' | 'audit'>('bulk');
  const [dragActive, setDragActive] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteFormat, setPasteFormat] = useState<'csv' | 'json'>('csv');
  const [drafts, setDrafts] = useState<ImportedAssessmentDraft[]>([]);
  const [failedDraftIds, setFailedDraftIds] = useState<string[]>([]);
  const [sourceLabel, setSourceLabel] = useState('');

  const [classifiedFiles, setClassifiedFiles] = useState<Array<{ item: ClassifiedUploadItem; file: File }>>([]);
  const [targetSubjectId, setTargetSubjectId] = useState<string>(subjects[0]?.id || '');

  const [auditLog, setAuditLog] = useState<ImportAuditEntry[]>(() => loadImportAuditLog());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'info' | 'success' | 'error'>('info');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const existingTitles = useMemo(
    () => existingAssessments.map((a) => String(a.title || '')),
    [existingAssessments],
  );

  const showNotice = (text: string, tone: 'info' | 'success' | 'error' = 'info') => {
    setNotice(text);
    setNoticeTone(tone);
  };

  const handleFilesSelected = async (fileList: FileList | File[] | null) => {
    if (!fileList) return;
    const files = Array.from(fileList);
    if (!files.length) return;

    const newDrafts: ImportedAssessmentDraft[] = [];
    const newClassified: Array<{ item: ClassifiedUploadItem; file: File }> = [];
    const errors: string[] = [];

    for (const file of files) {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      const lower = file.name.toLowerCase();

      if (lower.endsWith('.csv')) {
        const text = await file.text();
        const parsed = parseBulkAssessmentsCsv(text, existingTitles, file.name);
        if (parsed.fatalError) {
          errors.push(`${file.name}: ${parsed.fatalError}`);
        } else {
          newDrafts.push(...parsed.drafts);
          setSourceLabel(file.name);
        }
      } else if (lower.endsWith('.json')) {
        const text = await file.text();
        const parsed = parseBulkAssessmentsJson(text, existingTitles, file.name);
        if (parsed.fatalError) {
          errors.push(`${file.name}: ${parsed.fatalError}`);
        } else {
          newDrafts.push(...parsed.drafts);
          setSourceLabel(file.name);
        }
      } else {
        const defaultSubj = subjects.find((s) => s.id === targetSubjectId)?.name || 'General';
        const classified = classifyUploadedFile(file.name, file.size, rel, defaultSubj);
        newClassified.push({ item: classified, file });
      }
    }

    if (newDrafts.length > 0) {
      setDrafts((prev) => [...prev, ...newDrafts]);
      setSubTab('bulk');
      showNotice(
        `Parsed ${newDrafts.length} assessment${newDrafts.length === 1 ? '' : 's'} — review, edit, and validate before committing.`,
        'info',
      );
    }
    if (newClassified.length > 0) {
      setClassifiedFiles((prev) => [...prev, ...newClassified]);
      if (newDrafts.length === 0) setSubTab('folder');
      showNotice(
        `Pre-classified ${newClassified.length} file${newClassified.length === 1 ? '' : 's'} into past papers, mark schemes, syllabi, videos & resources.`,
        'info',
      );
    }
    if (errors.length > 0) {
      showNotice(errors.join(' · '), 'error');
    }
  };

  const handleParsePasted = () => {
    const raw = pasteText.trim();
    if (!raw) {
      showNotice('Paste CSV or JSON content first.', 'error');
      return;
    }
    const isJson = pasteFormat === 'json' || raw.startsWith('{') || raw.startsWith('[');
    const parsed = isJson
      ? parseBulkAssessmentsJson(raw, existingTitles, 'pasted.json')
      : parseBulkAssessmentsCsv(raw, existingTitles, 'pasted.csv');

    if (parsed.fatalError) {
      showNotice(parsed.fatalError, 'error');
      return;
    }
    setDrafts(parsed.drafts);
    setSourceLabel(isJson ? 'pasted.json' : 'pasted.csv');
    setFailedDraftIds([]);
    showNotice(
      `Validated ${parsed.drafts.length} assessment${parsed.drafts.length === 1 ? '' : 's'}. Review before committing to library.`,
      'success',
    );
  };

  const loadSampleBatch = (fmt: 'csv' | 'json') => {
    const sample = fmt === 'csv' ? buildSafeCsvTemplate() : buildSafeJsonTemplate();
    setPasteFormat(fmt);
    setPasteText(sample);
    const parsed =
      fmt === 'csv'
        ? parseBulkAssessmentsCsv(sample, existingTitles, 'sample-template.csv')
        : parseBulkAssessmentsJson(sample, existingTitles, 'sample-template.json');
    setDrafts(parsed.drafts);
    setSourceLabel(`sample-template.${fmt}`);
    setFailedDraftIds([]);
    showNotice(`Loaded sample ${fmt.toUpperCase()} batch for preview. Edit any row or commit to library.`, 'info');
  };

  const updateDraft = (id: string, patch: Partial<ImportedAssessmentDraft>) => {
    setDrafts((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  };

  const commitAssessments = async (onlyFailed = false) => {
    const candidates = drafts.filter((d) =>
      onlyFailed ? failedDraftIds.includes(d.id) : d.include && d.errors.length === 0,
    );
    if (!candidates.length) {
      showNotice('No valid selected assessments to import.', 'error');
      return;
    }
    setBusy(true);
    let succeeded = 0;
    const failedIds: string[] = [];
    const createdIds: string[] = [];

    for (const draft of candidates) {
      try {
        const matchedSubject = subjects.find(
          (s) => s.name.toLowerCase() === draft.subject.trim().toLowerCase(),
        );
        const mappedQuestions = draft.questions.map((q, idx) => ({
          position: idx + 1,
          question_type: q.question_type,
          prompt: q.prompt,
          marks: q.marks,
          max_marks: q.marks,
          answer_key: q.answer_key,
          model_answer: q.answer_key,
          rubric: q.rubric,
          marking_notes: q.rubric,
          topic: q.topic || draft.topic,
        }));
        const res = await workspace.saveAssessment({
          practiceOnly: false,
          lockQuestions: false,
          form: {
            title: draft.title.trim(),
            subject_id: matchedSubject?.id || null,
            subject_label: draft.subject.trim(),
            grade: draft.level || 'Standard',
            ib_programme: draft.level || '',
            duration_minutes: Math.max(15, draft.total_points * 2),
            is_untimed: false,
            status: 'draft',
            instructions: `Imported from ${draft.source_file}. Topic: ${draft.topic}. Achievement scale: ${getAchievementScaleById(draft.achievement_scale).name}.`,
            total_marks: draft.total_points,
          },
          questions: mappedQuestions,
        });
        const newId = res?.paper?.id;
        if (newId) {
          createdIds.push(newId);
          persistAchievementScale(getAchievementScaleById(draft.achievement_scale), newId);
        }
        succeeded++;
      } catch {
        failedIds.push(draft.id);
      }
    }

    const skipped = drafts.length - candidates.length;
    const entry: ImportAuditEntry = {
      id: `audit-${Date.now()}`,
      timestampIso: new Date().toISOString(),
      actorName: actorName || 'Educator',
      sourceName: sourceLabel || 'Bulk batch',
      importedCount: succeeded,
      failedCount: failedIds.length,
      skippedCount: skipped,
      mode: sourceLabel.endsWith('.json') ? 'json' : 'csv',
      note:
        failedIds.length > 0
          ? `${succeeded} committed, ${failedIds.length} failed (ready to retry).`
          : `All ${succeeded} validated assessment(s) committed cleanly.`,
    };
    setAuditLog(appendImportAuditLog(entry));
    setFailedDraftIds(failedIds);

    if (failedIds.length === 0) {
      setDrafts((prev) => prev.filter((d) => !candidates.some((c) => c.id === d.id)));
      showNotice(`Imported ${succeeded} assessment${succeeded === 1 ? '' : 's'} into your library.`, 'success');
    } else {
      showNotice(
        `Imported ${succeeded}; ${failedIds.length} failed. Click "Retry failed rows" or inspect errors.`,
        'error',
      );
    }

    await onImported();
    setBusy(false);
  };

  const commitClassifiedFolder = async () => {
    const selected = classifiedFiles.filter((c) => c.item.include);
    if (!selected.length) {
      showNotice('Select at least one file to upload into the subject resource library.', 'error');
      return;
    }
    setBusy(true);
    try {
      const payload: Array<Record<string, any>> = [];
      for (const { item, file } of selected) {
        const matchedSubject =
          subjects.find((s) => s.name.toLowerCase() === item.detectedSubjectHint.toLowerCase()) ||
          subjects.find((s) => s.id === targetSubjectId);

        let extractedText = '';
        if (
          ['txt', 'md', 'csv', 'json', 'pdf', 'docx'].includes(item.extension) &&
          file.size <= 4 * 1024 * 1024
        ) {
          try {
            const parsed = await extractStudyFileText(file);
            extractedText = String(parsed || '').slice(0, 14000);
          } catch {
            extractedText = '';
          }
        }

        payload.push({
          subject_id: matchedSubject?.id || null,
          title: item.safeFilename.replace(/\.[^.]+$/, ''),
          filename: item.safeFilename,
          relative_path: item.relativePath,
          mime_type: file.type || 'application/octet-stream',
          file_size: file.size,
          academic_year: item.detectedYear || '',
          category: item.category,
          tags: [item.category, item.detectedPaperLabel, item.detectedYear, item.detectedVariant].filter(Boolean),
          extracted_text: extractedText,
        });
      }

      await workspace.uploadResources(payload);
      const entry: ImportAuditEntry = {
        id: `audit-${Date.now()}`,
        timestampIso: new Date().toISOString(),
        actorName: actorName || 'Educator',
        sourceName: `${selected.length} folder/resource file(s)`,
        importedCount: selected.length,
        failedCount: 0,
        skippedCount: classifiedFiles.length - selected.length,
        mode: 'folder',
        note: `Uploaded & classified into subject library (${Array.from(new Set(selected.map((s) => s.item.category))).join(', ')}).`,
      };
      setAuditLog(appendImportAuditLog(entry));
      setClassifiedFiles((prev) => prev.filter((c) => !c.item.include));
      showNotice(
        `Uploaded ${selected.length} classified file${selected.length === 1 ? '' : 's'} into your Subject Library.`,
        'success',
      );
      await onImported();
    } catch (err) {
      showNotice(messageOf(err) || 'Could not upload folder files.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const validSelectedCount = drafts.filter((d) => d.include && d.errors.length === 0).length;

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">LIBRARY IMPORT CENTER</div>
          <h1>Bulk import assessments, past papers &amp; folders</h1>
          <p>
            Drop CSV/JSON batches or whole subject folders containing past papers, mark schemes, syllabi, slides, and
            videos. Every file is pre-classified and validated before committing.
          </p>
        </div>
        <div className="import-template-actions">
          <Button
            type="button"
            variant="secondary"
            onClick={() => downloadTextFile(buildSafeCsvTemplate(), 'papertrail-import-template.csv', 'text/csv;charset=utf-8')}
          >
            <FileSpreadsheet size={15} />
            CSV template
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => downloadTextFile(buildSafeJsonTemplate(), 'papertrail-import-template.json', 'application/json')}
          >
            <FileJson size={15} />
            JSON template
          </Button>
        </div>
      </div>

      {notice && (
        <Notice tone={noticeTone} onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}

      {/* Drag & drop dropzone */}
      <div
        className={'import-dropzone ' + (dragActive ? 'active' : '')}
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          void handleFilesSelected(e.dataTransfer.files);
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".csv,.json,.pdf,.docx,.txt,.md,.png,.jpg,.jpeg,.webp,video/*,audio/*,.pptx"
          style={{ display: 'none' }}
          onChange={(e) => {
            void handleFilesSelected(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          webkitdirectory=""
          style={{ display: 'none' }}
          onChange={(e) => {
            void handleFilesSelected(e.target.files);
            e.target.value = '';
          }}
        />
        <Upload size={26} />
        <strong>Drop CSV, JSON, past papers, syllabi, videos, or a whole folder here</strong>
        <p className="muted-copy">
          Safeguards active: strict JSON structure checks, duplicate detection, untrusted filename sanitization, and CSV
          formula-injection protection (<code>= + - @</code>).
        </p>
        <div className="folder-upload-actions">
          <Button type="button" variant="primary" onClick={() => fileInputRef.current?.click()}>
            <FileUp size={15} />
            Choose files (CSV / JSON / PDF / Video)
          </Button>
          <Button type="button" variant="secondary" onClick={() => folderInputRef.current?.click()}>
            <FolderUp size={15} />
            Upload entire folder
          </Button>
          <Button type="button" variant="secondary" onClick={() => loadSampleBatch('csv')}>
            <Sparkles size={15} />
            Try sample CSV batch
          </Button>
        </div>
      </div>

      <div className="study-lab-tabs" role="tablist" aria-label="Import center sections">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'bulk'}
          className={subTab === 'bulk' ? 'selected' : ''}
          onClick={() => setSubTab('bulk')}
        >
          <FileSpreadsheet size={15} />
          CSV / JSON batch ({drafts.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'folder'}
          className={subTab === 'folder' ? 'selected' : ''}
          onClick={() => setSubTab('folder')}
        >
          <FolderUp size={15} />
          Classified folder files ({classifiedFiles.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'audit'}
          className={subTab === 'audit' ? 'selected' : ''}
          onClick={() => setSubTab('audit')}
        >
          <History size={15} />
          Import audit trail ({auditLog.length})
        </button>
      </div>

      {subTab === 'bulk' && (
        <div className="card">
          <div className="card-head-inline">
            <div>
              <div className="eyebrow">STRICT STRUCTURE &amp; PREVIEW BEFORE COMMIT</div>
              <h3>Paste or review CSV / JSON assessments</h3>
            </div>
            <div className="segmented-inline">
              <button
                type="button"
                className={pasteFormat === 'csv' ? 'selected' : ''}
                onClick={() => setPasteFormat('csv')}
              >
                CSV
              </button>
              <button
                type="button"
                className={pasteFormat === 'json' ? 'selected' : ''}
                onClick={() => setPasteFormat('json')}
              >
                JSON
              </button>
            </div>
          </div>

          <Field
            label={
              pasteFormat === 'csv'
                ? 'CSV columns: title, subject, level, topic, assessment_type, total_points, achievement_scale, question, marks, answer_key, rubric, source_file, tags'
                : 'JSON array of assessments or { "assessments": [ ... ] }'
            }
          >
            <textarea
              rows={5}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={
                pasteFormat === 'csv'
                  ? 'title,subject,level,topic,assessment_type,total_points,achievement_scale,question,marks,answer_key,rubric,source_file,tags'
                  : '{"assessments": [{"title": "...", "subject": "...", "questions": [...]}]}'
              }
            />
          </Field>
          <div className="folder-upload-actions" style={{ marginTop: '0.6rem' }}>
            <Button type="button" variant="secondary" onClick={handleParsePasted}>
              <ShieldCheck size={15} />
              Validate &amp; preview batch
            </Button>
            <Button type="button" variant="secondary" onClick={() => loadSampleBatch('json')}>
              Load sample JSON
            </Button>
            {drafts.length > 0 && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setDrafts([]);
                  setFailedDraftIds([]);
                }}
              >
                <Trash2 size={14} />
                Clear queue
              </Button>
            )}
          </div>

          {drafts.length > 0 && (
            <div style={{ marginTop: '1.1rem' }}>
              <div className="quota-audit-scroll">
                <table className="quota-audit-table import-preview-table">
                  <thead>
                    <tr>
                      <th>Import</th>
                      <th>Title (editable)</th>
                      <th>Subject</th>
                      <th>Level</th>
                      <th>Qs</th>
                      <th>Raw Points</th>
                      <th>Achievement Scale</th>
                      <th>Validation</th>
                    </tr>
                  </thead>
                  <tbody>
                    {drafts.map((d) => {
                      const hasError = d.errors.length > 0;
                      const failedPrev = failedDraftIds.includes(d.id);
                      return (
                        <tr key={d.id}>
                          <td>
                            <input
                              type="checkbox"
                              checked={d.include}
                              disabled={hasError}
                              onChange={(e) => updateDraft(d.id, { include: e.target.checked })}
                            />
                          </td>
                          <td>
                            <input
                              type="text"
                              value={d.title}
                              onChange={(e) => updateDraft(d.id, { title: e.target.value })}
                            />
                          </td>
                          <td>
                            <input
                              type="text"
                              value={d.subject}
                              style={{ width: 145 }}
                              onChange={(e) => updateDraft(d.id, { subject: e.target.value })}
                            />
                          </td>
                          <td>{d.level}</td>
                          <td>{d.questions.length}</td>
                          <td>{d.total_points} pts</td>
                          <td>
                            <select
                              value={d.achievement_scale}
                              onChange={(e) => updateDraft(d.id, { achievement_scale: e.target.value })}
                            >
                              {BUILT_IN_ACHIEVEMENT_SCALES.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="import-status-cell">
                            {hasError ? (
                              <span className="status-text-error">
                                <AlertTriangle size={13} /> {d.errors[0]}
                              </span>
                            ) : failedPrev ? (
                              <span className="status-text-error">Failed on last commit</span>
                            ) : d.isDuplicate ? (
                              <span className="status-text-warn">Duplicate title (skipped by default)</span>
                            ) : d.warnings.length > 0 ? (
                              <span className="status-text-warn">{d.warnings[0]}</span>
                            ) : (
                              <span className="status-text-ok">
                                <CheckCircle2 size={13} /> Ready
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="import-commit-bar">
                <span className="muted-copy">
                  {validSelectedCount} of {drafts.length} assessment{drafts.length === 1 ? '' : 's'} ready to commit
                  {failedDraftIds.length > 0 ? ` · ${failedDraftIds.length} failed` : ''}
                </span>
                <div className="folder-upload-actions">
                  {failedDraftIds.length > 0 && (
                    <Button type="button" variant="secondary" disabled={busy} onClick={() => void commitAssessments(true)}>
                      <RefreshCw size={14} />
                      Retry {failedDraftIds.length} failed
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="primary"
                    disabled={busy || validSelectedCount === 0}
                    onClick={() => void commitAssessments(false)}
                  >
                    <Download size={15} />
                    {busy ? 'Importing…' : `Commit ${validSelectedCount} to library`}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'folder' && (
        <div className="card">
          <div className="card-head-inline">
            <div>
              <div className="eyebrow">TRANSPARENT PRE-CLASSIFICATION</div>
              <h3>Past papers, mark schemes, syllabi &amp; videos</h3>
              <p className="muted-copy">
                Verify what Papertrail detected before saving into your Subject Library.
              </p>
            </div>
            {subjects.length > 0 && (
              <Field label="Default subject">
                <select value={targetSubjectId} onChange={(e) => setTargetSubjectId(e.target.value)}>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </div>

          <div style={{ margin: '0.85rem 0 1rem' }}>
            <ZipBatchImportPanel
              workspace={workspace}
              subjectId={targetSubjectId || subjects[0]?.id || ''}
              subjectName={
                subjects.find((s) => s.id === (targetSubjectId || subjects[0]?.id))?.name ||
                'Resource Library'
              }
              actorName={actorName}
              onCommitted={async () => {
                setAuditLog(loadImportAuditLog());
                await onImported();
              }}
            />
          </div>

          {classifiedFiles.length === 0 ? (
            <p className="muted-copy" style={{ padding: '1rem 0' }}>
              No folder files queued yet. Click <strong>Upload entire folder</strong> or drop PDFs, DOCX, slides, audio,
              or videos above.
            </p>
          ) : (
            <>
              <div className="quota-audit-scroll">
                <table className="quota-audit-table">
                  <thead>
                    <tr>
                      <th>Keep</th>
                      <th>File (sanitized)</th>
                      <th>AI / Rule-Based Detection</th>
                      <th>Category</th>
                      <th>Subject</th>
                      <th>Year</th>
                      <th>Size</th>
                    </tr>
                  </thead>
                  <tbody>
                    {classifiedFiles.map(({ item }, idx) => (
                      <tr key={item.id}>
                        <td>
                          <input
                            type="checkbox"
                            checked={item.include}
                            onChange={(e) =>
                              setClassifiedFiles((prev) =>
                                prev.map((entry, i) =>
                                  i === idx ? { ...entry, item: { ...entry.item, include: e.target.checked } } : entry,
                                ),
                              )
                            }
                          />
                        </td>
                        <td>{item.safeFilename}</td>
                        <td className="muted-copy">{item.summaryLabel}</td>
                        <td>
                          <select
                            value={item.category}
                            onChange={(e) =>
                              setClassifiedFiles((prev) =>
                                prev.map((entry, i) =>
                                  i === idx
                                    ? { ...entry, item: { ...entry.item, category: e.target.value as BulkResourceCategory } }
                                    : entry,
                                ),
                              )
                            }
                          >
                            {CATEGORY_OPTIONS.map(([val, lbl]) => (
                              <option key={val} value={val}>
                                {lbl}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <input
                            type="text"
                            value={item.detectedSubjectHint}
                            style={{ width: 140 }}
                            onChange={(e) =>
                              setClassifiedFiles((prev) =>
                                prev.map((entry, i) =>
                                  i === idx
                                    ? { ...entry, item: { ...entry.item, detectedSubjectHint: e.target.value } }
                                    : entry,
                                ),
                              )
                            }
                          />
                        </td>
                        <td>
                          <input
                            type="text"
                            value={item.detectedYear}
                            placeholder="2025"
                            style={{ width: 66 }}
                            onChange={(e) =>
                              setClassifiedFiles((prev) =>
                                prev.map((entry, i) =>
                                  i === idx ? { ...entry, item: { ...entry.item, detectedYear: e.target.value } } : entry,
                                ),
                              )
                            }
                          />
                        </td>
                        <td>{formatBytes(item.sizeBytes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="import-commit-bar">
                <Button type="button" variant="secondary" onClick={() => setClassifiedFiles([])}>
                  Clear files
                </Button>
                <div className="folder-upload-actions">
                  {onOpenAiStudio && (
                    <Button type="button" variant="secondary" onClick={onOpenAiStudio}>
                      <Sparkles size={14} />
                      Open multimodal AI parser
                    </Button>
                  )}
                  <Button type="button" variant="primary" disabled={busy} onClick={() => void commitClassifiedFolder()}>
                    <FolderUp size={15} />
                    {busy ? 'Uploading…' : 'Save classified files to Subject Library'}
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {subTab === 'audit' && (
        <div className="card">
          <div className="eyebrow">IMPORT AUDIT TRAIL</div>
          <h3>Recent uploads &amp; batch commits</h3>
          {auditLog.length === 0 ? (
            <p className="muted-copy" style={{ marginTop: '0.5rem' }}>
              No imports recorded yet. Every CSV, JSON, and folder commit logs who uploaded it, when, and what changed.
            </p>
          ) : (
            <div className="quota-audit-scroll" style={{ marginTop: '0.75rem' }}>
              <table className="quota-audit-table">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Actor</th>
                    <th>Mode</th>
                    <th>Source</th>
                    <th>Committed</th>
                    <th>Failed</th>
                    <th>Skipped</th>
                    <th>Summary</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLog.map((row) => (
                    <tr key={row.id}>
                      <td>{new Date(row.timestampIso).toLocaleString()}</td>
                      <td>{row.actorName}</td>
                      <td>{row.mode.toUpperCase()}</td>
                      <td>{row.sourceName}</td>
                      <td>{row.importedCount}</td>
                      <td>{row.failedCount}</td>
                      <td>{row.skippedCount}</td>
                      <td>{row.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
