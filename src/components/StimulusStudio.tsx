import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Database, FlaskConical, FolderSearch, Sparkles, Table2, Wand2 } from 'lucide-react';
import { isAbortError, StudioGenerationError, StudioRequestController } from '../lib/builder/studioAiClient';
import { repairJsonText, stimulusAiPayloadSchema } from '../lib/builder/studioSchemas';
import {
  applyStructureToBlueprint,
  buildOneGoStimulusPrompt,
  parseSavedPromptLibrary,
  parseStimulusData,
  recommendStructures,
  savePromptStructure,
  serializeSavedPromptLibrary,
  toEditorialTableMarkdown,
  validateStimulusDraft,
  SAVED_PROMPT_LIBRARY_KEY,
  type SavedPromptStructure,
  type StimulusDraft,
  type StimulusKind,
} from '../lib/stimuli/stimulusStudio';
import { defaultSafeStorage, readSafeJson, writeSafeJson } from '../lib/storage/safeLocalStore';
import { Badge, Popover, Sheet, StatTile, Tabs, Table, TBody, TD, TH, THead, TR } from './ui/pt-ui';
import { Button, Field, Notice } from './UI';

const LIBRARY_SCHEMA = 1;

const KIND_META: Array<{ id: StimulusKind; label: string; icon: React.ReactNode }> = [
  { id: 'primary_source', label: 'Primary / literary', icon: <BookOpen size={13} /> },
  { id: 'data_table', label: 'Data table', icon: <Table2 size={13} /> },
  { id: 'lab_setup', label: 'Lab setup', icon: <FlaskConical size={13} /> },
  { id: 'case_study', label: 'Case dossier', icon: <FolderSearch size={13} /> },
];

const EMPTY_DRAFT: StimulusDraft = {
  kind: 'primary_source',
  title: '',
  content: '',
  author: '',
  year: '',
  provenance: '',
  lineNumbers: true,
  dataFormat: 'csv',
  questions: [],
};

export function StimulusStudio({
  subject,
  curriculum,
  onApply,
  onGenerate,
  onGenerated,
  onDraftChange,
  initialDraft,
  compact = false,
}: {
  subject: string;
  curriculum: string;
  onApply?: (draft: StimulusDraft) => void;
  onGenerate?: (prompt: { system: string; user: string; signal: AbortSignal }) => Promise<unknown>;
  onGenerated?: (draft: StimulusDraft) => void;
  onDraftChange?: (draft: StimulusDraft) => void;
  initialDraft?: Partial<StimulusDraft>;
  compact?: boolean;
}) {
  const storage = useMemo(() => defaultSafeStorage(), []);
  const [draft, setDraft] = useState<StimulusDraft>({ ...EMPTY_DRAFT, ...(initialDraft || {}) });
  const requestRef = useRef<StudioRequestController | null>(null);
  const propagatedRef = useRef(false);
  const initialKey = JSON.stringify(initialDraft || {});
  const [library, setLibrary] = useState<SavedPromptStructure[]>(() =>
    readSafeJson<SavedPromptStructure[]>(storage, SAVED_PROMPT_LIBRARY_KEY, {
      schemaVersion: LIBRARY_SCHEMA,
      fallback: [],
    }).data || [],
  );
  const [topic, setTopic] = useState('');
  const [marks, setMarks] = useState('24');
  const [questionCount, setQuestionCount] = useState('4');
  const [includeVideo, setIncludeVideo] = useState(false);
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'error' | 'success' | 'info'>('info');
  const [promptOpen, setPromptOpen] = useState(false);
  const [generatedPrompt, setGeneratedPrompt] = useState('');
  const [generating, setGenerating] = useState(false);
  const [savedLabel, setSavedLabel] = useState('');
  const [savedPrompt, setSavedPrompt] = useState('');
  const [savedSections, setSavedSections] = useState('Section A: short, data_analysis: 20');

  const patch = (change: Partial<StimulusDraft>) => setDraft((current) => ({ ...current, ...change }));
  const validation = validateStimulusDraft(draft);

  useEffect(() => {
    writeSafeJson(storage, SAVED_PROMPT_LIBRARY_KEY, library, LIBRARY_SCHEMA);
  }, [library, storage]);

  useEffect(() => {
    setDraft({ ...EMPTY_DRAFT, ...(initialDraft || {}) });
    // Restores arrive as a new serialized value; keystrokes do not recreate it.
  }, [initialKey]);

  useEffect(() => {
    if (!propagatedRef.current) {
      propagatedRef.current = true;
      return;
    }
    onDraftChange?.(draft);
  }, [draft]);

  useEffect(() => () => requestRef.current?.cancel(), []);

  const recommendations = recommendStructures(library, { subject, curriculum, topic });

  const formatTable = () => {
    const parsed = parseStimulusData(draft.rawData || '', draft.dataFormat || 'csv');
    patch({ table: parsed.table });
    if (parsed.errors.length) {
      setNoticeTone('error');
      setNotice(parsed.errors.join(' '));
    } else {
      setNoticeTone('success');
      setNotice(`${parsed.table.rows.length} rows formatted into an editorial table.`);
    }
  };

  const oneGo = async () => {
    const prompt = buildOneGoStimulusPrompt({
      subject,
      curriculum,
      topic: topic || draft.title || 'Core topic',
      kind: draft.kind,
      marks: Math.max(1, Number(marks) || 24),
      questionCount: Math.max(1, Math.min(20, Number(questionCount) || 4)),
      includeVideo,
      teacherNotes: draft.content.slice(0, 500),
    });
    setGeneratedPrompt(prompt.user);
    setPromptOpen(true);
    if (!onGenerate) return;
    const controller = requestRef.current ?? (requestRef.current = new StudioRequestController());
    const signal = controller.begin();
    setGenerating(true);
    try {
      const reply = await onGenerate({ system: prompt.system, user: prompt.user, signal });
      if (signal.aborted) return;
      const parsed = stimulusAiPayloadSchema.safeParse(repairJsonText(reply));
      if (!parsed.success) {
        const issues = parsed.error.issues.slice(0, 6).map((issue) => `${issue.path.join('.') || 'payload'}: ${issue.message}`);
        setNoticeTone('error');
        setNotice(`The AI draft needs a fix: ${issues.join('; ')}`);
        return;
      }
      const payload = parsed.data;
      const nextDraft: StimulusDraft = {
        ...draft,
        kind: payload.kind,
        title: payload.title || draft.title,
        content: payload.content || draft.content,
        author: payload.author || draft.author,
        year: payload.year || draft.year,
        provenance: payload.provenance || draft.provenance,
        rawData: payload.rawData || draft.rawData,
        dataFormat: payload.dataFormat || draft.dataFormat,
        table: payload.table?.columns.length ? payload.table : draft.table,
      };
      setDraft(nextDraft);
      onGenerated?.(nextDraft);
      setNoticeTone('success');
      setNotice(
        `Generated "${nextDraft.title || nextDraft.kind}" with ${payload.questions.length} linked question${payload.questions.length === 1 ? '' : 's'}.`,
      );
    } catch (error: any) {
      if (isAbortError(error)) {
        if (requestRef.current?.didTimeOut) {
          setNoticeTone('error');
          setNotice('The AI request timed out after 25 seconds. Nothing was lost - try again.');
        }
        return;
      }
      setNoticeTone('error');
      setNotice(
        error instanceof StudioGenerationError && error.issues.length
          ? `${error.message}`
          : error?.message || 'Could not generate the stimulus right now.',
      );
    } finally {
      setGenerating(false);
    }
  };

  const saveStructure = () => {
    const sections = savedSections
      .split(/\r?\n/)
      .map((line) => {
        const [title, types, sectionMarks] = line.split(':');
        return {
          title: (title || 'Section').trim(),
          questionTypes: (types || '').split(/[,/]/).map((type) => type.trim()).filter(Boolean),
          marks: Number(sectionMarks) || 0,
        };
      })
      .filter((section) => section.title);
    if (!savedLabel.trim() || !sections.length) {
      setNoticeTone('error');
      setNotice('Add a paper label and at least one section (title: types: marks).');
      return;
    }
    setLibrary((current) =>
      savePromptStructure(
        current,
        {
          subject,
          curriculum,
          paperLabel: savedLabel.trim(),
          promptTemplate: savedPrompt.trim() || topic,
          sections,
        },
        Date.now(),
      ),
    );
    setNoticeTone('success');
    setNotice(`Saved "${savedLabel.trim()}" to your ${subject} structure library.`);
    setSavedLabel('');
  };

  const dataTable = draft.table?.columns.length ? draft.table : null;

  return (
    <section className={`stimulus-studio ${compact ? 'is-compact' : ''}`} aria-label="AI stimulus studio">
      <div className="stimulus-studio-head">
        <div>
          <div className="eyebrow">
            <Wand2 size={13} /> STIMULUS STUDIO
          </div>
          <h3>Author the stimulus and its questions in one go</h3>
          <p>Structured source types, editorial tables and a subject-aware prompt library. Prompts stay server-side.</p>
        </div>
        <Popover
          ariaLabel="How the stimulus is generated"
          align="end"
          trigger={<button type="button" className="text-button">How this is calculated</button>}
        >
          <div className="pt-how-calc">
            <strong>One-go generation</strong>
            <p>
              The studio validates the stimulus shape, composes the server prompt with the mark calibration contract,
              and asks for one JSON pass containing both stimuli and linked questions. Saved structures are ranked by
              exact subject, curriculum and topic overlap.
            </p>
          </div>
        </Popover>
      </div>

      {notice && (
        <Notice tone={noticeTone === 'error' ? 'error' : noticeTone === 'success' ? 'success' : 'info'} onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}

      <Tabs
        ariaLabel="Stimulus type"
        value={draft.kind}
        onChange={(kind) => patch({ kind })}
        items={KIND_META.map((kind) => ({ id: kind.id, label: <>{kind.icon} {kind.label}</> }))}
      />

      <div className="stimulus-editor-grid">
        <div className="stimulus-editor-form">
          <Field label="Title">
            <input value={draft.title} onChange={(event) => patch({ title: event.target.value })} maxLength={140} />
          </Field>

          {draft.kind === 'primary_source' && (
            <>
              <div className="form-grid">
                <Field label="Author">
                  <input value={draft.author || ''} onChange={(event) => patch({ author: event.target.value })} />
                </Field>
                <Field label="Year">
                  <input value={draft.year || ''} onChange={(event) => patch({ year: event.target.value })} maxLength={12} />
                </Field>
              </div>
              <Field label="Provenance / citation">
                <input value={draft.provenance || ''} onChange={(event) => patch({ provenance: event.target.value })} placeholder="Publisher, edition, archive…" />
              </Field>
              <label className="checkline">
                <input type="checkbox" checked={Boolean(draft.lineNumbers)} onChange={(event) => patch({ lineNumbers: event.target.checked })} />
                Number the lines for close reading
              </label>
            </>
          )}

          {draft.kind === 'data_table' && (
            <>
              <div className="form-grid">
                <Field label="Paste data">
                  <textarea rows={5} value={draft.rawData || ''} onChange={(event) => patch({ rawData: event.target.value })} placeholder="Year,Rate\n2024,3.2" />
                </Field>
                <Field label="Format">
                  <select value={draft.dataFormat || 'csv'} onChange={(event) => patch({ dataFormat: event.target.value as any })}>
                    <option value="csv">CSV</option>
                    <option value="json">JSON array</option>
                    <option value="table">Pipe table</option>
                  </select>
                </Field>
              </div>
              <Button type="button" variant="secondary" onClick={formatTable}>
                <Table2 size={13} /> Format editorial table
              </Button>
            </>
          )}

          {draft.kind === 'lab_setup' && (
            <div className="form-grid">
              <Field label="Apparatus (one per line)">
                <textarea
                  rows={3}
                  value={(draft.scenario?.apparatus || []).join('\n')}
                  onChange={(event) => patch({ scenario: { ...draft.scenario, apparatus: event.target.value.split(/\r?\n/).filter(Boolean) } })}
                />
              </Field>
              <Field label="Variables (one per line)">
                <textarea
                  rows={3}
                  value={(draft.scenario?.variables || []).join('\n')}
                  onChange={(event) => patch({ scenario: { ...draft.scenario, variables: event.target.value.split(/\r?\n/).filter(Boolean) } })}
                />
              </Field>
              <Field label="Safety note">
                <input value={draft.scenario?.safety || ''} onChange={(event) => patch({ scenario: { ...draft.scenario, safety: event.target.value } })} />
              </Field>
            </div>
          )}

          {draft.kind === 'case_study' && (
            <>
              <Field label="Case context">
                <textarea rows={3} value={draft.caseStudy?.context || ''} onChange={(event) => patch({ caseStudy: { ...draft.caseStudy, context: event.target.value } })} />
              </Field>
              <Field label="Stakeholders (comma separated)">
                <input
                  value={(draft.caseStudy?.stakeholders || []).join(', ')}
                  onChange={(event) => patch({ caseStudy: { ...draft.caseStudy, stakeholders: event.target.value.split(',').map((item) => item.trim()).filter(Boolean) } })}
                />
              </Field>
            </>
          )}

          <Field label={draft.kind === 'data_table' ? 'Analytical commentary (optional)' : 'Passage / scenario text'}>
            <textarea rows={draft.kind === 'primary_source' ? 6 : 3} value={draft.content} onChange={(event) => patch({ content: event.target.value })} />
          </Field>

          <label className="checkline">
            <input type="checkbox" checked={includeVideo} onChange={(event) => setIncludeVideo(event.target.checked)} />
            Include a real YouTube video stimulus (stimuli section only, with thumbnail + attribution)
          </label>
          {includeVideo && (
            <div className="form-grid">
              <Field label="YouTube URL">
                <input value={draft.videoUrl || ''} onChange={(event) => patch({ videoUrl: event.target.value })} placeholder="https://www.youtube.com/watch?v=…" />
              </Field>
              <Field label="Thumbnail image URL">
                <input value={draft.videoThumbnailUrl || ''} onChange={(event) => patch({ videoThumbnailUrl: event.target.value })} placeholder="https://i.ytimg.com/vi/…/hqdefault.jpg" />
              </Field>
              <Field label="Attribution">
                <input value={draft.videoAttribution || ''} onChange={(event) => patch({ videoAttribution: event.target.value })} placeholder="Creator / channel" />
              </Field>
            </div>
          )}

          <div className="stimulus-generation-bar">
            <Field label="Topic">
              <input value={topic} onChange={(event) => setTopic(event.target.value)} placeholder="Osmosis, circular motion, inflation…" />
            </Field>
            <Field label="Marks">
              <input type="number" min={1} max={200} value={marks} onChange={(event) => setMarks(event.target.value)} />
            </Field>
            <Field label="Questions">
              <input type="number" min={1} max={20} value={questionCount} onChange={(event) => setQuestionCount(event.target.value)} />
            </Field>
            <Button type="button" onClick={() => void oneGo()} disabled={generating}>
              <Sparkles size={14} /> {generating ? 'Generating…' : 'Generate Stimulus in One Go'}
            </Button>
            {generating && (
              <Button
                type="button"
                variant="quiet"
                onClick={() => {
                  requestRef.current?.cancel();
                  setGenerating(false);
                }}
              >
                Cancel
              </Button>
            )}
          </div>

          <div className="stimulus-validation">
            {validation.errors.map((error) => (
              <p key={error} className="pt-validation-error">• {error}</p>
            ))}
            {validation.warnings.map((warning) => (
              <p key={warning} className="pt-validation-warning">• {warning}</p>
            ))}
            {validation.ok && !validation.warnings.length && <Badge tone="success">Stimulus looks complete</Badge>}
            <span className="muted small-note">{validation.wordCount} words</span>
          </div>

          {onApply && (
            <Button type="button" variant="secondary" disabled={!validation.ok} onClick={() => onApply(draft)}>
              Use this stimulus in the paper
            </Button>
          )}
        </div>

        <aside className="stimulus-studio-side">
          {dataTable ? (
            <div className="stimulus-table-preview">
              <div className="eyebrow">
                <Database size={12} /> EDITORIAL TABLE
              </div>
              <Table>
                <THead>
                  <TR>{dataTable.columns.map((column) => <TH key={column}>{column}</TH>)}</TR>
                </THead>
                <TBody>
                  {dataTable.rows.slice(0, 8).map((row, index) => (
                    <TR key={index}>
                      {dataTable.columns.map((_, cell) => <TD key={cell}>{row[cell] || '—'}</TD>)}
                    </TR>
                  ))}
                </TBody>
              </Table>
              <textarea readOnly rows={4} value={toEditorialTableMarkdown(dataTable)} aria-label="Markdown table" />
            </div>
          ) : (
            <div className="stimulus-empty">
              <BookOpen size={24} />
              <p>Paste a dataset to see the formatted editorial table here.</p>
            </div>
          )}

          <div className="stimulus-library">
            <div className="eyebrow">SAVED PROMPTS &amp; STRUCTURES · {subject.toUpperCase()}</div>
            {recommendations.length === 0 ? (
              <p className="simple-empty">No saved structures yet. Save your first blueprint below.</p>
            ) : (
              <ul className="stimulus-recommendations">
                {recommendations.map(({ entry, score, reasons }) => (
                  <li key={entry.id}>
                    <div>
                      <strong>{entry.paperLabel}</strong>
                      <small>
                        {entry.curriculum} · {entry.totalMarks}m · score {score}
                      </small>
                      <div className="pt-plan-strengths">
                        {reasons.map((reason) => (
                          <Badge key={reason} tone="neutral">{reason}</Badge>
                        ))}
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="quiet"
                      onClick={() => {
                        const blueprint = applyStructureToBlueprint(entry);
                        setSavedPrompt(entry.promptTemplate);
                        setSavedLabel(entry.paperLabel);
                        setSavedSections(blueprint.sections.map((section) => `${section.title}: ${section.questionTypes.join(', ')}: ${section.marks}`).join('\n'));
                        setTopic(entry.promptTemplate.slice(0, 60));
                        setNoticeTone('info');
                        setNotice(`Applied "${entry.paperLabel}" (${blueprint.totalMarks} marks, ${blueprint.sections.length} sections).`);
                      }}
                    >
                      Apply
                    </Button>
                  </li>
                ))}
              </ul>
            )}

            <div className="stimulus-library-form">
              <Field label="Paper label">
                <input value={savedLabel} onChange={(event) => setSavedLabel(event.target.value)} placeholder="Paper 2 · Data response" />
              </Field>
              <Field label="Prompt template">
                <textarea rows={2} value={savedPrompt} onChange={(event) => setSavedPrompt(event.target.value)} placeholder="Reusable generation prompt…" />
              </Field>
              <Field label="Sections (title: types: marks)">
                <textarea rows={3} value={savedSections} onChange={(event) => setSavedSections(event.target.value)} />
              </Field>
              <Button type="button" variant="secondary" onClick={saveStructure}>
                Save structure to library
              </Button>
            </div>

            <div className="pt-queue-stats">
              <StatTile label="Saved structures" value={library.length} hint={`${subject} · ${curriculum}`} tone="accent" />
              <StatTile label="Recommended" value={recommendations.length} hint="Subject-aware" />
            </div>
          </div>
        </aside>
      </div>

      <Sheet open={promptOpen} onClose={() => setPromptOpen(false)} title="One-go generation prompt">
        <pre className="pt-letter-preview">{generatedPrompt}</pre>
        <p className="muted small-note">
          This is the exact server-side contract. It is never shipped to a student device.
        </p>
      </Sheet>
    </section>
  );
}
