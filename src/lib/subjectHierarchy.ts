import type { ParsedQuestion } from './paperUtils';

export type SubjectNodeLevel = 'subject' | 'sub_subject' | 'topic';

export interface SubjectEntity {
  id: string;
  name: string;
  parent_id?: string | null;
  curriculum?: string | null;
  description?: string | null;
  node_level?: SubjectNodeLevel | string | null;
  sort_order?: number | null;
  created_at?: string | null;
}

export interface SubjectTreeNode extends SubjectEntity {
  resolvedLevel: SubjectNodeLevel;
  breadcrumb: string;
  children: SubjectTreeNode[];
}

export type DynamicQuestionType =
  | 'short'
  | 'long'
  | 'multiple_choice'
  | 'multiple_select'
  | 'true_false'
  | 'numeric'
  | 'calculation_sci'
  | 'fill_blank'
  | 'structured'
  | 'data_analysis'
  | 'compare_contrast'
  | 'extended'
  | 'proof';

export interface DynamicQuestionSlot {
  slotId: string;
  label: string;
  promptHint: string;
  question_type: DynamicQuestionType;
  marks: number;
}

export interface DynamicSectionDraft {
  sectionId: string;
  sectionNumber: number;
  title: string;
  instructions: string;
  questionCount: number;
  questions: DynamicQuestionSlot[];
}

export interface HierarchySelection {
  subjectId?: string | null;
  subSubjectId?: string | null;
  topicId?: string | null;
}

export interface DynamicCriterionTarget {
  slotId: string;
  criterionId?: string;
  name: string;
  maxMarks: number;
  focus: string;
}

export const MAX_DYNAMIC_SECTIONS = 100;
export const MAX_QUESTIONS_PER_SECTION = 200;
export const MAX_TOTAL_DYNAMIC_QUESTIONS = 400;
export const MAX_CRITERION_TARGETS = 40;

export function normalizeSubjectNodeLevel(
  subject: Pick<SubjectEntity, 'id' | 'parent_id' | 'node_level'>,
  byId: Map<string, SubjectEntity>,
): SubjectNodeLevel {
  const explicit = String(subject.node_level || '').toLowerCase();
  if (explicit === 'subject' || explicit === 'sub_subject' || explicit === 'topic') {
    if (!subject.parent_id && explicit !== 'subject') return 'subject';
    return explicit;
  }
  const parentId = subject.parent_id ? String(subject.parent_id) : '';
  if (!parentId) return 'subject';
  const parent = byId.get(parentId);
  if (!parent || !parent.parent_id) return 'sub_subject';
  return 'topic';
}

function compareSubjects(a: SubjectEntity, b: SubjectEntity): number {
  const ao = Number(a.sort_order ?? 0);
  const bo = Number(b.sort_order ?? 0);
  if (ao !== bo) return ao - bo;
  return String(a.name || '').localeCompare(String(b.name || ''));
}

export function buildSubjectTree(subjects: SubjectEntity[]): SubjectTreeNode[] {
  const byId = new Map<string, SubjectEntity>();
  for (const s of subjects || []) {
    if (s?.id) byId.set(String(s.id), s);
  }

  const nodeMap = new Map<string, SubjectTreeNode>();
  for (const s of subjects || []) {
    if (!s?.id) continue;
    const resolvedLevel = normalizeSubjectNodeLevel(s, byId);
    nodeMap.set(String(s.id), {
      ...s,
      parent_id: s.parent_id ? String(s.parent_id) : null,
      resolvedLevel,
      breadcrumb: String(s.name || ''),
      children: [],
    });
  }

  const roots: SubjectTreeNode[] = [];
  for (const node of nodeMap.values()) {
    const pid = node.parent_id ? String(node.parent_id) : '';
    const parent = pid && pid !== node.id ? nodeMap.get(pid) : undefined;
    if (parent) {
      parent.children.push(node);
    } else {
      node.resolvedLevel = 'subject';
      roots.push(node);
    }
  }

  const assignMeta = (nodes: SubjectTreeNode[], prefix: string[], depth: number) => {
    nodes.sort(compareSubjects);
    for (const n of nodes) {
      n.resolvedLevel = depth === 0 ? 'subject' : depth === 1 ? 'sub_subject' : 'topic';
      const trail = [...prefix, String(n.name || '')].filter(Boolean);
      n.breadcrumb = trail.join(' › ');
      assignMeta(n.children, trail, depth + 1);
    }
  };
  assignMeta(roots, [], 0);
  return roots;
}

export function collectSubjectDescendantIds(subjects: SubjectEntity[], targetId: string): string[] {
  const cleanTarget = String(targetId || '').trim();
  if (!cleanTarget) return [];
  const childrenByParent = new Map<string, string[]>();
  for (const s of subjects || []) {
    const pid = s?.parent_id ? String(s.parent_id) : '';
    if (!pid || !s?.id) continue;
    const arr = childrenByParent.get(pid) || [];
    arr.push(String(s.id));
    childrenByParent.set(pid, arr);
  }
  const visited = new Set<string>();
  const queue = [cleanTarget];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    const kids = childrenByParent.get(cur) || [];
    for (const k of kids) {
      if (!visited.has(k)) queue.push(k);
    }
  }
  return Array.from(visited);
}

export function getTopLevelSubjects(subjects: SubjectEntity[]): SubjectEntity[] {
  const byId = new Map((subjects || []).map((s) => [String(s.id), s]));
  return (subjects || [])
    .filter((s) => !s.parent_id || !byId.has(String(s.parent_id)))
    .sort(compareSubjects);
}

export function getSubSubjects(subjects: SubjectEntity[], subjectId: string): SubjectEntity[] {
  const cleanId = String(subjectId || '').trim();
  if (!cleanId) return [];
  return (subjects || [])
    .filter((s) => String(s.parent_id || '') === cleanId)
    .sort(compareSubjects);
}

export function getTopicsForParent(
  subjects: SubjectEntity[],
  subjectId?: string | null,
  subSubjectId?: string | null,
): SubjectEntity[] {
  const byId = new Map((subjects || []).map((s) => [String(s.id), s]));
  const cleanSub = String(subSubjectId || '').trim();
  if (cleanSub) {
    return (subjects || [])
      .filter((s) => String(s.parent_id || '') === cleanSub)
      .sort(compareSubjects);
  }
  const cleanRoot = String(subjectId || '').trim();
  if (!cleanRoot) return [];
  const directSubIds = new Set(getSubSubjects(subjects, cleanRoot).map((s) => String(s.id)));
  return (subjects || [])
    .filter((s) => {
      const pid = String(s.parent_id || '');
      if (directSubIds.has(pid)) return true;
      return pid === cleanRoot && normalizeSubjectNodeLevel(s, byId) === 'topic';
    })
    .sort(compareSubjects);
}

export function getSubjectAncestry(
  subjects: SubjectEntity[],
  targetId: string,
): { subjectId: string; subSubjectId: string; topicId: string; breadcrumb: string } {
  const byId = new Map<string, SubjectEntity>((subjects || []).map((s) => [String(s.id), s]));
  const chain: SubjectEntity[] = [];
  let cur = byId.get(String(targetId || ''));
  const seen = new Set<string>();
  while (cur && !seen.has(String(cur.id))) {
    seen.add(String(cur.id));
    chain.unshift(cur);
    cur = cur.parent_id ? byId.get(String(cur.parent_id)) : undefined;
  }
  return {
    subjectId: chain[0]?.id ? String(chain[0].id) : '',
    subSubjectId: chain[1]?.id ? String(chain[1].id) : '',
    topicId: chain[2]?.id ? String(chain[2].id) : '',
    breadcrumb: chain.map((c) => c.name).filter(Boolean).join(' › '),
  };
}

export function formatSubjectBreadcrumb(
  subjects: SubjectEntity[],
  selection: HierarchySelection,
): string {
  const byId = new Map<string, SubjectEntity>((subjects || []).map((s) => [String(s.id), s]));
  const names: string[] = [];
  if (selection.subjectId && byId.get(String(selection.subjectId))) {
    names.push(String(byId.get(String(selection.subjectId))!.name));
  }
  if (selection.subSubjectId && byId.get(String(selection.subSubjectId))) {
    const subName = String(byId.get(String(selection.subSubjectId))!.name);
    if (!names.includes(subName)) names.push(subName);
  }
  if (selection.topicId && byId.get(String(selection.topicId))) {
    const topicName = String(byId.get(String(selection.topicId))!.name);
    if (!names.includes(topicName)) names.push(topicName);
  }
  return names.join(' › ');
}

export function filterResourcesByHierarchy<
  T extends {
    id?: string;
    folder_id?: string | null;
    subject_id?: string | null;
    sub_subject_id?: string | null;
    topic_id?: string | null;
  },
>(
  resources: T[],
  folders: Array<{
    id: string;
    subject_id?: string | null;
    sub_subject_id?: string | null;
    topic_id?: string | null;
  }>,
  subjects: SubjectEntity[],
  selection: HierarchySelection,
): T[] {
  const subjectId = String(selection.subjectId || '').trim();
  const subSubjectId = String(selection.subSubjectId || '').trim();
  const topicId = String(selection.topicId || '').trim();
  if (!subjectId && !subSubjectId && !topicId) return resources;

  const folderMap = new Map((folders || []).map((f) => [String(f.id), f]));
  const rootTargetId = topicId || subSubjectId || subjectId;
  const allowedIds = new Set(collectSubjectDescendantIds(subjects, rootTargetId));

  return (resources || []).filter((item) => {
    const folder = item.folder_id ? folderMap.get(String(item.folder_id)) : undefined;
    const itemTopic = String(item.topic_id || folder?.topic_id || '');
    const itemSub = String(item.sub_subject_id || folder?.sub_subject_id || '');
    const itemSubj = String(item.subject_id || folder?.subject_id || '');

    if (topicId) {
      return itemTopic === topicId;
    }
    if (subSubjectId) {
      return itemSub === subSubjectId || (itemTopic !== '' && allowedIds.has(itemTopic));
    }
    if (subjectId) {
      return (
        itemSubj === subjectId ||
        (itemSub !== '' && allowedIds.has(itemSub)) ||
        (itemTopic !== '' && allowedIds.has(itemTopic))
      );
    }
    return true;
  });
}

function makeSlot(
  sectionNumber: number,
  questionIndex: number,
  overrides: Partial<DynamicQuestionSlot> = {},
): DynamicQuestionSlot {
  return {
    slotId: overrides.slotId || `slot-${sectionNumber}-${questionIndex + 1}-${Math.random().toString(36).slice(2, 7)}`,
    label: `${sectionNumber}.${questionIndex + 1}`,
    promptHint: overrides.promptHint ?? '',
    question_type: overrides.question_type || 'short',
    marks: Number.isFinite(Number(overrides.marks)) && Number(overrides.marks) > 0 ? Number(overrides.marks) : 2,
  };
}

export function relabelDynamicSections(sections: DynamicSectionDraft[]): DynamicSectionDraft[] {
  return sections.map((sec, sIdx) => {
    const sectionNumber = sIdx + 1;
    const nextQuestions = sec.questions.map((q, qIdx) => ({
      ...q,
      label: `${sectionNumber}.${qIdx + 1}`,
    }));
    return {
      ...sec,
      sectionNumber,
      questionCount: nextQuestions.length,
      questions: nextQuestions,
    };
  });
}

export function createInitialDynamicSections(
  sectionCount = 2,
  questionsPerSection = 3,
): DynamicSectionDraft[] {
  const safeSections = Math.max(1, Math.min(MAX_DYNAMIC_SECTIONS, Math.round(Number(sectionCount) || 1)));
  const safePerSec = Math.max(1, Math.min(MAX_QUESTIONS_PER_SECTION, Math.round(Number(questionsPerSection) || 1)));
  const out: DynamicSectionDraft[] = [];
  for (let s = 0; s < safeSections; s += 1) {
    const sectionNumber = s + 1;
    const partLetter = sectionNumber <= 26 ? String.fromCharCode(64 + sectionNumber) : `${sectionNumber}`;
    const qs: DynamicQuestionSlot[] = [];
    for (let q = 0; q < safePerSec; q += 1) {
      qs.push(
        makeSlot(sectionNumber, q, {
          question_type: s === 0 ? 'short' : 'long',
          marks: s === 0 ? 2 : 4,
        }),
      );
    }
    out.push({
      sectionId: `sec-${sectionNumber}`,
      sectionNumber,
      title: `Section ${partLetter}`,
      instructions:
        s === 0
          ? 'Answer all short-response items concisely with exact terminology.'
          : 'Show complete structured reasoning and cite evidence or calculations.',
      questionCount: qs.length,
      questions: qs,
    });
  }
  return relabelDynamicSections(out);
}

export function resizeSectionDrafts(
  prevSections: DynamicSectionDraft[],
  targetSectionCount: number,
  defaultQuestionsPerSection = 2,
): DynamicSectionDraft[] {
  const clampedCount = Math.max(1, Math.min(MAX_DYNAMIC_SECTIONS, Math.round(Number(targetSectionCount) || 1)));
  const clampedPerSec = Math.max(
    1,
    Math.min(MAX_QUESTIONS_PER_SECTION, Math.round(Number(defaultQuestionsPerSection) || 1)),
  );
  const base = prevSections.length ? [...prevSections] : createInitialDynamicSections(1, clampedPerSec);
  if (clampedCount <= base.length) {
    return relabelDynamicSections(base.slice(0, clampedCount));
  }
  const next = [...base];
  for (let i = base.length; i < clampedCount; i += 1) {
    const secNum = i + 1;
    const partLetter = secNum <= 26 ? String.fromCharCode(64 + secNum) : `${secNum}`;
    const qs: DynamicQuestionSlot[] = [];
    for (let q = 0; q < clampedPerSec; q += 1) {
      qs.push(
        makeSlot(secNum, q, {
          question_type: i === 0 ? 'short' : 'long',
          marks: i === 0 ? 2 : 4,
        }),
      );
    }
    next.push({
      sectionId: `sec-${secNum}-${Date.now()}`,
      sectionNumber: secNum,
      title: `Section ${partLetter}`,
      instructions: `Complete all questions in Section ${partLetter}.`,
      questionCount: qs.length,
      questions: qs,
    });
  }
  return relabelDynamicSections(next);
}

export function resizeSectionQuestions(
  sections: DynamicSectionDraft[],
  sectionIndex: number,
  targetQuestionCount: number,
): DynamicSectionDraft[] {
  const clampedCount = Math.max(
    1,
    Math.min(MAX_QUESTIONS_PER_SECTION, Math.round(Number(targetQuestionCount) || 1)),
  );
  const next = sections.map((sec, idx) => {
    if (idx !== sectionIndex) return sec;
    if (clampedCount <= sec.questions.length) {
      const sliced = sec.questions.slice(0, clampedCount);
      return { ...sec, questionCount: sliced.length, questions: sliced };
    }
    const expanded = [...sec.questions];
    for (let q = sec.questions.length; q < clampedCount; q += 1) {
      const lastSlot = expanded[expanded.length - 1];
      expanded.push(
        makeSlot(idx + 1, q, {
          question_type: lastSlot?.question_type || 'short',
          marks: lastSlot?.marks || 2,
        }),
      );
    }
    return { ...sec, questionCount: expanded.length, questions: expanded };
  });
  return relabelDynamicSections(next);
}

export function syncQuestionTotalAcrossSections(
  prevSections: DynamicSectionDraft[],
  targetTotalQuestions: number,
): DynamicSectionDraft[] {
  const safeSections = prevSections.length ? prevSections : createInitialDynamicSections(1, 4);
  const minAllowed = safeSections.length;
  const clampedTotal = Math.max(
    minAllowed,
    Math.min(MAX_TOTAL_DYNAMIC_QUESTIONS, Math.round(Number(targetTotalQuestions) || minAllowed)),
  );
  const baseCount = Math.floor(clampedTotal / safeSections.length);
  const remainder = clampedTotal % safeSections.length;

  let next = [...safeSections];
  for (let i = 0; i < next.length; i += 1) {
    const desiredForSec = Math.max(1, baseCount + (i < remainder ? 1 : 0));
    next = resizeSectionQuestions(next, i, desiredForSec);
  }
  return relabelDynamicSections(next);
}

export function updateDynamicQuestionSlot(
  sections: DynamicSectionDraft[],
  sectionIndex: number,
  questionIndex: number,
  patch: Partial<DynamicQuestionSlot>,
): DynamicSectionDraft[] {
  return sections.map((sec, sIdx) => {
    if (sIdx !== sectionIndex) return sec;
    return {
      ...sec,
      questions: sec.questions.map((q, qIdx) => {
        if (qIdx !== questionIndex) return q;
        const nextMarks =
          patch.marks !== undefined
            ? Math.max(0.5, Math.min(500, Math.round(Number(patch.marks) * 2) / 2 || 1))
            : q.marks;
        return {
          ...q,
          ...patch,
          marks: nextMarks,
        };
      }),
    };
  });
}

export function computeDynamicStructureTotals(sections: DynamicSectionDraft[]) {
  const sectionTotals = sections.map((sec, idx) => {
    const marks = sec.questions.reduce((sum, q) => sum + (Number(q.marks) || 0), 0);
    return {
      sectionNumber: idx + 1,
      title: sec.title,
      questionCount: sec.questions.length,
      marks: Math.round(marks * 10) / 10,
    };
  });
  const totalQuestions = sectionTotals.reduce((sum, s) => sum + s.questionCount, 0);
  const totalMarks = Math.round(sectionTotals.reduce((sum, s) => sum + s.marks, 0) * 10) / 10;
  return {
    sectionCount: sections.length,
    totalQuestions,
    totalMarks,
    sectionTotals,
  };
}

export function materializeDynamicStructureQuestions(sections: DynamicSectionDraft[]): ParsedQuestion[] {
  const normalized = relabelDynamicSections(sections);
  const items: ParsedQuestion[] = [];
  for (const sec of normalized) {
    const sectionClientId = `dyn-${sec.sectionId}`;
    items.push({
      client_id: sectionClientId,
      label: `Section ${sec.sectionNumber}`,
      prompt: sec.title.trim() || `Section ${sec.sectionNumber}`,
      source: sec.instructions.trim() || `Complete all ${sec.questions.length} question(s) in this section.`,
      question_type: 'section',
      marks: 0,
      options: [],
      criteria: [],
    });
    for (const slot of sec.questions) {
      const needsDefaultOptions =
        slot.question_type === 'multiple_choice' || slot.question_type === 'multiple_select';
      items.push({
        client_id: `dyn-${slot.slotId}`,
        label: slot.label,
        prompt:
          slot.promptHint.trim() ||
          `Question ${slot.label} (${slot.marks} mark${slot.marks === 1 ? '' : 's'}) — enter question prompt here.`,
        source: '',
        question_type: slot.question_type,
        marks: Math.max(0.5, Number(slot.marks) || 1),
        options: needsDefaultOptions ? ['Option A', 'Option B', 'Option C', 'Option D'] : [],
        criteria: [],
        answer_key: '',
        explanation: '',
      });
    }
  }
  return items;
}

function makeCriterionSlot(index: number, overrides: Partial<DynamicCriterionTarget> = {}): DynamicCriterionTarget {
  const letter = index < 26 ? String.fromCharCode(65 + index) : String(index + 1);
  return {
    slotId: overrides.slotId || `crit-${index + 1}-${Math.random().toString(36).slice(2, 7)}`,
    criterionId: overrides.criterionId,
    name: overrides.name ?? `Criterion ${letter}`,
    maxMarks:
      overrides.maxMarks !== undefined && Number.isFinite(Number(overrides.maxMarks))
        ? Math.max(0, Math.round(Number(overrides.maxMarks) * 2) / 2)
        : 8,
    focus: overrides.focus ?? '',
  };
}

export function createDefaultCriterionTargets(count = 4, board = 'IB'): DynamicCriterionTarget[] {
  const safeCount = Math.max(0, Math.min(MAX_CRITERION_TARGETS, Math.round(Number(count) || 0)));
  if (safeCount === 0) return [];
  const cambridgeDefaults = [
    ['AO1 / Method & Knowledge', 'Definitions, equations, and explicit method steps'],
    ['AO2 / Application & Handling', 'Unfamiliar data manipulation and multi-step deduction'],
    ['AO3 / Experimental & Evaluation', 'Planning, uncertainties, error limits, and critique'],
  ];
  const cbseDefaults = [
    ['NCERT Core & Formula', 'Exact NCERT concepts, laws, and SI unit statements'],
    ['Competency & Case Analysis', 'Assertion-reasoning and unseen case-study deduction'],
    ['Numerical & Derivation Rigor', 'Step-by-step substitution and edge-case proof'],
  ];
  const ibDefaults = [
    ['Criterion A · Knowing & Understanding', 'Subject concepts, command-term precision, unseen transfer'],
    ['Criterion B · Investigating / Inquiring', 'Patterns, experimental variables, hypotheses, data modeling'],
    ['Criterion C · Communicating', 'Formal notation, representations, logical step structure'],
    ['Criterion D · Reflecting & Evaluating', 'Validity, real-world impact, limitations & error analysis'],
  ];
  const pool =
    board === 'Cambridge' ? cambridgeDefaults : board === 'CBSE' ? cbseDefaults : ibDefaults;
  return Array.from({ length: safeCount }, (_, idx) => {
    const preset = pool[idx];
    return makeCriterionSlot(idx, {
      name: preset ? preset[0] : `Criterion ${idx < 26 ? String.fromCharCode(65 + idx) : idx + 1}`,
      focus: preset ? preset[1] : '',
      maxMarks: board === 'IB' ? 8 : 10,
    });
  });
}

export function resizeCriterionTargets(
  prev: DynamicCriterionTarget[],
  targetCount: number,
  board = 'IB',
): DynamicCriterionTarget[] {
  const clamped = Math.max(0, Math.min(MAX_CRITERION_TARGETS, Math.round(Number(targetCount) || 0)));
  if (clamped === 0) return [];
  if (clamped <= prev.length) return prev.slice(0, clamped);
  const next = [...prev];
  for (let i = prev.length; i < clamped; i += 1) {
    const fallback = createDefaultCriterionTargets(i + 1, board)[i];
    next.push(fallback || makeCriterionSlot(i, { maxMarks: 8 }));
  }
  return next;
}

export function updateCriterionTarget(
  prev: DynamicCriterionTarget[],
  index: number,
  patch: Partial<DynamicCriterionTarget>,
): DynamicCriterionTarget[] {
  return prev.map((item, idx) => {
    if (idx !== index) return item;
    const nextMarks =
      patch.maxMarks !== undefined
        ? Math.max(0, Math.min(1000, Math.round(Number(patch.maxMarks) * 2) / 2 || 0))
        : item.maxMarks;
    return { ...item, ...patch, maxMarks: nextMarks };
  });
}

export function computeCriteriaTargetTotal(targets: DynamicCriterionTarget[]): number {
  return Math.round((targets || []).reduce((sum, t) => sum + Math.max(0, Number(t.maxMarks || 0)), 0) * 10) / 10;
}
