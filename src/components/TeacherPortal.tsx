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
  Link2,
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
import { SavedGradingPrompt, WorkspaceClient } from '../lib/cloudClient';
import { invokeLearningAI } from '../lib/geminiClient';
import {
  BUILT_IN_GRADING_PRESETS,
  CURRICULUM_BOARDS,
  CurriculumBoard,
  IB_PROGRAMMES,
  answerText,
  cleanSingleQuestionFeedback,
  computeHierarchicalQuestionLabels,
  isGradableQuestion,
} from '../lib/paperUtils';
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
import { MathText } from './MathText';
import { AccountSettings } from './AccountSettings';
import { BulkExportModal } from './BulkExportModal';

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
  const [quickMakerOpen, setQuickMakerOpen] = useState(false);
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
          teacherName={profile.display_name}
          injectedQuestions={chatbotDraft}
          onCancel={() => setBuilder(null)}
          onOpenGrader={(attempt, paper) => {
            setChosenAssessment(paper?.id || attempt.assessment_id);
            setBuilder(null);
            setActiveAttempt(attempt);
          }}
          onSaved={async (info) => {
            if (info?.keepOpen) {
              if (info.paper) {
                setBuilder((prev: any) => ({
                  ...prev,
                  ...info.paper,
                  isNew: false,
                  lockQuestions: prev?.lockQuestions,
                }));
              }
              await load();
            } else {
              setBuilder(null);
              await load();
              showNotice(info?.message || 'Assessment saved.', 'success');
            }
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
              onQuickCreate={() => setQuickMakerOpen(true)}
              onNavigate={setTab}
            />
          )}
          {tab === 'assessments' && (
            <AssessmentList
              workspace={workspace}
              assessments={assessments}
              busy={busy}
              onCreate={() => openBuilder(null)}
              onQuickCreate={() => setQuickMakerOpen(true)}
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
              onCopyLink={async (code) => {
                const directUrl = `${window.location.origin}/?code=${encodeURIComponent(code)}`;
                try {
                  await navigator.clipboard.writeText(directUrl);
                  showNotice(`Copied student link for ${code}.`, 'success');
                } catch {
                  showNotice('Student link: ' + directUrl, 'info');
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
      <QuickPaperModal
        open={quickMakerOpen}
        onClose={() => setQuickMakerOpen(false)}
        workspace={workspace}
        subjects={subjects}
        onCreated={async (newPaper) => {
          await load();
          if (newPaper) {
            setChosenAssessment(newPaper.id);
          }
        }}
        onNotice={showNotice}
      />
    </Shell>
  );
}

function TeacherOverview({
  assessments,
  busy,
  onCreate,
  onQuickCreate,
  onNavigate,
}: {
  assessments: any[];
  busy: boolean;
  onCreate: () => void;
  onQuickCreate?: () => void;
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
        <div className="ai-key-actions" style={{ marginTop: 0 }}>
          {onQuickCreate && (
            <Button variant="secondary" onClick={onQuickCreate}>
              <Sparkles size={16} /> 1-Click Fast Paper
            </Button>
          )}
          <Button onClick={onCreate}>
            <Plus size={17} /> Create assessment
          </Button>
        </div>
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
          {item.weight_percent != null && Number(item.weight_percent) !== 100 ? ` · Weight ${item.weight_percent}%` : ''}
          {item.scheduled_start_at && new Date(item.scheduled_start_at).getTime() > Date.now()
            ? ` · Starts ${new Date(item.scheduled_start_at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`
            : ''}
        </span>
      </div>
      <StatusLabel status={item.status} />
      {!compact && <span className="row-metric">{item.total_marks || 0} marks</span>}
    </div>
  );
}

function AssessmentList({
  workspace,
  assessments,
  busy,
  onCreate,
  onQuickCreate,
  onEdit,
  onToggleStatus,
  onTogglePublish,
  onCopy,
  onCopyLink,
  onPractice,
  onSubmissions,
  onRefresh,
}: {
  workspace: WorkspaceClient;
  assessments: any[];
  busy: boolean;
  onCreate: () => void;
  onQuickCreate?: () => void;
  onEdit: (item: any) => void;
  onToggleStatus: (item: any) => void;
  onTogglePublish: (item: any) => void;
  onCopy: (code: string) => void;
  onCopyLink: (code: string) => void;
  onPractice: (item: any) => void;
  onSubmissions: (id: string) => void;
  onRefresh: () => void;
}) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportLoading, setExportLoading] = useState(false);
  const [exportError, setExportError] = useState('');
  const [exportItems, setExportItems] = useState<Array<{ paper: any; questions: any[] }>>([]);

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

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const selectAllVisible = () => {
    const visibleIds = visible.map((item) => item.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedIds((prev) => [...new Set([...prev, ...visibleIds])]);
    }
  };

  const openBulkExport = async () => {
    if (!selectedIds.length) return;
    setExportOpen(true);
    setExportLoading(true);
    setExportError('');
    try {
      const items = await workspace.getAssessmentsForBulkExport(selectedIds);
      setExportItems(items);
    } catch (error) {
      setExportError(messageOf(error) || 'Could not load selected assessments for bulk export.');
    } finally {
      setExportLoading(false);
    }
  };

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">PAPER LIBRARY</div>
          <h1>Assessments</h1>
          <p>Find a paper by title or subject, or select multiple papers to generate a combined PDF.</p>
        </div>
        <div className="ai-key-actions" style={{ marginTop: 0 }}>
          {visible.length > 0 && (
            <Button type="button" variant="secondary" onClick={selectAllVisible}>
              {visible.every((item) => selectedIds.includes(item.id)) ? 'Deselect visible' : 'Select all visible'}
            </Button>
          )}
          {selectedIds.length > 0 && (
            <Button type="button" variant="secondary" onClick={openBulkExport}>
              <Printer size={16} /> Bulk export PDF ({selectedIds.length})
            </Button>
          )}
          {onQuickCreate && (
            <Button type="button" variant="secondary" onClick={onQuickCreate}>
              <Sparkles size={16} /> 1-Click Fast Paper
            </Button>
          )}
          <Button onClick={onCreate}>
            <Plus size={17} /> New paper
          </Button>
        </div>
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
          {selectedIds.length > 0 ? ` · ${selectedIds.length} selected` : ''}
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
                  {items.map((item) => {
                    const checked = selectedIds.includes(item.id);
                    return (
                    <article className={'assessment-card ' + (checked ? 'selected-for-export' : '')} key={item.id}>
                      <div className="assessment-card-top">
                        <label className="bulk-select-check" title="Select for bulk PDF export">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelected(item.id)}
                            aria-label={`Select ${item.title} for bulk export`}
                          />
                        </label>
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
                        {item.exam_stakes && <span>{item.exam_stakes}</span>}
                        {item.weight_percent != null && Number(item.weight_percent) !== 100 && (
                          <span>Weight: {item.weight_percent}%</span>
                        )}
                        {item.scheduled_start_at && new Date(item.scheduled_start_at).getTime() > Date.now() && (
                          <span>
                            Starts{' '}
                            {new Date(item.scheduled_start_at).toLocaleString([], {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        )}
                        <span>{item.submission_count} submitted</span>
                        {item.allow_peer_grading && (
                          <span className="published-mark">Peer grading enabled</span>
                        )}
                        {!item.allow_peer_grading && item.allow_peer_viewing && (
                          <span className="published-mark">Peer viewing enabled</span>
                        )}
                        {item.results_published && (
                          <span className="published-mark">
                            <Check size={13} /> Results published
                          </span>
                        )}
                      </div>
                      <div className="card-actions">
                        {item.code && (
                          <>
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
                            {item.status === 'open' && (
                              <Button
                                variant="quiet"
                                onClick={() => onCopyLink(item.code)}
                                title="Copy direct student exam link"
                              >
                                <Link2 size={14} /> Copy link
                              </Button>
                            )}
                          </>
                        )}
                        <div className="action-spacer" />
                        <Button
                          variant="secondary"
                          onClick={() => onPractice(item)}
                          disabled={item.status !== 'open' || !item.code}
                          title={
                            item.status === 'open' && item.code
                              ? 'Open this paper in student practice mode'
                              : 'Publish paper and create a share code before practicing'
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
                          {item.status === 'open' ? 'Pause access' : 'Publish paper'}
                        </Button>
                        <Button
                          variant={item.results_published ? 'quiet' : 'primary'}
                          onClick={() => onTogglePublish(item)}
                          disabled={!item.submission_count}
                        >
                          {item.results_published ? 'Unpublish results' : 'Release results'}
                        </Button>
                      </div>
                      {item.attempt_count > 0 && (
                        <div className="small-help">
                          Question content is locked after an attempt starts. You can still edit access and result
                          visibility settings.
                        </div>
                      )}
                    </article>
                    );
                  })}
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
      <BulkExportModal
        open={exportOpen}
        items={exportItems}
        loading={exportLoading}
        error={exportError}
        onClose={() => setExportOpen(false)}
      />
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
  const [aiCriteriaBoard, setAiCriteriaBoard] = useState<CurriculumBoard>('IB');
  const [aiCriteriaBusy, setAiCriteriaBusy] = useState(false);

  const autoPopulateCriteria = async () => {
    const currentSubj = subjects.find((item) => item.id === editingSubject);
    if (!currentSubj) return;
    setAiCriteriaBusy(true);
    setNotice('');
    try {
      const res = await invokeLearningAI(workspace.rawSb, {
        task: 'suggest_subject_criteria',
        subjectName: currentSubj.name,
        board: aiCriteriaBoard,
      });
      const suggested = res.criteria || [];
      if (!suggested.length) throw new Error('No criteria suggested. Try again.');
      for (const c of suggested) {
        await workspace.createCriterion({
          subject_id: editingSubject,
          name: c.name,
          max_level: Number(c.max_level) || 8,
          descriptor: c.descriptor || '',
        });
      }
      setNotice(`Added ${suggested.length} ${aiCriteriaBoard} criteria for ${currentSubj.name}.`);
      onChanged();
    } catch (err) {
      setNotice(messageOf(err) || 'Failed to auto-populate criteria.');
    } finally {
      setAiCriteriaBusy(false);
    }
  };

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
              <div
                className="ai-criteria-bar"
                style={{
                  display: 'flex',
                  gap: '10px',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  marginBottom: '14px',
                  background: 'var(--soft)',
                  padding: '10px 14px',
                  borderRadius: '10px',
                  border: '1px solid var(--line)',
                }}
              >
                <Sparkles size={16} />
                <span style={{ fontSize: '13px', fontWeight: 600 }}>Auto-populate standard criteria:</span>
                <select
                  value={aiCriteriaBoard}
                  onChange={(e) => setAiCriteriaBoard(e.target.value as any)}
                  disabled={aiCriteriaBusy}
                  style={{ maxWidth: '200px' }}
                >
                  <option value="IB">IB (MYP/DP Criteria A–D)</option>
                  <option value="Cambridge">Cambridge Assessment</option>
                  <option value="CBSE">CBSE Board Rubric</option>
                </select>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={aiCriteriaBusy}
                  onClick={autoPopulateCriteria}
                >
                  {aiCriteriaBusy ? 'Generating criteria…' : 'Generate with AI'}
                </Button>
              </div>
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
    peer_reviews?: any[];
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
            Edit marks directly in any cell — changes auto-save automatically. Results stay private until you publish.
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
        ) : matrixData && matrixData.attempts.some((a: any) => a.status !== 'joined') ? (
          <GradingMatrix
            workspace={workspace}
            assessment={matrixData.assessment || assessment}
            questions={matrixData.questions || []}
            criteria={matrixData.criteria || []}
            attempts={matrixData.attempts || []}
            responses={matrixData.responses || []}
            peerReviews={matrixData.peer_reviews || []}
            onOpenFullPaper={onGrade}
            onReload={loadMatrix}
            onNotice={onNotice}
          />
        ) : matrixData && matrixData.attempts.length ? (
          <Empty
            title="Waiting for students to start"
            text={`${matrixData.attempts.length} student${matrixData.attempts.length === 1 ? ' has' : 's have'} joined with the code and will appear in the matrix once they begin the assessment. Open Cell 3 inside the paper studio to chat with joined students.`}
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
  const [wholePaperBusy, setWholePaperBusy] = useState(false);
  const [savedPrompts, setSavedPrompts] = useState<SavedGradingPrompt[]>([]);
  const [selectedPromptId, setSelectedPromptId] = useState('');
  const [customPromptText, setCustomPromptText] = useState('');
  const [curriculumBoard, setCurriculumBoard] = useState<CurriculumBoard>(() => {
    const prog = String(assessment?.ib_programme || '');
    if (/cambridge|igcse|a-level/i.test(prog)) return 'Cambridge';
    if (/cbse/i.test(prog)) return 'CBSE';
    return 'IB';
  });
  const [strictness, setStrictness] = useState<'ultra_strict' | 'brutal_ib' | 'balanced'>('ultra_strict');
  const [aiSuggestions, setAiSuggestions] = useState<Record<string, any>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    workspace
      .listGradingPrompts?.()
      .then((list) => {
        if (alive && Array.isArray(list)) setSavedPrompts(list);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [workspace]);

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
      const gradableCount = questions.filter(isGradableQuestion).length;
      const data = await invokeLearningAI(workspace.rawSb, {
        task: 'grading_assist',
        question_label: `Question ${question.label || ''}`,
        total_questions: gradableCount || questions.length,
        paper_title: assessment?.title || '',
        subject: assessment?.subject_name || assessment?.subject_label || '',
        prompt: question.prompt,
        source: question.source || '',
        answer_key: question.answer_key || '',
        marks: Number(question.marks || 0),
        custom_prompt: customPromptText.trim(),
        strictness,
        board: curriculumBoard,
        ib_programme: assessment?.ib_programme || '',
        school_profile: assessment?.school_profile || '',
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

  const gradeEntirePaperWithGemini = async () => {
    const gradables = questions.filter(isGradableQuestion);
    if (!gradables.length || wholePaperBusy) return;
    setWholePaperBusy(true);
    setSaved('Grading whole paper…');
    try {
      const items = gradables.map((q) => {
        const resp = responses.find((r) => r.question_id === q.id);
        return {
          question_id: q.id,
          label: q.label || '',
          prompt: q.prompt,
          source: q.source || '',
          marks: Number(q.marks || 0),
          answer_key: q.answer_key || '',
          criteria: (q.criteria || []).map((link: any) => ({
            criterion_id: link.criterion_id,
            name: link.criterion?.name || 'Criterion',
            max_marks: Number(link.max_marks || 0),
          })),
          student_answer: answerText(resp?.answer),
        };
      });
      const data = await invokeLearningAI(workspace.rawSb, {
        task: 'grade_whole_paper',
        paper_title: assessment?.title || '',
        student_name: attempt.student?.display_name || 'Student',
        custom_prompt: customPromptText.trim(),
        strictness,
        board: curriculumBoard,
        ib_programme: assessment?.ib_programme || '',
        school_profile: assessment?.school_profile || '',
        items,
      });
      const aiGrades = Array.isArray(data?.grades) ? data.grades : [];
      if (!aiGrades.length) throw new Error('Gemini returned no grades for this script.');
      const nextMap: Record<string, any> = { ...grades };
      for (const q of gradables) {
        const match = aiGrades.find((g: any) => g.question_id === q.id);
        if (!match) continue;
        const maxQ = Number(q.marks || 0);
        const linked = Array.isArray(q.criteria) ? q.criteria : [];
        const critMarks: Record<string, number> = {};
        let awarded = Math.max(0, Math.min(maxQ, Number(match.marks_awarded || 0)));
        if (linked.length && Array.isArray(match.criterion_suggestions) && match.criterion_suggestions.length) {
          linked.forEach((link: any) => {
            const cSug = match.criterion_suggestions.find((c: any) => c.criterion_id === link.criterion_id);
            critMarks[link.criterion_id] = Math.max(
              0,
              Math.min(Number(link.max_marks || 0), Number(cSug?.suggested_marks || 0)),
            );
          });
          awarded = Object.values(critMarks).reduce((sum, val) => sum + Number(val || 0), 0);
        }
        nextMap[q.id] = {
          attempt_id: attempt.id,
          question_id: q.id,
          marks_awarded: awarded,
          criterion_marks: critMarks,
          feedback: cleanSingleQuestionFeedback(String(match.feedback || '')),
        };
      }
      setGrades(nextMap);
      await workspace.saveGrades(
        attempt.id,
        Object.values(nextMap).map((item) => ({
          question_id: item.question_id,
          marks_awarded: Number(item.marks_awarded || 0),
          criterion_marks: item.criterion_marks || {},
          feedback: item.feedback || '',
        })),
      );
      setSaved('All changes saved');
      onNotice('Gemini graded the entire paper and auto-saved every question.');
    } catch (err) {
      setSaved('Save failed');
      onNotice(messageOf(err) || 'Could not grade entire paper right now.');
    } finally {
      setWholePaperBusy(false);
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

  const gradableQuestions = questions.filter(isGradableQuestion);
  const maxMarks = gradableQuestions.reduce((sum, question) => sum + Number(question.marks || 0), 0);
  const awarded = Object.values(grades).reduce((sum, grade) => sum + Number(grade.marks_awarded || 0), 0);
  const gradedCount = gradableQuestions.filter((question) => grades[question.id]).length;
  const criterionTotals: Record<string, { name: string; max: number; awarded: number }> = {};
  gradableQuestions.forEach((question) =>
    (question.criteria || []).forEach((link: any) => {
      const key = link.criterion_id;
      if (!criterionTotals[key]) criterionTotals[key] = { name: link.criterion?.name || 'Criterion', max: 0, awarded: 0 };
      criterionTotals[key].max += Number(link.max_marks || 0);
      criterionTotals[key].awarded += Number(grades[question.id]?.criterion_marks?.[key] || 0);
    }),
  );

  return (
    <div className={'page-stack grader-page ' + (printGrades ? '' : 'print-no-grades student-print-mode')}>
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
            {gradedCount} of {gradableQuestions.length} graded · {saved}
          </small>
        </div>
      </div>

      {loading ? (
        <div className="loading-inline">
          <span className="spinner" /> Loading paper…
        </div>
      ) : (
        <>
          <div className="grading-prompts-bar">
            <div className="grading-prompts-head">
              <div className="grading-prompts-select-group">
                <label htmlFor="full-grader-prompt">Examiner preset / prompt</label>
                <select
                  id="full-grader-prompt"
                  value={selectedPromptId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedPromptId(id);
                    const builtIn = BUILT_IN_GRADING_PRESETS.find((p) => p.id === id);
                    if (builtIn) {
                      setCustomPromptText(builtIn.prompt_text);
                      if (builtIn.strictness) setStrictness(builtIn.strictness);
                      if (builtIn.board && builtIn.board !== 'Universal') setCurriculumBoard(builtIn.board);
                      return;
                    }
                    const found = savedPrompts.find((p) => p.id === id);
                    if (found) setCustomPromptText(found.prompt_text);
                  }}
                >
                  <option value="">Default examiner markscheme</option>
                  <optgroup label="Built-in Board Examiner Modes">
                    {BUILT_IN_GRADING_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </optgroup>
                  {savedPrompts.length > 0 && (
                    <optgroup label="Your Saved Prompts">
                      {savedPrompts.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <select
                  aria-label="Curriculum Board"
                  value={curriculumBoard}
                  onChange={(e) => setCurriculumBoard(e.target.value as CurriculumBoard)}
                >
                  {CURRICULUM_BOARDS.map((b) => (
                    <option key={b} value={b}>
                      {b === 'IB'
                        ? 'IB (MYP / DP)'
                        : b === 'Cambridge'
                          ? 'Cambridge (IGCSE / A-Level)'
                          : b === 'CBSE'
                            ? 'CBSE (Class 10 / 12)'
                            : 'Universal Exam Board'}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Grading strictness"
                  value={strictness}
                  onChange={(e) => setStrictness(e.target.value as 'ultra_strict' | 'brutal_ib' | 'balanced')}
                >
                  <option value="ultra_strict">100% Zero-Mercy Chief Examiner</option>
                  <option value="brutal_ib">Brutal IB Chief Examiner</option>
                  <option value="balanced">Standard Marker</option>
                </select>
              </div>
              <Button
                type="button"
                disabled={wholePaperBusy || !gradableQuestions.length}
                onClick={gradeEntirePaperWithGemini}
              >
                <Sparkles size={15} />
                {wholePaperBusy ? 'Grading entire paper…' : 'Gemini grade entire paper'}
              </Button>
            </div>
            <textarea
              rows={2}
              value={customPromptText}
              onChange={(e) => setCustomPromptText(e.target.value)}
              placeholder="Optional AI marking instruction for this paper…"
              aria-label="Custom AI marking instruction"
            />
          </div>
          <div className="grading-layout">
            <div className="grading-questions">
            {questions.map((question, index) => {
              if (question.question_type === 'section') {
                return (
                  <div className="grade-section-divider" key={question.id}>
                    <div className="eyebrow">SECTION</div>
                    <h2>
                      <MathText text={question.label || question.prompt || 'Section'} />
                    </h2>
                    {question.prompt && question.label && question.prompt !== question.label && (
                      <MathText as="p" text={question.prompt} />
                    )}
                  </div>
                );
              }
              if (question.question_type === 'content') {
                return (
                  <div className="grade-content-card" key={question.id}>
                    {question.label && (
                      <strong>
                        <MathText text={question.label} />
                      </strong>
                    )}
                    {question.prompt && <MathText as="p" text={question.prompt} />}
                    {question.source && <MathText as="p" text={question.source} />}
                    {question.image_data_url && (
                      <div className="question-media-preview">
                        <img src={question.image_data_url} alt={question.label || 'Stimulus graphic'} />
                      </div>
                    )}
                  </div>
                );
              }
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
                      <MathText text={question.source} />
                    </div>
                  )}
                  {question.image_data_url && (
                    <div className="question-media-preview">
                      <img src={question.image_data_url} alt={`Diagram for question ${question.label || index + 1}`} />
                    </div>
                  )}
                  <div className="question-prompt">
                    <MathText text={question.prompt} />
                  </div>
                  <div className="student-answer">
                    <span>STUDENT RESPONSE</span>
                    <MathText as="p" text={answerText(response?.answer)} />
                  </div>
                  <div className="grader-ai-toolbar">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={aiBusyId === question.id}
                      onClick={() => suggestFeedback(question, response)}
                    >
                      <Sparkles size={14} />
                      {aiBusyId === question.id ? 'Drafting feedback…' : 'Draft strict feedback with Gemini'}
                    </Button>
                    <small className="muted">Advisory draft only — you decide all marks and comments.</small>
                  </div>
                  {suggestion && (
                    <div className="grader-ai-box">
                      <strong>Strict Examiner Draft</strong>
                      <MathText as="p" text={suggestion.feedback} />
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
                <span style={{ width: (gradableQuestions.length ? (gradedCount / gradableQuestions.length) * 100 : 0) + '%' }} />
              </div>
              <p>
                {gradedCount} of {gradableQuestions.length} questions have a saved grade.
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
                marks &amp; feedback in print (uncheck for Student mode)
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
        </>
      )}
    </div>
  );
}

function QuickPaperModal({
  open,
  onClose,
  workspace,
  subjects,
  onCreated,
  onNotice,
}: {
  open: boolean;
  onClose: () => void;
  workspace: WorkspaceClient;
  subjects: any[];
  onCreated: (assessment: any) => void;
  onNotice: (text: string, tone?: 'info' | 'success' | 'error') => void;
}) {
  const [topic, setTopic] = useState('Photosynthesis & Cellular Respiration');
  const [subjectName, setSubjectName] = useState(subjects[0]?.name || 'Biology');
  const [board, setBoard] = useState<CurriculumBoard>('IB');
  const [programme, setProgramme] = useState<string>('MYP 4–5');
  const [stakes, setStakes] = useState('SA');
  const [difficulty, setDifficulty] = useState('rigorous');
  const [questionCount, setQuestionCount] = useState(8);
  const [busy, setBusy] = useState(false);
  const [errorNotice, setErrorNotice] = useState('');

  if (!open) return null;

  const defaultProgrammeForBoard = (nextBoard: CurriculumBoard) => {
    if (nextBoard === 'Cambridge') return 'Cambridge IGCSE / O-Level';
    if (nextBoard === 'CBSE') return 'CBSE Class 10 Board';
    if (nextBoard === 'Universal') return 'Universal';
    return 'MYP 4–5';
  };

  const applyPreset = (preset: {
    topic: string;
    subjectName: string;
    board: CurriculumBoard;
    programme: string;
    stakes: string;
    difficulty: string;
    count: number;
  }) => {
    setTopic(preset.topic);
    setSubjectName(preset.subjectName);
    setBoard(preset.board);
    setProgramme(preset.programme);
    setStakes(preset.stakes);
    setDifficulty(preset.difficulty);
    setQuestionCount(preset.count);
  };

  const generateAndCreate = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!topic.trim()) {
      setErrorNotice('Please enter a topic or concept.');
      return;
    }
    setBusy(true);
    setErrorNotice('');
    try {
      const cleanSubj = subjectName.trim();
      let subjectId = subjects.find(
        (s) => s.name.toLowerCase() === cleanSubj.toLowerCase(),
      )?.id;

      if (!subjectId && cleanSubj) {
        try {
          const createdSubj = await workspace.createSubject(cleanSubj);
          subjectId = (createdSubj as any)?.subject?.id || (createdSubj as any)?.id;
        } catch {
          try {
            const refreshed = await workspace.listSubjectsAndCriteria();
            subjectId = (refreshed?.subjects || []).find(
              (s: any) => String(s.name || '').toLowerCase() === cleanSubj.toLowerCase(),
            )?.id;
          } catch {}
        }
      }

      const aiRes = await invokeLearningAI(workspace.rawSb, {
        task: 'paper',
        topic: topic.trim(),
        subject: cleanSubj,
        board,
        ib_programme: programme,
        exam_stakes: stakes,
        difficulty,
        count: questionCount,
        include_sections: true,
      });

      const paperData = aiRes?.paper || aiRes;
      const rawQuestions = aiRes?.questions || paperData?.questions || [];

      if (!rawQuestions.length) {
        throw new Error('AI could not generate questions. Try a different topic or board.');
      }

      const questionsData = computeHierarchicalQuestionLabels(rawQuestions, {
        preserveCustomNonNumeric: true,
      });

      const title = paperData.title || `${cleanSubj || board}: ${topic}`;
      const duration = Number(paperData.duration_minutes) || Math.max(15, questionCount * 6);

      const saved = await workspace.saveAssessment({
        practiceOnly: false,
        lockQuestions: false,
        form: {
          title,
          topic: topic.trim(),
          subject_id: subjectId || undefined,
          subject_label: cleanSubj || undefined,
          duration_minutes: duration,
          exam_stakes: stakes,
          ib_programme: programme,
          instructions: paperData.instructions || '',
          status: 'open',
          results_published: false,
        },
        questions: questionsData,
      });

      onNotice(
        `Generated ${programme} assessment "${title}" with ${questionsData.length} items! Share code: ${saved.paper?.code || 'ready'}.`,
        'success',
      );
      onCreated(saved.paper);
      onClose();
    } catch (err) {
      setErrorNotice(messageOf(err) || 'Failed to generate assessment. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dialog-scrim" onClick={onClose} role="dialog" aria-modal="true">
      <div
        className="dialog-card quick-paper-modal"
        style={{ maxWidth: '680px', width: '92%' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dialog-heading">
          <div>
            <div className="eyebrow">1-CLICK GUIDED TEST MAKER · BEAT THE BLANK PAGE</div>
            <h2>Generate complete paper from scratch</h2>
            <p>
              AI writes level-calibrated questions, section TBAs, hierarchical numbering (1.1, 1.2), and step markschemes in seconds.
            </p>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="quick-presets-strip" style={{ marginBottom: '16px' }}>
          <small style={{ fontWeight: 600, color: 'var(--ink-muted)', display: 'block', marginBottom: '6px' }}>
            Instant Presets (1-Click)
          </small>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            {[
              {
                label: 'Kindergarten / PYP Inquiry',
                topic: 'Seasons, Weather & Living Things',
                subjectName: 'Primary Inquiry',
                board: 'IB' as CurriculumBoard,
                programme: 'IB PYP',
                stakes: 'Practice',
                difficulty: 'balanced',
                count: 6,
              },
              {
                label: 'Olympiad/Toughest IB Physics HL',
                topic: 'Wave Phenomena, Doppler Effect & Gravitational Fields',
                subjectName: 'Physics',
                board: 'IB' as CurriculumBoard,
                programme: 'IB DP HL',
                stakes: 'Final Exam',
                difficulty: 'toughest',
                count: 8,
              },
              {
                label: 'Cambridge IGCSE Bio Paper 4',
                topic: 'Enzymes, Diffusion & Gas Exchange Mechanisms',
                subjectName: 'Biology',
                board: 'Cambridge' as CurriculumBoard,
                programme: 'Cambridge IGCSE / O-Level',
                stakes: 'SA',
                difficulty: 'rigorous',
                count: 8,
              },
              {
                label: 'CBSE Class 10 Math Competency',
                topic: 'Quadratic Equations & Arithmetic Progressions',
                subjectName: 'Mathematics',
                board: 'CBSE' as CurriculumBoard,
                programme: 'CBSE Class 10 Board',
                stakes: 'SA',
                difficulty: 'rigorous',
                count: 10,
              },
              {
                label: 'IB Economics Market Failure',
                topic: 'Negative Externalities, Carbon Tax & Deadweight Loss',
                subjectName: 'Economics',
                board: 'IB' as CurriculumBoard,
                programme: 'MYP 4–5',
                stakes: 'FA',
                difficulty: 'rigorous',
                count: 6,
              },
            ].map((preset, idx) => (
              <button
                key={idx}
                type="button"
                className="text-button"
                style={{
                  fontSize: '12px',
                  padding: '4px 8px',
                  background: 'var(--soft)',
                  borderRadius: '6px',
                  border: '1px solid var(--line)',
                }}
                onClick={() => applyPreset(preset)}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        {errorNotice && <Notice tone="error">{errorNotice}</Notice>}

        <form onSubmit={generateAndCreate} className="stack-form">
          <Field label="Assessment Topic or Unit">
            <input
              required
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. Plate Tectonics & Continental Drift"
              maxLength={120}
              disabled={busy}
            />
          </Field>

          <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
            <Field label="Subject">
              <input
                value={subjectName}
                onChange={(e) => setSubjectName(e.target.value)}
                placeholder="e.g. Science, Economics, History"
                maxLength={80}
                disabled={busy}
              />
            </Field>

            <Field label="Curriculum Board">
              <select
                value={board}
                onChange={(e) => {
                  const next = e.target.value as CurriculumBoard;
                  setBoard(next);
                  setProgramme(defaultProgrammeForBoard(next));
                }}
                disabled={busy}
              >
                <option value="IB">IB (PYP / MYP / DP)</option>
                <option value="Cambridge">Cambridge (IGCSE / A-Level)</option>
                <option value="CBSE">CBSE (Class 10 / 12)</option>
                <option value="Universal">Universal / Early Years</option>
              </select>
            </Field>

            <Field label="Grade / Programme Level">
              <select value={programme} onChange={(e) => setProgramme(e.target.value)} disabled={busy}>
                {IB_PROGRAMMES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
            <Field label="Stakes">
              <select value={stakes} onChange={(e) => setStakes(e.target.value)} disabled={busy}>
                <option value="Practice">Practice</option>
                <option value="FA">Formative (FA)</option>
                <option value="SA">Summative (SA)</option>
                <option value="Final Exam">Final Exam</option>
                <option value="Term End">Term End Assessment</option>
              </select>
            </Field>

            <Field label="Target Rigor">
              <select value={difficulty} onChange={(e) => setDifficulty(e.target.value)} disabled={busy}>
                <option value="balanced">Balanced / Age-Appropriate</option>
                <option value="rigorous">Rigorous Upper-Band</option>
                <option value="toughest">Toughest / Olympiad Level</option>
              </select>
            </Field>

            <Field label="Question Count">
              <select
                value={questionCount}
                onChange={(e) => setQuestionCount(Number(e.target.value))}
                disabled={busy}
              >
                <option value={4}>4 Questions (Quick quiz)</option>
                <option value={6}>6 Questions (Short paper)</option>
                <option value={8}>8 Questions (Standard paper)</option>
                <option value={12}>12 Questions (Full exam)</option>
                <option value={16}>16 Questions (Extended exam)</option>
              </select>
            </Field>
          </div>

          <div className="dialog-actions" style={{ marginTop: '16px' }}>
            <Button type="button" variant="quiet" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !topic.trim()}>
              <Sparkles size={16} />
              {busy ? 'Synthesizing Full Paper with AI…' : '1-Click Synthesize & Publish Paper'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

