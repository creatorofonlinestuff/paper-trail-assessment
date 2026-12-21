import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ItemCompromiseMonitor,
  abilityStrata,
  auditItemFairness,
  chiSquareSurvival,
  ewmaCusum,
  itemAnomalyScore,
  logisticDif,
  mantelHaenszel,
  type DifResponse,
} from './itemFairness';
import { createPcg64 } from './pcg64';

function balancedItem(itemId: string, strata = 5, perGroupPerStratum = 10): DifResponse[] {
  const rows: DifResponse[] = [];
  for (let stratum = 0; stratum < strata; stratum += 1) {
    for (let index = 0; index < perGroupPerStratum; index += 1) {
      const ability = stratum * 100 + index;
      rows.push({ itemId, group: 'focal', score: index < perGroupPerStratum / 2 ? 1 : 0, ability });
      rows.push({ itemId, group: 'reference', score: index < perGroupPerStratum / 2 ? 1 : 0, ability: ability + 0.5 });
    }
  }
  return rows;
}

test('chi-square survival matches the published critical values', () => {
  assert.equal(chiSquareSurvival(0, 1), 1);
  assert.ok(Math.abs(chiSquareSurvival(3.841, 1) - 0.05) < 0.002);
  assert.ok(Math.abs(chiSquareSurvival(5.991, 2) - 0.05) < 0.002);
  assert.ok(Math.abs(chiSquareSurvival(6.635, 1) - 0.01) < 0.002);
});

test('ability strata split evenly spaced abilities into ordered quantile bins', () => {
  const abilities = Array.from({ length: 100 }, (_, index) => index);
  const strata = abilityStrata(abilities, 5);
  assert.equal(new Set(strata).size, 5);
  assert.equal(strata[0], 0);
  assert.equal(strata[99], 4);
  assert.deepEqual(abilityStrata([], 5), []);
});

test('Mantel-Haenszel reports no DIF for balanced matched groups', () => {
  const result = mantelHaenszel(balancedItem('q-balanced'));
  assert.equal(result.alphaMH, 1);
  assert.equal(result.deltaMH, 0);
  assert.equal(result.etsClass, 'A');
  assert.equal(result.direction, 'neutral');
  assert.equal(result.significant, false);
  assert.equal(result.sampleSize, 100);
});

test('Mantel-Haenszel flags severe DIF against the focal group as ETS class C', () => {
  const rows: DifResponse[] = [];
  for (let stratum = 0; stratum < 5; stratum += 1) {
    for (let index = 0; index < 10; index += 1) {
      rows.push({ itemId: 'q-biased', group: 'focal', score: index < 2 ? 1 : 0, ability: stratum * 100 + index });
      rows.push({ itemId: 'q-biased', group: 'reference', score: index < 8 ? 1 : 0, ability: stratum * 100 + index + 0.5 });
    }
  }
  const result = mantelHaenszel(rows);
  assert.ok(result.alphaMH < 0.2);
  assert.ok(result.deltaMH > 1.5);
  assert.equal(result.etsClass, 'C');
  assert.equal(result.direction, 'favors_reference');
  assert.equal(result.significant, true);
  assert.ok(result.pValue < 0.001);
});

test('Mantel-Haenszel separates ETS B from A by magnitude', () => {
  const rows: DifResponse[] = [];
  let ability = 0;
  const tables: Array<[number, number, number, number]> = [
    [54, 54, 72, 36],
    [54, 54, 72, 36],
    [54, 54, 72, 36],
    [54, 54, 54, 54],
  ];
  tables.forEach(([a, b, c, d]) => {
    for (let index = 0; index < a; index += 1) rows.push({ itemId: 'q-b', group: 'focal', score: 1, ability: ability++ });
    for (let index = 0; index < b; index += 1) rows.push({ itemId: 'q-b', group: 'focal', score: 0, ability: ability++ });
    for (let index = 0; index < c; index += 1) rows.push({ itemId: 'q-b', group: 'reference', score: 1, ability: ability++ });
    for (let index = 0; index < d; index += 1) rows.push({ itemId: 'q-b', group: 'reference', score: 0, ability: ability++ });
  });
  const result = mantelHaenszel(rows, { strata: 4 });
  assert.ok(Math.abs(result.alphaMH - 0.6) < 1e-9);
  assert.ok(Math.abs(result.deltaMH) >= 1 && Math.abs(result.deltaMH) < 1.5);
  assert.equal(result.etsClass, 'B');
});

test('logistic regression detects uniform DIF from a group shift', () => {
  const generator = createPcg64('dif-uniform');
  const rows: DifResponse[] = [];
  for (let index = 0; index < 600; index += 1) {
    const ability = (index % 40) / 10 - 2;
    const group = index % 2;
    const probability = 1 / (1 + Math.exp(-(1.2 * ability + 0.6 - 1.4 * group)));
    rows.push({
      itemId: 'q-uniform',
      group: group ? 'focal' : 'reference',
      score: generator.next() < probability ? 1 : 0,
      ability,
    });
  }
  const result = logisticDif(rows);
  assert.equal(result.n, 600);
  assert.ok(result.uniform.pValue < 0.01);
  assert.ok(result.coefficients.group < 0);
  assert.ok(result.total.chiSquare >= result.uniform.chiSquare);
});

test('logistic regression separates non-uniform (interaction) DIF', () => {
  const generator = createPcg64('dif-nonuniform');
  const rows: DifResponse[] = [];
  for (let index = 0; index < 900; index += 1) {
    const ability = (index % 60) / 10 - 3;
    const group = index % 2;
    const probability = 1 / (1 + Math.exp(-(1.0 * ability + 1.3 * group * ability)));
    rows.push({
      itemId: 'q-interaction',
      group: group ? 'focal' : 'reference',
      score: generator.next() < probability ? 1 : 0,
      ability,
    });
  }
  const result = logisticDif(rows);
  assert.ok(result.nonUniform.pValue < 0.05);
  assert.ok(result.etsClass !== 'A' || result.nonUniform.chiSquare > 0);
});

test('auditItemFairness groups by item, flags DIF and sorts by severity', () => {
  const biased = mantelHaenszel(
    Array.from({ length: 5 }).flatMap((_, stratum) =>
      Array.from({ length: 10 }, (_, index) => [
        { itemId: 'biased', group: 'focal' as const, score: index < 1 ? 1 : 0, ability: stratum * 100 + index },
        { itemId: 'biased', group: 'reference' as const, score: index < 9 ? 1 : 0, ability: stratum * 100 + index + 0.5 },
      ]).flat(),
    ),
  );
  const rows: DifResponse[] = [
    ...balancedItem('fair'),
    ...Array.from({ length: 5 }).flatMap((_, stratum) =>
      Array.from({ length: 10 }, (_, index) => [
        { itemId: 'biased', group: 'focal' as const, score: index < 1 ? 1 : 0, ability: stratum * 100 + index },
        { itemId: 'biased', group: 'reference' as const, score: index < 9 ? 1 : 0, ability: stratum * 100 + index + 0.5 },
      ]).flat(),
    ),
  ];
  const audit = auditItemFairness(rows);
  assert.equal(audit.length, 2);
  assert.equal(audit[0].itemId, 'biased');
  assert.ok(audit[0].flags.includes('dif_class_c'));
  assert.equal(audit[0].mantelHaenszel.etsClass, biased.etsClass);
  assert.equal(audit[1].flags.includes('dif_class_c'), false);
  assert.deepEqual(auditItemFairness([]), []);
});

test('EWMA and CUSUM stay quiet on a stable alternating series', () => {
  const stable = Array.from({ length: 80 }, (_, index) => (index % 2 ? 0.4 : -0.4));
  const result = ewmaCusum(stable);
  assert.equal(result.alarmIndex, null);
  assert.equal(result.alarmSide, null);
});

test('EWMA and CUSUM alarm just after a sustained positive shift', () => {
  const values = [...new Array(25).fill(-0.3), ...new Array(15).fill(2.5)];
  const result = ewmaCusum(values, { warmup: 8 });
  assert.ok(result.alarmIndex !== null);
  assert.ok(result.alarmIndex >= 24 && result.alarmIndex <= 30, `alarm at ${result.alarmIndex}`);
  assert.equal(result.alarmSide, 'high');
});

test('a negative shift alarms on the low side', () => {
  const values = [...new Array(20).fill(0.2), ...new Array(15).fill(-2.5)];
  const result = ewmaCusum(values, { warmup: 8 });
  assert.equal(result.alarmSide, 'low');
  assert.ok(result.points.some((point) => point.cusumLow > 0));
});

test('EWMA control bounds widen from zero toward their asymptote', () => {
  const result = ewmaCusum(new Array(40).fill(0));
  assert.ok(result.points[1].upper < result.points[10].upper);
  assert.ok(result.points[39].upper <= 3 * Math.sqrt(0.2 / 1.8) + 1e-6);
});

test('the warmup window suppresses an immediate extreme value', () => {
  const result = ewmaCusum([12, 0, 0, 0, 0, 0, 0, 0, 0, 0], { warmup: 12 });
  assert.equal(result.alarmIndex, null);
});

test('item anomaly scoring rewards fast correct answers and punishes slow wrong ones', () => {
  const leaked = itemAnomalyScore({ correct: true, seconds: 5 }, 0.6, 60);
  const struggling = itemAnomalyScore({ correct: false, seconds: 180 }, 0.6, 60);
  assert.ok(leaked > 1);
  assert.ok(struggling < -1);
  assert.ok(leaked > struggling);
});

test('the compromise monitor stays quiet on ordinary observations', () => {
  const monitor = new ItemCompromiseMonitor({ expectedAccuracy: 0.6, expectedSeconds: 60 });
  for (let index = 0; index < 40; index += 1) {
    monitor.observe('q-normal', { correct: index % 2 === 0, seconds: 60, atMs: index * 1000 });
  }
  assert.deepEqual(monitor.alarms(), []);
  assert.equal(monitor.state('q-normal').observations, 40);
});

test('the compromise monitor alarms once on a fast-and-correct leak', () => {
  const monitor = new ItemCompromiseMonitor({ expectedAccuracy: 0.6, expectedSeconds: 60 });
  let fired = 0;
  for (let index = 0; index < 25; index += 1) {
    if (monitor.observe('q-leak', { correct: true, seconds: 5, atMs: 1000 + index * 1000 })) fired += 1;
  }
  const alarms = monitor.alarms();
  assert.equal(fired, 1);
  assert.equal(alarms.length, 1);
  assert.equal(alarms[0].itemId, 'q-leak');
  assert.ok(['ewma_shift', 'cusum_change_point', 'accuracy_spike'].includes(alarms[0].reason));
  assert.ok(alarms[0].atIndex >= 7);
  assert.ok(alarms[0].detail.length > 10);
});

test('a change point is detected after a quiet prefix', () => {
  const monitor = new ItemCompromiseMonitor({ expectedAccuracy: 0.6, expectedSeconds: 60 });
  for (let index = 0; index < 20; index += 1) monitor.observe('q-mixed', { correct: index % 2 === 0, seconds: 60 });
  for (let index = 0; index < 15; index += 1) monitor.observe('q-mixed', { correct: true, seconds: 6 });
  const alarm = monitor.alarms().find((entry) => entry.itemId === 'q-mixed');
  assert.ok(alarm);
  assert.ok(alarm!.atIndex >= 20 && alarm!.atIndex <= 30, `change point at ${alarm!.atIndex}`);
});

test('monitor snapshots and states are deterministic', () => {
  const run = () => {
    const monitor = new ItemCompromiseMonitor({ expectedAccuracy: 0.5, expectedSeconds: 80 });
    for (let index = 0; index < 30; index += 1) {
      monitor.observe('q-a', { correct: index % 3 !== 0, seconds: 40 + (index % 7) * 9 });
    }
    return monitor.snapshot();
  };
  assert.deepEqual(run(), run());
  const monitor = new ItemCompromiseMonitor();
  monitor.observe('q-a', { correct: true, seconds: 20 });
  monitor.observe('q-a', { correct: false, seconds: 80 });
  const state = monitor.state('q-a');
  assert.equal(state.observations, 2);
  assert.equal(state.recentAccuracy, 0.5);
  assert.equal(state.medianSeconds, 80);
});
