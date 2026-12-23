/**
 * Board sandbox + cross-board translator workspace.
 *
 * The sandbox clones a system preset into an editable BoardProfile, previews
 * boundary cuts against a deterministic sample cohort and saves through
 * `/api/boards`. The translator runs the deterministic equivalence engine
 * locally and shows the exact mark/total diff.
 */

import React, { useMemo, useState } from 'react';
import { Badge, Tabs } from './ui/pt-ui';
import { Button, Field } from './UI';
import { getAuthHeaders } from '../lib/authHeaders';
import { createPcg64 } from '../lib/math/pcg64';
import { fromHundredths, toHundredths } from '../lib/grading/exactMarks';
import {
  SYSTEM_BOARD_PROFILES,
  cloneBoardProfile,
  compileBoardDirectives,
  getSystemBoardProfile,
  listSystemBoardProfiles,
  validateBoardProfile,
  type BoardProfile,
} from '../lib/boards/boardMetaSchema';
import { aggregateBoardProfile, simulateBoundaryDistribution } from '../lib/boards/gradeAggregator';
import {
  translateAssessmentDeterministically,
  type TranslationAuditReport,
  type TranslationMarkPoint,
} from '../lib/boards/crossBoardTranslator';

interface ApiError extends Error {
  status?: number;
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = {
    'Content-Type': 'application/json',
    ...(await getAuthHeaders()),
    ...((init.headers as Record<string, string>) || {}),
  };
  const response = await fetch(path, { ...init, headers });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload?.error || `Request failed (${response.status})`) as ApiError;
    error.status = response.status;
    throw error;
  }
  return payload as T;
}

function weightTotal(profile: BoardProfile): number {
  return fromHundredths(profile.criteria.reduce((sum, criterion) => sum + toHundredths(criterion.weightPct), 0));
}

function sampleCohort(profile: BoardProfile, size = 60) {
  const rng = createPcg64(`${profile.slug}:${profile.criteria.map((criterion) => criterion.code).join(',')}`);
  return Array.from({ length: size }, () =>
    profile.criteria.map((criterion) => ({
      criterionCode: criterion.code,
      level: rng.nextInt(Math.round(criterion.maxLevel * 10) + 1) / 10,
    })),
  );
}

function parseRubricText(text: string): TranslationMarkPoint[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 40)
    .map((line, index) => {
      const [code, marks, ...rest] = line.split(',');
      return {
        id: `P${index + 1}`,
        code: (code || 'M1').trim().toUpperCase(),
        maxMarks: Math.max(0, Number(marks) || 0),
        howToEarn: rest.join(',').trim() || 'Award when the descriptor is met.',
        justification: 'Translated from the source rubric.',
      };
    });
}

export function BoardStudioPanel() {
  const [view, setView] = useState<'sandbox' | 'translator'>('sandbox');
  const [presetId, setPresetId] = useState('ib_myp');
  const [draft, setDraft] = useState<BoardProfile>(() =>
    cloneBoardProfile('sandbox-board', 'ib_myp', { name: 'MYP sandbox board' }),
  );
  const [scores, setScores] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [customBoards, setCustomBoards] = useState<Array<{ id: string; name: string; slug: string; version: number }>>([]);

  const [sourceBoard, setSourceBoard] = useState('IB MYP');
  const [targetBoard, setTargetBoard] = useState('AP');
  const [translatePrompt, setTranslatePrompt] = useState('Evaluate the two models using the data.');
  const [translateMarks, setTranslateMarks] = useState(6);
  const [rubricText, setRubricText] = useState(
    'A1,2,First independently awardable point\nA1,2,Second point with units\nR1,2,Justified evaluation',
  );
  const [translation, setTranslation] = useState<TranslationAuditReport | null>(null);

  const problems = useMemo(() => validateBoardProfile(draft), [draft]);
  const weights = useMemo(() => weightTotal(draft), [draft]);
  const scoreSet = useMemo(
    () =>
      draft.criteria.map((criterion) => ({
        criterionCode: criterion.code,
        level: Math.max(0, Math.min(criterion.maxLevel, Number(scores[criterion.code]) || 0)),
      })),
    [draft.criteria, scores],
  );
  const outcome = useMemo(() => aggregateBoardProfile(draft, scoreSet), [draft, scoreSet]);
  const cohort = useMemo(() => sampleCohort(draft), [draft]);
  const distribution = useMemo(() => simulateBoundaryDistribution(draft, cohort), [draft, cohort]);
  const directives = useMemo(() => compileBoardDirectives(draft), [draft]);

  const applyPreset = (id: string) => {
    setPresetId(id);
    const preset = getSystemBoardProfile(id);
    if (preset) {
      setDraft(cloneBoardProfile('sandbox-board', id, { name: `${preset.name} sandbox board` }));
      setScores({});
      setNotice('');
      setError('');
    }
  };

  const patchCriterion = (index: number, patch: Partial<BoardProfile['criteria'][number]>) => {
    setDraft((current) => ({
      ...current,
      criteria: current.criteria.map((criterion, cursor) =>
        cursor === index ? { ...criterion, ...patch } : criterion,
      ),
    }));
  };

  const patchBoundary = (index: number, patch: Partial<BoardProfile['gradingScale']['boundaries'][number]>) => {
    setDraft((current) => ({
      ...current,
      gradingScale: {
        ...current.gradingScale,
        boundaries: current.gradingScale.boundaries.map((boundary, cursor) =>
          cursor === index ? { ...boundary, ...patch } : boundary,
        ),
      },
    }));
  };

  const loadBoards = async () => {
    setBusy(true);
    setError('');
    try {
      const payload = await api<{ custom: Array<{ id: string; name: string; slug: string; version: number }> }>('/api/boards');
      setCustomBoards(payload.custom || []);
      setNotice(`${payload.custom.length} saved sandbox board(s).`);
    } catch (cause) {
      setError((cause as ApiError).status === 401 ? 'Sign in as a teacher to load saved boards.' : (cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveBoard = async () => {
    setBusy(true);
    setError('');
    try {
      const payload = await api<{ board: { id: string; name: string; version: number } }>('/api/boards', {
        method: 'POST',
        body: JSON.stringify({ profile: draft }),
      });
      setNotice(`Saved "${payload.board.name}" (v${payload.board.version}).`);
      await loadBoards();
    } catch (cause) {
      const failure = cause as ApiError;
      setError(failure.status === 401 || failure.status === 403 ? 'Sign in as a teacher to save boards.' : failure.message);
    } finally {
      setBusy(false);
    }
  };

  const runTranslation = () => {
    const source = getSystemBoardProfile(sourceBoard);
    const report = translateAssessmentDeterministically({
      sourceBoard,
      targetBoard,
      questions: [
        {
          questionId: 'q1',
          prompt: translatePrompt,
          marks: Math.max(1, Number(translateMarks) || 1),
          rubricPoints: parseRubricText(rubricText),
        },
      ],
      sourceScaleMax: source?.gradingScale.scaleMax ?? 100,
      sourceBoundaries: source
        ? [...source.gradingScale.boundaries]
            .sort((left, right) => right.minInclusive - left.minInclusive)
            .map((boundary) => ({ min: boundary.minInclusive, grade: boundary.gradeLabel }))
        : undefined,
    });
    setTranslation(report);
  };

  return (
    <div className="page-stack" aria-label="Board sandbox workspace">
      <div className="section-card">
        <div className="section-heading">
          <div>
            <div className="eyebrow">MULTI-BOARD SANDBOX</div>
            <h2>Boards, boundaries and translation</h2>
            <p>
              Clone any built-in board, tune criterion weights and grade cuts, then preview the exact distribution
              before saving. Translate rubrics between boards without losing a hundredth.
            </p>
          </div>
          <Badge tone={problems.length ? 'warning' : 'success'}>{problems.length ? `${problems.length} issue(s)` : 'valid'}</Badge>
        </div>
        <Tabs
          ariaLabel="Board studio view"
          value={view}
          onChange={(next) => setView(next as 'sandbox' | 'translator')}
          items={[
            { id: 'sandbox', label: 'Board sandbox' },
            { id: 'translator', label: 'Cross-board translator' },
          ]}
        />
      </div>

      {view === 'sandbox' && (
        <>
          <div className="section-card">
            <div className="section-heading">
              <div>
                <div className="eyebrow">CLONE FROM PRESET</div>
                <h3>{draft.name}</h3>
                <p>Weights must total 100% and boundaries must be contiguous.</p>
              </div>
              <Badge tone={weights === 100 ? 'success' : 'danger'}>weights {weights}%</Badge>
            </div>
            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
              <Field label="Preset">
                <select value={presetId} onChange={(event) => applyPreset(event.target.value)}>
                  {SYSTEM_BOARD_PROFILES.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Board name">
                <input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
              </Field>
              <Field label="Aggregation">
                <select
                  value={draft.gradingScale.aggregationMode}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      gradingScale: {
                        ...draft.gradingScale,
                        aggregationMode: event.target.value as BoardProfile['gradingScale']['aggregationMode'],
                      },
                    })
                  }
                >
                  <option value="point_sum">point_sum</option>
                  <option value="criterion_level">criterion_level</option>
                  <option value="weighted_component">weighted_component</option>
                </select>
              </Field>
              <Field label="Boundary basis">
                <select
                  value={draft.gradingScale.boundaryBasis}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      gradingScale: {
                        ...draft.gradingScale,
                        boundaryBasis: event.target.value as BoardProfile['gradingScale']['boundaryBasis'],
                      },
                    })
                  }
                >
                  <option value="percent">percent</option>
                  <option value="points">points</option>
                </select>
              </Field>
            </div>

            <table className="data-table" style={{ width: '100%', marginTop: 12 }}>
              <thead>
                <tr>
                  <th>Criterion</th>
                  <th>Max level</th>
                  <th>Weight %</th>
                  <th>Mark codes</th>
                </tr>
              </thead>
              <tbody>
                {draft.criteria.map((criterion, index) => (
                  <tr key={criterion.code}>
                    <td>
                      <strong>{criterion.code}</strong> <span className="muted">{criterion.label}</span>
                    </td>
                    <td>
                      <input
                        aria-label={`Max level for ${criterion.code}`}
                        type="number"
                        min={1}
                        value={criterion.maxLevel}
                        onChange={(event) => patchCriterion(index, { maxLevel: Math.max(1, Number(event.target.value) || 1) })}
                      />
                    </td>
                    <td>
                      <input
                        aria-label={`Weight for ${criterion.code}`}
                        type="number"
                        min={0}
                        max={100}
                        value={criterion.weightPct}
                        onChange={(event) => patchCriterion(index, { weightPct: Math.max(0, Number(event.target.value) || 0) })}
                      />
                    </td>
                    <td className="muted">{criterion.markCodes.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <h4 style={{ marginTop: 16 }}>Grade boundaries</h4>
            <table className="data-table" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th>Min</th>
                  <th>Max</th>
                  <th>Grade</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {[...draft.gradingScale.boundaries]
                  .sort((left, right) => left.minInclusive - right.minInclusive)
                  .map((boundary, index) => (
                    <tr key={`${boundary.gradeLabel}-${index}`}>
                      <td>
                        <input
                          aria-label={`Boundary minimum ${index + 1}`}
                          type="number"
                          value={boundary.minInclusive}
                          onChange={(event) => patchBoundary(index, { minInclusive: Math.max(0, Number(event.target.value) || 0) })}
                        />
                      </td>
                      <td>
                        <input
                          aria-label={`Boundary maximum ${index + 1}`}
                          type="number"
                          value={boundary.maxInclusive}
                          onChange={(event) => patchBoundary(index, { maxInclusive: Math.max(0, Number(event.target.value) || 0) })}
                        />
                      </td>
                      <td>
                        <input
                          aria-label={`Boundary grade ${index + 1}`}
                          value={boundary.gradeLabel}
                          onChange={(event) => patchBoundary(index, { gradeLabel: event.target.value })}
                        />
                      </td>
                      <td>
                        <Button
                          variant="quiet"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              gradingScale: {
                                ...draft.gradingScale,
                                boundaries: draft.gradingScale.boundaries.filter((_, cursor) => cursor !== index),
                              },
                            })
                          }
                        >
                          Remove
                        </Button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>

            {problems.length > 0 && (
              <ul className="inline-note is-warn" style={{ marginTop: 10 }}>
                {problems.slice(0, 6).map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            )}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
              <Button onClick={saveBoard} disabled={busy || problems.length > 0}>
                {busy ? 'Saving…' : 'Save sandbox board'}
              </Button>
              <Button variant="secondary" onClick={loadBoards} disabled={busy}>
                Load saved boards
              </Button>
            </div>
            {notice && <p className="inline-note">{notice}</p>}
            {error && <p className="inline-note is-warn">{error}</p>}
            {customBoards.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                {customBoards.map((board) => (
                  <Badge key={board.id} tone="outline">
                    {board.name} · v{board.version}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          <div className="section-card">
            <div className="section-heading">
              <div>
                <div className="eyebrow">LIVE BOUNDARY SIMULATOR</div>
                <h3>Score entry and cohort preview</h3>
              </div>
              <Badge tone="accent">Grade {outcome.gradeLabel}</Badge>
            </div>
            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
              {draft.criteria.map((criterion) => (
                <Field key={criterion.code} label={`${criterion.code} · max ${criterion.maxLevel}`}>
                  <input
                    aria-label={`Score for ${criterion.code}`}
                    inputMode="decimal"
                    placeholder="0"
                    value={scores[criterion.code] ?? ''}
                    onChange={(event) => setScores({ ...scores, [criterion.code]: event.target.value })}
                  />
                </Field>
              ))}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
              <Badge tone="neutral">Composite {outcome.compositePercent}%</Badge>
              <Badge tone="outline">Basis {outcome.basisValue}</Badge>
              <Badge tone={outcome.floorTriggered ? 'warning' : 'outline'}>
                {outcome.floorTriggered ? `Floor capped from ${outcome.cappedFrom}` : 'No floor triggered'}
              </Badge>
              <Badge tone="outline">
                {outcome.pointsToNextGrade == null ? 'Top boundary' : `${outcome.pointsToNextGrade} to next grade`}
              </Badge>
            </div>
            {outcome.warnings.length > 0 && (
              <p className="inline-note is-warn">{outcome.warnings.slice(0, 3).join(' ')}</p>
            )}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
              {distribution
                .filter((bucket) => bucket.count > 0)
                .map((bucket) => (
                  <Badge key={bucket.gradeLabel} tone="outline">
                    {bucket.gradeLabel}: {bucket.count} ({bucket.pct}%)
                  </Badge>
                ))}
            </div>
            <p className="muted" style={{ marginTop: 8, fontSize: 12 }}>
              {directives.split('\n').slice(0, 2).join(' ')}
            </p>
          </div>
        </>
      )}

      {view === 'translator' && (
        <div className="section-card">
          <div className="section-heading">
            <div>
              <div className="eyebrow">CROSS-BOARD EQUIVALENCE</div>
              <h3>Translate a rubric without losing a mark</h3>
              <p>One rubric point per line: <code>code,marks,how to earn</code>.</p>
            </div>
            {translation && <Badge tone={translation.ok ? 'success' : 'warning'}>{translation.ok ? 'reconciled' : 'review'}</Badge>}
          </div>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
            <Field label="Source board">
              <select value={sourceBoard} onChange={(event) => setSourceBoard(event.target.value)}>
                {listSystemBoardProfiles().map((profile) => (
                  <option key={profile.id} value={profile.name}>
                    {profile.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Target board">
              <select value={targetBoard} onChange={(event) => setTargetBoard(event.target.value)}>
                {listSystemBoardProfiles().map((profile) => (
                  <option key={profile.id} value={profile.name}>
                    {profile.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Question marks">
              <input
                type="number"
                min={1}
                value={translateMarks}
                onChange={(event) => setTranslateMarks(Math.max(1, Number(event.target.value) || 1))}
              />
            </Field>
          </div>
          <Field label="Question prompt">
            <input value={translatePrompt} onChange={(event) => setTranslatePrompt(event.target.value)} />
          </Field>
          <Field label="Source rubric points">
            <textarea rows={4} value={rubricText} onChange={(event) => setRubricText(event.target.value)} />
          </Field>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <Button onClick={runTranslation}>Translate locally</Button>
            <Button variant="secondary" onClick={() => setTranslation(null)} disabled={!translation}>
              Clear
            </Button>
          </div>

          {translation && (
            <div style={{ marginTop: 14 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <Badge tone="accent">
                  {translation.sourceBoard} {translation.paperMarksSource} → {translation.targetBoard} {translation.paperMarksTarget}
                </Badge>
                <Badge tone="outline">{translation.questions[0]?.equivalence.conceptualPreservationScore ?? 0}% conceptual preservation</Badge>
                <Badge tone="outline">command term: {translation.questions[0]?.equivalence.targetCommandTerm}</Badge>
              </div>
              <table className="data-table" style={{ width: '100%', marginTop: 10 }}>
                <thead>
                  <tr>
                    <th>Point</th>
                    <th>Mark code</th>
                    <th>Max</th>
                    <th>How to earn</th>
                  </tr>
                </thead>
                <tbody>
                  {(translation.questions[0]?.rubricPoints ?? []).map((point) => (
                    <tr key={point.id}>
                      <td>{point.id}</td>
                      <td>{point.code}</td>
                      <td className="tabular-nums">{point.maxMarks}</td>
                      <td>{point.howToEarn}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {translation.warnings.length > 0 && (
                <ul className="inline-note is-warn" style={{ marginTop: 8 }}>
                  {translation.warnings.slice(0, 6).map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              )}
              {translation.boundaryMapping.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                  {translation.boundaryMapping.map((row) => (
                    <Badge key={`${row.sourceGrade}-${row.targetGrade}`} tone="outline">
                      {row.sourceGrade} ({row.sourceMin}) → {row.targetGrade} ({row.targetMin})
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
