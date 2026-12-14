import test from 'node:test';
import assert from 'node:assert';
import { extractFlashcardsFromAssessment } from './flashcardEngine.ts';

test('extractFlashcardsFromAssessment generates flashcards from assessment questions', () => {
  const cards = extractFlashcardsFromAssessment({
    title: 'Biology Unit 3',
    subject: 'Biology',
    questions: [
      { prompt: 'Explain Photosynthesis and how Chlorophyll absorbs light.', answer_key: 'Conversion of light energy into chemical energy.' },
      { prompt: 'Describe Cellular Respiration in mitochondria.', explanation: 'Breakdown of glucose with oxygen to produce ATP.' }
    ]
  });

  assert.strictEqual(cards.length, 2);
  assert.ok(cards[0].term);
  assert.ok(cards[0].definition);
  assert.strictEqual(cards[0].subject, 'Biology');
});
