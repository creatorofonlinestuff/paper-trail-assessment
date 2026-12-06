import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  FileText,
  Heading2,
  HelpCircle,
  Image as ImageIcon,
  Info,
  Sparkles,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { generateStudyDiagram, scribeExamText } from '../lib/geminiClient';
import { structureRawPaperLocally, type StructuredCopyItem } from '../lib/adaptiveEffortEngine';
import { messageOf } from '../lib/storageUtils';
import { Button, Field, Notice } from './UI';

export interface CopyPaperDraftPayload {
  title: string;
  subject_id: string;
  subject_label: string;
  topic: string;
  grade: string;
  instructions: string;
  criteria_ids: string[];
  questions: Array<Record<string, any>>;
}

const SAMPLE_RAW_PAPER = `IB Environmental Systems & Societies — Unit 3 Check
Instructions: Answer all questions in Section A and Section B. Show all working, include S.I. units, and reference data from Source A where prompted.

Section A: Ecosystem Energy Flow
Source A: In a temperate grassland ecosystem, gross primary productivity (GPP) was measured at 14,200 kJ m⁻² yr⁻¹. Plant respiration accounted for 6,100 kJ m⁻² yr⁻¹. Primary consumers assimilated 890 kJ m⁻² yr⁻¹.
Video: https://www.youtube.com/watch?v=lnAKICtJIA4 [0:30-2:15] Trophic pyramid field overview
[Diagram: Labeled energy flow pyramid showing Producers 14,200 kJ, Respiration loss 6,100 kJ, and Primary Consumers 890 kJ]
1a. Define net primary productivity (NPP) and state its formula. [1 mark]
1b. Calculate the NPP value for this grassland with S.I. units. [2 marks]
2. Outline why energy transfer between trophic levels is typically close to 10%. [2 marks]
3. Which process returns fixed carbon from producers directly to the atmosphere? [1 mark]
A. Nitrogen fixation
B. Cellular respiration
C. Denitrification
D. Transpiration

Section B: Conservation Case Study (Reading Only)
Source B: Two regional wildlife reserves are competing for municipal funding: Reserve Alpha protects 120 km² of contiguous old-growth forest, while Reserve Beta consists of four isolated 30 km² wetland patches connected by seasonal streams.
4. Evaluate which reserve design better supports long-term biodiversity resilience, justifying your recommendation with ecological principles. [6 marks]`;

function categoryLabel(cat: StructuredCopyItem['block_category']): string {
  if (cat === 'section') return 'Section';
  if (cat === 'instruction') return 'Instructions';
  if (cat === 'text') return 'Text / Source';
  return 'Question';
}

export function CopyPaperModal({
  open,
  subjects,
  criteria,
  onClose,
  onConfirmDraft,
}: {
  open: boolean;
  subjects: any[];
  criteria: any[];
  onClose: () => void;
  onConfirmDraft: (draft: CopyPaperDraftPayload) => void;
}) {
  const [step, setStep] = useState<'input' | 'preview'>('input');
  const [subjectId, setSubjectId] = useState('');
  const [customSubject, setCustomSubject] = useState('');
  const [grade, setGrade] = useState('');
  const [selectedCriteriaIds, setSelectedCriteriaIds] = useState<string[]>([]);
  const [customCriteriaText, setCustomCriteriaText] = useState('');
  const [rawText, setRawText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [draftTitle, setDraftTitle] = useState('');
  const [draftTopic, setDraftTopic] = useState('');
  const [draftInstructions, setDraftInstructions] = useState('');
  const [structuredItems, setStructuredItems] = useState<StructuredCopyItem[]>([]);
  const [usedMode, setUsedMode] = useState<'ai' | 'local'>('local');
  const [textOnlyMode, setTextOnlyMode] = useState(false);
  const [diagramBusyId, setDiagramBusyId] = useState('');

  const topSubjects = useMemo(
    () => (subjects || []).filter((s) => !s.parent_id),
    [subjects],
  );

  const availableCriteria = useMemo(() => {
    if (!subjectId) return criteria || [];
    const matching = (criteria || []).filter((c) => c.subject_id === subjectId);
    return matching.length ? matching : criteria || [];
  }, [criteria, subjectId]);

  const resolvedSubjectName = useMemo(() => {
    const found = (subjects || []).find((s) => s.id === subjectId);
    if (found) return found.name;
    return customSubject.trim() || 'General';
  }, [subjects, subjectId, customSubject]);

  const toggleCriterion = (id: string) => {
    setSelectedCriteriaIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const resetAndClose = () => {
    setError('');
    setStep('input');
    onClose();
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      setRawText((prev) => (prev.trim() ? `${prev.trim()}\n\n${content}` : content));
      setError('');
    } catch {
      setError('Could not read the selected text file. Paste your paper content directly instead.');
    } finally {
      e.target.value = '';
    }
  };

  const getCriteriaObjects = () => {
    const chosen = availableCriteria.filter((c) => selectedCriteriaIds.includes(c.id));
    const customNames = customCriteriaText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      chosen,
      names: [...chosen.map((c) => c.name), ...customNames],
      customObjects: customNames.map((name, i) => ({ id: `custom-${i}`, name, max_level: 8 })),
    };
  };

  const handleStructureLocal = () => {
    if (!rawText.trim()) {
      setError('Paste or upload the raw paper text first.');
      return;
    }
    setError('');
    const { names } = getCriteriaObjects();
    const parsed = structureRawPaperLocally(rawText, {
      subject: resolvedSubjectName,
      criteriaNames: names,
      textOnlyMode,
    });
    if (!parsed.items.length) {
      setError('No readable lines found. Paste at least one instruction, passage, or question.');
      return;
    }
    setDraftTitle(parsed.title);
    setDraftTopic(resolvedSubjectName !== 'General' ? resolvedSubjectName : '');
    setDraftInstructions(parsed.instructions);
    setStructuredItems(parsed.items);
    setUsedMode('local');
    setStep('preview');
  };

  const handleStructureWithAI = async () => {
    if (!rawText.trim()) {
      setError('Paste or upload the raw paper text first.');
      return;
    }
    setBusy(true);
    setError('');
    const { chosen, customObjects, names } = getCriteriaObjects();
    try {
      const data = await scribeExamText({
        text: rawText.trim(),
        subject: resolvedSubjectName,
        grade: grade.trim() || undefined,
        criteria: [...chosen, ...customObjects],
      });
      const paper = data?.paper;
      const rawQs = Array.isArray(paper?.questions) ? paper.questions : [];
      if (!rawQs.length) {
        throw new Error('AI returned an empty structure. Try Quick Structure or add more detail.');
      }

      const mapped: StructuredCopyItem[] = [];
      if (paper?.instructions && String(paper.instructions).trim()) {
        mapped.push({
          client_id: 'copy-ai-inst',
          question_type: 'content',
          block_category: 'instruction',
          label: 'Instructions',
          prompt: String(paper.instructions).trim(),
          source: 'Instruction',
          marks: 0,
          options: [],
          bloom_level: 'Understand',
          answer_key: '',
          explanation: '',
        });
      }

      rawQs.forEach((q: any, idx: number) => {
        const qt = String(q.question_type || 'long');
        const lbl = String(q.label || '').trim();
        const isSec = qt === 'section';
        const isInst =
          qt === 'content' &&
          (/^(instruction|direction|note|guidance)/i.test(lbl) || /^instruction$/i.test(String(q.source || '').trim()));
        const isTxt = qt === 'content' && !isInst;

        mapped.push({
          client_id: `copy-ai-${idx + 1}`,
          question_type: isSec
            ? 'section'
            : qt === 'content'
              ? 'content'
              : qt === 'multiple_choice'
                ? 'multiple_choice'
                : qt === 'short'
                  ? 'short'
                  : 'long',
          block_category: isSec ? 'section' : isInst ? 'instruction' : isTxt ? 'text' : 'question',
          label: lbl || (isSec ? `Section ${idx + 1}` : isInst ? 'Instructions' : isTxt ? 'Reading Text' : String(idx + 1)),
          prompt: String(q.prompt || '').trim(),
          source: isInst ? 'Instruction' : isTxt ? String(q.source || 'Text') : String(q.source || ''),
          marks: isSec || qt === 'content' ? 0 : Math.max(0.5, Number(q.marks) || 2),
          options: Array.isArray(q.options) ? q.options : [],
          bloom_level: String(q.bloom_level || 'Apply'),
          answer_key: String(q.answer_key || ''),
          explanation: String(q.explanation || ''),
          youtube_url: q.youtube_url ? String(q.youtube_url).trim() : '',
          youtube_start: Number(q.youtube_start) || 0,
          youtube_end: Number(q.youtube_end) || 0,
          diagram_prompt: q.diagram_prompt ? String(q.diagram_prompt).trim() : '',
          media_caption: q.media_caption ? String(q.media_caption).trim() : '',
        });
      });

      setDraftTitle(String(paper?.title || `${resolvedSubjectName} Assessment`));
      setDraftTopic(String(paper?.topic || ''));
      setDraftInstructions(
        String(paper?.instructions || '') ||
          (names.length ? `Assessed criteria: ${names.join(', ')}.` : ''),
      );
      setStructuredItems(mapped);
      setUsedMode('ai');
      setStep('preview');
    } catch (err) {
      setError(`${messageOf(err)} You can also use "Quick Structure" for instant offline formatting.`);
    } finally {
      setBusy(false);
    }
  };

  const updateItemCategory = (index: number, nextCat: StructuredCopyItem['block_category']) => {
    setStructuredItems((list) =>
      list.map((it, idx) => {
        if (idx !== index) return it;
        if (nextCat === 'section') {
          return { ...it, block_category: 'section', question_type: 'section', marks: 0, label: it.label || 'Section' };
        }
        if (nextCat === 'instruction') {
          return { ...it, block_category: 'instruction', question_type: 'content', source: 'Instruction', marks: 0, label: 'Instructions' };
        }
        if (nextCat === 'text') {
          return { ...it, block_category: 'text', question_type: 'content', source: 'Text', marks: 0, label: 'Reading Text / Source' };
        }
        return { ...it, block_category: 'question', question_type: it.options.length >= 2 ? 'multiple_choice' : 'long', marks: Math.max(1, it.marks || 2) };
      }),
    );
  };

  const removeStructuredItem = (index: number) => {
    setStructuredItems((list) => list.filter((_, idx) => idx !== index));
  };

  const handleGenerateDiagramForItem = async (index: number) => {
    const target = structuredItems[index];
    if (!target) return;
    const prompt = (target.diagram_prompt || target.prompt || '').trim();
    if (!prompt) return;
    setDiagramBusyId(target.client_id);
    setError('');
    try {
      const res = await generateStudyDiagram({
        prompt,
        subject: resolvedSubjectName,
        style: 'clean labeled academic exam schematic diagram',
      });
      setStructuredItems((list) =>
        list.map((it, idx) =>
          idx === index
            ? {
                ...it,
                image_data_url: res.dataUrl,
                media_caption: it.media_caption || res.caption || res.title || 'Generated diagram',
              }
            : it,
        ),
      );
    } catch (err) {
      setError(messageOf(err) || 'Could not generate diagram right now.');
    } finally {
      setDiagramBusyId('');
    }
  };

  const handleOpenInBuilder = () => {
    if (!structuredItems.length) {
      setError('Keep at least one item before creating the assessment.');
      return;
    }
    const criteriaLinks = selectedCriteriaIds.length
      ? selectedCriteriaIds.map((cid) => ({ criterion_id: cid, max_marks: 2 }))
      : [];

    const builderQuestions = structuredItems.map((it, idx) => {
      const isGradable = it.block_category === 'question';
      const totalCritMarks = criteriaLinks.reduce((s, c) => s + c.max_marks, 0);
      return {
        client_id: it.client_id || `cp-${Date.now()}-${idx}`,
        parent_id: null,
        subpart_style: 'alpha',
        label: it.label,
        prompt: it.prompt,
        source:
          it.block_category === 'instruction'
            ? 'Instruction'
            : it.block_category === 'text'
              ? 'Text'
              : it.source || '',
        block_role: it.block_category,
        image_data_url: it.image_data_url || '',
        media_caption: it.media_caption || (it.diagram_prompt ? `Diagram: ${it.diagram_prompt}` : ''),
        video_data_url: '',
        youtube_url: it.youtube_url || '',
        youtube_start: Number(it.youtube_start) || 0,
        youtube_end: Number(it.youtube_end) || 0,
        geogebra_config: '',
        graph_config: '',
        split_stimulus: it.block_category === 'text',
        proof_mode: false,
        bloom_level: it.bloom_level || 'Apply',
        reference_files: [],
        question_type: it.question_type,
        options: it.options || [],
        marks: isGradable ? (criteriaLinks.length ? totalCritMarks : Math.max(0.5, it.marks || 2)) : 0,
        criteria: isGradable && criteriaLinks.length ? criteriaLinks : [],
        answer_key: it.answer_key || '',
        explanation: it.explanation || '',
      };
    });

    onConfirmDraft({
      title: draftTitle.trim() || `${resolvedSubjectName} Assessment`,
      subject_id: subjectId,
      subject_label: subjectId ? '' : customSubject.trim(),
      topic: draftTopic.trim(),
      grade: grade.trim(),
      instructions: draftInstructions.trim(),
      criteria_ids: selectedCriteriaIds,
      questions: builderQuestions,
    });
    setStep('input');
    setError('');
  };

  if (!open) return null;

  const counts = {
    sections: structuredItems.filter((i) => i.block_category === 'section').length,
    instructions: structuredItems.filter((i) => i.block_category === 'instruction').length,
    texts: structuredItems.filter((i) => i.block_category === 'text').length,
    questions: structuredItems.filter((i) => i.block_category === 'question').length,
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={resetAndClose}>
      <div
        className="modal-dialog copy-paper-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="copy-paper-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <div>
            <h2 id="copy-paper-title">
              {step === 'input' ? 'Copy & Structure Paper' : 'Review Structured Sections'}
            </h2>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: '0.88rem' }}>
              {step === 'input'
                ? 'Tell us the subject, criteria, and raw paper text — we will neatly separate Instructions, Text, and Questions.'
                : `${resolvedSubjectName} · ${counts.sections} ${counts.sections === 1 ? 'section' : 'sections'} · ${counts.instructions} ${counts.instructions === 1 ? 'instruction' : 'instructions'} · ${counts.texts} ${counts.texts === 1 ? 'text block' : 'text blocks'} · ${counts.questions} ${counts.questions === 1 ? 'question' : 'questions'}`}
            </p>
          </div>
          <button type="button" className="icon-button" aria-label="Close Copy Paper dialog" onClick={resetAndClose}>
            <X size={16} />
          </button>
        </div>

        {error && (
          <Notice tone="error" onClose={() => setError('')}>
            {error}
          </Notice>
        )}

        {step === 'input' ? (
          <div className="copy-paper-body">
            <div className="copy-paper-grid">
              <Field label="Subject">
                <select
                  aria-label="Paper subject"
                  value={subjectId}
                  onChange={(e) => {
                    setSubjectId(e.target.value);
                    setSelectedCriteriaIds([]);
                  }}
                >
                  <option value="">Custom / Other subject…</option>
                  {topSubjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </Field>
              {!subjectId ? (
                <Field label="Custom subject name">
                  <input
                    value={customSubject}
                    onChange={(e) => setCustomSubject(e.target.value)}
                    placeholder="e.g. IB Biology, Economics, History"
                  />
                </Field>
              ) : (
                <Field label="Grade / Year (optional)">
                  <input
                    value={grade}
                    onChange={(e) => setGrade(e.target.value)}
                    placeholder="e.g. MYP 5, Grade 10, DP HL"
                  />
                </Field>
              )}
            </div>

            {!subjectId && (
              <Field label="Grade / Year (optional)">
                <input
                  value={grade}
                  onChange={(e) => setGrade(e.target.value)}
                  placeholder="e.g. MYP 5, Grade 10, DP HL"
                />
              </Field>
            )}

            <div className="copy-paper-criteria-box">
              <div className="copy-paper-criteria-head">
                <strong>Assessment criteria (optional)</strong>
                <span className="muted">
                  {selectedCriteriaIds.length > 0
                    ? `${selectedCriteriaIds.length} selected`
                    : 'Leave blank for points-only paper'}
                </span>
              </div>
              {availableCriteria.length > 0 && (
                <div className="copy-paper-criteria-list">
                  {availableCriteria.map((c) => {
                    const checked = selectedCriteriaIds.includes(c.id);
                    return (
                      <label key={c.id} className={'copy-criteria-option ' + (checked ? 'is-selected' : '')}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCriterion(c.id)}
                        />
                        <span>{c.name}</span>
                        <small className="muted">/{c.max_level}</small>
                      </label>
                    );
                  })}
                </div>
              )}
              <Field label="Additional / custom criteria (comma-separated)">
                <input
                  value={customCriteriaText}
                  onChange={(e) => setCustomCriteriaText(e.target.value)}
                  placeholder="e.g. Criterion A: Knowing, Criterion D: Reflecting"
                />
              </Field>
            </div>

            <Field label="Raw paper text / content">
              <textarea
                rows={8}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder="Paste your entire drafted exam, worksheet, or notes here (include headings like Instructions:, Section A:, Text:, and numbered questions 1., 2., etc.)…"
              />
            </Field>

            <div className="copy-paper-utility-row">
              <label className="button secondary media-upload-btn">
                <Upload size={14} /> Upload .txt / .md
                <input type="file" accept=".txt,.md,.csv" onChange={handleFileUpload} />
              </label>
              <label className="copy-text-only-toggle">
                <input
                  type="checkbox"
                  checked={textOnlyMode}
                  onChange={(e) => setTextOnlyMode(e.target.checked)}
                />
                <span>Text / media-only mode (no forced questions)</span>
              </label>
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setRawText(SAMPLE_RAW_PAPER);
                  if (!subjectId && !customSubject) setCustomSubject('Environmental Systems');
                  setError('');
                }}
              >
                <BookOpen size={14} /> Load sample paper
              </button>
            </div>

            <div className="modal-actions copy-paper-actions">
              <Button type="button" variant="quiet" onClick={resetAndClose}>
                Cancel
              </Button>
              <Button type="button" variant="secondary" disabled={busy} onClick={handleStructureLocal}>
                <FileText size={15} /> Quick Structure
              </Button>
              <Button type="button" disabled={busy} onClick={handleStructureWithAI}>
                <Sparkles size={15} /> {busy ? 'Structuring with AI…' : 'Structure with Gemini AI'}
              </Button>
            </div>
          </div>
        ) : (
          <div className="copy-paper-body">
            <div className="copy-paper-grid">
              <Field label="Assessment title">
                <input
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  placeholder="Assessment title"
                />
              </Field>
              <Field label="Topic (optional)">
                <input
                  value={draftTopic}
                  onChange={(e) => setDraftTopic(e.target.value)}
                  placeholder="e.g. Unit 3 Ecology"
                />
              </Field>
            </div>

            <div className="copy-preview-meta-line">
              <span>Structured via {usedMode === 'ai' ? 'Gemini AI' : 'Instant Parser'}</span>
              <span aria-hidden="true">·</span>
              <span>Switch any block between Instructions, Text, Section, or Question before opening in Builder</span>
            </div>

            <div className="copy-preview-list">
              {structuredItems.map((item, idx) => (
                <div
                  key={item.client_id}
                  className={`copy-preview-item is-cat-${item.block_category}`}
                >
                  <div className="copy-preview-item-head">
                    <span className="copy-preview-kind">
                      {item.block_category === 'section' && <Heading2 size={14} />}
                      {item.block_category === 'instruction' && <Info size={14} />}
                      {item.block_category === 'text' && <FileText size={14} />}
                      {item.block_category === 'question' && <HelpCircle size={14} />}
                      <span>
                        {categoryLabel(item.block_category)}
                        {item.label &&
                        item.label.trim().toLowerCase() !== categoryLabel(item.block_category).toLowerCase()
                          ? ` · ${item.label}`
                          : ''}
                        {item.block_category === 'question'
                          ? ` · ${item.marks} ${item.marks === 1 ? 'mark' : 'marks'}`
                          : ''}
                      </span>
                    </span>
                    <div className="copy-preview-item-controls">
                      <select
                        aria-label={`Change block type for item ${idx + 1}`}
                        value={item.block_category}
                        onChange={(e) =>
                          updateItemCategory(idx, e.target.value as StructuredCopyItem['block_category'])
                        }
                      >
                        <option value="instruction">Instructions</option>
                        <option value="text">Text / Source</option>
                        <option value="section">Section Header</option>
                        <option value="question">Question</option>
                      </select>
                      <button
                        type="button"
                        className="icon-button danger-ink"
                        aria-label={`Remove structured item ${idx + 1}`}
                        onClick={() => removeStructuredItem(idx)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                  <p className="copy-preview-prompt">{item.prompt}</p>
                  {item.youtube_url && (
                    <div className="copy-preview-media-row">
                      <Video size={13} />
                      <span>
                        Embedded video: <strong>{item.youtube_url}</strong>
                        {item.youtube_start || item.youtube_end
                          ? ` (${item.youtube_start || 0}s–${item.youtube_end || 'end'}s)`
                          : ''}
                      </span>
                    </div>
                  )}
                  {item.diagram_prompt && (
                    <div className="copy-preview-media-row">
                      <ImageIcon size={13} />
                      <span className="copy-preview-diagram-text">
                        Diagram callout: <em>{item.diagram_prompt}</em>
                      </span>
                      <button
                        type="button"
                        className="text-button"
                        disabled={diagramBusyId === item.client_id}
                        onClick={() => handleGenerateDiagramForItem(idx)}
                      >
                        <Sparkles size={12} />{' '}
                        {diagramBusyId === item.client_id
                          ? 'Generating…'
                          : item.image_data_url
                            ? 'Regenerate'
                            : 'Generate Diagram'}
                      </button>
                    </div>
                  )}
                  {item.image_data_url && (
                    <div className="copy-preview-thumb-wrap">
                      <img src={item.image_data_url} alt={item.media_caption || 'Generated exam diagram'} />
                    </div>
                  )}
                  {item.options.length > 0 && (
                    <div className="copy-preview-options">
                      {item.options.map((opt, oi) => (
                        <span key={oi}>
                          {String.fromCharCode(65 + oi)}. {opt}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="modal-actions copy-paper-actions">
              <Button type="button" variant="secondary" onClick={() => setStep('input')}>
                <ArrowLeft size={15} /> Back to raw text
              </Button>
              <Button type="button" onClick={handleOpenInBuilder}>
                Open in Assessment Builder <ArrowRight size={15} />
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
