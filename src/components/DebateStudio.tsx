import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Gavel,
  Hand,
  Mic,
  Pause,
  Play,
  Plus,
  Redo2,
  SkipForward,
  Trash2,
  Undo2,
} from 'lucide-react';
import { Button, Empty, Field, Notice } from './UI';
import { useUndoableState } from '../hooks/useUndoableState';
import {
  DEBATE_FORMATS,
  getDebateFormat,
  opposingTeamIds,
  teamById,
} from '../lib/debate/formats';
import {
  advanceSpeech,
  createRoundState,
  currentSpeech,
  formatTimer,
  pauseRound,
  poiAllowedNow,
  protectedTimeNow,
  remainingSeconds,
  requestPoi,
  respondToPoi,
  skipToSpeech,
  startRound,
  tickRound,
  type RoundState,
} from '../lib/debate/roundEngine';
import {
  addFlowNode,
  createFlowSheet,
  detectDroppedArguments,
  removeFlowNode,
  type FlowNodeKind,
} from '../lib/debate/flowSheet';
import { analyzeSpeech } from '../lib/debate/speechAnalytics';
import { buildBallot, type SpeechScoreInput } from '../lib/debate/adjudication';
import { aggregateRubricSubmissions } from '../lib/debate/rubricAggregator';

const FLOW_KINDS: Array<{ value: FlowNodeKind; label: string }> = [
  { value: 'claim', label: 'Claim' },
  { value: 'warrant', label: 'Warrant' },
  { value: 'impact', label: 'Impact' },
  { value: 'rebuttal', label: 'Rebuttal' },
  { value: 'weigh', label: 'Weigh' },
  { value: 'response', label: 'Response' },
];

function useBell() {
  const contextRef = useRef<AudioContext | null>(null);
  return useCallback((kind: 'single' | 'double') => {
    try {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      if (!Ctx) return;
      const context: AudioContext = contextRef.current || (contextRef.current = new Ctx());
      const ring = (delay: number) => {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = 'sine';
        oscillator.frequency.value = 880;
        const at = context.currentTime + delay;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.12, at + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.45);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(at);
        oscillator.stop(at + 0.5);
      };
      ring(0);
      if (kind === 'double') ring(0.35);
    } catch {
      // audio is a cue, never a requirement
    }
  }, []);
}

export function DebateStudio() {
  const [formatId, setFormatId] = useState('bp');
  const format = useMemo(() => getDebateFormat(formatId), [formatId]);
  const [round, setRound] = useState<RoundState>(() => createRoundState(getDebateFormat('bp')));
  const roundRef = useRef(round);
  roundRef.current = round;
  const ringBell = useBell();
  const [motion, setMotion] = useState('');
  const [notice, setNotice] = useState('');

  const flow = useUndoableState(createFlowSheet('local-round'), 80);
  const [draftText, setDraftText] = useState('');
  const [draftKind, setDraftKind] = useState<FlowNodeKind>('claim');
  const [linkTargetId, setLinkTargetId] = useState('');

  const [transcript, setTranscript] = useState('');
  const [durationSeconds, setDurationSeconds] = useState(420);
  const [scores, setScores] = useState<Record<string, { speaker: string; matter: number; manner: number; method: number }>>({});
  const [showBallot, setShowBallot] = useState(false);
  const [goEngine, setGoEngine] = useState<'checking' | 'live' | 'fallback'>('checking');

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 4000);
    fetch('/api/go/rubric-aggregator', { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => setGoEngine(payload?.engine === 'go' ? 'live' : 'fallback'))
      .catch(() => setGoEngine('fallback'))
      .finally(() => window.clearTimeout(timeout));
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, []);

  const speech = currentSpeech(round, format);
  const remaining = remainingSeconds(round, format);
  const dropped = useMemo(
    () => detectDroppedArguments(flow.value, { upToSpeechOrder: speech?.order ?? 0 }),
    [flow.value, speech?.order],
  );
  const analytics = useMemo(() => analyzeSpeech(transcript, durationSeconds), [transcript, durationSeconds]);

  useEffect(() => {
    if (!round.running) return;
    const timer = window.setInterval(() => {
      const result = tickRound(roundRef.current, format, 1);
      setRound(result.state);
      result.newBells.forEach((bell) => ringBell(bell.kind));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [round.running, format, ringBell]);

  useEffect(() => {
    setRound(createRoundState(format));
    flow.reset(createFlowSheet('local-round'));
    setScores({});
    setShowBallot(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formatId]);

  useEffect(() => {
    if (speech) setDurationSeconds(speech.durationSeconds);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speech?.id]);

  const flowColumns = useMemo(() => {
    const groups = new Map<string, { label: string; order: number; nodes: typeof flow.value.nodes }>();
    for (const node of flow.value.nodes) {
      const spec = format.speeches.find((item) => item.id === node.speechId);
      const key = node.speechId || 'unknown';
      const entry = groups.get(key) || {
        label: spec ? `${spec.shortLabel} · ${teamById(format, spec.teamId)?.shortName || ''}` : key,
        order: node.speechOrder,
        nodes: [],
      };
      entry.nodes.push(node);
      groups.set(key, entry);
    }
    return [...groups.entries()]
      .map(([id, group]) => ({ id, ...group }))
      .sort((a, b) => a.order - b.order);
  }, [flow.value, format]);

  const addCard = () => {
    if (!draftText.trim() || !speech) return;
    const team = teamById(format, speech.teamId);
    const result = addFlowNode(flow.value, {
      speechId: speech.id,
      speechOrder: speech.order,
      teamId: speech.teamId,
      side: team?.side || 'proposition',
      kind: draftKind,
      text: draftText,
      targetId: linkTargetId || null,
      parentId: linkTargetId || null,
    });
    flow.set(result.sheet);
    setDraftText('');
    setLinkTargetId('');
  };

  const ballotInputs: SpeechScoreInput[] = format.speeches.map((spec) => {
    const entry = scores[spec.id];
    return {
      speechId: spec.id,
      speaker: entry?.speaker || spec.label,
      teamId: spec.teamId,
      matter: entry?.matter ?? 0,
      manner: entry?.manner ?? 0,
      method: entry?.method ?? 0,
    };
  });

  const ballot = useMemo(() => {
    if (!showBallot) return null;
    const teamSides = Object.fromEntries(format.teams.map((team) => [team.id, team.side])) as Record<
      string,
      'proposition' | 'opposition'
    >;
    return buildBallot({
      roundId: 'local-round',
      formatId: format.id,
      scores: ballotInputs,
      flow: flow.value,
      teamSides,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showBallot, scores, flow.value, format]);

  const timerLabel = round.phase === 'prep' ? formatTimer(round.prepRemainingSeconds) : formatTimer(remaining);
  const timerTone = round.phase === 'prep' ? 'prep' : remaining <= 60 ? 'urgent' : remaining <= 180 ? 'warning' : 'normal';

  const rubricAggregate = useMemo(() => {
    const submissions = format.teams
      .map((team) => ({
        teamId: team.id,
        scores: format.speeches
          .filter((spec) => spec.teamId === team.id)
          .flatMap((spec) => {
            const entry = scores[spec.id];
            if (!entry) return [];
            return [
              { criterion: 'Matter', marks: entry.matter, max: 40 },
              { criterion: 'Manner', marks: entry.manner, max: 40 },
              { criterion: 'Method', marks: entry.method, max: 20 },
            ];
          }),
      }))
      .filter((submission) => submission.scores.length > 0);
    if (!submissions.length) return null;
    return aggregateRubricSubmissions(submissions, {
      bands: [
        { grade: 'Below', minPct: 0, maxPct: 49 },
        { grade: 'On track', minPct: 50, maxPct: 69 },
        { grade: 'Strong', minPct: 70, maxPct: 100 },
      ],
    });
  }, [scores, format]);

  return (
    <div className="page-stack debate-studio">
      <div className="page-heading">
        <div>
          <div className="eyebrow">COMPETITIVE DEBATE TRAINING</div>
          <h1>Debate Lab</h1>
          <p>
            Format-enforced round engine with protected time, POI mechanics, structured flowing,
            speech analytics and a rubric-based grading guide.
          </p>
        </div>
        <span className="curriculum-chip">
          <Gavel size={13} /> Matter 40 · Manner 40 · Method 20
        </span>
        <span className={'curriculum-chip debate-engine-chip is-' + goEngine}>
          Go engine: {goEngine === 'live' ? 'live' : goEngine === 'checking' ? 'checking…' : 'TS fallback'}
        </span>
      </div>

      {notice && <Notice onClose={() => setNotice('')}>{notice}</Notice>}

      <section className="section-card debate-console">
        <div className="debate-console-top">
          <Field label="Format">
            <select value={formatId} onChange={(event) => setFormatId(event.target.value)}>
              {DEBATE_FORMATS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Motion">
            <input value={motion} onChange={(event) => setMotion(event.target.value)} placeholder="This house would…" />
          </Field>
          <div className="debate-timer-block">
            <span className="debate-phase">{round.phase === 'prep' ? 'PREP ROOM' : round.phase === 'speech' ? 'SPEECH' : round.phase === 'between_speeches' ? 'NEXT SPEAKER' : round.phase.toUpperCase()}</span>
            <strong className={`debate-timer is-${timerTone}`}>{timerLabel}</strong>
            <span className="debate-speech-name">{speech ? `${speech.label} · ${teamById(format, speech.teamId)?.shortName}` : 'Round complete'}</span>
          </div>
        </div>

        <div className="debate-console-actions">
          {round.running ? (
            <Button type="button" variant="secondary" onClick={() => setRound(pauseRound(round))}>
              <Pause size={14} /> Pause
            </Button>
          ) : (
            <Button type="button" onClick={() => setRound(startRound(round))} disabled={round.phase === 'complete'}>
              <Play size={14} /> {round.phase === 'prep' ? 'Start prep' : 'Start speech'}
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            onClick={() => setRound(advanceSpeech(round, format))}
            disabled={round.phase === 'complete'}
          >
            <SkipForward size={14} /> Next speech
          </Button>
          <select
            aria-label="Jump to speech"
            className="debate-skip-select"
            value={round.speechIndex}
            onChange={(event) => setRound(skipToSpeech(round, format, Number(event.target.value)))}
          >
            {format.speeches.map((spec, index) => (
              <option key={spec.id} value={index}>
                {spec.order}. {spec.label}
              </option>
            ))}
          </select>
          <span className="debate-bell-indicator">
            <Bell size={13} /> {round.bells.at(-1)?.label || 'No bells yet'}
          </span>
        </div>

        {format.poi.enabled && round.phase === 'speech' && (
          <div className="debate-poi">
            <span className="debate-poi-label">
              <Hand size={13} /> Points of information
            </span>
            {round.poi.status === 'none' &&
              opposingTeamIds(format, speech?.teamId || '').map((teamId) => {
                const cooldown = Math.ceil(Number(round.poi.cooldowns[teamId] || 0));
                return (
                  <Button
                    key={teamId}
                    type="button"
                    variant="secondary"
                    disabled={!poiAllowedNow(round, format) || cooldown > 0}
                    onClick={() => setRound(requestPoi(round, format, teamId))}
                  >
                    {teamById(format, teamId)?.shortName} offer{cooldown > 0 ? ` · ${cooldown}s` : ''}
                  </Button>
                );
              })}
            {round.poi.status === 'offered' && (
              <>
                <span className="debate-poi-live">
                  POI offered by {teamById(format, round.poi.offeredBy)?.shortName}
                </span>
                <Button type="button" onClick={() => setRound(respondToPoi(round, format, true))}>
                  Accept · {format.poi.acceptSeconds}s
                </Button>
                <Button type="button" variant="secondary" onClick={() => setRound(respondToPoi(round, format, false))}>
                  Wave down · {format.poi.cooldownSeconds}s cooldown
                </Button>
              </>
            )}
            {round.poi.status === 'accepted' && (
              <span className="debate-poi-live">
                POI live · {Math.ceil(round.poi.acceptRemainingSeconds)}s remaining
              </span>
            )}
            {round.poi.status === 'none' && !poiAllowedNow(round, format) && (
              <span className="muted small-note">
                {protectedTimeNow(round, format)
                  ? `${protectedTimeNow(round, format)} minute is protected`
                  : round.running
                    ? 'POIs unavailable for this speech'
                    : 'Start the speech to offer POIs'}
              </span>
            )}
          </div>
        )}
      </section>

      <div className="debate-columns">
        <section className="section-card">
          <div className="section-heading">
            <div>
              <h2>Flow sheet</h2>
              <p>Link every rebuttal to the claim it answers. Undo is always available.</p>
            </div>
            <div className="debate-history-actions">
              <Button type="button" variant="secondary" disabled={!flow.canUndo} onClick={flow.undo}>
                <Undo2 size={14} />
              </Button>
              <Button type="button" variant="secondary" disabled={!flow.canRedo} onClick={flow.redo}>
                <Redo2 size={14} />
              </Button>
            </div>
          </div>

          <div className="debate-flow-form">
            <select value={draftKind} onChange={(event) => setDraftKind(event.target.value as FlowNodeKind)}>
              {FLOW_KINDS.map((kind) => (
                <option key={kind.value} value={kind.value}>
                  {kind.label}
                </option>
              ))}
            </select>
            <input
              value={draftText}
              onChange={(event) => setDraftText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') addCard();
              }}
              placeholder={speech ? `New ${draftKind} from ${speech.shortLabel}…` : 'Start a speech to flow'}
              disabled={!speech}
            />
            <Button type="button" onClick={addCard} disabled={!draftText.trim() || !speech}>
              <Plus size={14} /> Add
            </Button>
          </div>
          {linkTargetId && (
            <div className="debate-link-note">
              Linking to selected card. <button type="button" onClick={() => setLinkTargetId('')}>Clear</button>
            </div>
          )}

          {flowColumns.length === 0 ? (
            <Empty title="No flow yet" text="Add your first claim, warrant or impact above." />
          ) : (
            <div className="debate-flow-columns">
              {flowColumns.map((column) => (
                <div className="debate-flow-column" key={column.id}>
                  <h3>{column.label}</h3>
                  {column.nodes.map((node) => (
                    <article
                      key={node.id}
                      className={
                        'debate-flow-card kind-' +
                        node.kind +
                        (linkTargetId === node.id ? ' is-target' : '') +
                        (node.targetId ? ' is-linked' : '')
                      }
                    >
                      <header>
                        <span>{node.kind}</span>
                        <div>
                          <button
                            type="button"
                            title="Select as rebuttal target"
                            onClick={() => {
                              setLinkTargetId(node.id);
                              setDraftKind('rebuttal');
                            }}
                          >
                            Link
                          </button>
                          <button type="button" title="Delete card" onClick={() => flow.set(removeFlowNode(flow.value, node.id))}>
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </header>
                      <p>{node.text}</p>
                      {node.targetId && <small>answers an earlier card</small>}
                    </article>
                  ))}
                </div>
              ))}
            </div>
          )}

          <div className={'debate-dropped ' + (dropped.length ? 'has-drops' : 'is-clear')}>
            {dropped.length ? (
              <>
                <AlertTriangle size={16} />
                <div>
                  <strong>{dropped.length} dropped argument{dropped.length === 1 ? '' : 's'} before this speech</strong>
                  <ul>
                    {dropped.map((item) => (
                      <li key={item.node.id}>
                        {item.node.text.slice(0, 100) || 'Untitled claim'}
                      </li>
                    ))}
                  </ul>
                </div>
              </>
            ) : (
              <>
                <CheckCircle2 size={16} />
                <span>Every claim so far has an opposing answer.</span>
              </>
            )}
          </div>
        </section>

        <div className="debate-side-column">
          <section className="section-card">
            <div className="section-heading">
              <div>
                <h2>Speech analytics</h2>
                <p>Paste or dictate the transcript to measure pace and filler words.</p>
              </div>
              <span className={'debate-pace-badge pace-' + analytics.pacing}>{analytics.pacing}</span>
            </div>
            <div className="form-grid">
              <Field label="Duration (seconds)">
                <input
                  type="number"
                  min={1}
                  max={3600}
                  value={durationSeconds}
                  onChange={(event) => setDurationSeconds(Math.max(1, Number(event.target.value) || 1))}
                />
              </Field>
              <Field label="Words per minute">
                <input readOnly value={analytics.wpm} />
              </Field>
            </div>
            <textarea
              className="debate-transcript"
              rows={5}
              value={transcript}
              onChange={(event) => setTranscript(event.target.value)}
              placeholder="Paste the speech transcript…"
            />
            <div className="debate-analytics-metrics">
              <span><strong>{analytics.wordCount}</strong> words</span>
              <span><strong>{analytics.fillerTotal}</strong> fillers</span>
              <span><strong>{analytics.fillerPerMinute}</strong> fillers/min</span>
              <span><strong>{analytics.topFillers[0]?.word || '—'}</strong> top filler</span>
            </div>
            {analytics.alerts.length > 0 && (
              <ul className="debate-alerts">
                {analytics.alerts.map((alert) => (
                  <li key={alert}>{alert}</li>
                ))}
              </ul>
            )}
          </section>

          <section className="section-card">
            <div className="section-heading">
              <div>
                <h2>Grading guide</h2>
                <p>Score each speaker on Matter 40 / Manner 40 / Method 20.</p>
              </div>
              <Button type="button" onClick={() => setShowBallot(true)}>
                <Mic size={14} /> Generate verdict
              </Button>
            </div>
            <div className="debate-score-list">
              {format.speeches.slice(0, 8).map((spec) => {
                const entry = scores[spec.id] || { speaker: spec.label, matter: 0, manner: 0, method: 0 };
                const update = (patch: Partial<typeof entry>) =>
                  setScores((current) => ({ ...current, [spec.id]: { ...entry, ...patch } }));
                return (
                  <div className="debate-score-row" key={spec.id}>
                    <span className="debate-score-label">{spec.shortLabel}</span>
                    <input
                      aria-label={`${spec.shortLabel} speaker`}
                      value={entry.speaker}
                      onChange={(event) => update({ speaker: event.target.value })}
                    />
                    <input aria-label={`${spec.shortLabel} matter`} type="number" min={0} max={40} value={entry.matter} onChange={(event) => update({ matter: Number(event.target.value) })} />
                    <input aria-label={`${spec.shortLabel} manner`} type="number" min={0} max={40} value={entry.manner} onChange={(event) => update({ manner: Number(event.target.value) })} />
                    <input aria-label={`${spec.shortLabel} method`} type="number" min={0} max={20} value={entry.method} onChange={(event) => update({ method: Number(event.target.value) })} />
                  </div>
                );
              })}
            </div>

            {ballot && (
              <div className="debate-verdict">
                <h3>Chair verdict</h3>
                <p>{ballot.verdict.summary}</p>
                <div className="debate-verdict-teams">
                  {Object.entries(ballot.teamTotals).map(([teamId, total]) => (
                    <span key={teamId}>
                      {teamById(format, teamId)?.shortName || teamId}: {total.average}%
                    </span>
                  ))}
                </div>
                {ballot.verdict.clashes.length > 0 && (
                  <ul className="debate-clash-list">
                    {ballot.verdict.clashes.map((clash) => (
                      <li key={clash.claimId}>
                        <strong>{clash.status === 'dropped' ? 'Dropped' : 'Clash'} · {clash.winnerSide}</strong>
                        <span>{clash.explanation}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="debate-speaker-points">
                  {ballot.verdict.speakerPoints.map((entry) => (
                    <span key={entry.speaker}>
                      {entry.speaker}: <strong>{entry.points}</strong>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {rubricAggregate && (
              <div className="debate-aggregate">
                <h3>Cohort aggregate</h3>
                <div className="debate-aggregate-metrics">
                  <span>Mean <strong>{rubricAggregate.meanPercentage}%</strong></span>
                  <span>Median <strong>{rubricAggregate.medianPercentage}%</strong></span>
                  <span>σ <strong>{rubricAggregate.stdDevPercentage}</strong></span>
                  <span>p90 <strong>{rubricAggregate.percentiles.p90}%</strong></span>
                </div>
                <div className="debate-aggregate-ranking">
                  {rubricAggregate.ranking.map((entry) => (
                    <span key={entry.teamId}>
                      {teamById(format, entry.teamId)?.shortName || entry.teamId}: <strong>{entry.percentage}%</strong> (#{entry.rank})
                    </span>
                  ))}
                </div>
                <p className="muted small-note">
                  {goEngine === 'live'
                    ? 'Go engine is live; this preview uses the parity-tested TypeScript fallback instantly.'
                    : 'Go engine unavailable in this environment - TypeScript fallback used.'}
                </p>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
