export interface PrepCoachMessage {
  role: 'student' | 'coach';
  content: string;
}

export function buildPrepCoachSystemPrompt(assessmentTitle: string, subject: string, topics: string[]): string {
  return (
    `You are Papertrail's Last-Minute Prep Coach. A nervous student is preparing for "${assessmentTitle}" (${subject}) covering topics: ${topics.join(', ')}.\n` +
    'STRICT GUARDRAILS:\n' +
    '1. NEVER reveal, quote, or give away exact exam questions, subparts, or correct answers from this active paper.\n' +
    '2. Be warm, empathetic, and encouraging. Reassure the student when they feel anxious.\n' +
    '3. Break down high-yield syllabus topics into manageable review bullets.\n' +
    '4. Generate brand-new, similar-style warm-up practice drills and conceptual check questions matching the exam style without leaking the actual test.\n'
  );
}

export function sanitizePrepCoachReply(replyText: string, assessmentQuestions: any[] = []): string {
  let cleaned = String(replyText || '').trim();
  for (const q of assessmentQuestions) {
    const promptSnippet = String(q.prompt || '').slice(0, 30).trim();
    if (promptSnippet.length > 8 && cleaned.includes(promptSnippet)) {
      cleaned = cleaned.replace(promptSnippet, '[Protected Exam Prompt]');
    }
  }
  return cleaned || 'Take a deep breath! Let us review the core high-yield concepts together with a quick warm-up drill.';
}
