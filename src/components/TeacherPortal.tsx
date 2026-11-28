import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Copy,
  FilePlus2,
  GraduationCap,
  LayoutDashboard,
  Plus,
  Printer,
  Save,
  Search,
  Settings2,
  Sparkles,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { WorkspaceClient } from '../lib/cloudClient';
import { invokeLearningAI } from '../lib/geminiClient';
import { answerText } from '../lib/paperUtils';
import { messageOf } from '../lib/storageUtils';
import {
  Button,
  ConfirmDialog,
  Empty,
  Field,
  Notice,
  PromptDialog,
  SchemaUpgradeBanner,
  Shell,
  Stat,
  StatusLabel,
} from './UI';
import { Builder } from './Builder';
import { GradingMatrix } from './GradingMatrix';
import { AccountSettings } from './AccountSettings';

export function TeacherPortal({
  profile,
  workspace,
  demoMode,
  onSignOut,
  onPractice,
  onOpenChatbot,
  chatbotDraft = null,
  palette,
  onChangePalette,
}: {
  profile: { id: string; display_name: string; username?: string | null; palette?: string };
  workspace: WorkspaceClient;
  demoMode: boolean;
  onSignOut: () => void;
  onPractice: (assessment: any) => void;
  onOpenChatbot?: () => void;
  chatbotDraft?: { nonce: number; questions: any[] } | null;
  palette?: string;
  onChangePalette?: (paletteId: string) => void;
}) {
  const [tab, setTab] = useState('overview');
  const [assessments, setAssessments] = useState<any[]>([]);
  const [subjects, setSubjects] = useState<any[]>([]);
  const [criteria, setCriteria] = useState<any[]>([]);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'info' | 'success' | 'error'>('info');
  const [schemaNotice, setSchemaNotice] = useState('');
  const [builder, setBuilder] = useState<any>(null);
  const [chosenAssessment, setChosenAssessment] = useState('');
  const [activeAttempt, setActiveAttempt] = useState<any>(null);
  const lastDraftNonceRef = useRef<number>(0);

  const showNotice = useCallback((text: string, tone: 'info' | 'success' | 'error' = 'info') => {
    setNotice(text);
    setNoticeTone(tone);
  }, []);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const data = await workspace.listTeacherWorkspace();
      setSubjects(data.subjects || []);
      setCriteria(data.criteria || []);
      setAssessments(data.assessments || []);
    } catch (error) {
      showNotice(messageOf(error), 'error');
    } finally {
      setBusy(false);
    }
  }, [workspace, showNotice]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (chatbotDraft && chatbotDraft.nonce > lastDraftNonceRef.current) {
      lastDraftNonceRef.current = chatbotDraft.nonce;
      if (!builder) {
        setBuilder({ isNew: true });
      }
      setActiveAttempt(null);
    }
  }, [chatbotDraft, builder]);

  const openBuilder = (assessment: any) => {
    setBuilder(assessment || { isNew: true });
    setNotice('');
  };

  const current = assessments.find((item) => item.id === chosenAssessment);

  const toggleStatus = async (assessment: any) => {
    const next = assessment.status === 'open' ? 'closed' : 'open';
    try {
      await workspace.patchAssessment(assessment.id, { status: next });
      showNotice('Assessment is now ' + next + '.', 'success');
      load();
    } catch (error) {
      showNotice(messageOf(error), 'error');
    }
  };

  const togglePublish = async (assessment: any) => {
    const next = !assessment.results_published;
    try {
      await workspace.patchAssessment(assessment.id, { results_published: next });
      showNotice(next ? 'Results published to students.' : 'Results hidden from students.', 'success');
      load();
    } catch (error) {
      showNotice(messageOf(error), 'error');
    }
  };

  const teacherLinks: Array<[string, string, React.ComponentType<{ size?: number }>]> = [
    ['overview', 'Overview', LayoutDashboard],
    ['assessments', 'Assessments', ClipboardList],
    ['subjects', 'Subjects & criteria', BookOpen],
    ['submissions', 'Submissions', Users],
    ['account', 'Account', Settings2],
  ];

  return (
    <Shell
      profile={profile}
      role="teacher"
      active={tab}
      setActive={(key) => {
        setTab(key);
        setActiveAttempt(null);
        setNotice('');
      }}
      onSignOut={onSignOut}
      demoMode={demoMode}
      dualMode
      onSwitchRole={() => onPractice(null)}
      onOpenChatbot={onOpenChatbot}
      palette={palette}
      onChangePalette={onChangePalette}
      links={teacherLinks}
    >
      <SchemaUpgradeBanner message={schemaNotice} onDismiss={() => setSchemaNotice('')} />
      {notice && (
        <Notice tone={noticeTone} onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}
      {builder ? (
        <Builder
          workspace={workspace}
          assessment={builder.isNew ? null : builder}
          lockQuestions={Boolean(builder.lockQuestions)}
          subjects={subjects}
          criteria={criteria}
          injectedQuestions={chatbotDraft}
          onCancel={() => setBuilder(null)}
          onSaved={async (info) => {
            setBuilder(null);
            await load();
            showNotice(info?.message || 'Assessment saved.', 'success');
            if (info?.schemaWarning) setSchemaNotice(info.schemaWarning);
          }}
        />
      ) : activeAttempt ? (
        <Grader
          workspace={workspace}
          attempt={activeAttempt}
          assessment={current}
          onBack={() => setActiveAttempt(null)}
          onNotice={(text) => showNotice(text, 'info')}
        />
      ) : (
        <>
          {tab === 'overview' && (
            <TeacherOverview
              assessments={assessments}
              busy={busy}
              onCreate={() => openBuilder(null)}
              onNavigate={setTab}
            />
          )}
          {tab === 'assessments' && (
            <AssessmentList
              assessments={assessments}
              busy={busy}
              onCreate={() => openBuilder(null)}
              onEdit={openBuilder}
              onToggleStatus={toggleStatus}
              onTogglePublish={togglePublish}
              onCopy={async (code) => {
                try {
                  await navigator.clipboard.writeText(code);
                  showNotice('Assessment code copied.', 'success');
                } catch {
                  showNotice('Share code: ' + code, 'info');
                }
              }}
              onPractice={onPractice}
              onSubmissions={(id) => {
                setChosenAssessment(id);
                setTab('submissions');
              }}
              onRefresh={load}
            />
          )}
          {tab === 'subjects' && (
            <SubjectsPanel workspace={workspace} subjects={subjects} criteria={criteria} onChanged={load} />
          )}
          {tab === 'submissions' && (
            <SubmissionsPanel
              workspace={workspace}
              assessments={assessments}
              selectedId={chosenAssessment}
              onSelect={setChosenAssessment}
              onGrade={(attempt) => setActiveAttempt(attempt)}
              onNotice={showNotice}
            />
          )}
          {tab === 'account' && (
            <AccountSettings profile={profile} workspace={workspace} onPaletteChange={onChangePalette} />
          )}
        </>
      )}
    </Shell>
  );
}

function TeacherOverview({
  assessments,
  busy,
  onCreate,
  onNavigate,
}: {
  assessments: any[];
  busy: boolean;
  onCreate: () => void;
  onNavigate: (tab: string) => void;
}) {
  const drafts = assessments.filter((item) => item.status === 'draft').length;
  const active = assessments.filter((item) => item.status === 'open').length;
  const submissions = assessments.reduce((sum, item) => sum + item.submission_count, 0);
  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">YOUR TEACHER SPACE</div>
          <h1>Your assessment workspace</h1>
          <p>Manage subjects, save drafts, open papers, and review student work question by question.</p>
        </div>
        <Button onClick={onCreate}>
          <Plus size={17} /> Create assessment
        </Button>
      </div>
      <div className="stat-grid">
        <Stat label="Assessments" value={busy ? '—' : assessments.length} icon={ClipboardList} detail="Your paper library" />
        <Stat label="Open now" value={busy ? '—' : active} icon={Clock3} detail="Students can enter a code" />
        <Stat label="Drafts" value={busy ? '—' : drafts} icon={FilePlus2} detail="Still being prepared" />
        <Stat label="Submitted papers" value={busy ? '—' : submissions} icon={CheckCircle2} detail="Ready to review" />
      </div>
      <section className="section-card">
        <div className="section-heading">
          <div>
            <h2>Recent assessments</h2>
            <p>A quick view of your latest papers.</p>
          </div>
          <button type="button" className="text-button" onClick={() => onNavigate('assessments')}>
            View all <ArrowRight size={15} />
          </button>
        </div>
        {assessments.length ? (
          <div className="assessment-rows">
            {assessments.slice(0, 5).map((item) => (
              <AssessmentRow key={item.id} item={item} compact />
            ))}
          </div>
        ) : (
          <Empty
            title="Your first paper starts here"
            text="Create a subject, write your questions, and share the code when you are ready."
            action={
              <Button onClick={onCreate}>
                <Plus size={16} /> Create assessment
              </Button>
            }
          />
        )}
      </section>
      <div className="tip-strip">
        <div className="tip-icon">
          <Upload size={18} />
        </div>
        <div>
          <strong>Already have a paper drafted?</strong>
          <span>Paste the whole paper in the builder or ask Papertrail AI to draft a Bloom-balanced question set.</span>
        </div>
        <button type="button" className="text-button" onClick={onCreate}>
          Try it <ArrowRight size={15} />
        </button>
      </div>
    </div>
  );
}

function AssessmentRow({ item, compact = false }: { item: any; compact?: boolean }) {
  return (
    <div className="assessment-row">
      <div className="paper-mark">
        <BookOpen size={17} />
      </div>
      <div className="assessment-copy">
        <strong>{item.title}</strong>
        <span>
          {item.topic || item.subject_name || item.grade || 'Assessment'}
          {item.question_count != null ? ' · ' + item.question_count + ' questions' : ''}
        </span>
      </div>
      <StatusLabel status={item.status} />
      {!compact && <span className="row-metric">{item.total_marks || 0} marks</span>}
    </div>
  );
}

function AssessmentList({
  assessments,
  busy,
  onCreate,
  onEdit,
  onToggleStatus,
  onTogglePublish,
  onCopy,
  onPractice,
  onSubmissions,
  onRefresh,
}: {
  assessments: any[];
  busy: boolean;
  onCreate: () => void;
  onEdit: (item: any) => void;
  onToggleStatus: (item: any) => void;
  onTogglePublish: (item: any) => void;
  onCopy: (code: string) => void;
  onPractice: (item: any) => void;
  onSubmissions: (id: string) => void;
  onRefresh: () => void;
}) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const visible = assessments.filter((item) => {
    const text = [item.title, item.topic, item.subject_name, item.grade].join(' ').toLowerCase();
    return text.includes(query.trim().toLowerCase()) && (statusFilter === 'all' || item.status === statusFilter);
  });
  const grouped = Array.from(
    visible
      .reduce<Map<string, any[]>>((map, item) => {
        const subject = item.subject_name || 'No subject';
        if (!map.has(subject)) map.set(subject, []);
        map.get(subject)!.push(item);
        return map;
      }, new Map<string, any[]>())
      .entries(),
  ).sort(([a], [b]) => a.localeCompare(b));

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">PAPER LIBRARY</div>
          <h1>Assessments</h1>
          <p>Find a paper by title or subject. Open papers show students a share code.</p>
        </div>
        <Button onClick={onCreate}>
          <Plus size={17} /> New paper
        </Button>
      </div>
      <div className="library-controls">
        <label className="library-search">
          <Search size={16} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search papers or subjects"
            aria-label="Search papers or subjects"
          />
        </label>
        <select aria-label="Filter papers by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="all">All statuses</option>
          <option value="open">Open</option>
          <option value="draft">Draft</option>
          <option value="closed">Closed</option>
        </select>
        <span>
          {visible.length} {visible.length === 1 ? 'paper' : 'papers'}
        </span>
      </div>
      {busy ? (
        <div className="loading-inline">
          <span className="spinner" /> Loading your papers…
        </div>
      ) : assessments.length ? (
        visible.length ? (
          <div className="assessment-groups">
            {grouped.map(([subject, items]) => (
              <section className="assessment-group" key={subject}>
                <div className="assessment-group-title">
                  <span>{subject}</span>
                  <small>
                    {items.length} {items.length === 1 ? 'paper' : 'papers'}
                  </small>
                </div>
                <div className="assessment-list">
                  {items.map((item) => (
                    <article className="assessment-card" key={item.id}>
                      <div className="assessment-card-top">
                        <div className="paper-mark">
                          <BookOpen size={18} />
                        </div>
                        <div className="assessment-copy">
                          <strong>{item.title}</strong>
                          <span>
                            {item.topic || 'No topic'}
                            {item.grade ? ' · ' + item.grade : ''} · {item.duration_minutes} min
                          </span>
                        </div>
                        <StatusLabel status={item.status} />
                      </div>
                      <div className="assessment-meta">
                        <span>{item.question_count} questions</span>
                        <span>{item.total_marks} marks</span>
                        <span>{item.submission_count} submitted</span>
                        {item.results_published && (
                          <span className="published-mark">
                            <Check size={13} /> Results published
                          </span>
                        )}
                      </div>
                      <div className="card-actions">
                        {item.code && (
                          <button
                            type="button"
                            className="code-chip"
                            onClick={() => onCopy(item.code)}
                            title="Copy assessment code"
                          >
                            <span>CODE</span>
                            <strong>{item.code}</strong>
                            <Copy size={14} />
                          </button>
                        )}
                        <div className="action-spacer" />
                        <Button
                          variant="secondary"
                          onClick={() => onPractice(item)}
                          disabled={item.status !== 'open' || !item.code}
                          title={
                            item.status === 'open' && item.code
                              ? 'Open this paper in student practice mode'
                              : 'Open access and create a share code before practicing'
                          }
                        >
                          <GraduationCap size={15} /> Practice
                        </Button>
                        <Button variant="secondary" onClick={() => onSubmissions(item.id)}>
                          <Users size={15} /> Submissions
                        </Button>
                        <Button
                          variant="secondary"
                          onClick={() => onEdit({ ...item, lockQuestions: item.attempt_count > 0 })}
                          title={
                            item.attempt_count
                              ? 'Question content is locked after a student starts; settings can still be changed.'
                              : 'Edit paper'
                          }
                        >
                          <Settings2 size={15} /> Edit
                        </Button>
                        <Button variant={item.status === 'open' ? 'quiet' : 'secondary'} onClick={() => onToggleStatus(item)}>
                          {item.status === 'open' ? 'Close access' : 'Open access'}
                        </Button>
                        <Button
                          variant={item.results_published ? 'quiet' : 'primary'}
                          onClick={() => onTogglePublish(item)}
                          disabled={!item.submission_count}
                        >
                          {item.results_published ? 'Unpublish results' : 'Publish results'}
                        </Button>
                      </div>
                      {item.attempt_count > 0 && (
                        <div className="small-help">
                          Question content is locked after an attempt starts. You can still edit access and result
                          visibility settings.
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <Empty
            title="No papers match those filters"
            text="Try another title, subject, or status."
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  setQuery('');
                  setStatusFilter('all');
                }}
              >
                Clear filters
              </Button>
            }
          />
        )
      ) : (
        <Empty
          title="No assessments yet"
          text="Create your first paper and decide when students can open it with a code."
          action={
            <Button onClick={onCreate}>
              <Plus size={16} /> Create assessment
            </Button>
          }
        />
      )}
      <div className="list-footer">
        <span>Assessment papers are stored in your workspace.</span>
        <button type="button" className="text-button" onClick={onRefresh}>
          Refresh
        </button>
      </div>
    </div>
  );
}

function SubjectsPanel({
  workspace,
  subjects,
  criteria,
  onChanged,
}: {
  workspace: WorkspaceClient;
  subjects: any[];
  criteria: any[];
  onChanged: () => void;
}) {
  const [name, setName] = useState('');
  const [editingSubject, setEditingSubject] = useState('');
  const [criterionName, setCriterionName] = useState('');
  const [criterionMax, setCriterionMax] = useState('8');
  const [descriptor, setDescriptor] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmState, setConfirmState] = useState<{ table: string; id: string; label: string; impact: string } | null>(null);
  const [renameTarget, setRenameTarget] = useState<any>(null);
  const [editCriterionTarget, setEditCriterionTarget] = useState<any>(null);

  const addSubject = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await workspace.createSubject(name.trim());
      setName('');
      setNotice('Subject added.');
      onChanged();
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  const addCriterion = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!criterionName.trim() || !editingSubject) return;
    setBusy(true);
    try {
      await workspace.createCriterion({
        subject_id: editingSubject,
        name: criterionName.trim(),
        max_level: Number(criterionMax),
        descriptor,
      });
      setCriterionName('');
      setDescriptor('');
      setNotice('Criterion added.');
      onChanged();
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!confirmState) return;
    const { table, id, label } = confirmState;
    setConfirmState(null);
    try {
      if (table === 'subjects') await workspace.deleteSubject(id);
      else await workspace.deleteCriterion(id);
      setNotice(label + ' deleted.');
      onChanged();
    } catch (error) {
      setNotice(messageOf(error));
    }
  };

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">ORGANISE YOUR WORK</div>
          <h1>Subjects &amp; criteria</h1>
          <p>Set up your subjects and marking criteria once, then reuse them in papers.</p>
        </div>
      </div>
      {notice && (
        <Notice tone={notice.includes('added') || notice.includes('renamed') || notice.includes('updated') || notice.includes('deleted') ? 'success' : 'error'} onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}
      <div className="subject-layout">
        <section className="section-card">
          <div className="section-heading">
            <div>
              <h2>Subjects</h2>
              <p>Keep papers grouped by class subject.</p>
            </div>
          </div>
          <form className="inline-form" onSubmit={addSubject}>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Individuals & Societies"
              aria-label="New subject name"
            />
            <Button disabled={busy}>
              <Plus size={16} /> Add
            </Button>
          </form>
          <div className="subject-list">
            {subjects.map((subject) => (
              <div className="subject-line" key={subject.id}>
                <div className="subject-icon">
                  <BookOpen size={16} />
                </div>
                <div className="subject-copy">
                  <strong>{subject.name}</strong>
                  <span>{criteria.filter((item) => item.subject_id === subject.id).length} criteria</span>
                </div>
                <button type="button" className="text-button" onClick={() => setRenameTarget(subject)}>
                  Rename
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setEditingSubject(editingSubject === subject.id ? '' : subject.id)}
                >
                  Manage criteria
                </button>
                <button
                  type="button"
                  className="icon-button danger-ink"
                  onClick={() =>
                    setConfirmState({
                      table: 'subjects',
                      id: subject.id,
                      label: 'subject',
                      impact: 'Its criteria will also be deleted and papers will be unlinked from it.',
                    })
                  }
                  title="Delete subject"
                  aria-label={'Delete ' + subject.name}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
            {!subjects.length && <div className="simple-empty">No subjects yet. Add one above.</div>}
          </div>
        </section>

        <section className="section-card">
          <div className="section-heading">
            <div>
              <h2>
                {editingSubject
                  ? 'Criteria for ' + (subjects.find((item) => item.id === editingSubject)?.name || 'subject')
                  : 'Marking criteria'}
              </h2>
              <p>Set a custom scale and descriptor for each criterion.</p>
            </div>
          </div>
          {editingSubject ? (
            <>
              <form className="criterion-form" onSubmit={addCriterion}>
                <Field label="Criterion name">
                  <input
                    value={criterionName}
                    onChange={(e) => setCriterionName(e.target.value)}
                    placeholder="Criterion A"
                  />
                </Field>
                <Field label="Maximum level">
                  <input
                    type="number"
                    min={0.1}
                    step="any"
                    value={criterionMax}
                    onChange={(e) => setCriterionMax(e.target.value)}
                  />
                </Field>
                <Field label="Descriptor">
                  <input
                    value={descriptor}
                    onChange={(e) => setDescriptor(e.target.value)}
                    placeholder="Optional rubric notes"
                  />
                </Field>
                <Button disabled={busy}>
                  <Plus size={15} /> Add criterion
                </Button>
              </form>
              <div className="criterion-list">
                {criteria
                  .filter((item) => item.subject_id === editingSubject)
                  .map((item) => (
                    <div className="criterion-row" key={item.id}>
                      <span className="criterion-badge">{item.name}</span>
                      <span className="criterion-desc">
                        0–{item.max_level}
                        {item.descriptor ? ' · ' + item.descriptor : ''}
                      </span>
                      <button type="button" className="text-button" onClick={() => setEditCriterionTarget(item)}>
                        Edit
                      </button>
                      <button
                        type="button"
                        className="icon-button danger-ink"
                        onClick={() =>
                          setConfirmState({
                            table: 'criteria',
                            id: item.id,
                            label: 'criterion',
                            impact: 'It will also be removed from assigned questions.',
                          })
                        }
                        aria-label={'Delete ' + item.name}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))}
                {!criteria.some((item) => item.subject_id === editingSubject) && (
                  <div className="simple-empty">Add the first criterion using the form above.</div>
                )}
              </div>
            </>
          ) : (
            <Empty
              title="Choose a subject"
              text="Select “Manage criteria” next to a subject to add its rubric labels and levels."
            />
          )}
        </section>
      </div>

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={'Delete ' + (confirmState?.label || 'item') + '?'}
        message={confirmState?.impact || ''}
        confirmLabel="Delete"
        onCancel={() => setConfirmState(null)}
        onConfirm={confirmDelete}
      />

      <PromptDialog
        open={Boolean(renameTarget)}
        title="Rename subject"
        label="Subject name"
        initialValue={renameTarget?.name || ''}
        submitLabel="Save name"
        onCancel={() => setRenameTarget(null)}
        onSubmit={async (nextName) => {
          const target = renameTarget;
          setRenameTarget(null);
          if (!target || !nextName.trim() || nextName.trim() === target.name) return;
          try {
            await workspace.renameSubject(target.id, nextName.trim());
            setNotice('Subject renamed.');
            onChanged();
          } catch (error) {
            setNotice(messageOf(error));
          }
        }}
      />

      <PromptDialog
        open={Boolean(editCriterionTarget)}
        title="Edit criterion"
        label="Criterion name | maximum level | descriptor"
        initialValue={
          editCriterionTarget
            ? `${editCriterionTarget.name} | ${editCriterionTarget.max_level} | ${editCriterionTarget.descriptor || ''}`
            : ''
        }
        submitLabel="Save criterion"
        onCancel={() => setEditCriterionTarget(null)}
        onSubmit={async (value) => {
          const target = editCriterionTarget;
          setEditCriterionTarget(null);
          if (!target) return;
          const [nextName, nextMax, ...description] = value.split('|').map((part) => part.trim());
          if (!nextName || !Number(nextMax)) {
            setNotice('Enter a criterion name and a positive maximum level.');
            return;
          }
          try {
            await workspace.updateCriterion(target.id, {
              name: nextName,
              max_level: Number(nextMax),
              descriptor: description.join(' | '),
            });
            setNotice('Criterion updated.');
            onChanged();
          } catch (error) {
            setNotice(messageOf(error));
          }
        }}
      />
    </div>
  );
}

function SubmissionsPanel({
  workspace,
  assessments,
  selectedId,
  onSelect,
  onGrade,
  onNotice,
}: {
  workspace: WorkspaceClient;
  assessments: any[];
  selectedId: string;
  onSelect: (id: string) => void;
  onGrade: (attempt: any) => void;
  onNotice: (text: string, tone?: 'info' | 'success' | 'error') => void;
}) {
  const [matrixData, setMatrixData] = useState<{
    assessment: any;
    questions: any[];
    criteria: any[];
    attempts: any[];
    responses: any[];
  } | null>(null);
  const [loading, setLoading] = useState(false);

  const loadMatrix = useCallback(async () => {
    if (!selectedId) {
      setMatrixData(null);
      return;
    }
    setLoading(true);
    try {
      const data = await workspace.getAssessmentMatrix(selectedId);
      setMatrixData(data);
    } catch (error) {
      onNotice(messageOf(error), 'error');
    } finally {
      setLoading(false);
    }
  }, [selectedId, workspace, onNotice]);

  useEffect(() => {
    loadMatrix();
  }, [loadMatrix]);

  const assessment = assessments.find((item) => item.id === selectedId) || matrixData?.assessment;

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">ASSESSPREP GRADING MATRIX</div>
          <h1>Submissions</h1>
          <p>
            Review student marks, total scores, and individual question cells horizontally. Results stay private until you
            publish.
          </p>
        </div>
      </div>
      <div className="section-card submissions-card">
        <div className="section-heading">
          <div>
            <h2>Choose an assessment</h2>
            <p>Select a paper to open its question-by-question grading matrix, grant extra time, or export responses.</p>
          </div>
          <Field label="Assessment">
            <select value={selectedId} onChange={(e) => onSelect(e.target.value)}>
              <option value="">Select a paper</option>
              {assessments.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {loading ? (
          <div className="loading-inline">
            <span className="spinner" /> Loading grading matrix…
          </div>
        ) : !assessment ? (
          <Empty title="Select a paper" text="Submissions will appear here after students enter a code and submit." />
        ) : matrixData && matrixData.attempts.length ? (
          <GradingMatrix
            workspace={workspace}
            assessment={matrixData.assessment || assessment}
            questions={matrixData.questions || []}
            criteria={matrixData.criteria || []}
            attempts={matrixData.attempts || []}
            responses={matrixData.responses || []}
            onOpenFullPaper={onGrade}
            onReload={loadMatrix}
            onNotice={onNotice}
          />
        ) : (
          <Empty
            title="No attempts yet"
            text="Share the assessment code when the paper is open. Student attempts will appear here."
          />
        )}
      </div>
    </div>
  );
}

function Grader({
  workspace,
  attempt,
  assessment,
  onBack,
  onNotice,
}: {
  workspace: WorkspaceClient;
  attempt: any;
  assessment: any;
  onBack: () => void;
  onNotice: (text: string) => void;
}) {
  const [questions, setQuestions] = useState<any[]>([]);
  const [responses, setResponses] = useState<any[]>([]);
  const [grades, setGrades] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState('Saved');
  const [printGrades, setPrintGrades] = useState(true);
  const [aiBusyId, setAiBusyId] = useState('');
  const [aiSuggestions, setAiSuggestions] = useState<Record<string, any>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    workspace
      .getGraderBundle(attempt)
      .then((bundle) => {
        if (!alive) return;
        setQuestions(bundle.questions || []);
        setResponses(bundle.responses || []);
        setGrades(Object.fromEntries((bundle.grades || []).map((item: any) => [item.question_id, item])));
        setLoading(false);
      })
      .catch((error) => {
        if (alive) {
          onNotice(messageOf(error));
          setLoading(false);
        }
      });
    return () => {
      alive = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [attempt, workspace, onNotice]);

  const updateGrade = (question: any, patch: Record<string, any>) => {
    setGrades((current) => {
      const old = current[question.id] || {
        attempt_id: attempt.id,
        question_id: question.id,
        marks_awarded: 0,
        criterion_marks: {},
        feedback: '',
      };
      const next = { ...old, ...patch };
      if (question.criteria.length && patch.criterion_marks) {
        next.marks_awarded = Object.values(next.criterion_marks || {}).reduce(
          (sum: number, value: any) => sum + Number(value || 0),
          0,
        );
      }
      return { ...current, [question.id]: next };
    });
    setSaved('Unsaved changes');
  };

  const suggestFeedback = async (question: any, response: any) => {
    setAiBusyId(question.id);
    try {
      const data = await invokeLearningAI(workspace.rawSb, {
        task: 'grading_assist',
        prompt: question.prompt,
        source: question.source || '',
        marks: Number(question.marks || 0),
        criteria: (question.criteria || []).map((link: any) => ({
          criterion_id: link.criterion_id,
          name: link.criterion?.name || 'Criterion',
          max_marks: Number(link.max_marks || 0),
        })),
        answer: answerText(response?.answer),
      });
      if (data?.suggestion) setAiSuggestions((current) => ({ ...current, [question.id]: data.suggestion }));
    } catch (error) {
      onNotice(messageOf(error) || 'Gemini feedback assistant is unavailable right now.');
    } finally {
      setAiBusyId('');
    }
  };

  const applySuggestion = (question: any, suggestion: any, includeMarks: boolean) => {
    const patch: Record<string, any> = { feedback: String(suggestion.feedback || '') };
    if (includeMarks) {
      if (
        question.criteria.length &&
        Array.isArray(suggestion.criterion_suggestions) &&
        suggestion.criterion_suggestions.length
      ) {
        const nextCriteria = { ...(grades[question.id]?.criterion_marks || {}) };
        suggestion.criterion_suggestions.forEach((item: any) => {
          const link = question.criteria.find((c: any) => c.criterion_id === item.criterion_id);
          if (link) {
            nextCriteria[link.criterion_id] = Math.max(
              0,
              Math.min(Number(link.max_marks || 0), Number(item.suggested_marks || 0)),
            );
          }
        });
        patch.criterion_marks = nextCriteria;
      } else if (suggestion.suggested_marks != null) {
        patch.marks_awarded = Math.max(
          0,
          Math.min(Number(question.marks || 0), Number(suggestion.suggested_marks || 0)),
        );
      }
    }
    updateGrade(question, patch);
    setAiSuggestions((current) => {
      const next = { ...current };
      delete next[question.id];
      return next;
    });
  };

  const persistGrades = useCallback(async () => {
    const entries = Object.values(grades);
    if (!entries.length) return;
    if (timer.current) clearTimeout(timer.current);
    setSaved('Saving…');
    try {
      await workspace.saveGrades(
        attempt.id,
        entries.map((item) => ({
          question_id: item.question_id,
          marks_awarded: Number(item.marks_awarded || 0),
          criterion_marks: item.criterion_marks || {},
          feedback: item.feedback || '',
        })),
      );
      setSaved('All changes saved');
    } catch (error) {
      setSaved('Save failed');
      onNotice(messageOf(error));
    }
  }, [grades, workspace, attempt.id, onNotice]);

  useEffect(() => {
    if (loading || !Object.keys(grades).length) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(persistGrades, 650);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [grades, loading, persistGrades]);

  const maxMarks = questions.reduce((sum, question) => sum + Number(question.marks || 0), 0);
  const awarded = Object.values(grades).reduce((sum, grade) => sum + Number(grade.marks_awarded || 0), 0);
  const gradedCount = questions.filter((question) => grades[question.id]).length;
  const criterionTotals: Record<string, { name: string; max: number; awarded: number }> = {};
  questions.forEach((question) =>
    (question.criteria || []).forEach((link: any) => {
      const key = link.criterion_id;
      if (!criterionTotals[key]) criterionTotals[key] = { name: link.criterion?.name || 'Criterion', max: 0, awarded: 0 };
      criterionTotals[key].max += Number(link.max_marks || 0);
      criterionTotals[key].awarded += Number(grades[question.id]?.criterion_marks?.[key] || 0);
    }),
  );

  return (
    <div className={'page-stack grader-page ' + (printGrades ? '' : 'print-no-grades')}>
      <div className="grader-heading">
        <button type="button" className="back-button" onClick={onBack}>
          <ArrowLeft size={17} /> Grading Matrix
        </button>
        <div className="grader-title">
          <div className="eyebrow">MARKING PAPER</div>
          <h1>{attempt.student?.display_name || 'Student'}</h1>
          <p>
            {assessment?.title} · submitted{' '}
            {attempt.submitted_at ? new Date(attempt.submitted_at).toLocaleString() : ''}
          </p>
        </div>
        <div className="grade-summary">
          <strong>
            {awarded} <span>/ {maxMarks}</span>
          </strong>
          <small>
            {gradedCount} of {questions.length} graded · {saved}
          </small>
        </div>
      </div>

      {loading ? (
        <div className="loading-inline">
          <span className="spinner" /> Loading paper…
        </div>
      ) : (
        <div className="grading-layout">
          <div className="grading-questions">
            {questions.map((question, index) => {
              const response = responses.find((item) => item.question_id === question.id);
              const grade = grades[question.id] || { marks_awarded: 0, criterion_marks: {}, feedback: '' };
              const suggestion = aiSuggestions[question.id];
              return (
                <article className="grade-question" key={question.id}>
                  <div className="grade-q-head">
                    <span className="question-index">{question.label || index + 1}</span>
                    <div>
                      <strong>Question {question.label || index + 1}</strong>
                      <small>{question.marks} marks</small>
                    </div>
                    <div className="grade-input">
                      <input
                        type="number"
                        min={0}
                        max={question.marks}
                        step={0.5}
                        value={grade.marks_awarded ?? 0}
                        disabled={question.criteria.length > 0}
                        onChange={(e) => updateGrade(question, { marks_awarded: Number(e.target.value) })}
                        aria-label={'Marks for question ' + (question.label || index + 1)}
                      />
                      <span>/ {question.marks}</span>
                    </div>
                  </div>
                  {question.source && (
                    <div className="source-block">
                      <span>SOURCE</span>
                      {question.source}
                    </div>
                  )}
                  {question.image_data_url && (
                    <div className="question-media-preview">
                      <img src={question.image_data_url} alt={`Diagram for question ${question.label || index + 1}`} />
                    </div>
                  )}
                  <div className="question-prompt">{question.prompt}</div>
                  <div className="student-answer">
                    <span>STUDENT RESPONSE</span>
                    <p>{answerText(response?.answer)}</p>
                  </div>
                  <div className="grader-ai-toolbar">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={aiBusyId === question.id}
                      onClick={() => suggestFeedback(question, response)}
                    >
                      <Sparkles size={14} />
                      {aiBusyId === question.id ? 'Drafting feedback…' : 'Draft formative feedback with Gemini'}
                    </Button>
                    <small className="muted">Advisory draft only — you decide all marks and comments.</small>
                  </div>
                  {suggestion && (
                    <div className="grader-ai-box">
                      <strong>Gemini formative feedback draft (Hattie &amp; Timperley)</strong>
                      <p>{suggestion.feedback}</p>
                      {suggestion.suggested_marks != null && (
                        <small>
                          Suggested total: {suggestion.suggested_marks} / {question.marks}
                        </small>
                      )}
                      <div className="ai-key-actions">
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => applySuggestion(question, suggestion, false)}
                        >
                          Use feedback only
                        </Button>
                        <Button type="button" onClick={() => applySuggestion(question, suggestion, true)}>
                          Apply feedback &amp; marks
                        </Button>
                        <Button
                          type="button"
                          variant="quiet"
                          onClick={() =>
                            setAiSuggestions((current) => {
                              const next = { ...current };
                              delete next[question.id];
                              return next;
                            })
                          }
                        >
                          Dismiss
                        </Button>
                      </div>
                    </div>
                  )}
                  {question.criteria.length > 0 && (
                    <div className="criterion-grade-grid">
                      {question.criteria.map((link: any) => (
                        <Field
                          key={link.criterion_id}
                          label={(link.criterion?.name || 'Criterion') + ' · max ' + link.max_marks}
                        >
                          <input
                            type="number"
                            min={0}
                            max={link.max_marks}
                            step={0.5}
                            value={grade.criterion_marks?.[link.criterion_id] ?? 0}
                            onChange={(e) =>
                              updateGrade(question, {
                                criterion_marks: {
                                  ...(grade.criterion_marks || {}),
                                  [link.criterion_id]: Number(e.target.value),
                                },
                              })
                            }
                          />
                        </Field>
                      ))}
                    </div>
                  )}
                  <div className="teacher-feedback-field">
                    <Field label="Teacher feedback">
                      <textarea
                        rows={2}
                        value={grade.feedback || ''}
                        onChange={(e) => updateGrade(question, { feedback: e.target.value })}
                        placeholder="Add a note for the student (visible after you publish)."
                      />
                    </Field>
                  </div>
                </article>
              );
            })}
          </div>
          <aside className="grade-side">
            <section className="section-card">
              <h2>Marking progress</h2>
              <div className="progress-line">
                <span style={{ width: (questions.length ? (gradedCount / questions.length) * 100 : 0) + '%' }} />
              </div>
              <p>
                {gradedCount} of {questions.length} questions have a saved grade.
              </p>
              <div className="grade-total-row">
                <span>Total so far</span>
                <strong>
                  {awarded} / {maxMarks}
                </strong>
              </div>
              <div className="grade-total-row">
                <span>Percentage</span>
                <strong>{maxMarks ? Math.round((awarded / maxMarks) * 100) + '%' : '—'}</strong>
              </div>
              {Object.keys(criterionTotals).length > 0 && (
                <>
                  <div className="divider" />
                  <h2>Criterion totals</h2>
                  {Object.entries(criterionTotals).map(([key, item]) => (
                    <div className="grade-total-row" key={key}>
                      <span>{item.name}</span>
                      <strong>
                        {item.awarded} / {item.max}
                      </strong>
                    </div>
                  ))}
                </>
              )}
              <div className="divider" />
              <p>Publish results from the Matrix or Assessments page when you are ready.</p>
              <label className="checkline print-controls">
                <input type="checkbox" checked={printGrades} onChange={(e) => setPrintGrades(e.target.checked)} /> Include
                marks and feedback in print/PDF
              </label>
              <Button variant="secondary" onClick={persistGrades}>
                <Save size={15} /> Save grades
              </Button>
              <Button variant="secondary" onClick={() => window.print()}>
                <Printer size={15} /> Print this paper
              </Button>
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
