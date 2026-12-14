export interface TrainingBankRecord {
  id: string;
  title: string;
  subject: string;
  board?: string;
  questions: any[];
  createdAt: number;
}

const TRAINING_BANK_STORAGE_KEY = 'papertrail_training_bank_v1';

export function loadTrainingBank(): TrainingBankRecord[] {
  try {
    const raw = window.localStorage.getItem(TRAINING_BANK_STORAGE_KEY);
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveTrainingRecord(record: Omit<TrainingBankRecord, 'id' | 'createdAt'>): TrainingBankRecord[] {
  const list = loadTrainingBank();
  const nextItem: TrainingBankRecord = {
    ...record,
    id: `train_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
  };
  const updated = [nextItem, ...list].slice(0, 30);
  try {
    window.localStorage.setItem(TRAINING_BANK_STORAGE_KEY, JSON.stringify(updated));
  } catch {}
  return updated;
}

export function buildTrainingContextPrompt(): string {
  const list = loadTrainingBank();
  if (list.length === 0) return '';
  const snippets = list.slice(0, 3).map((item, idx) => 
    `Example ${idx + 1} (${item.title} - ${item.subject}):\n${item.questions.slice(0, 2).map((q: any) => `- ${q.prompt} [Marks: ${q.marks}]`).join('\n')}`
  );
  return `Vetted Past Exam Training Bank Examples:\n${snippets.join('\n\n')}`;
}
