import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAssessmentConfigJson,
  serializeAssessmentConfigJson,
  slugifyFilename,
} from './assessmentConfigExport.ts';

test('buildAssessmentConfigJson builds versioned 1.0.0 schema with zero student data', () => {
  const payload = buildAssessmentConfigJson(
    {
      id: 'bio_p2',
      title: 'Biology Paper 2 — Cells & Transport',
      subject: 'Biology',
      level: 'IGCSE',
      durationMinutes: 90,
      version: 3,
      questions: [
        {
          id: 'q1',
          label: '1.1',
          section_label: 'Section A · Data response',
          question_type: 'instruction',
          prompt: 'Read carefully.',
          marks: 0,
        },
        {
          id: 'q2',
          label: '1.2',
          section_label: 'Section A · Data response',
          question_type: 'structured_response',
          prompt: 'Define osmosis.',
          marks: 2,
          command_term: 'Define',
          ao_tag: 'AO1',
          answer_key: 'Net movement of water from high to low water potential.',
        },
        {
          id: 'q3',
          label: '2.1',
          section_label: 'Section B · Extended',
          question_type: 'extended',
          prompt: 'Evaluate active transport vs diffusion.',
          marks: 8,
          command_term: 'Evaluate',
          ao_tag: 'AO3',
          answer_key: 'Active transport requires ATP against gradient.',
        },
      ],
    },
    'full',
    '2026-12-08T14:00:00Z',
  );

  assert.equal(payload.schema_version, '1.0.0');
  assert.equal(payload.contains_student_data, false);
  assert.equal(payload.assessment.total_marks, 10);
  assert.equal(payload.blueprint?.sections.length, 2);
  assert.equal(payload.blueprint?.mark_allocation.AO1, 2);
  assert.equal(payload.blueprint?.mark_allocation.AO3, 8);
  assert.equal(payload.questions?.length, 2);
  assert.equal(payload.ai_generation.validation_status, 'passed');
  assert.ok(serializeAssessmentConfigJson(payload, true).includes('"schema_version": "1.0.0"'));
});

test('selective preset blueprint_only omits questions while keeping blueprint & grading', () => {
  const payload = buildAssessmentConfigJson(
    {
      title: 'French Mock',
      subject: 'French',
      questions: [{ label: '1.1', prompt: 'Listen.', marks: 6 }],
    },
    'blueprint_only',
  );
  assert.equal(payload.questions, undefined);
  assert.ok(payload.blueprint);
  assert.ok(payload.grading);
  assert.equal(payload.ai_generation.validation_status, 'warnings');
});

test('slugifyFilename produces clean deterministic filename', () => {
  assert.equal(
    slugifyFilename('Biology Paper 2 — Cells & Transport!', 3),
    'biology-paper-2-cells-transport-blueprint-v3',
  );
});
