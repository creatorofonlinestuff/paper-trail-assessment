import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateBoardGrade,
  boardRubricHint,
  convertGrade,
  getBoardDefinition,
  listBoards,
  registerBoard,
  registerCustomBoard,
} from './boardEngine';

test('IB MYP converts Criteria A-D (1-8) into the final 1-7 grade', () => {
  const perfect = aggregateBoardGrade('ib_myp', [
    { criterionId: 'A', level: 8 },
    { criterionId: 'B', level: 8 },
    { criterionId: 'C', level: 8 },
    { criterionId: 'D', level: 8 },
  ]);
  assert.equal(perfect.points, 32);
  assert.equal(perfect.percent, 100);
  assert.equal(perfect.grade, '7');

  const middle = aggregateBoardGrade('ib_myp', ['A', 'B', 'C', 'D'].map((criterionId) => ({ criterionId, level: 4 })));
  assert.equal(middle.points, 16);
  assert.equal(middle.grade, '4');

  const floor = aggregateBoardGrade('ib_myp', ['A', 'B', 'C', 'D'].map((criterionId) => ({ criterionId, level: 1 })));
  assert.equal(floor.points, 4);
  assert.equal(floor.grade, '1');
});

test('IB DP, AP and IGCSE map percentages onto their own scales', () => {
  const dp = aggregateBoardGrade('ib_dp', [
    { criterionId: 'paper1', level: 40 },
    { criterionId: 'paper2', level: 50 },
    { criterionId: 'ia', level: 10 },
  ]);
  assert.equal(dp.percent, 100);
  assert.equal(dp.grade, '7');

  const dpMid = aggregateBoardGrade('ib_dp', [
    { criterionId: 'paper1', level: 20 },
    { criterionId: 'paper2', level: 25 },
    { criterionId: 'ia', level: 5 },
  ]);
  assert.equal(dpMid.percent, 50);
  assert.equal(dpMid.grade, '4');

  const ap = aggregateBoardGrade('ap', [
    { criterionId: 'mcq', level: 36 },
    { criterionId: 'frq', level: 44 },
  ]);
  assert.equal(ap.percent, 80);
  assert.equal(ap.grade, '5');

  const igcse = aggregateBoardGrade('igcse', [{ criterionId: 'paper', level: 65 }]);
  assert.equal(igcse.grade, 'C');
  const ungraded = aggregateBoardGrade('igcse', [{ criterionId: 'paper', level: 10 }]);
  assert.equal(ungraded.grade, 'U');
});

test('levels are clamped, missing criteria are flagged and unknown ones ignored', () => {
  const result = aggregateBoardGrade('ib_myp', [
    { criterionId: 'A', level: 99 },
    { criterionId: 'B', level: -4 },
    { criterionId: 'Z', level: 8 },
  ]);
  assert.equal(result.criteria[0].level, 8);
  assert.equal(result.criteria[1].level, 0);
  assert.equal(result.criteria[2].missing, true);
  assert.equal(result.criteria[3].missing, true);
  assert.ok(result.warnings.some((warning) => /unknown criterion Z/i.test(warning)));
  assert.ok(result.warnings.some((warning) => /Criterion C/.test(warning)));
});

test('custom boards register their own criteria and boundaries', () => {
  const custom = registerCustomBoard({
    name: 'Papertrail Honours',
    criteria: [
      { id: 'core', name: 'Core', maxLevel: 20 },
      { id: 'extension', name: 'Extension', maxLevel: 10 },
    ],
    boundaries: [
      { min: 90, grade: 'H1', label: 'High distinction' },
      { min: 70, grade: 'H2' },
      { min: 0, grade: 'H3' },
    ],
    rubricHint: 'Weighted criterion scoring.',
  });
  assert.equal(custom.id, 'custom');
  assert.equal(custom.isCustom, true);
  assert.ok(listBoards().some((board) => board.id === 'custom'));
  assert.equal(getBoardDefinition('custom').name, 'Papertrail Honours');
  assert.equal(aggregateBoardGrade('custom', [{ criterionId: 'core', level: 20 }, { criterionId: 'extension', level: 10 }]).grade, 'H1');
  assert.equal(aggregateBoardGrade('custom', [{ criterionId: 'core', level: 18 }, { criterionId: 'extension', level: 7 }]).grade, 'H2');
});

test('board definitions are validated and deterministic', () => {
  assert.throws(() => getBoardDefinition('nope'), /Unknown curriculum board/);
  assert.throws(() => registerBoard({ id: 'broken' as any, name: 'B', rule: 'sum_criteria', criteria: [], boundaries: [{ min: 0, grade: '1' }], rubricHint: '' }), /at least one criterion/);
  const first = aggregateBoardGrade('ib_myp', [{ criterionId: 'A', level: 6 }, { criterionId: 'B', level: 6 }, { criterionId: 'C', level: 6 }, { criterionId: 'D', level: 6 }]);
  const second = aggregateBoardGrade('ib_myp', [{ criterionId: 'A', level: 6 }, { criterionId: 'B', level: 6 }, { criterionId: 'C', level: 6 }, { criterionId: 'D', level: 6 }]);
  assert.deepEqual(first, second);
});

test('rubric hints and cross-board conversion are available', () => {
  assert.match(boardRubricHint('ib_myp'), /IB MYP rubric/);
  assert.match(boardRubricHint('ap'), /Multiple choice|mcq/);
  const conversion = convertGrade('igcse', 'ap', 85);
  assert.equal(conversion.from, 'A');
  assert.equal(conversion.to, '5');
  assert.equal(conversion.percent, 85);
  assert.equal(convertGrade('ib_myp', 'ib_dp', 100).from, '7');
});
