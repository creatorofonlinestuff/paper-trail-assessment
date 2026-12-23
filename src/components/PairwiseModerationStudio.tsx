import React, { useEffect, useMemo, useState } from 'react';
import { Badge } from './ui/pt-ui';
import { FlightIntegrityBadge } from './teacher/FlightIntegrityBadge';
import type { FlightIntegritySummary } from '../lib/flightRecorder/integritySummary';
import {
  buildPairwiseQueue,
  detectTransitivityCycles,
  fitBradleyTerryLuce,
  projectToMypLevels,
  type PairwiseComparison,
} from '../lib/psychometrics/pairwiseModeration';

export interface ModerationResponse {
  id: string;
  alias: string;
  text: string;
}

export interface PairwiseModerationStudioProps {
  responses?: readonly ModerationResponse[];
  targetComparisons?: number;
  integrity?: FlightIntegritySummary;
}

const SEED_RESPONSES: ModerationResponse[] = [
  {
    id: 'sub-1',
    alias: 'Candidate 2451',
    text:
      'The water potential gradient drives net movement of water through the partially permeable membrane. Because the solute concentration is higher on the salt side, water leaves the potato and its mass falls. The 0.4 mol dm-3 trial lost 1.8 g, which supports the gradient explanation rather than simple diffusion.',
  },
  {
    id: 'sub-2',
    alias: 'Candidate 7310',
    text:
      'Water moves from high to low concentration. The potato got lighter in the salty cup. This shows osmosis happened.',
  },
  {
    id: 'sub-3',
    alias: 'Candidate 1882',
    text:
      'Osmosis is the net movement of water down a water potential gradient across a partially permeable membrane. However, the mass loss in the 0.4 mol dm-3 trial (1.8 g) could also reflect evaporation over 30 minutes, so the evidence is suggestive rather than conclusive. Overall the gradient model is best supported, with the evaporation limitation noted.',
  },
  {
    id: 'sub-4',
    alias: 'Candidate 4027',
    text:
      'As the sucrose concentration increased, the mass of the potato decreased (from 0.2 g gained in water to 2.1 g lost in 0.6 mol dm-3). This trend is consistent with water leaving the tissue when external water potential falls. Therefore the 0.6 mol dm-3 point is furthest below equilibrium.',
  },
];

export function PairwiseModerationStudio({
  responses = SEED_RESPONSES,
  targetComparisons = 8,
  integrity,
}: PairwiseModerationStudioProps) {
  const [comparisons, setComparisons] = useState<PairwiseComparison[]>([]);
  const [lastPick, setLastPick] = useState('');
  const [mobileView, setMobileView] = useState<'both' | 'left' | 'right'>('both');
  const [skipped, setSkipped] = useState<string[]>([]);

  const ids = useMemo(() => responses.map((response) => response.id), [responses]);
  const byId = useMemo(() => new Map(responses.map((response) => [response.id, response])), [responses]);
  const queue = useMemo(() => buildPairwiseQueue(ids, comparisons, 8), [ids, comparisons]);
  const pairKey = (pair: { leftId: string; rightId: string }) => [pair.leftId, pair.rightId].sort().join('|');
  const current = queue.find((pair) => !skipped.includes(pairKey(pair))) ?? null;
  const complete = comparisons.length >= targetComparisons;

  const scale = useMemo(() => fitBradleyTerryLuce(ids, comparisons), [ids, comparisons]);
  const levels = useMemo(() => projectToMypLevels(scale.scores), [scale]);
  const cycles = useMemo(() => detectTransitivityCycles(comparisons), [comparisons]);

  useEffect(() => {
    if (!current || complete) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (event.key === '1') {
        event.preventDefault();
        setComparisons((previous) => [...previous, { winnerId: current.leftId, loserId: current.rightId }]);
        setLastPick(`${byId.get(current.leftId)?.alias ?? 'Left'} judged stronger.`);
      } else if (event.key === '2') {
        event.preventDefault();
        setComparisons((previous) => [...previous, { winnerId: current.rightId, loserId: current.leftId }]);
        setLastPick(`${byId.get(current.rightId)?.alias ?? 'Right'} judged stronger.`);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, complete, byId]);

  const left = current ? byId.get(current.leftId) : null;
  const right = current ? byId.get(current.rightId) : null;

  const pick = (side: 'left' | 'right') => {
    if (!current) return;
    const winnerId = side === 'left' ? current.leftId : current.rightId;
    const loserId = side === 'left' ? current.rightId : current.leftId;
    setComparisons((previous) => [...previous, { winnerId, loserId }]);
    setLastPick(`${byId.get(winnerId)?.alias ?? (side === 'left' ? 'Script A' : 'Script B')} judged stronger.`);
  };

  const skip = () => {
    if (current) setSkipped((previous) => [...previous, pairKey(current)]);
  };

  return (
    <section className="pt-pairwise" aria-labelledby="pairwise-heading">
      <header className="pt-pairwise-head">
        <div>
          <div className="eyebrow">MYP CRITERION MODERATION</div>
          <h1 id="pairwise-heading">Compare two responses</h1>
          <p>
            Read both anonymized scripts and press <kbd>1</kbd> or <kbd>2</kbd> for the stronger
            demonstration of the criterion. No rubric clutter, no names.
          </p>
        </div>
        <div className="pt-pairwise-progress">
          {integrity && <FlightIntegrityBadge integrity={integrity} />}
          <Badge tone={complete ? 'success' : 'accent'}>
            {Math.min(comparisons.length, targetComparisons)} / {targetComparisons} comparisons
          </Badge>
          {comparisons.length > 0 && (
            <button
              type="button"
              className="pt-secondary-button"
              onClick={() => {
                setComparisons([]);
                setSkipped([]);
              }}
            >
              Start over
            </button>
          )}
        </div>
      </header>

      <p className="pt-pairwise-live" role="status" aria-live="polite">
        {lastPick ||
          (complete
            ? 'Cohort scale ready. Review the projected levels below.'
            : 'Waiting for your first pick.')}
      </p>

      {!complete && left && right ? (
        <>
          <div className="pt-pairwise-segments" role="group" aria-label="Comparison layout">
            {(
              [
                ['left', 'Script A'],
                ['right', 'Script B'],
                ['both', 'Side by side'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={mobileView === id}
                className={mobileView === id ? 'is-active' : ''}
                onClick={() => setMobileView(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="pt-pairwise-grid" data-mobile-view={mobileView}>
            {[
              { key: '1', response: left },
              { key: '2', response: right },
            ].map(({ key, response }) => (
              <article key={key} className={`pt-pairwise-card ${key === '1' ? 'is-left' : 'is-right'}`}>
                <div className="pt-pairwise-card-head">
                  <Badge tone="neutral">{response.alias}</Badge>
                  <kbd>{key}</kbd>
                </div>
                <p>{response.text}</p>
                <button
                  type="button"
                  className="pt-primary-button"
                  onClick={() => pick(key === '1' ? 'left' : 'right')}
                >
                  {key} · This response is stronger
                </button>
              </article>
            ))}
          </div>
          <div className="pt-pairwise-thumb-actions">
            <button type="button" className="pt-secondary-button" onClick={() => pick('left')}>
              Pick A
            </button>
            <button type="button" className="pt-link-button" onClick={skip}>
              Skip
            </button>
            <button type="button" className="pt-primary-button" onClick={() => pick('right')}>
              Pick B
            </button>
          </div>
        </>
      ) : (
        <div className="section-card">
          <div className="section-heading">
            <div>
              <div className="eyebrow">PROJECTED MYP LEVELS</div>
              <h2>Comparative scale</h2>
              <p>
                Each level is projected from the pair outcomes, not from a single mark. Spread
                warnings show where teachers disagreed in a loop.
              </p>
            </div>
            <Badge tone={cycles.length > 0 ? 'warning' : 'success'}>
              {cycles.length > 0 ? `${cycles.length} split loop(s)` : 'Consistent ordering'}
            </Badge>
          </div>
          <ol className="pt-pairwise-levels">
            {[...levels]
              .sort((a, b) => b.level - a.level || b.percentile - a.percentile)
              .map((entry) => (
                <li key={entry.submissionId}>
                  <strong>{byId.get(entry.submissionId)?.alias ?? entry.submissionId}</strong>
                  <span>Level {entry.level}</span>
                  <span className="pt-muted">{Math.round(entry.percentile * 100)}th percentile</span>
                </li>
              ))}
          </ol>
          {cycles.length > 0 && (
            <div className="pt-pairwise-cycles">
              <strong>Review these loops</strong>
              <ul>
                {cycles.map((cycle, index) => (
                  <li key={index}>
                    {cycle.map((id) => byId.get(id)?.alias ?? id).join(' › ')}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
