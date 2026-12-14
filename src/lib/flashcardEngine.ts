export interface FlashcardItem {
  id: string;
  term: string;
  definition: string;
  questionRef: string;
  subject: string;
  mastered?: boolean;
}

export function extractFlashcardsFromAssessment(assessment: {
  title?: string;
  subject?: string;
  questions?: Array<{
    id?: string;
    prompt?: string;
    answer_key?: string;
    explanation?: string;
    display_label?: string;
  }>;
}): FlashcardItem[] {
  const qs = Array.isArray(assessment?.questions) ? assessment.questions : [];
  const cards: FlashcardItem[] = [];
  const subject = assessment?.subject || 'Assessment Concepts';

  for (let i = 0; i < qs.length; i += 1) {
    const q = qs[i];
    const prompt = String(q.prompt || '');
    const answer = String(q.answer_key || q.explanation || '');
    const label = q.display_label || `Q${i + 1}`;

    // Extract key terms (capitalized phrases or bold concepts)
    const matches = prompt.match(/\b([A-Z][a-zA-Z0-9\-\s]{3,28})\b/g) || [];
    const term = matches[0] || `Key Concept ${i + 1}`;
    const definition = answer || prompt.slice(0, 140) || 'Core academic concept for this assessment item.';

    cards.push({
      id: `card_${i}_${Date.now()}`,
      term: term.trim(),
      definition: definition.trim(),
      questionRef: label,
      subject,
      mastered: false,
    });
  }

  if (cards.length === 0) {
    cards.push({
      id: `card_default_1`,
      term: 'Formative Assessment Loop',
      definition: 'Continuous feedback cycle linking diagnostic testing to active practice variants.',
      questionRef: 'Overview',
      subject,
      mastered: false,
    });
  }

  return cards;
}
