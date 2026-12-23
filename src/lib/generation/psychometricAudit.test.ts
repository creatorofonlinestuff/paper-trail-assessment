import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditDistractors,
  auditPsychometrics,
  bloomWeight,
  extractCommandTerm,
  itemDemandScore,
  psychometricAuthoringDirective,
} from './psychometricAudit.ts';

test('demand rises with marks, cognitive level and command word', () => {
  const recall = itemDemandScore({ prompt: 'State one unit.', marks: 1, bloomLevel: 'Remember' });
  const apply = itemDemandScore({ prompt: 'Calculate the speed.', marks: 6, bloomLevel: 'Apply' });
  const evaluate = itemDemandScore({ prompt: 'Evaluate the model.', marks: 12, bloomLevel: 'Evaluate' });
  assert.ok(recall < apply, `${recall} < ${apply}`);
  assert.ok(apply < evaluate, `${apply} < ${evaluate}`);
  assert.equal(itemDemandScore({ prompt: 'x', marks: 999, bloomLevel: 'Create' }), 10);
  assert.equal(bloomWeight('Analyse'), 4);
  assert.equal(bloomWeight('nonsense'), null);
  assert.equal(extractCommandTerm('Justify your answer.'), 'justify');
});

test('a balanced paper passes the curve, memorisation and verb checks', () => {
  const report = auditPsychometrics([
    { prompt: 'State the unit of force.', marks: 1, bloomLevel: 'Remember' },
    { prompt: 'Describe how braking distance changes on a wet road.', marks: 3, bloomLevel: 'Understand' },
    { prompt: 'Calculate the average speed of a bus travelling 120 m in 8 s.', marks: 6, bloomLevel: 'Apply' },
    { prompt: 'Evaluate the reliability of the stopping-distance data.', marks: 6, bloomLevel: 'Evaluate', source: 'data table' },
  ]);
  assert.equal(report.cliffs.length, 0);
  assert.equal(report.memorizationRuns.length, 0);
  assert.equal(report.repeatedVerbs.length, 0);
  assert.equal(report.ok, true);
  assert.ok(report.balanceScore >= 9);
  assert.match(report.summary, /Balanced/);
  assert.equal(report.difficultyCurve[0].band, 'warm-up');
  assert.equal(report.difficultyCurve[3].band, 'stretch');
});

test('a sudden jump is flagged with the two question labels', () => {
  const report = auditPsychometrics([
    { prompt: 'State one fact.', marks: 1, bloomLevel: 'Remember', label: 'Q1' },
    { prompt: 'Evaluate the whole model.', marks: 12, bloomLevel: 'Evaluate', label: 'Q2' },
  ]);
  assert.equal(report.cliffs.length, 1);
  assert.equal(report.cliffs[0].from, 0);
  assert.match(report.cliffs[0].message, /Q1 to Q2 jumps/);
});

test('three recall items in a row and three repeated verbs are reported', () => {
  const report = auditPsychometrics([
    { prompt: 'Explain one definition.', bloomLevel: 'Remember' },
    { prompt: 'Explain another definition.', bloomLevel: 'Remember' },
    { prompt: 'Explain a third definition.', bloomLevel: 'Remember' },
  ]);
  assert.equal(report.memorizationRuns.length, 1);
  assert.match(report.memorizationRuns[0].message, /Questions 1-3/);
  assert.equal(report.repeatedVerbs.length, 1);
  assert.equal(report.repeatedVerbs[0].term, 'explain');
  assert.match(report.repeatedVerbs[0].message, /Vary the command/);
});

test('giveaway, duplicate, absurd and length-biased choices are caught', () => {
  const findings = auditDistractors(
    {
      prompt: 'A cyclist brakes from 8 m/s. What is the stopping distance?',
      options: ['4 m/s', '4 m/s', 'All of the above', 'Something impossible'],
      correctOption: 0,
    },
    2,
  );
  const text = findings.map((finding) => finding.message).join(' ');
  assert.match(text, /say the same thing/);
  assert.match(text, /giveaway/);
  assert.match(text, /easy to dismiss/);
  assert.match(text, /Question 3/);
});

test('a long correct answer and unrelated distractors are flagged', () => {
  const findings = auditDistractors(
    {
      prompt: 'Which principle explains why a ship floats?',
      options: [
        'The upward push of displaced water balances the weight of the ship, so it floats',
        'Gravity',
        'Colour',
      ],
      correctOption: 0,
    },
    0,
  );
  const text = findings.map((finding) => finding.message).join(' ');
  assert.match(text, /much longer/);
  assert.match(text, /shares no idea/);
});

test('the correct position is audited across the whole paper', () => {
  const report = auditPsychometrics([
    { prompt: 'Which one is a force?', options: ['Newton', 'Metre', 'Second'], correctOption: 0 },
    { prompt: 'Which one is a unit of time?', options: ['Second', 'Newton', 'Metre'], correctOption: 0 },
    { prompt: 'Which one is a length?', options: ['Metre', 'Second', 'Newton'], correctOption: 0 },
  ]);
  assert.ok(report.distractorFindings.some((finding) => /Every multiple-choice answer sits in position 1/.test(finding.message)));
});

test('the authoring directive states the balance and choice rules', () => {
  const directive = psychometricAuthoringDirective();
  assert.match(directive, /warm-up/);
  assert.match(directive, /all of the above/);
  assert.match(directive, /misconceptions/);
  assert.match(directive, /option lengths balanced/);
});
