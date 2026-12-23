import { computeExtendedDeadline, gradeObjectiveResponse, isGradableQuestion } from './paperUtils';
import { computeInitialDeadline } from './examTimingEngine';
import { applyPaperRandomization, type RandomizationMode } from './paperRandomizationEngine';

const STORAGE_KEY = 'papertrail.demo.v1';
const uuid = () => crypto.randomUUID();
const fixed = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const stamp = () => new Date().toISOString();

function seed() {
  const teacherId = fixed(1);
  const studentId = fixed(2);
  const subjectId = fixed(10);
  const subGeoId = fixed(101);
  const topicWaterId = fixed(102);
  const topicUrbanId = fixed(103);
  const sciSubjectId = fixed(110);
  const subBioId = fixed(111);
  const topicPhotoId = fixed(112);
  const criterionA = fixed(11);
  const criterionB = fixed(12);
  const assessmentId = fixed(20);
  const sec1 = fixed(201);
  const sec2 = fixed(202);
  const q1 = fixed(21);
  const q2 = fixed(22);
  const q3 = fixed(23);
  const resFolderId = fixed(301);
  return {
    users: [
      { id: teacherId, email: 'teacher@papertrail.demo', password: 'teacher123', display_name: 'Demo Teacher', username: 'demo_teacher' },
      { id: studentId, email: 'student@papertrail.demo', password: 'student123', display_name: 'Demo Student', username: 'demo_student' },
    ],
    sessionUserId: null as string | null,
    tables: {
      profiles: [
        { id: teacherId, display_name: 'Demo Teacher', username: 'demo_teacher', role: 'teacher', created_at: stamp() },
        { id: studentId, display_name: 'Demo Student', username: 'demo_student', role: 'student', created_at: stamp() },
      ],
      subjects: [
        {
          id: subjectId,
          owner_id: teacherId,
          name: 'Individuals & Societies',
          parent_id: null,
          node_level: 'subject',
          sort_order: 1,
          curriculum: 'IB MYP',
          description: 'Humanities, geography, economics, and global governance.',
          created_at: stamp(),
        },
        {
          id: subGeoId,
          owner_id: teacherId,
          name: 'Human Geography',
          parent_id: subjectId,
          node_level: 'sub_subject',
          sort_order: 1,
          curriculum: 'IB MYP',
          description: 'Population, freshwater security, and urban systems.',
          created_at: stamp(),
        },
        {
          id: topicWaterId,
          owner_id: teacherId,
          name: 'Freshwater Governance',
          parent_id: subGeoId,
          node_level: 'topic',
          sort_order: 1,
          curriculum: 'IB MYP',
          description: 'Transboundary river basins, aquifer depletion, and scarcity policy.',
          created_at: stamp(),
        },
        {
          id: topicUrbanId,
          owner_id: teacherId,
          name: 'Urban Resilience',
          parent_id: subGeoId,
          node_level: 'topic',
          sort_order: 2,
          curriculum: 'IB MYP',
          description: 'Transit planning, climate adaptation, and informal settlements.',
          created_at: stamp(),
        },
        {
          id: sciSubjectId,
          owner_id: teacherId,
          name: 'Sciences',
          parent_id: null,
          node_level: 'subject',
          sort_order: 2,
          curriculum: 'IB MYP / DP',
          description: 'Experimental and theoretical natural sciences.',
          created_at: stamp(),
        },
        {
          id: subBioId,
          owner_id: teacherId,
          name: 'Biology',
          parent_id: sciSubjectId,
          node_level: 'sub_subject',
          sort_order: 1,
          curriculum: 'IB DP HL',
          description: 'Cellular energetics, genetics, and physiology.',
          created_at: stamp(),
        },
        {
          id: topicPhotoId,
          owner_id: teacherId,
          name: 'Photosynthesis & Cellular Respiration',
          parent_id: subBioId,
          node_level: 'topic',
          sort_order: 1,
          curriculum: 'IB DP HL',
          description: 'Calvin cycle, oxidative phosphorylation, and limiting factors.',
          created_at: stamp(),
        },
      ],
      criteria: [
        { id: criterionA, subject_id: subjectId, name: 'Criterion A', max_level: 8, descriptor: 'Knowing and understanding', created_at: stamp() },
        { id: criterionB, subject_id: subjectId, name: 'Criterion B', max_level: 8, descriptor: 'Investigating', created_at: stamp() },
      ],
      assessments: [
        {
          id: assessmentId,
          owner_id: teacherId,
          subject_id: subjectId,
          sub_subject_id: subGeoId,
          topic_id: topicWaterId,
          title: 'MYP 4 I&S · Practice paper',
          topic: 'Resources and development',
          grade: 'MYP 4',
          instructions: 'Answer every question across both sections. You may flag a question and return to it before submitting.',
          duration_minutes: 25,
          status: 'open',
          multiple_attempts: true,
          attempt_limit: 0,
          resume_allowed: true,
          auto_submit: true,
          results_published: false,
          reveal_responses: false,
          reveal_marks: true,
          reveal_feedback: true,
          practice_only: false,
          delivery_mode: 'browser',
          lockdown_url: null,
          created_at: stamp(),
        },
      ],
      assessment_codes: [{ assessment_id: assessmentId, code: 'TEA2026', created_at: stamp() }],
      questions: [
        {
          id: sec1,
          assessment_id: assessmentId,
          position: 0,
          label: 'Section 1',
          prompt: 'Part A · Conceptual Foundations',
          source: 'TBA · Suggested time: 10 minutes. Answer both structured questions clearly using geographical terminology.',
          question_type: 'section',
          options: [],
          marks: 0,
        },
        {
          id: q1,
          assessment_id: assessmentId,
          position: 1,
          label: '1.1',
          prompt: 'Explain one way that reliable access to freshwater influences settlement density and economic activity.',
          source: '',
          question_type: 'long',
          options: [],
          marks: 4,
        },
        {
          id: q2,
          assessment_id: assessmentId,
          position: 2,
          label: '1.2',
          prompt: 'Select the strongest indicator of physical water scarcity in an arid agricultural basin.',
          source: '',
          question_type: 'multiple_choice',
          options: [
            'Annual renewable supply below 1,000 m³ per capita',
            'High seasonal tourism arrivals',
            'Presence of a coastal shipping terminal',
            'Abundant hydroelectric reservoir capacity',
          ],
          marks: 2,
        },
        {
          id: sec2,
          assessment_id: assessmentId,
          position: 3,
          label: 'Section 2',
          prompt: 'Part B · Source Analysis',
          source: 'TBA · Suggested time: 15 minutes. Read the regional hydrological briefing before responding.',
          question_type: 'section',
          options: [],
          marks: 0,
        },
        {
          id: q3,
          assessment_id: assessmentId,
          position: 4,
          label: '2.1',
          prompt: 'Using the source, analyse one trade-off policymakers face between upstream agriculture and downstream groundwater recharge.',
          source:
            'In the Arid Valley basin, 78% of annual rainfall arrives within ten weeks. Upstream farmers extract seasonal river water for flood irrigation, whereas downstream municipalities rely on deep aquifers whose water table drops 1.4 m per year.',
          split_stimulus: true,
          question_type: 'long',
          options: [],
          marks: 6,
        },
      ],
      question_criteria: [
        { question_id: q1, criterion_id: criterionA, max_marks: 4 },
        { question_id: q3, criterion_id: criterionB, max_marks: 6 },
      ],
      attempts: [] as any[],
      responses: [] as any[],
      question_grades: [] as any[],
      practice_answer_keys: [] as any[],
      study_cards: [] as any[],
      resource_folders: [
        {
          id: resFolderId,
          owner_id: teacherId,
          parent_id: null,
          name: 'Freshwater Case Studies',
          folder_type: 'topic',
          subject_id: subjectId,
          sub_subject_id: subGeoId,
          topic_id: topicWaterId,
          term: 'Term 1',
          academic_year: '2026',
          category: 'Case Studies',
          tags: ['water', 'basins'],
          created_at: stamp(),
        },
      ],
      academic_resources: [
        {
          id: fixed(401),
          owner_id: teacherId,
          folder_id: resFolderId,
          subject_id: subjectId,
          sub_subject_id: subGeoId,
          topic_id: topicWaterId,
          title: 'Transboundary River Basin Briefing',
          filename: 'river_basin_governance.txt',
          relative_path: 'Individuals & Societies/Human Geography/river_basin_governance.txt',
          mime_type: 'text/plain',
          file_size: 840,
          version: 1,
          term: 'Term 1',
          academic_year: '2026',
          category: 'Case Study',
          tags: ['freshwater', 'aquifers', 'governance'],
          extracted_text:
            'Transboundary water allocation requires balancing upstream hydroelectric dams and irrigation canals against downstream delta salinity and aquifer recharge. Effective treaties establish shared metering, drought triggers, and environmental minimum flows.',
          created_at: stamp(),
          updated_at: stamp(),
        },
        {
          id: fixed(402),
          owner_id: teacherId,
          folder_id: null,
          subject_id: sciSubjectId,
          sub_subject_id: subBioId,
          topic_id: topicPhotoId,
          title: 'ATP Synthase & Photosystem II Summary Notes',
          filename: 'photosynthesis_notes.txt',
          relative_path: 'Sciences/Biology/photosynthesis_notes.txt',
          mime_type: 'text/plain',
          file_size: 720,
          version: 1,
          term: 'Term 1',
          academic_year: '2026',
          category: 'Lab Notes',
          tags: ['photosynthesis', 'calvin-cycle'],
          extracted_text:
            'Light-dependent reactions split water at Photosystem II inside thylakoid membranes, building a proton gradient that drives ATP synthase. The Calvin cycle fixes CO2 using RuBisCO to produce triose phosphate.',
          created_at: stamp(),
          updated_at: stamp(),
        },
      ],
      study_artifacts: [] as any[],
      peer_reviews: [] as any[],
    } as Record<string, any[]>,
  };
}

function readStore() {
  const initial = seed();
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (!saved || typeof saved !== 'object') return initial;
    const restored = { ...initial, ...saved, tables: { ...initial.tables, ...(saved.tables || {}) } };
    const samplePaper = restored.tables.assessments.find((item: any) => item.id === fixed(20));
    if (samplePaper && samplePaper.owner_id === fixed(1) && samplePaper.title === 'MYP 4 I&S · Practice paper') {
      samplePaper.multiple_attempts = true;
      samplePaper.attempt_limit = 0;
    }
    return restored;
  } catch {
    return initial;
  }
}

let store = readStore();
const listeners = new Set<(event: string, session: any) => void>();

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {}
}

function userById(id = store.sessionUserId) {
  return store.users.find((user: any) => user.id === id) || null;
}

function profileById(id = store.sessionUserId) {
  return store.tables.profiles.find((profile: any) => profile.id === id) || null;
}

function currentSession() {
  const user = userById();
  return user
    ? {
        access_token: 'local-demo',
        token_type: 'bearer',
        user: { id: user.id, email: user.email, user_metadata: { display_name: user.display_name } },
      }
    : null;
}

function emit(event: string) {
  const session = currentSession();
  for (const listener of listeners) listener(event, session);
}

function resultError(message: string, code = 'P0001') {
  return { data: null, error: { message, code } };
}

function isTeacher() {
  return profileById()?.role === 'teacher';
}

function ownsAssessment(assessmentId: string) {
  return store.tables.assessments.some((item: any) => item.id === assessmentId && item.owner_id === store.sessionUserId);
}

function attemptForAssessment(assessmentId: string) {
  return store.tables.attempts.find((item: any) => item.assessment_id === assessmentId && item.student_id === store.sessionUserId);
}

function canRead(table: string, row: any): boolean {
  const userId = store.sessionUserId;
  if (!userId) return false;
  const teacher = isTeacher();
  if (table === 'profiles') {
    return (
      row.id === userId ||
      (teacher && store.tables.attempts.some((attempt: any) => attempt.student_id === row.id && ownsAssessment(attempt.assessment_id)))
    );
  }
  if (table === 'subjects') return teacher && row.owner_id === userId;
  if (table === 'criteria') {
    const subject = store.tables.subjects.find((item: any) => item.id === row.subject_id);
    return teacher && subject?.owner_id === userId;
  }
  if (table === 'assessments') return (row.owner_id === userId && (teacher || row.practice_only)) || Boolean(attemptForAssessment(row.id));
  if (table === 'assessment_codes') {
    return ownsAssessment(row.assessment_id) && (teacher || store.tables.assessments.some((item: any) => item.id === row.assessment_id && item.practice_only));
  }
  if (table === 'questions') {
    if (ownsAssessment(row.assessment_id) && (teacher || store.tables.assessments.some((item: any) => item.id === row.assessment_id && item.practice_only))) {
      return true;
    }
    const attempt = attemptForAssessment(row.assessment_id);
    const assessment = store.tables.assessments.find((item: any) => item.id === row.assessment_id);
    return Boolean(
      attempt &&
        (attempt.status === 'in_progress' ||
          attempt.result_visibility_override === 'published' ||
          (attempt.result_visibility_override !== 'hidden' && assessment?.results_published)),
    );
  }
  if (table === 'question_criteria') {
    const question = store.tables.questions.find((item: any) => item.id === row.question_id);
    return Boolean(question && canRead('questions', question));
  }
  if (table === 'attempts') return row.student_id === userId || (teacher && ownsAssessment(row.assessment_id));
  if (table === 'responses') {
    const attempt = store.tables.attempts.find((item: any) => item.id === row.attempt_id);
    const assessment = attempt
      ? store.tables.assessments.find((item: any) => item.id === attempt.assessment_id)
      : null;
    const isUntimed = assessment?.duration_minutes === 0;
    const withinWindow = isUntimed || new Date(attempt?.ends_at || 0).getTime() + 30_000 > Date.now();
    return Boolean(
      (teacher && attempt && ownsAssessment(attempt.assessment_id)) ||
        (!teacher &&
          row.student_id === userId &&
          attempt?.status === 'in_progress' &&
          (Boolean(attempt.is_paused) || withinWindow) &&
          (!attempt.question_ids || attempt.question_ids.includes(row.question_id))),
    );
  }
  if (table === 'question_grades') {
    const attempt = store.tables.attempts.find((item: any) => item.id === row.attempt_id);
    return teacher && Boolean(attempt && ownsAssessment(attempt.assessment_id));
  }
  if (table === 'practice_answer_keys') {
    const assessment = store.tables.assessments.find((item: any) => item.id === row.assessment_id);
    return (
      (row.owner_id === userId && ownsAssessment(row.assessment_id)) ||
      Boolean(
        assessment?.practice_only &&
          store.tables.attempts.some(
            (attempt: any) => attempt.assessment_id === row.assessment_id && attempt.student_id === userId && attempt.status === 'submitted',
          ),
      )
    );
  }
  if (table === 'study_cards') return row.owner_id === userId;
  if (table === 'resource_folders' || table === 'academic_resources' || table === 'study_artifacts') {
    return row.owner_id === userId;
  }
  if (table === 'peer_reviews') {
    return row.reviewer_uid === userId || ownsAssessment(row.assessment_id);
  }
  return false;
}

function canWrite(table: string, row: any, action: string): boolean {
  const userId = store.sessionUserId;
  if (!userId) return false;
  const teacher = isTeacher();
  if (table === 'profiles') return row.id === userId && action === 'update';
  if (table === 'subjects') return teacher && row.owner_id === userId;
  if (table === 'criteria') {
    const subject = store.tables.subjects.find((item: any) => item.id === row.subject_id);
    return teacher && subject?.owner_id === userId;
  }
  if (table === 'assessments') {
    return (
      row.owner_id === userId &&
      (teacher
        ? !row.practice_only
        : Boolean(
            row.practice_only &&
              !row.subject_id &&
              row.multiple_attempts &&
              Number(row.attempt_limit) === 0 &&
              row.resume_allowed &&
              !row.results_published &&
              !row.reveal_responses &&
              !row.reveal_marks &&
              !row.reveal_feedback &&
              (row.delivery_mode || 'browser') === 'browser' &&
              !row.lockdown_url,
          ))
    );
  }
  if (table === 'assessment_codes') {
    return ownsAssessment(row.assessment_id) && (teacher || store.tables.assessments.some((item: any) => item.id === row.assessment_id && item.practice_only));
  }
  if (table === 'questions') {
    return ownsAssessment(row.assessment_id) && (teacher || store.tables.assessments.some((item: any) => item.id === row.assessment_id && item.practice_only));
  }
  if (table === 'question_criteria') {
    const question = store.tables.questions.find((item: any) => item.id === row.question_id);
    return teacher && Boolean(question && ownsAssessment(question.assessment_id));
  }
  if (table === 'responses') {
    const attempt = store.tables.attempts.find((item: any) => item.id === row.attempt_id);
    const question = store.tables.questions.find((item: any) => item.id === row.question_id);
    const paper = attempt && store.tables.assessments.find((a: any) => a.id === attempt.assessment_id);
    const untimed = paper?.duration_minutes === 0;
    return (
      row.student_id === userId &&
      attempt?.student_id === userId &&
      attempt.status === 'in_progress' &&
      (untimed || new Date(attempt.ends_at) > new Date()) &&
      question?.assessment_id === attempt.assessment_id &&
      (!attempt.question_ids || attempt.question_ids.includes(row.question_id))
    );
  }
  if (table === 'question_grades') {
    const attempt = store.tables.attempts.find((item: any) => item.id === row.attempt_id);
    return teacher && Boolean(attempt && ownsAssessment(attempt.assessment_id));
  }
  if (table === 'practice_answer_keys') {
    const question = store.tables.questions.find((item: any) => item.id === row.question_id && item.assessment_id === row.assessment_id);
    return row.owner_id === userId && ownsAssessment(row.assessment_id) && Boolean(question);
  }
  if (table === 'attempts') {
    return (teacher && ownsAssessment(row.assessment_id)) || row.student_id === userId;
  }
  if (table === 'study_cards') return row.owner_id === userId;
  if (table === 'resource_folders' || table === 'academic_resources' || table === 'study_artifacts') {
    return row.owner_id === userId;
  }
  if (table === 'peer_reviews') {
    return row.reviewer_uid === userId || ownsAssessment(row.assessment_id);
  }
  return false;
}

function attachRelations(table: string, row: any, columns: string) {
  const result = { ...row };
  if (table === 'attempts' && columns.includes('student:profiles')) {
    const profile = store.tables.profiles.find((item: any) => item.id === row.student_id);
    result.student = profile && canRead('profiles', profile) ? { display_name: profile.display_name } : null;
  }
  if (table === 'attempts' && columns.includes('assessment:assessments')) {
    const assessment = store.tables.assessments.find((item: any) => item.id === row.assessment_id);
    result.assessment = assessment && canRead('assessments', assessment) ? { ...assessment } : null;
  }
  if (table === 'assessments' && columns.includes('subject:subjects')) {
    const subject = store.tables.subjects.find((item: any) => item.id === row.subject_id);
    result.subject = subject && canRead('subjects', subject) ? { name: subject.name } : null;
  }
  return result;
}

function defaultRow(table: string, item: any) {
  const now = stamp();
  if (table === 'profiles') return { ...item, created_at: item.created_at || now };
  if (table === 'subjects') return { ...item, id: item.id || uuid(), created_at: item.created_at || now };
  if (table === 'criteria') return { max_level: 8, descriptor: '', ...item, id: item.id || uuid(), created_at: item.created_at || now };
  if (table === 'assessments') {
    return {
      topic: '',
      grade: '',
      subject_label: '',
      instructions: '',
      duration_minutes: 60,
      status: 'draft',
      practice_only: false,
      delivery_mode: 'browser',
      lockdown_url: null,
      multiple_attempts: true,
      attempt_limit: 0,
      resume_allowed: true,
      auto_submit: true,
      results_published: false,
      reveal_responses: false,
      reveal_marks: true,
      reveal_feedback: true,
      ...item,
      id: item.id || uuid(),
      created_at: item.created_at || now,
      updated_at: now,
    };
  }
  if (table === 'assessment_codes') return { created_at: now, ...item };
  if (table === 'questions') return { position: 0, label: '', source: '', question_type: 'long', options: [], marks: 1, ...item, id: item.id || uuid() };
  if (table === 'question_criteria') return { ...item };
  if (table === 'responses') return { answer: '', flagged: false, updated_at: now, ...item, id: item.id || uuid() };
  if (table === 'question_grades') return { marks_awarded: 0, criterion_marks: {}, feedback: '', updated_at: now, ...item };
  if (table === 'practice_answer_keys') return { answer_key: '', explanation: '', updated_at: now, ...item };
  if (table === 'study_cards') return { subject: '', interval_days: 0, review_count: 0, next_review_at: now, last_reviewed_at: null, created_at: now, ...item, id: item.id || uuid() };
  return { ...item, id: item.id || uuid() };
}

function uniqueMatch(table: string, row: any) {
  const keys =
    table === 'practice_answer_keys'
      ? ['question_id']
      : table === 'question_criteria'
        ? ['question_id', 'criterion_id']
        : table === 'responses'
          ? ['attempt_id', 'question_id']
          : table === 'question_grades'
            ? ['attempt_id', 'question_id']
            : table === 'assessment_codes'
              ? ['assessment_id']
              : ['id'];
  return store.tables[table].find((existing: any) => keys.every((key) => existing[key] === row[key]));
}

class LocalQuery {
  table: string;
  action = 'select';
  filters: Array<(row: any) => boolean> = [];
  sorts: Array<[string, boolean]> = [];
  maxRows: number | null = null;
  returning = false;
  mode: 'many' | 'single' | 'maybe' = 'many';
  payload: any = null;
  columns = '*';

  constructor(table: string) {
    this.table = table;
  }
  select(columns = '*') {
    this.columns = columns;
    if (this.action !== 'select') this.returning = true;
    return this;
  }
  insert(payload: any) {
    this.action = 'insert';
    this.payload = payload;
    return this;
  }
  update(payload: any) {
    this.action = 'update';
    this.payload = payload;
    return this;
  }
  delete() {
    this.action = 'delete';
    return this;
  }
  upsert(payload: any, _options?: any) {
    this.action = 'upsert';
    this.payload = payload;
    return this;
  }
  eq(column: string, value: any) {
    this.filters.push((row) => row[column] === value);
    return this;
  }
  in(column: string, values: any[]) {
    this.filters.push((row) => values.includes(row[column]));
    return this;
  }
  not(column: string, operator: string, value: any) {
    if (operator === 'in') {
      const values = String(value)
        .replace(/[()]/g, '')
        .split(',')
        .filter(Boolean);
      this.filters.push((row) => !values.includes(String(row[column])));
    }
    return this;
  }
  order(column: string, options: { ascending?: boolean } = {}) {
    this.sorts.push([column, options.ascending !== false]);
    return this;
  }
  limit(count: number) {
    this.maxRows = count;
    return this;
  }
  single() {
    this.mode = 'single';
    return this;
  }
  maybeSingle() {
    this.mode = 'maybe';
    return this;
  }
  then(resolve: any, reject: any) {
    return this.execute().then(resolve, reject);
  }

  async execute(): Promise<{ data: any; error: any }> {
    if (!store.tables[this.table]) return resultError('Unknown demo table: ' + this.table, '42P01');
    if (!store.sessionUserId) return resultError('Sign in to use the demo workspace.', '401');
    const all: any[] = store.tables[this.table];
    const matches = (row: any) => this.filters.every((filter) => filter(row));
    let output: any[] = [];

    if (this.action === 'select') {
      output = all.filter((row: any) => matches(row) && canRead(this.table, row)).map((row: any) => ({ ...row }));
      for (const [column, ascending] of this.sorts) {
        output.sort((a, b) => (a[column] > b[column] ? 1 : a[column] < b[column] ? -1 : 0) * (ascending ? 1 : -1));
      }
      if (this.maxRows != null) output = output.slice(0, this.maxRows);
      output = output.map((row: any) => attachRelations(this.table, row, this.columns));
    } else if (this.action === 'insert') {
      const source = Array.isArray(this.payload) ? this.payload : [this.payload];
      for (const value of source) {
        const row = defaultRow(this.table, value || {});
        if (!canWrite(this.table, row, 'insert')) return resultError('Permission denied by demo workspace policy.', '42501');
        const existing = uniqueMatch(this.table, row);
        if (existing) return resultError('That item already exists.', '23505');
        all.push(row);
        output.push({ ...row });
      }
      persist();
    } else if (this.action === 'update') {
      for (let i = 0; i < all.length; i += 1) {
        if (!matches(all[i]) || !canRead(this.table, all[i])) continue;
        const next = { ...all[i], ...this.payload };
        if (!canWrite(this.table, next, 'update')) return resultError('Permission denied by demo workspace policy.', '42501');
        if (
          this.table === 'profiles' &&
          next.username &&
          all.some((profile: any, index: number) => index !== i && profile.username === next.username)
        ) {
          return resultError('That username is already in use.', '23505');
        }
        if (this.table === 'assessments') next.updated_at = stamp();
        if (this.table === 'responses') next.updated_at = stamp();
        all[i] = next;
        output.push({ ...next });
      }
      persist();
    } else if (this.action === 'delete') {
      const removing = all.filter((row: any) => matches(row) && canRead(this.table, row) && canWrite(this.table, row, 'delete'));
      store.tables[this.table] = all.filter((row: any) => !removing.includes(row));
      output = removing.map((row: any) => ({ ...row }));
      persist();
    } else if (this.action === 'upsert') {
      const source = Array.isArray(this.payload) ? this.payload : [this.payload];
      for (const value of source) {
        const row = defaultRow(this.table, value || {});
        const existing = uniqueMatch(this.table, row);
        if (existing) {
          const next = { ...existing, ...row };
          if (!canRead(this.table, existing) || !canWrite(this.table, next, 'update')) {
            return resultError('Permission denied by demo workspace policy.', '42501');
          }
          if (this.table === 'responses') next.updated_at = stamp();
          Object.assign(existing, next);
          output.push({ ...existing });
        } else {
          if (!canWrite(this.table, row, 'insert')) return resultError('Permission denied by demo workspace policy.', '42501');
          store.tables[this.table].push(row);
          output.push({ ...row });
        }
      }
      persist();
    }

    if (!this.returning && this.action !== 'select') output = [];
    if (this.mode === 'single') {
      if (!output.length) return resultError('Expected one row but none was returned.', 'PGRST116');
      if (output.length > 1) return resultError('Expected one row but multiple rows were returned.', 'PGRST116');
      return { data: output[0], error: null };
    }
    if (this.mode === 'maybe') {
      if (output.length > 1) return resultError('Expected at most one row.', 'PGRST116');
      return { data: output[0] || null, error: null };
    }
    return { data: output, error: null };
  }
}

/**
 * Sandbox role pinning.
 *
 * `?sandbox=1&as=teacher|student` is an isolated demo workspace, so the
 * requested role is authoritative on every page load. This is what lets a
 * Playwright run hand off from a student's submitted paper to the teacher's
 * grading desk in the same browser context without touching production auth.
 */
export function pinSandboxRole(role: 'teacher' | 'student'): void {
  const wantedEmail = role === 'teacher' ? 'teacher@papertrail.demo' : 'student@papertrail.demo';
  const user = store.users.find((entry: any) => entry.email === wantedEmail);
  if (!user || store.sessionUserId === user.id) return;
  store.sessionUserId = user.id;
  persist();
}

export function createDemoClient(options: { initialRole?: 'teacher' | 'student' } = {}) {
  if (options.initialRole) pinSandboxRole(options.initialRole);
  const auth = {
    async getSession() {
      return { data: { session: currentSession() }, error: null };
    },
    async getUser() {
      const user = userById();
      return {
        data: { user: user ? { id: user.id, email: user.email, user_metadata: { display_name: user.display_name } } : null },
        error: null,
      };
    },
    onAuthStateChange(callback: (event: string, session: any) => void) {
      listeners.add(callback);
      return { data: { subscription: { unsubscribe: () => listeners.delete(callback) } } };
    },
    async signInWithPassword({ email, password }: { email: string; password: string }) {
      const identifier = String(email).trim().toLowerCase();
      const user = store.users.find(
        (item: any) =>
          (item.email.toLowerCase() === identifier ||
            (item.username || store.tables.profiles.find((profile: any) => profile.id === item.id)?.username || '').toLowerCase() ===
              identifier) &&
          item.password === password,
      );
      if (!user) return resultError('Username or password is incorrect.');
      store.sessionUserId = user.id;
      persist();
      emit('SIGNED_IN');
      return { data: { user: { id: user.id, email: user.email }, session: currentSession() }, error: null };
    },
    async signUp({ email, password, options = {} }: any) {
      if (store.users.some((item: any) => item.email.toLowerCase() === String(email).toLowerCase())) {
        return resultError('An account with this email already exists.');
      }
      const username = String(options.data?.username || '').toLowerCase();
      if (username && store.tables.profiles.some((item: any) => item.username === username)) {
        return resultError('That username is already in use.');
      }
      const id = uuid();
      const display_name = options.data?.display_name || 'Student';
      const user = { id, email, password, display_name, username };
      store.users.push(user);
      store.tables.profiles.push({ id, display_name, username, role: 'student', created_at: stamp() });
      store.sessionUserId = id;
      persist();
      emit('SIGNED_IN');
      return { data: { user: { id, email }, session: currentSession() }, error: null };
    },
    async resetPasswordForEmail(_email: string, _options?: any) {
      return { data: {}, error: null };
    },
    async updateUser({ password }: { password: string }) {
      const user = userById();
      if (user && password) {
        user.password = password;
        persist();
      }
      return { data: { user }, error: null };
    },
    async setSession(_session: any) {
      return { data: { session: currentSession() }, error: null };
    },
    async signOut() {
      store.sessionUserId = null;
      persist();
      emit('SIGNED_OUT');
      return { error: null };
    },
  };

  return {
    auth,
    functions: {
      async invoke() {
        return { data: null, error: { message: 'Edge functions are unavailable in local demo mode.' } };
      },
    },
    from(table: string) {
      return new LocalQuery(table);
    },
    async rpc(name: string, args: Record<string, any> = {}) {
      const userId = store.sessionUserId;
      const profile = profileById(userId);
      const tables = store.tables;
      const throwError = (message: string, code = 'P0001') => resultError(message, code);
      if (!userId) return throwError('Sign in to use the demo workspace.', '401');

      if (name === 'ensure_my_profile') {
        return { data: profile, error: null };
      }
      if (name === 'has_teacher') return { data: tables.profiles.some((item: any) => item.role === 'teacher'), error: null };
      if (name === 'claim_teacher') {
        const existing = tables.profiles.find((item: any) => item.role === 'teacher');
        if (existing && existing.id !== userId) return throwError('A teacher account is already set up.');
        if (profile) profile.role = 'teacher';
        persist();
        return { data: true, error: null };
      }
      if (name === 'lookup_assessment') {
        const code = String(args.p_code || '').trim().toUpperCase();
        const codeRow = tables.assessment_codes.find((item: any) => item.code === code);
        const assessment = codeRow && tables.assessments.find((item: any) => item.id === codeRow.assessment_id);
        if (!assessment || assessment.status !== 'open') return throwError('That assessment code was not found or is not open.');
        const isScheduledFuture = Boolean(
          assessment.scheduled_start_at && new Date(assessment.scheduled_start_at).getTime() > Date.now(),
        );
        const subject = tables.subjects.find((item: any) => item.id === assessment.subject_id);
        const questions = tables.questions.filter((item: any) => item.assessment_id === assessment.id && isGradableQuestion(item));
        return {
          data: {
            id: assessment.id,
            owner_uid: assessment.owner_id,
            title: assessment.title,
            topic: isScheduledFuture ? '' : assessment.topic,
            grade: assessment.grade,
            instructions: isScheduledFuture ? '' : assessment.instructions,
            duration_minutes: assessment.duration_minutes,
            status: assessment.status,
            scheduled_start_at: assessment.scheduled_start_at || null,
            subject: subject?.name || assessment.subject_label || null,
            delivery_mode: assessment.delivery_mode || 'browser',
            lockdown_url: assessment.lockdown_url || null,
            exam_stakes: assessment.exam_stakes || 'FA',
            global_context: assessment.global_context || '',
            ib_programme: assessment.ib_programme || 'MYP 4–5',
            focus_lock_enabled: assessment.focus_lock_enabled ?? true,
            max_focus_warnings: assessment.max_focus_warnings ?? 3,
            block_clipboard: assessment.block_clipboard ?? true,
            question_count: questions.filter((item: any) => isGradableQuestion(item)).length,
            total_marks: questions.reduce((sum: number, item: any) => sum + Number(item.marks || 0), 0),
          },
          error: null,
        };
      }
      if (name === 'join_attempt') {
        const codeRow = tables.assessment_codes.find((item: any) => item.code === String(args.p_code || '').trim().toUpperCase());
        const assessment = codeRow && tables.assessments.find((item: any) => item.id === codeRow.assessment_id && item.status === 'open');
        if (!assessment) return throwError('Assessment not found or not open.');
        const previous = tables.attempts.filter((item: any) => item.assessment_id === assessment.id && item.student_id === userId);
        const active = previous.find((item: any) => item.status === 'in_progress');
        if (active) return { data: active, error: null };
        const existingJoined = previous.find((item: any) => item.status === 'joined');
        if (existingJoined) return { data: existingJoined, error: null };
        const now = stamp();
        const joinedRow = {
          id: uuid(),
          assessment_id: assessment.id,
          student_id: userId,
          joined_at: now,
          started_at: now,
          ends_at: computeInitialDeadline(assessment.duration_minutes, Date.now()).toISOString(),
          submitted_at: null,
          status: 'joined',
          extra_time_minutes: 0,
          question_ids: null,
          result_visibility_override: 'inherit',
          published_at: null,
        };
        tables.attempts.push(joinedRow);
        persist();
        return { data: joinedRow, error: null };
      }
      if (name === 'start_attempt') {
        const codeRow = tables.assessment_codes.find((item: any) => item.code === String(args.p_code || '').trim().toUpperCase());
        const assessment = codeRow && tables.assessments.find((item: any) => item.id === codeRow.assessment_id && item.status === 'open');
        if (!assessment) return throwError('Assessment not found or not open.');
        if (assessment.scheduled_start_at && new Date(assessment.scheduled_start_at).getTime() > Date.now() && assessment.owner_id !== userId) {
          return throwError('This paper is scheduled for a later start time. Ask your teacher to unlock it now if needed.');
        }
        const previous = tables.attempts.filter((item: any) => item.assessment_id === assessment.id && item.student_id === userId);
        const active = previous.find((item: any) => item.status === 'in_progress');
        if (active) {
          if (new Date(active.ends_at) > new Date() && !assessment.resume_allowed) {
            return throwError('An attempt is already in progress and resuming is disabled.');
          }
          return {
            data: {
              id: active.id,
              assessment_id: active.assessment_id,
              ends_at: active.ends_at,
              status: active.status,
              student_id: active.student_id,
              question_ids: active.question_ids || null,
              focus_loss_count: Number(active.focus_loss_count || 0),
              focus_loss_pardoned: Number(active.focus_loss_pardoned || 0),
              proctor_locked: Boolean(active.proctor_locked),
            },
            error: null,
          };
        }
        const used = previous.filter((item: any) => item.status !== 'joined').length;
        if (
          assessment.owner_id !== userId &&
          ((!assessment.multiple_attempts && used >= 1) ||
            (assessment.multiple_attempts && Number(assessment.attempt_limit) > 0 && used >= assessment.attempt_limit))
        ) {
          return throwError('The allowed number of attempts has been used.');
        }
        const existingJoined = previous.find((item: any) => item.status === 'joined');
        const now = stamp();
        const endsAt = computeInitialDeadline(assessment.duration_minutes, Date.now()).toISOString();
        if (existingJoined) {
          existingJoined.status = 'in_progress';
          existingJoined.started_at = now;
          existingJoined.ends_at = endsAt;
          persist();
          return {
            data: {
              id: existingJoined.id,
              assessment_id: existingJoined.assessment_id,
              ends_at: existingJoined.ends_at,
              status: existingJoined.status,
              student_id: existingJoined.student_id,
              question_ids: null,
              focus_loss_count: Number(existingJoined.focus_loss_count || 0),
              focus_loss_pardoned: Number(existingJoined.focus_loss_pardoned || 0),
              proctor_locked: Boolean(existingJoined.proctor_locked),
            },
            error: null,
          };
        }
        const attempt = {
          id: uuid(),
          assessment_id: assessment.id,
          student_id: userId,
          joined_at: now,
          started_at: now,
          ends_at: endsAt,
          submitted_at: null,
          status: 'in_progress',
          extra_time_minutes: 0,
          question_ids: null,
          result_visibility_override: 'inherit',
          published_at: null,
          focus_loss_count: 0,
          focus_loss_pardoned: 0,
          unlocked_at: null,
          focus_away_seconds: 0,
          proctor_locked: false,
          ai_report: null,
          marking_status: 'pending',
        };
        tables.attempts.push(attempt);
        persist();
        return {
          data: {
            id: attempt.id,
            assessment_id: attempt.assessment_id,
            ends_at: attempt.ends_at,
            status: attempt.status,
            student_id: attempt.student_id,
            question_ids: null,
            focus_loss_count: 0,
            focus_loss_pardoned: 0,
            proctor_locked: false,
          },
          error: null,
        };
      }
      if (name === 'start_targeted_retry') {
        const source = tables.attempts.find(
          (item: any) => item.id === args.p_attempt_id && item.student_id === userId && item.status === 'submitted',
        );
        const assessment = source && tables.assessments.find((item: any) => item.id === source.assessment_id);
        if (!source || !assessment) return throwError('This attempt is not available for retry.');
        if (assessment.status !== 'open') return throwError('This paper is closed. Ask your teacher to reopen it before retrying.');
        const selectedIds = [...new Set(Array.isArray(args.p_question_ids) ? args.p_question_ids : [])];
        const validQuestions = tables.questions.filter((item: any) => item.assessment_id === assessment.id);
        if (
          !selectedIds.length ||
          selectedIds.some(
            (id) =>
              !validQuestions.some((question: any) => question.id === id) || (source.question_ids && !source.question_ids.includes(id)),
          )
        ) {
          return throwError('Choose questions from this attempt to retry.');
        }
        const previous = tables.attempts.filter((item: any) => item.assessment_id === assessment.id && item.student_id === userId);
        const active = previous.find((item: any) => item.status === 'in_progress');
        if (active && assessment.duration_minutes > 0 && new Date(active.ends_at) <= new Date()) {
          active.status = 'submitted';
          active.submitted_at = active.ends_at;
        } else if (active) {
          if (!assessment.resume_allowed) return throwError('An attempt is already in progress and resuming is disabled.');
          return {
            data: {
              id: active.id,
              assessment_id: active.assessment_id,
              ends_at: active.ends_at,
              status: active.status,
              student_id: active.student_id,
              question_ids: active.question_ids || null,
            },
            error: null,
          };
        }
        const used = previous.length;
        if (
          assessment.owner_id !== userId &&
          ((!assessment.multiple_attempts && used >= 1) ||
            (assessment.multiple_attempts && Number(assessment.attempt_limit) > 0 && used >= assessment.attempt_limit))
        ) {
          return throwError('The allowed number of attempts has been used.');
        }
        const attempt = {
          id: uuid(),
          assessment_id: assessment.id,
          student_id: userId,
          started_at: stamp(),
          ends_at: computeInitialDeadline(assessment.duration_minutes, Date.now()).toISOString(),
          submitted_at: null,
          status: 'in_progress',
          extra_time_minutes: 0,
          question_ids: selectedIds,
          result_visibility_override: 'inherit',
          published_at: null,
        };
        tables.attempts.push(attempt);
        persist();
        return {
          data: {
            id: attempt.id,
            assessment_id: attempt.assessment_id,
            ends_at: attempt.ends_at,
            status: attempt.status,
            student_id: attempt.student_id,
            question_ids: attempt.question_ids,
          },
          error: null,
        };
      }
      if (name === 'submit_attempt') {
        const attempt = tables.attempts.find((item: any) => item.id === args.p_attempt_id && item.student_id === userId);
        if (!attempt) return throwError('Attempt not found.');
        if (attempt.status === 'in_progress') {
          const nowMs = Date.now();
          const deadlineMs = new Date(attempt.ends_at).getTime();
          const assessment = tables.assessments.find((a: any) => a.id === attempt.assessment_id);
          const bp = (assessment?.blueprint && typeof assessment.blueprint === 'object' ? assessment.blueprint : {}) as Record<string, any>;
          const randMode = (['fixed', 'shuffle', 'ai_variants'].includes(String(bp.randomization_mode || ''))
            ? String(bp.randomization_mode)
            : 'fixed') as RandomizationMode;
          const rawQuestions = tables.questions.filter(
            (q: any) => q.assessment_id === attempt.assessment_id && (!attempt.question_ids || attempt.question_ids.includes(q.id)),
          );
          const randomizedForGrade = applyPaperRandomization(rawQuestions, {
            mode: randMode,
            seed: `${attempt.id}:${userId}`,
            shuffleChoices: bp.shuffle_choices !== false,
          });
          randomizedForGrade.questions.forEach((q: any) => {
            const keyRow = tables.practice_answer_keys.find((k: any) => k.question_id === q.id);
            const expectedKey = randomizedForGrade.variantMap[q.id]?.answer_key || keyRow?.answer_key || q.answer_key || '';
            if (!expectedKey.trim()) return;
            const resp = tables.responses.find((r: any) => r.attempt_id === attempt.id && r.question_id === q.id);
            const graded = gradeObjectiveResponse({
              questionType: q.question_type,
              answerKey: expectedKey,
              answer: resp?.answer ?? '',
              maxMarks: Number(q.marks || 0),
            });
            if (!graded.autoGraded || graded.marksAwarded === null) return;
            const existingGrade = tables.question_grades.find(
              (g: any) => g.attempt_id === attempt.id && g.question_id === q.id,
            );
            if (!existingGrade) {
              tables.question_grades.push({
                id: uuid(),
                attempt_id: attempt.id,
                question_id: q.id,
                marks_awarded: graded.marksAwarded,
                criterion_marks: {},
                feedback: '',
              });
            }
          });
          attempt.status = 'submitted';
          attempt.submitted_at = new Date(Math.min(nowMs, deadlineMs)).toISOString();
          persist();
        }
        return { data: attempt.submitted_at, error: null };
      }
      if (name === 'finalize_expired_attempts') {
        if (!isTeacher() || !ownsAssessment(args.p_assessment_id)) return throwError('Only the assessment teacher can finalize attempts.');
        const paper = tables.assessments.find((a: any) => a.id === args.p_assessment_id);
        if (paper?.duration_minutes === 0) return { data: 0, error: null };
        let finalized = 0;
        tables.attempts.forEach((attempt: any) => {
          if (attempt.assessment_id === args.p_assessment_id && attempt.status === 'in_progress' && new Date(attempt.ends_at) <= new Date()) {
            attempt.status = 'submitted';
            attempt.submitted_at = attempt.ends_at;
            finalized += 1;
          }
        });
        persist();
        return { data: finalized, error: null };
      }
      if (name === 'add_attempt_time') {
        const minutes = Number(args.p_minutes);
        const attempt = tables.attempts.find((item: any) => item.id === args.p_attempt_id);
        if (!isTeacher() || !attempt || !ownsAssessment(attempt.assessment_id)) return throwError('Only the assessment teacher can add time.');
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > 120) return throwError('Choose between 1 and 120 extra minutes.');
        if (attempt.status === 'submitted') {
          return throwError('Extra time cannot be added after submission.');
        }
        attempt.ends_at = computeExtendedDeadline(attempt.ends_at, Date.now(), minutes).toISOString();
        attempt.extra_time_minutes = Number(attempt.extra_time_minutes || 0) + minutes;
        persist();
        return { data: { ends_at: attempt.ends_at, extra_time_minutes: attempt.extra_time_minutes }, error: null };
      }
      if (name === 'set_attempt_result_publication') {
        const attempt = tables.attempts.find((item: any) => item.id === args.p_attempt_id && item.status === 'submitted');
        if (!isTeacher() || !attempt || !ownsAssessment(attempt.assessment_id)) {
          return throwError('Only a submitted attempt from your assessment can be published.');
        }
        attempt.result_visibility_override = args.p_publish ? 'published' : 'hidden';
        attempt.published_at = args.p_publish ? stamp() : null;
        persist();
        return { data: args.p_publish, error: null };
      }
      if (name === 'get_practice_review') {
        const attempt = tables.attempts.find(
          (item: any) => item.id === args.p_attempt_id && item.student_id === userId && item.status === 'submitted',
        );
        const assessment = attempt && tables.assessments.find((item: any) => item.id === attempt.assessment_id && item.practice_only);
        if (!attempt || !assessment) return throwError('This review is available after you submit a practice paper.');
        const subject = tables.subjects.find((item: any) => item.id === assessment.subject_id);
        const questions = tables.questions
          .filter((item: any) => item.assessment_id === assessment.id && (!attempt.question_ids || attempt.question_ids.includes(item.id)))
          .sort((a: any, b: any) => a.position - b.position)
          .map((question: any) => {
            const response = tables.responses.find((item: any) => item.attempt_id === attempt.id && item.question_id === question.id);
            const key = tables.practice_answer_keys.find((item: any) => item.question_id === question.id);
            return {
              ...question,
              answer: response?.answer ?? null,
              flagged: response?.flagged ?? false,
              answer_key: key?.answer_key || '',
              explanation: key?.explanation || '',
              criteria: [],
            };
          });
        return {
          data: {
            assessment: {
              title: assessment.title,
              subject: subject?.name || assessment.subject_label || 'Practice paper',
              practice_review: true,
              reveal_responses: true,
              reveal_marks: true,
              reveal_feedback: true,
            },
            attempt: { id: attempt.id, submitted_at: attempt.submitted_at },
            questions,
          },
          error: null,
        };
      }
      if (name === 'get_attempt_diagnostics') {
        const attempt = tables.attempts.find((item: any) => item.id === args.p_attempt_id && item.student_id === userId);
        if (!attempt || attempt.status !== 'submitted') {
          return throwError('Attempt not submitted yet.');
        }
        const assessment = tables.assessments.find((item: any) => item.id === attempt.assessment_id);
        if (!assessment) return throwError('Assessment not found.');
        const subject = tables.subjects.find((item: any) => item.id === assessment.subject_id);
        const visibleQs = tables.questions
          .filter(
            (item: any) =>
              item.assessment_id === assessment.id &&
              (!attempt.question_ids || attempt.question_ids.includes(item.id)) &&
              isGradableQuestion(item),
          )
          .sort((a: any, b: any) => a.position - b.position);
        const respByQ = new Map<string, any>(
          tables.responses
            .filter((item: any) => item.attempt_id === attempt.id)
            .map((item: any) => [String(item.question_id), item] as [string, any]),
        );
        const defaultTopic =
          assessment.topic || subject?.name || assessment.subject_label || assessment.title || 'Core Concepts';
        const bySkill = new Map<
          string,
          {
            topic: string;
            bloom_level: string;
            question_count: number;
            flagged_count: number;
            missed_count: number;
            mastered_count: number;
            dwell_seconds: number;
          }
        >();
        let answeredCount = 0;
        let flaggedCount = 0;
        let autoGradedCount = 0;
        let autoScore = 0;
        let autoMax = 0;
        for (const q of visibleQs) {
          const resp = respByQ.get(q.id);
          const rawAns = resp?.answer;
          const hasAnswer =
            rawAns !== null &&
            rawAns !== undefined &&
            (typeof rawAns === 'string'
              ? rawAns.trim().length > 0
              : Array.isArray(rawAns)
                ? rawAns.length > 0
                : true);
          if (hasAnswer) answeredCount += 1;
          if (resp?.flagged) flaggedCount += 1;
          const maxMarks = Math.max(0, Number(q.marks || 0));
          let missed = false;
          let mastered = false;
          if (typeof resp?.marks_awarded === 'number' && maxMarks > 0) {
            autoGradedCount += 1;
            autoScore += Number(resp.marks_awarded);
            autoMax += maxMarks;
            if (Number(resp.marks_awarded) < maxMarks * 0.7) missed = true;
            else mastered = true;
          } else if (!hasAnswer || resp?.flagged) {
            missed = true;
          }
          const sectionOrTopic =
            (q.source && String(q.source).length <= 60 ? String(q.source) : '') || q.bloom_level || defaultTopic;
          const skillKey = `${sectionOrTopic}::${q.bloom_level || 'Apply'}`;
          const existing = bySkill.get(skillKey) || {
            topic: sectionOrTopic,
            bloom_level: q.bloom_level || 'Application',
            question_count: 0,
            flagged_count: 0,
            missed_count: 0,
            mastered_count: 0,
            dwell_seconds: 0,
          };
          existing.question_count += 1;
          if (resp?.flagged) existing.flagged_count += 1;
          if (missed) existing.missed_count += 1;
          if (mastered) existing.mastered_count += 1;
          const focusMs = Number(resp?.telemetry?.focusMs || 0);
          if (Number.isFinite(focusMs) && focusMs > 0) {
            existing.dwell_seconds += Math.round(focusMs / 1000);
          }
          bySkill.set(skillKey, existing);
        }
        const topicSignals = Array.from(bySkill.values()).map((entry) => ({
          ...entry,
          mastery_hint:
            entry.missed_count > 0
              ? 'Targeted concept practice recommended before results publish'
              : entry.mastered_count > 0
                ? 'Strong objective performance'
                : 'Completed — awaiting teacher rubric feedback',
        }));
        return {
          data: {
            non_leaking: true,
            assessment: {
              title: assessment.title,
              subject: subject?.name || assessment.subject_label || 'General',
              topic: assessment.topic || defaultTopic,
              programme: assessment.ib_programme || 'TEA / TEKS',
              results_published: Boolean(assessment.results_published),
            },
            summary: {
              total_questions: visibleQs.length,
              answered_count: answeredCount,
              flagged_count: flaggedCount,
              auto_graded_count: autoGradedCount,
              auto_score:
                assessment.reveal_marks || assessment.practice_only ? Number(autoScore.toFixed(2)) : null,
              auto_max:
                assessment.reveal_marks || assessment.practice_only ? Number(autoMax.toFixed(2)) : null,
            },
            topic_signals: topicSignals,
          },
          error: null,
        };
      }
      if (name === 'get_published_results') {
        const attempt = tables.attempts.find((item: any) => item.id === args.p_attempt_id && item.student_id === userId);
        const assessment = attempt && tables.assessments.find((item: any) => item.id === attempt.assessment_id);
        if (
          !attempt ||
          attempt.status !== 'submitted' ||
          !(
            attempt.result_visibility_override === 'published' ||
            (attempt.result_visibility_override !== 'hidden' && assessment?.results_published)
          )
        ) {
          return throwError('Results have not been published.');
        }
        const subject = tables.subjects.find((item: any) => item.id === assessment.subject_id);
        const bp = (assessment?.blueprint && typeof assessment.blueprint === 'object' ? assessment.blueprint : {}) as Record<string, any>;
        const randMode = (['fixed', 'shuffle', 'ai_variants'].includes(String(bp.randomization_mode || ''))
          ? String(bp.randomization_mode)
          : 'fixed') as RandomizationMode;
        const filteredRaw = tables.questions
          .filter((item: any) => item.assessment_id === assessment.id && (!attempt.question_ids || attempt.question_ids.includes(item.id)))
          .sort((a: any, b: any) => a.position - b.position);
        const randomizedQs = applyPaperRandomization(filteredRaw, {
          mode: randMode,
          seed: `${attempt.id}:${userId}`,
          shuffleChoices: bp.shuffle_choices !== false,
        }).questions;
        const questions = randomizedQs.map((question: any) => {
            const response = tables.responses.find((item: any) => item.attempt_id === attempt.id && item.question_id === question.id);
            const grade = tables.question_grades.find((item: any) => item.attempt_id === attempt.id && item.question_id === question.id);
            const allocations = tables.question_criteria
              .filter((item: any) => item.question_id === question.id)
              .map((link: any) => {
                const criterion = tables.criteria.find((item: any) => item.id === link.criterion_id);
                return {
                  name: criterion?.name || 'Criterion',
                  max_marks: link.max_marks,
                  marks_awarded: assessment.reveal_marks ? grade?.criterion_marks?.[link.criterion_id] ?? null : null,
                };
              });
            return {
              ...question,
              answer: assessment.reveal_responses ? response?.answer ?? null : null,
              marks_awarded: assessment.reveal_marks ? grade?.marks_awarded ?? null : null,
              feedback: assessment.reveal_feedback ? grade?.feedback ?? null : null,
              criteria: allocations,
            };
          });
        return {
          data: {
            assessment: {
              title: assessment.title,
              subject: subject?.name || null,
              reveal_responses: assessment.reveal_responses,
              reveal_marks: assessment.reveal_marks,
              reveal_feedback: assessment.reveal_feedback,
            },
            attempt: { id: attempt.id, submitted_at: attempt.submitted_at },
            questions,
          },
          error: null,
        };
      }
      return throwError('Demo workspace does not provide this action.');
    },
  };
}
