import React, { useMemo, useState } from 'react';
import { Badge } from './ui/pt-ui';
import { analyzeRubricXRay } from '../lib/pedagogy/commandTermAnalyzer';

export interface RubricXRayMarginProps {
  prompt?: string;
  draft?: string;
  editable?: boolean;
}

const SAMPLE_PROMPT = 'Evaluate whether the reserve design protects biodiversity.';
const SAMPLE_DRAFT = `Reserve Alpha has 120 km2 of contiguous forest and the species count in Table 1 is 42, therefore it supports more breeding pairs.

Reserve Beta is four isolated wetland patches connected by seasonal streams, so a single dry year could remove most of the habitat. However, the wetland patches may host species that Alpha cannot, and the survey only sampled two seasons.

Weighing the evidence, Alpha is the stronger design for long-term resilience overall, although the Beta wetland record is too short to judge fairly.`;

export function RubricXRayMargin({
  prompt = SAMPLE_PROMPT,
  draft: initialDraft = SAMPLE_DRAFT,
  editable = true,
}: RubricXRayMarginProps) {
  const [draft, setDraft] = useState(initialDraft);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [coachOpen, setCoachOpen] = useState(false);
  const result = useMemo(() => analyzeRubricXRay({ prompt, draft }), [prompt, draft]);
  const firstTip = result.paragraphs.find((paragraph) => paragraph.cue === 'needs_attention')?.tip ?? '';
  const requiredMoves = result.commandTerm.requiredMoves;

  return (
    <section className="pt-xray" aria-labelledby="xray-heading">
      <header className="pt-xray-head">
        <div>
          <div className="eyebrow">IB COMMAND-TERM RUBRIC X-RAY</div>
          <h1 id="xray-heading">Margin cues</h1>
          <p>
            A quiet dot marks a paragraph that is missing an analytical move the command term
            expects. Open it for one sentence of coaching.
          </p>
        </div>
        <Badge tone="accent">{result.commandTerm.term}</Badge>
      </header>

      <div className="pt-xray-summary">
        <span>
          {result.totalWords} words · {result.paragraphs.length} margin point(s)
        </span>
        {result.overallMissingMoves.length > 0 ? (
          <span className="pt-xray-missing">
            Still missing across the draft: {result.overallMissingMoves.join(', ').replaceAll('_', ' ')}
          </span>
        ) : (
          <span>Every expected move appears at least once.</span>
        )}
      </div>

      <div className="pt-xray-mobile-coach">
        <button
          type="button"
          className="pt-xray-coach-pill"
          aria-expanded={coachOpen}
          aria-controls="xray-coach-card"
          onClick={() => setCoachOpen((value) => !value)}
        >
          <span className="pt-root-cause-dot" aria-hidden="true" />
          Command-term coach · {result.commandTerm.term}
        </button>
        {coachOpen && (
          <div id="xray-coach-card" className="pt-xray-coach-card" role="note">
            <p>{firstTip || 'Every expected move appears in your draft.'}</p>
            {requiredMoves.length > 0 && (
              <ul>
                {requiredMoves.map((move) => (
                  <li key={move}>
                    {result.overallMissingMoves.includes(move) ? 'Needed · ' : 'Found · '}
                    {move.replaceAll('_', ' ')}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="pt-xray-layout">
        <div className="pt-xray-draft">
          {result.paragraphs.map((paragraph) => {
            const open = openIndex === paragraph.index;
            return (
              <div key={paragraph.index} className={`pt-xray-paragraph is-${paragraph.cue}`}>
                <div className="pt-xray-margin" aria-hidden={paragraph.cue !== 'needs_attention'}>
                  {paragraph.cue === 'needs_attention' ? (
                    <button
                      type="button"
                      className="pt-xray-dot"
                      aria-label={`Coaching tip for paragraph ${paragraph.index + 1}`}
                      aria-expanded={open}
                      onClick={() => setOpenIndex(open ? null : paragraph.index)}
                    >
                      <span aria-hidden="true" />
                    </button>
                  ) : (
                    <span className={`pt-xray-dot is-${paragraph.cue}`} aria-hidden="true" />
                  )}
                </div>
                <div>
                  <p>{paragraph.text}</p>
                  {open && paragraph.tip && (
                    <p className="pt-xray-tip" role="note">
                      {paragraph.tip}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
          {result.paragraphs.length === 0 && <p className="pt-muted">Paste a draft to see margin cues.</p>}
        </div>

        {editable && (
          <div className="pt-xray-editor">
            <label htmlFor="xray-draft">Draft</label>
            <textarea
              id="xray-draft"
              rows={12}
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                setOpenIndex(null);
              }}
            />
            <p className="pt-muted">Prompt: {prompt}</p>
          </div>
        )}
      </div>
    </section>
  );
}
