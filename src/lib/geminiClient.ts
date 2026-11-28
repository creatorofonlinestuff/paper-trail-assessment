// Client for Papertrail Gemini AI features (server-proxied).

export async function invokeLearningAI(
  sb: { functions?: { invoke?: (name: string, options: { body: unknown }) => Promise<{ data: any; error: any }> } } | null,
  body: Record<string, unknown>,
) {
  const response = await fetch('/api/ai-learning', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (response.ok) {
    return await response.json();
  }

  const payload = await response.json().catch(() => ({}));

  if (sb?.functions?.invoke) {
    const { data, error } = await sb.functions.invoke('ai-learning', { body });
    if (!error && data && !data.error) return data;
  }

  throw new Error(
    payload?.error || 'Gemini AI could not complete this request right now. Check server GEMINI_API_KEY or try again.',
  );
}

export interface ChatTurnInput {
  role: 'user' | 'assistant';
  content: string;
}

export async function sendChatMessage(params: {
  message: string;
  mode: 'paper_maker' | 'study_tips' | 'grading_coach' | 'general';
  model: 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';
  history: ChatTurnInput[];
  role?: 'teacher' | 'student';
  context?: string;
}): Promise<{ reply: string; model: string; draftedQuestions: any[] | null }> {
  const response = await fetch('/api/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Could not reach Papertrail Assistant right now.');
  }
  return payload;
}

export interface MapsGroundingPlace {
  title: string;
  uri: string;
  placeId: string;
  snippets: string[];
}

export async function searchMapsGrounding(params: {
  query: string;
  lat?: number;
  lng?: number;
}): Promise<{ text: string; places: MapsGroundingPlace[]; widgetToken: string | null }> {
  const response = await fetch('/api/ai/maps-grounding', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Could not retrieve fieldwork grounding sites right now.');
  }
  return payload;
}
