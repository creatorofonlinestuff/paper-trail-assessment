import React, { useMemo, useState } from 'react';
import { BadgeCheck, FileCode2, GraduationCap } from 'lucide-react';
import { Badge, Disclosure, StatTile, Tabs } from './ui/pt-ui';
import { Field } from './UI';
import {
  aggregateBoardGrade,
  boardRubricHint,
  getBoardDefinition,
  listBoards,
  registerCustomBoard,
} from '../lib/curriculum/boardEngine';
import { exportQtiAssessment, importQtiAssessment, type QtiAssessment } from '../lib/interop/qti';

const DEMO_ASSESSMENT: QtiAssessment = {
  id: 'demo-paper',
  title: 'Demo interop paper',
  metadata: {},
  items: [
    {
      id: 'interop-1',
      title: 'Osmosis',
      prompt: 'Explain osmosis.',
      questionType: 'multiple_choice',
      marks: 4,
      options: ['Active transport', 'Osmosis', 'Endocytosis'],
      correctOptionIndex: 1,
      diagramSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><title>Cell</title><circle cx="5" cy="5" r="4" /></svg>',
      diagramSeed: 'seed-1',
      rubric: [{ criterion: 'Knowledge', maxMarks: 2, descriptor: 'Gradient named' }],
      metadata: { board: 'ib_myp' },
    },
    {
      id: 'interop-2',
      title: 'Extended',
      prompt: 'Evaluate the method.',
      questionType: 'extended_text',
      marks: 6,
      options: [],
      correctAnswer: 'validity',
      rubric: [],
      metadata: {},
    },
  ],
};

export function BoardInteropPanel() {
  const [boardId, setBoardId] = useState('ib_myp');
  const boards = listBoards();
  const board = boardId === 'custom' ? ensureCustomBoard() : getBoardDefinition(boardId);
  const [levels, setLevels] = useState<Record<string, number>>(() =>
    Object.fromEntries(board.criteria.map((criterion) => [criterion.id, Math.ceil(criterion.maxLevel / 2)])),
  );

  const result = useMemo(() => aggregateBoardGrade(board.id, Object.entries(levels).map(([criterionId, level]) => ({ criterionId, level }))), [board.id, levels]);
  const qti = useMemo(() => exportQtiAssessment(DEMO_ASSESSMENT), []);
  const roundTrip = useMemo(() => importQtiAssessment(qti), [qti]);
  const roundTripOk =
    roundTrip.items.length === DEMO_ASSESSMENT.items.length &&
    roundTrip.items[0].prompt === DEMO_ASSESSMENT.items[0].prompt &&
    roundTrip.items[0].diagramSeed === 'seed-1';

  return (
    <section className="section-card" aria-label="Multi-board curriculum and QTI interoperability">
      <div className="section-heading">
        <div>
          <div className="eyebrow">
            <GraduationCap size={13} /> MULTI-BOARD CURRICULUM ENGINE
          </div>
          <h2>One score, every board</h2>
          <p>IB MYP A–D, IB DP, AP, IGCSE and custom boards share one deterministic aggregation pipeline.</p>
        </div>
        <Badge tone={result.grade ? 'success' : 'neutral'}>
          <BadgeCheck size={11} /> {board.name}: {result.grade}
        </Badge>
      </div>

      <Tabs
        ariaLabel="Curriculum board"
        value={boardId}
        onChange={(next) => {
          setBoardId(next);
          const nextBoard = next === 'custom' ? ensureCustomBoard() : getBoardDefinition(next);
          setLevels(Object.fromEntries(nextBoard.criteria.map((criterion) => [criterion.id, Math.ceil(criterion.maxLevel / 2)])));
        }}
        items={boards.map((entry) => ({ id: entry.id, label: entry.name }))}
      />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14, marginTop: 12 }}>
        <div className="page-stack">
          {board.criteria.map((criterion) => (
            <Field key={criterion.id} label={`${criterion.name} (0–${criterion.maxLevel})`}>
              <input
                type="number"
                min={0}
                max={criterion.maxLevel}
                value={levels[criterion.id] ?? 0}
                onChange={(event) => setLevels((current) => ({ ...current, [criterion.id]: Number(event.target.value) }))}
              />
            </Field>
          ))}
        </div>
        <div className="page-stack">
          <div className="pt-stat-row" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 10 }}>
            <StatTile label="Final grade" value={result.grade} hint={result.label} tone="accent" />
            <StatTile label="Percentage" value={`${result.percent}%`} hint={`${result.points}/${result.maxPoints} points`} />
            <StatTile label="Criteria" value={result.criteria.length} hint={result.criteria.filter((entry) => entry.missing).length ? `${result.criteria.filter((entry) => entry.missing).length} missing` : 'all scored'} />
          </div>
          <p className="muted small-note">{boardRubricHint(board.id)}</p>
          {result.warnings.length > 0 && (
            <div className="pt-validation-warning">
              {result.warnings.map((warning) => (
                <p key={warning}>• {warning}</p>
              ))}
            </div>
          )}
        </div>
      </div>

      <Disclosure summary={<><FileCode2 size={13} /> QTI 2.1 package (round-trip verified)</>}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
          <Badge tone={roundTripOk ? 'success' : 'danger'}>{roundTripOk ? 'Export/import round-trip OK' : 'Round-trip mismatch'}</Badge>
          <Badge tone="neutral">{Object.keys(qti.items).length} item files</Badge>
          <Badge tone="neutral">manifest + test + items</Badge>
        </div>
        <pre className="pt-letter-preview" style={{ maxHeight: 260, overflow: 'auto' }}>{qti.items['interop-1']}</pre>
      </Disclosure>
    </section>
  );
}

function ensureCustomBoard() {
  try {
    return getBoardDefinition('custom');
  } catch {
    return registerCustomBoard({
      name: 'School honours',
      criteria: [
        { id: 'core', name: 'Core', maxLevel: 20 },
        { id: 'extension', name: 'Extension', maxLevel: 10 },
      ],
      boundaries: [
        { min: 90, grade: 'H1', label: 'High distinction' },
        { min: 70, grade: 'H2', label: 'Distinction' },
        { min: 50, grade: 'H3', label: 'Merit' },
        { min: 0, grade: 'H4', label: 'Pass' },
      ],
      rubricHint: 'Weighted criterion scoring with school-defined boundaries.',
    });
  }
}
