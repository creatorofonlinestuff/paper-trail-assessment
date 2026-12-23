import React, { useMemo, useState } from 'react';
import { Accessibility, GitBranch, Layers } from 'lucide-react';
import { Badge, Popover, Tabs } from './ui/pt-ui';
import { Button, Field } from './UI';
import { StimulusStudio } from './StimulusStudio';
import { DiagramStudio } from './DiagramStudio';
import {
  pqFingerprint,
  promptSpecFromQuestion,
  questionStudioKey,
  stimulusBlocks,
  type QuestionStudioState,
} from '../lib/builder/studioState';
import type { StimulusDraft } from '../lib/stimuli/stimulusStudio';
import { detectCommandTerm, markAwareGenerationBrief } from '../lib/markBudgetValidator';
import { MARKS_JUSTIFIED_RUBRIC_DIRECTIVE } from '../lib/promptNuance';

type StudioTab = 'prompt' | 'stimulus' | 'diagram';

/**
 * The three synchronized layers for one Builder question. Everything edited
 * here flows into the Merkle-DAG version history through the parent.
 */
export function QuestionStudioPanel({
  question,
  index,
  subject,
  curriculum,
  state,
  onStateChange,
  onQuestionPatch,
  onGenerate,
  onVersionFlush,
}: {
  question: any;
  index: number;
  subject: string;
  curriculum: string;
  state: QuestionStudioState;
  onStateChange: (next: QuestionStudioState) => void;
  onQuestionPatch: (patch: Record<string, unknown>) => void;
  onGenerate: (request: { mode: 'stimulus' | 'diagram'; system: string; user: string; signal: AbortSignal }) => Promise<unknown>;
  onVersionFlush: () => void;
}) {
  const [tab, setTab] = useState<StudioTab>('prompt');
  const key = questionStudioKey(question, index);

  const stimulusDraft = useMemo(
    () => ({
      kind: state.stimulus.kind,
      title: state.stimulus.title,
      content: state.stimulus.content,
      videoUrl: state.stimulus.videoUrl,
      table: state.stimulus.table,
    }),
    [state.stimulus],
  );

  const commitPrompt = (change: Partial<QuestionStudioState['prompt']>) => {
    const prompt = { ...state.prompt, ...change };
    onStateChange({ ...state, prompt, updatedAtMs: Date.now() });
    if (change.stem !== undefined) onQuestionPatch({ prompt: change.stem });
    if (change.marks !== undefined) onQuestionPatch({ marks: change.marks });
    if (change.rubric !== undefined) onQuestionPatch({ answer_key: change.rubric });
  };

  const applyStimulus = (draft: StimulusDraft) => {
    onQuestionPatch({
      source: draft.content || question.source,
      media_caption: draft.title || question.media_caption,
      youtube_url: draft.videoUrl || question.youtube_url,
      image_data_url: draft.videoThumbnailUrl || question.image_data_url,
    });
    onVersionFlush();
  };

  const updateStimulus = (draft: StimulusDraft) => {
    const content = String(draft.content || '');
    onStateChange({
      ...state,
      stimulus: {
        ...state.stimulus,
        kind: draft.kind,
        title: String(draft.title || ''),
        content,
        videoUrl: String(draft.videoUrl || ''),
        blocks: stimulusBlocks(content),
        pqFingerprint: pqFingerprint(`${content} ${question?.prompt || ''}`),
        table: draft.table,
      },
      updatedAtMs: Date.now(),
    });
  };

  const updateDiagram = (next: {
    spec: QuestionStudioState['diagram']['spec'];
    seed: string;
    ariaTitle: string;
    ariaDescription: string;
  }) => {
    onStateChange({
      ...state,
      diagram: {
        spec: next.spec,
        pcg64Seed: next.seed,
        ariaTitle: next.ariaTitle,
        ariaDescription: next.ariaDescription,
      },
      updatedAtMs: Date.now(),
    });
  };

  const generateMarkAware = (request: {
    mode: 'stimulus' | 'diagram';
    system: string;
    user: string;
    signal: AbortSignal;
  }) => {
    const marks = Math.max(1, Math.round(Number(state.prompt.marks) || Number(question?.marks) || 1));
    const command = detectCommandTerm(state.prompt.stem || String(question?.prompt || ''), marks);
    return onGenerate({ ...request, system: `${request.system}\n\n${markAwareGenerationBrief(marks, command)}\n\n${MARKS_JUSTIFIED_RUBRIC_DIRECTIVE}` });
  };

  return (
    <div className="question-studio-panel" data-question-key={key}>
      <div className="question-studio-summary">
        <span>
          <Layers size={13} /> Three layers
        </span>
        <Badge tone="neutral">{state.prompt.marks} marks</Badge>
        <Badge tone="neutral">{state.stimulus.blocks.length} chunks</Badge>
        <Badge tone="neutral">PQ {state.stimulus.pqFingerprint || '—'}</Badge>
        <Badge tone="neutral">seed {state.diagram.pcg64Seed.slice(0, 8)}</Badge>
        <Popover
          ariaLabel="How studio state is stored"
          align="end"
          trigger={<button type="button" className="text-button">How this is stored</button>}
        >
          <div className="pt-how-calc">
            <strong>Prompt · Stimulus · Diagram</strong>
            <p>
              The prompt layer mirrors the stem, rubric and marks. Stimulus content is Rabin-chunked with a
              product-quantized fingerprint. Diagram parameters carry a PCG64 seed plus ARIA text. Every change is
              written to the version history as an immutable Merkle-DAG snapshot, so a restore rehydrates all three
              layers at once.
            </p>
          </div>
        </Popover>
      </div>

      <Tabs
        ariaLabel="Question studio layers"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'prompt', label: 'Prompt' },
          { id: 'stimulus', label: 'Stimulus' },
          { id: 'diagram', label: 'Diagram' },
        ]}
      />

      {tab === 'prompt' && (
        <div className="question-studio-prompt">
          <Field label="Question stem">
            <textarea rows={3} value={state.prompt.stem} onChange={(event) => commitPrompt({ stem: event.target.value })} />
          </Field>
          <div className="form-grid">
            <Field label="Marks">
              <input
                type="number"
                min={0}
                step={0.5}
                value={state.prompt.marks}
                onChange={(event) => commitPrompt({ marks: Math.max(0, Number(event.target.value) || 0) })}
              />
            </Field>
            <Field label="Difficulty seed (deterministic variants)">
              <input
                value={state.prompt.difficultySeed}
                readOnly
                aria-readonly="true"
                title="Derived from question type, marks, Bloom level and label."
              />
            </Field>
          </div>
          <Field label="Rubric / answer key">
            <textarea rows={3} value={state.prompt.rubric} onChange={(event) => commitPrompt({ rubric: event.target.value })} />
          </Field>
          <div className="question-studio-actions">
            <Button
              type="button"
              variant="secondary"
              onClick={() => commitPrompt({ difficultySeed: promptSpecFromQuestion(question).difficultySeed })}
            >
              Recompute seed
            </Button>
            <Button type="button" variant="quiet" onClick={onVersionFlush}>
              Snapshot now
            </Button>
          </div>
        </div>
      )}

      {tab === 'stimulus' && (
        <StimulusStudio
          compact
          subject={subject}
          curriculum={curriculum}
          initialDraft={stimulusDraft}
          onDraftChange={updateStimulus}
          onApply={applyStimulus}
          onGenerated={applyStimulus}
          onGenerate={(request) => generateMarkAware({ mode: 'stimulus', ...request })}
        />
      )}

      {tab === 'diagram' && (
        <DiagramStudio
          compact
          questionContext={String(question.prompt || '')}
          initialSpec={state.diagram.spec}
          initialSeed={state.diagram.pcg64Seed}
          onStateChange={updateDiagram}
          onGenerate={(request) => generateMarkAware({ mode: 'diagram', ...request })}
          onGenerated={(spec, seed) => {
            onStateChange({
              ...state,
              diagram: {
                spec,
                pcg64Seed: seed,
                ariaTitle: state.diagram.ariaTitle,
                ariaDescription: state.diagram.ariaDescription,
              },
              updatedAtMs: Date.now(),
            });
            onVersionFlush();
          }}
          onInsert={(svg, _spec, meta) => {
            onQuestionPatch({
              image_data_url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
              ...(meta?.ariaDescription ? { media_caption: meta.ariaDescription.slice(0, 200) } : {}),
            });
            onVersionFlush();
          }}
        />
      )}

      <p className="muted small-note question-studio-foot">
        <Accessibility size={12} /> Diagram output includes ARIA title and description. <GitBranch size={12} /> Every layer
        is snapshotted into version history.
      </p>
    </div>
  );
}
