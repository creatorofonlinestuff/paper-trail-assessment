import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  FilePlus2,
  Layers,
  Link2,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { WorkspaceClient, getInMemoryAuthSession } from '../lib/cloudClient';
import { auth } from '../lib/firebase';
import {
  AssessmentBlueprint,
  BlueprintStyle,
  buildAssessmentBlueprint,
  updateBlueprintSlotMarks,
} from '../lib/blueprintEngine';
import {
  detectConstraintConflicts,
  parseWrittenInstructions,
  validateBlueprintCompliance,
  type FeasibilityAlternative,
} from '../lib/instructionSpecParser';
import { IB_FAST_PAPER_GLOBAL_CONTEXTS } from '../lib/examBlueprint';
import { auditPaperAuthenticity, buildHyperRealisticPaperBrief } from '../lib/boardAuthenticity';
import { buildQualityRepairInstruction, validatePaperQuality } from '../lib/paperQuality';
import { Button, Field, Notice } from './UI';

async function getAuthHeaders(): Promise<Record<string, string>> {
  try {
    const mem = getInMemoryAuthSession();
    if (mem?.token) return { Authorization: `Bearer ${mem.token}` };
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken();
      if (token) return { Authorization: `Bearer ${token}` };
    }
  } catch {}
  return {};
}

const MARK_PRESETS = [24, 40, 50, 72, 80, 100];

export function BlueprintPaperStudio({
  workspace,
  subjects = [],
  criteria = [],
  languageLabel = 'English · British',
  onInsertDraftQuestions,
}: {
  workspace?: WorkspaceClient;
  subjects?: Array<{ id: string; name: string; parent_id?: string | null; curriculum?: string }>;
  criteria?: Array<{ id: string; subject_id?: string; name: string; max_level?: number; descriptor?: string }>;
  languageLabel?: string;
  onInsertDraftQuestions?: (
    questions: any[],
    meta?: { title?: string; subject?: string },
  ) => void;
}) {
  const rootSubjects = useMemo(
    () => subjects.filter((s) => !s.parent_id),
    [subjects],
  );
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>(rootSubjects[0]?.id || '');
  const [customSubject, setCustomSubject] = useState(rootSubjects[0]?.name || 'Biology');
  const [programme, setProgramme] = useState('IB MYP / DP');
  const [unitFocus, setUnitFocus] = useState('');
  const [globalContext, setGlobalContext] = useState<string>(
    IB_FAST_PAPER_GLOBAL_CONTEXTS[0] || 'Scientific and technical innovation',
  );
  const [targetMarks, setTargetMarks] = useState<number>(72);
  const [style, setStyle] = useState<BlueprintStyle>('mock_exam');
  const [showSlotEdits, setShowSlotEdits] = useState(false);
  const [writtenInstructions, setWrittenInstructions] = useState('');
  const [maxMarksCapOverride, setMaxMarksCapOverride] = useState<number | null>(null);
  const [dismissedMismatchMark, setDismissedMismatchMark] = useState<number | null>(null);
  const [preferredProvider, setPreferredProvider] = useState<string>('auto');
  const [routingStrategy, setRoutingStrategy] = useState<string>('auto_performance');
  const [gatewayProviders, setGatewayProviders] = useState<
    Array<{
      id: string;
      label: string;
      configured: boolean;
      available?: boolean;
      healthScore?: number;
      model: string;
      avgLatencyMs?: number | null;
    }>
  >([]);
  const [autoBusy, setAutoBusy] = useState(false);
  const [lastAutoDraft, setLastAutoDraft] = useState<{
    paperTitle: string;
    exactTotalMarks: number;
    durationMinutes: number;
    provider: string;
    model: string;
    fallbackNotice?: string;
    layoutSummary: Array<{ sectionTitle: string; marks: number; estimatedMinutes: number; taskCount: number }>;
    diffSummary: string[];
    authenticity?: ReturnType<typeof auditPaperAuthenticity>;
    quality?: ReturnType<typeof validatePaperQuality>;
    questions: any[];
  } | null>(null);
  const [refinementText, setRefinementText] = useState('');

  const [allResources, setAllResources] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'info' | 'success' | 'error'>('info');

  useEffect(() => {
    let active = true;
    fetch('/api/ai/gateway/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (active && Array.isArray(d?.providers)) {
          setGatewayProviders(d.providers);
          if (d?.routingPolicy?.strategy) setRoutingStrategy(d.routingPolicy.strategy);
          if (d?.routingPolicy?.pinnedProvider) setPreferredProvider(d.routingPolicy.pinnedProvider);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!workspace) return;
    let active = true;
    workspace
      .listResources()
      .then((res) => {
        if (active) setAllResources(res.resources || []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [workspace]);

  const activeSubject = useMemo(
    () => rootSubjects.find((s) => s.id === selectedSubjectId) || null,
    [rootSubjects, selectedSubjectId],
  );

  const activeSubjectName = activeSubject?.name || customSubject || 'Biology';

  const syncedCriteria = useMemo(() => {
    if (!activeSubject) return criteria.slice(0, 6);
    const matching = criteria.filter((c) => c.subject_id === activeSubject.id);
    return matching.length > 0 ? matching : criteria.slice(0, 4);
  }, [activeSubject, criteria]);

  const syncedResources = useMemo(() => {
    if (!activeSubject) return allResources;
    const matching = allResources.filter((r) => r.subject_id === activeSubject.id);
    return matching.length > 0 ? matching : allResources.slice(0, 6);
  }, [activeSubject, allResources]);

  const parsedSpec = useMemo(
    () => parseWrittenInstructions(writtenInstructions),
    [writtenInstructions],
  );

  const parsedStructureOptions = useMemo(
    () => ({
      sectionRequests: parsedSpec.detectedSections,
      requestedQuestionCount: parsedSpec.detectedQuestionCount,
      marksPerQuestion: parsedSpec.detectedMarksPerQuestion,
      minMarksPerQuestion: parsedSpec.minMarksPerQuestion,
      maxMarksPerQuestion: maxMarksCapOverride ?? parsedSpec.maxMarksPerQuestion,
    }),
    [parsedSpec, maxMarksCapOverride],
  );

  const [blueprint, setBlueprint] = useState<AssessmentBlueprint>(() =>
    buildAssessmentBlueprint({
      subjectName: activeSubjectName,
      programme,
      globalContext,
      unitFocus,
      targetTotalMarks: 72,
      style: 'mock_exam',
      criteria: syncedCriteria,
      resources: syncedResources,
    }),
  );

  // Auto-sync blueprint whenever subject, target marks, style, criteria, resources, or GC change!
  useEffect(() => {
    setBlueprint(
      buildAssessmentBlueprint({
        subjectName: activeSubjectName,
        programme: activeSubject?.curriculum || programme,
        globalContext,
        unitFocus,
        targetTotalMarks: targetMarks,
        style,
        criteria: syncedCriteria,
        resources: syncedResources.map((r) => ({
          id: r.id,
          title: r.title || r.filename || 'Resource',
          category: r.category || 'resource',
          academic_year: r.academic_year || '',
          extracted_text: r.extracted_text || '',
        })),
        ...parsedStructureOptions,
      }),
    );
  }, [
    activeSubjectName,
    activeSubject?.curriculum,
    programme,
    globalContext,
    unitFocus,
    targetMarks,
    style,
    syncedCriteria,
    syncedResources,
    parsedStructureOptions,
  ]);

  const activeConflicts = useMemo(() => {
    const raw = detectConstraintConflicts({
      spec: parsedSpec,
      uiTargetMarks: targetMarks,
      uiDurationMin: blueprint.durationMinutes,
    });
    return raw.filter((c) => {
      if (c.id === 'mark-mismatch' && dismissedMismatchMark === parsedSpec.detectedMarks) {
        return false;
      }
      return true;
    });
  }, [parsedSpec, targetMarks, blueprint.durationMinutes, dismissedMismatchMark]);

  const blockingConflicts = useMemo(
    () => activeConflicts.filter((c) => c.severity === 'error'),
    [activeConflicts],
  );

  const complianceChecks = useMemo(
    () =>
      validateBlueprintCompliance({
        blueprint,
        spec: parsedSpec,
        maxMarksOverride: maxMarksCapOverride,
        syncedResourceCount: syncedResources.length,
      }),
    [blueprint, parsedSpec, maxMarksCapOverride, syncedResources.length],
  );

  const applyConflictAlternative = (alt: FeasibilityAlternative) => {
    if (alt.action.type === 'set_marks') {
      const next = Math.max(10, Math.min(200, alt.action.value));
      setTargetMarks(next);
      setDismissedMismatchMark(parsedSpec.detectedMarks);
      setNotice(`Synced target total to exact ${next} marks.`);
      setNoticeTone('success');
    } else if (alt.action.type === 'set_max_per_q') {
      setMaxMarksCapOverride(alt.action.value);
      setWrittenInstructions((prev) =>
        prev.replace(/(?:max(?:imum)?|exceed|over)\s*\d+\s*marks?/i, `max ${alt.action.value} marks`),
      );
      setNotice(`Raised per-question ceiling to ${alt.action.value} marks so ${targetMarks} marks is feasible.`);
      setNoticeTone('info');
    } else if (alt.action.type === 'set_question_count') {
      setWrittenInstructions((prev) =>
        prev.replace(/\b\d+\s*(?:questions?|qs|items?)\b/i, `${alt.action.value} questions`),
      );
      setNotice(`Updated instruction count to ${alt.action.value} questions.`);
      setNoticeTone('info');
    } else if (alt.action.type === 'set_duration') {
      setWrittenInstructions((prev) =>
        prev.replace(/\b\d+\s*(?:min|mins|minutes?)\b/i, `${alt.action.value} min`),
      );
      setBlueprint((prev) => ({ ...prev, durationMinutes: alt.action.value }));
      setNotice(`Adjusted exam duration to recommended ${alt.action.value} min.`);
      setNoticeTone('info');
    }
  };

  const handleGatewayPolicyChange = async (nextProvider: string, nextStrategy: string) => {
    setPreferredProvider(nextProvider);
    setRoutingStrategy(nextStrategy);
    try {
      const resp = await fetch('/api/ai/gateway/policy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pinnedProvider: nextProvider,
          strategy: nextStrategy,
        }),
      });
      if (resp.ok) {
        const d = await resp.json();
        if (Array.isArray(d?.providers)) setGatewayProviders(d.providers);
      }
    } catch {}
  };

  const composeHyperRealisticBrief = () =>
    buildHyperRealisticPaperBrief({
      subject: activeSubjectName,
      programme: activeSubject?.curriculum || programme,
      targetMarks,
      durationMinutes: parsedSpec.detectedDurationMin || blueprint.durationMinutes,
      criteria: syncedCriteria.map((c) => ({ name: c.name, max_level: c.max_level })),
      unitFocus,
      globalContext,
    });

  /**
   * Attach AI-generated figures to one-click papers. Only questions the model
   * explicitly flagged as diagram-worthy get an image, and at most two are
   * rendered per paper so a one-click build stays fast.
   */
  const enrichQuestionsWithFigures = async (
    questions: any[],
    meta: { subject?: string; programme?: string },
  ) => {
    if (!Array.isArray(questions) || questions.length === 0) return questions;
    const targets = questions
      .map((question, index) => {
        if (!question || typeof question !== 'object') return null;
        if (String(question.image_data_url || '').trim()) return null;
        const prompt = String(question.image_prompt || question.diagram_topic || '').trim();
        if (question.needs_diagram !== true && prompt.length < 12) return null;
        return {
          question,
          prompt: (prompt || String(question.prompt || '')).slice(0, 600),
          seed: index,
        };
      })
      .filter((target): target is { question: any; prompt: string; seed: number } => Boolean(target))
      .slice(0, 2);
    if (targets.length === 0) return questions;

    await Promise.all(
      targets.map(async ({ question, prompt, seed }) => {
        try {
          const headers = await getAuthHeaders();
          const resp = await fetch('/api/ai/generate-image', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify({
              prompt,
              subject: meta.subject || '',
              gradeLevel: meta.programme || '',
              seed,
              aspect: 'landscape',
              timeoutMs: 20_000,
            }),
          });
          const data = await resp.json().catch(() => ({}));
          const imageDataUrl = String(data?.imageDataUrl || '').trim();
          if (!resp.ok || !/^data:image\/|^https?:\/\//i.test(imageDataUrl)) return;
          question.image_data_url = imageDataUrl;
          question.media_caption = String(question.media_caption || `Figure: ${prompt}`).slice(0, 240);
          question.media_placement = String(question.media_placement || 'question');
          question.split_stimulus = true;
        } catch {
          // Figures are an enhancement; never block the one-click paper.
        }
      }),
    );
    return questions;
  };

  const handleAutonomousBriefGenerate = async (isRefinement = false, briefOverride = '') => {
    const effectiveBrief =
      briefOverride.trim() ||
      writtenInstructions.trim() ||
      composeHyperRealisticBrief();

    const effectiveMarks =
      parsedSpec.detectedMarks !== null && dismissedMismatchMark !== parsedSpec.detectedMarks
        ? parsedSpec.detectedMarks
        : targetMarks;

    if (effectiveMarks !== targetMarks) {
      setTargetMarks(effectiveMarks);
      setDismissedMismatchMark(effectiveMarks);
    }

    setAutoBusy(true);
    setNotice('');
    try {
      const headers = await getAuthHeaders();
      const resourceExcerpts = syncedResources
        .filter((r) => String(r.extracted_text || '').trim().length > 0)
        .slice(0, 8)
        .map((r) => ({
          title: r.title || r.filename || 'Resource',
          category: r.category || 'resource',
          excerpt: String(r.extracted_text || '').slice(0, 1100),
        }));
      const resourceTitles = syncedResources
        .slice(0, 40)
        .map((r) => `${r.title || r.filename || 'Resource'} (${r.category || 'file'})`);

      const resp = await fetch('/api/ai/autonomous-paper', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          brief: effectiveBrief,
          subjectName: activeSubjectName,
          programme: activeSubject?.curriculum || programme,
          globalContext,
          languageLabel,
          stakesLabel: parsedSpec.stakesLabel,
          targetTotalMarks: effectiveMarks,
          durationMinutes: parsedSpec.detectedDurationMin || blueprint.durationMinutes,
          sections: parsedSpec.detectedSections,
          questionCount: parsedSpec.detectedQuestionCount,
          marksPerQuestion: parsedSpec.detectedMarksPerQuestion,
          minMarksPerQuestion: parsedSpec.minMarksPerQuestion,
          maxMarksPerQuestion: maxMarksCapOverride ?? parsedSpec.maxMarksPerQuestion,
          criteria: syncedCriteria.map((c) => ({ name: c.name, max_level: c.max_level })),
          resourceExcerpts,
          resourceTitles,
          preferredProvider,
          routingStrategy,
          refinementInstruction: isRefinement ? refinementText.trim() : '',
          previousQuestions: isRefinement && lastAutoDraft ? lastAutoDraft.questions : [],
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !Array.isArray(data.questions)) {
        throw new Error(data?.error || 'Could not generate autonomous paper right now.');
      }
      const authenticity = auditPaperAuthenticity(data.questions, {
        expectedTotalMarks: Number(data.exactTotalMarks) || undefined,
        expectedCriteria: syncedCriteria
          .map((c) => c.name)
          .filter((name) => /criterion\s*[a-d]\b/i.test(name)),
        requireStimulus: true,
      });
      const quality = validatePaperQuality(data.questions, {
        expectedTotalMarks: Number(data.exactTotalMarks) || undefined,
      });
      setNotice('Paper generated. Rendering figures…');
      await enrichQuestionsWithFigures(data.questions, {
        subject: activeSubjectName,
        programme: activeSubject?.curriculum || programme,
      });
      setLastAutoDraft({
        paperTitle: data.paperTitle,
        exactTotalMarks: data.exactTotalMarks,
        durationMinutes: data.durationMinutes,
        provider: data.provider,
        model: data.model,
        fallbackNotice: data.fallbackNotice,
        layoutSummary: Array.isArray(data.layoutSummary) ? data.layoutSummary : [],
        diffSummary: Array.isArray(data.diffSummary) ? data.diffSummary : [],
        authenticity,
        quality,
        questions: data.questions,
      });
      if (isRefinement) setRefinementText('');

      if (onInsertDraftQuestions) {
        onInsertDraftQuestions(data.questions, {
          title: data.paperTitle,
          subject: activeSubjectName,
        });
      }
      setNotice(
        `Autonomously built "${data.paperTitle}" — ${data.questions.length} tasks totalling EXACTLY ${data.exactTotalMarks} marks via ${data.provider} (${data.model}).${data.fallbackNotice ? ` ${data.fallbackNotice}` : ''}`,
      );
      setNoticeTone('success');

      // Refresh live provider health scores
      fetch('/api/ai/gateway/status')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (Array.isArray(d?.providers)) setGatewayProviders(d.providers);
        })
        .catch(() => {});
    } catch (err) {
      setNotice(
        `${err instanceof Error ? err.message : 'Autonomous AI generation unavailable.'} You can also click "Open exact scaffold (0 quota)" below.`,
      );
      setNoticeTone('info');
    } finally {
      setAutoBusy(false);
    }
  };

  const handleGenerateFullPaper = async (useOfflineScaffoldOnly = false) => {
    if (blockingConflicts.length > 0) {
      setNotice(`Resolve instruction conflict first: ${blockingConflicts[0].title}`);
      setNoticeTone('error');
      return;
    }
    if (blueprint.validationIssues.length > 0) {
      setNotice(`Fix blueprint total first: ${blueprint.validationIssues[0]}`);
      setNoticeTone('error');
      return;
    }

    const buildLocalScaffold = () => {
      let pos = 1;
      return blueprint.sections.flatMap((sec) =>
        sec.slots.map((slot) => {
          const isMcq = slot.questionType === 'multiple_choice';
          const builderType = isMcq
            ? 'multiple_choice'
            : slot.questionType === 'extended' || slot.marks >= 8
              ? 'long'
              : 'short';
          return {
            position: pos++,
            slot_id: slot.slotId,
            section_label: sec.title,
            question_type: builderType,
            prompt: `[${slot.slotId} · ${sec.title}]\n${slot.commandWord} key principles in ${slot.focusTopic} with reference to "${blueprint.globalContext}".\n${slot.linkedResources.length ? `Reference material: ${slot.linkedResources.join(', ')}.` : ''}`,
            marks: slot.marks,
            max_marks: slot.marks,
            command_term: slot.commandWord,
            criterion_label: slot.criterionName,
            ...(isMcq
              ? {
                  options: ['A) Option 1', 'B) Option 2', 'C) Option 3', 'D) Option 4'],
                  answer_key: 'A',
                }
              : {
                  answer_key: `Allocate ${slot.marks} raw points aligned to ${slot.criterionName} (${slot.aoTag}).`,
                }),
            rubric: `${slot.criterionName} · ${slot.aoTag} · ${slot.marks} pts total.`,
            marking_notes: slot.traceabilityNote,
            topic: slot.focusTopic,
          };
        }),
      );
    };

    if (useOfflineScaffoldOnly) {
      const qs = buildLocalScaffold();
      onInsertDraftQuestions?.(qs, { title: blueprint.title, subject: blueprint.subjectName });
      setNotice(`Loaded exact ${blueprint.actualTotalMarks}-mark structured paper scaffold into Builder (0 AI quota used).`);
      setNoticeTone('success');
      return;
    }

    setBusy(true);
    setNotice('');
    try {
      const headers = await getAuthHeaders();
      const resourceExcerpts = syncedResources.slice(0, 6).map((r) => ({
        title: r.title || r.filename || 'Resource',
        category: r.category || 'resource',
        excerpt: String(r.extracted_text || '').slice(0, 1200),
      }));
      const requiredTaskTypes = [
        parsedSpec.requireGraphQuestion ? 'graph/data interpretation question' : '',
        parsedSpec.requirePracticalQuestion ? 'practical/experimental skills question' : '',
        parsedSpec.requireMcq ? 'multiple-choice recall section' : '',
        parsedSpec.requireExtendedEssay ? 'extended evaluative essay' : '',
      ].filter(Boolean);

      const resp = await fetch('/api/ai/generate-from-blueprint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          blueprint,
          resourceExcerpts,
          languageLabel,
          preferredProvider,
          writtenInstructions,
          stakesLabel: parsedSpec.stakesLabel,
          forbiddenTopics: parsedSpec.forbiddenTopics,
          requiredTaskTypes,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data?.error || 'Could not generate questions right now.');
      }
      const qs = Array.isArray(data.questions) ? data.questions : [];
      if (qs.length > 0) {
        setNotice('Questions generated. Rendering figures…');
        await enrichQuestionsWithFigures(qs, {
          subject: blueprint.subjectName,
          programme: activeSubject?.curriculum || programme,
        });
      }
      if (qs.length > 0 && onInsertDraftQuestions) {
        onInsertDraftQuestions(qs, {
          title: data.paperTitle || blueprint.title,
          subject: blueprint.subjectName,
        });
      }
      const via = data.provider ? ` via ${data.provider}${data.fallbackTriggered ? ' (auto-fallback)' : ''}` : '';
      setNotice(
        `Generated ${qs.length} synced questions totalling EXACTLY ${data.exactTotalMarks ?? blueprint.actualTotalMarks} marks${via} — opened in Paper Builder!`,
      );
      setNoticeTone('success');
    } catch (err) {
      setNotice(
        `${err instanceof Error ? err.message : 'AI generation unavailable.'} You can also click "Open exact scaffold (0 quota)" to load all ${blueprint.actualTotalMarks} validated marks into Builder immediately.`,
      );
      setNoticeTone('info');
    } finally {
      setBusy(false);
    }
  };

  const totalSlots = blueprint.sections.reduce((acc, s) => acc + s.slots.length, 0);

  return (
    <div className="card blueprint-studio-card">
      <div className="card-head-inline">
        <div>
          <div className="eyebrow">ONE-CLICK SYNCED PAPER GENERATOR · EXACT MARK GUARANTEE</div>
          <h3>Blueprint before questions — no manual section entry</h3>
          <p className="muted-copy">
            Automatically syncs with your uploaded resources, marking criteria, and Global Context. A 72-mark exam
            always sums to <strong>exact 72 marks</strong> across realistic progressive sections.
          </p>
        </div>
        <div className="blueprint-sync-summary">
          <span><BookOpen size={13} /> {syncedResources.length} resource{syncedResources.length === 1 ? '' : 's'} synced</span>
          <span><Layers size={13} /> {syncedCriteria.length || 4} criteria</span>
        </div>
      </div>

      {notice && (
        <Notice tone={noticeTone} onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}

      {/* Written Instructions + Automatic Constraint & Stakes Parser */}
      <div className="constraint-spec-box">
        <div className="constraint-spec-head">
          <label htmlFor="bp-written-spec">
            <strong>Written exam instructions &amp; hard constraints</strong>
          </label>
          <span className="stakes-inline-tag" title={parsedSpec.stakesReason}>
            Stakes: <strong>{parsedSpec.stakesLabel}</strong>
          </span>
        </div>
        <textarea
          id="bp-written-spec"
          rows={2}
          value={writtenInstructions}
          onChange={(e) => {
            setWrittenInstructions(e.target.value);
            setDismissedMismatchMark(null);
          }}
          placeholder='e.g. "Create a 72-mark Paper 2 mock in 90 min on 3.1 and 3.3. Max 12 marks per question. Include 1 graph question and 1 practical question. Exclude genetics."'
        />
        {writtenInstructions.trim().length > 0 && (
          <div className="constraint-parsed-summary">
            {parsedSpec.detectedMarks !== null && (
              <span>Detected total: <strong>{parsedSpec.detectedMarks} pts</strong></span>
            )}
            {parsedSpec.detectedDurationMin !== null && (
              <span>Duration: <strong>{parsedSpec.detectedDurationMin} min</strong></span>
            )}
            {parsedSpec.maxMarksPerQuestion !== null && (
              <span>Max/Q: <strong>{parsedSpec.maxMarksPerQuestion} pts</strong></span>
            )}
            {parsedSpec.detectedQuestionCount !== null && (
              <span>Questions: <strong>{parsedSpec.detectedQuestionCount}</strong></span>
            )}
            {parsedSpec.detectedSections.map((section) => (
              <span key={section.code}>
                {section.title}: <strong>{section.questionCount ?? '?'} Q</strong>
                {section.marks != null ? ` · ${section.marks} pts` : ''}
              </span>
            ))}
            {parsedSpec.requireGraphQuestion && <span>+ Graph item</span>}
            {parsedSpec.requirePracticalQuestion && <span>+ Practical item</span>}
            {parsedSpec.forbiddenTopics.length > 0 && (
              <span>Exclude: <strong>{parsedSpec.forbiddenTopics.join(', ')}</strong></span>
            )}
          </div>
        )}
        {activeConflicts.map((conflict) => (
          <div
            key={conflict.id}
            className={`constraint-conflict-card ${conflict.severity}`}
            role="alert"
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 600 }}>
              <AlertTriangle size={14} /> {conflict.title}
            </div>
            <p className="muted-copy" style={{ margin: '0.2rem 0 0.45rem', fontSize: '0.79rem' }}>
              {conflict.detail}
            </p>
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
              {conflict.alternatives.map((alt) => (
                <button
                  key={alt.id}
                  type="button"
                  className="conflict-resolve-btn"
                  onClick={() => applyConflictAlternative(alt)}
                >
                  {alt.label}
                </button>
              ))}
            </div>
          </div>
        ))}
        <div className="constraint-spec-actions">
          <small className="muted-copy">
            Write your exact task structure (e.g. Listening 24m + Reading 24m + Compare/Contrast 8m + Writing 24m) and let the backend design the layout automatically — no manual section editing required.
          </small>
          <Button
            type="button"
            variant="secondary"
            disabled={autoBusy || busy}
            onClick={() => void handleAutonomousBriefGenerate(false, composeHyperRealisticBrief())}
            title="One click: full stimulus package, data tables, case studies, board-style questions and criterion-wise marking"
          >
            <Sparkles size={14} /> 1-Click Hyper-Realistic Paper
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={autoBusy || busy}
            onClick={() => void handleAutonomousBriefGenerate(false)}
          >
            <Sparkles size={14} />
            {autoBusy
              ? 'Designing & authoring full paper…'
              : `1-Click Autonomous Paper (${parsedSpec.detectedMarks ?? targetMarks} marks)`}
          </Button>
        </div>
        {lastAutoDraft && (
          <div className="autonomous-draft-banner">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem' }}>
              <strong>
                Auto-layout built: {lastAutoDraft.paperTitle} ({lastAutoDraft.exactTotalMarks} marks · {lastAutoDraft.durationMinutes} min)
              </strong>
              <small className="muted-copy">
                {lastAutoDraft.provider} · {lastAutoDraft.model}
              </small>
            </div>
            {lastAutoDraft.layoutSummary.length > 0 && (
              <div className="autonomous-layout-chips">
                {lastAutoDraft.layoutSummary.map((sec, idx) => (
                  <span key={idx}>
                    <strong>{sec.sectionTitle}</strong>: {sec.marks}m (~{sec.estimatedMinutes} min)
                  </span>
                ))}
              </div>
            )}
            {lastAutoDraft.authenticity && (
              <div className="autonomous-layout-chips">
                <span>
                  <strong>Authenticity</strong>: {lastAutoDraft.authenticity.score}/100
                </span>
                <span>
                  <strong>Stimuli</strong>: {lastAutoDraft.authenticity.stats.withStimulus}/
                  {lastAutoDraft.authenticity.stats.gradableCount}
                </span>
                <span>
                  <strong>Data tables</strong>: {lastAutoDraft.authenticity.stats.dataTables}
                </span>
                <span>
                  <strong>Case studies</strong>: {lastAutoDraft.authenticity.stats.caseStudies}
                </span>
                {lastAutoDraft.authenticity.stats.criteriaCovered.length > 0 && (
                  <span>
                    <strong>Criteria</strong>: {lastAutoDraft.authenticity.stats.criteriaCovered.join(', ')}
                  </span>
                )}
              </div>
            )}
            {lastAutoDraft.quality && (
              <div className="autonomous-layout-chips">
                <span>
                  <strong>Quality</strong>: {lastAutoDraft.quality.score}/100
                </span>
                <span>
                  <strong>Higher-order</strong>: {lastAutoDraft.quality.stats.higherOrderCount}/
                  {lastAutoDraft.quality.stats.gradableCount}
                </span>
                <span>
                  <strong>Stimulus-anchored</strong>: {lastAutoDraft.quality.stats.stimulusAnchored}
                </span>
                <span>
                  <strong>Recall-only</strong>: {lastAutoDraft.quality.stats.recallOnlyCount}
                </span>
              </div>
            )}
            {lastAutoDraft.authenticity && lastAutoDraft.authenticity.issues.length > 0 && (
              <ul className="autonomous-diff-list">
                {lastAutoDraft.authenticity.issues.slice(0, 4).map((issue) => (
                  <li key={issue.code}>{issue.message}</li>
                ))}
              </ul>
            )}
            {lastAutoDraft.quality && lastAutoDraft.quality.issues.length > 0 && (
              <ul className="autonomous-diff-list">
                {lastAutoDraft.quality.issues.slice(0, 4).map((issue, index) => (
                  <li key={`${issue.code}-${index}`}>{issue.message}</li>
                ))}
              </ul>
            )}
            {lastAutoDraft.diffSummary.length > 0 && (
              <ul className="autonomous-diff-list">
                {lastAutoDraft.diffSummary.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            )}
            <div className="autonomous-refine-row">
              <input
                type="text"
                value={refinementText}
                onChange={(e) => setRefinementText(e.target.value)}
                placeholder='Refine conversationally, e.g. "Make Task 5 harder, move 4 marks from Writing to Reading, keep total 72"'
              />
              <Button
                type="button"
                variant="secondary"
                disabled={autoBusy || !refinementText.trim()}
                onClick={() => void handleAutonomousBriefGenerate(true)}
              >
                <RefreshCw size={13} /> {autoBusy ? 'Rebalancing…' : 'Refine & keep total'}
              </Button>
              {(lastAutoDraft.authenticity || lastAutoDraft.quality) && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={autoBusy}
                  onClick={() => {
                    const audit = lastAutoDraft.authenticity;
                    const issues = (audit?.issues || []).slice(0, 4).map((issue) => issue.message);
                    const fixes = (audit?.suggestions || []).slice(0, 4);
                    const qualityFix = lastAutoDraft.quality
                      ? buildQualityRepairInstruction(lastAutoDraft.quality)
                      : '';
                    setRefinementText(
                      [
                        qualityFix,
                        issues.length ? `Authenticity issues: ${issues.join(' ')}` : '',
                        fixes.length ? `Apply: ${fixes.join(' ')}` : '',
                      ]
                        .filter(Boolean)
                        .join(' '),
                    );
                  }}
                >
                  <RefreshCw size={13} /> Prepare repair
                </Button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Multi-Provider AI Gateway Routing Strip (Dynamic Performance & Availability) */}
      {gatewayProviders.length > 0 && (
        <div className="gateway-route-strip">
          <div className="gateway-providers-list">
            <span className="eyebrow" style={{ margin: 0 }}>AI GATEWAY</span>
            {gatewayProviders.map((p) => (
              <span
                key={p.id}
                className={'gateway-provider-tag ' + (p.configured ? (p.available === false ? 'cool' : 'live') : 'off')}
                title={`${p.label} (${p.model}) · Health ${p.healthScore ?? 90}/100${p.avgLatencyMs ? ` · Avg ${p.avgLatencyMs}ms` : ''} — ${p.configured ? 'Configured & ready' : 'Add server env var to enable fallback'}`}
              >
                <span className="gw-dot" />
                {p.label
                  .replace('Google ', '')
                  .replace('Anthropic ', '')
                  .replace('Local Deterministic Engine', 'Local')}
                {p.configured && typeof p.healthScore === 'number' && (
                  <em className="gw-score-num">{p.healthScore}</em>
                )}
              </span>
            ))}
          </div>
          <label className="gateway-route-select">
            <span>Switch:</span>
            <select
              value={preferredProvider === 'auto' ? `strategy:${routingStrategy}` : preferredProvider}
              onChange={(e) => {
                const v = e.target.value;
                if (v.startsWith('strategy:')) {
                  void handleGatewayPolicyChange('auto', v.replace('strategy:', ''));
                } else {
                  void handleGatewayPolicyChange(v, 'pinned');
                }
              }}
            >
              <option value="strategy:auto_performance">Auto · Best performance</option>
              <option value="strategy:availability_first">Auto · Availability first</option>
              {gatewayProviders
                .filter((p) => p.id !== 'local' && p.configured)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    Prefer {p.label} ({p.model})
                  </option>
                ))}
            </select>
          </label>
        </div>
      )}

      <div className="blueprint-controls-grid">
        <Field label="Subject (auto-syncs criteria & vault)">
          {rootSubjects.length > 0 ? (
            <select
              value={selectedSubjectId}
              onChange={(e) => {
                setSelectedSubjectId(e.target.value);
                const found = rootSubjects.find((s) => s.id === e.target.value);
                if (found) setCustomSubject(found.name);
              }}
            >
              {rootSubjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              value={customSubject}
              onChange={(e) => setCustomSubject(e.target.value)}
              placeholder="e.g. Biology"
            />
          )}
        </Field>
        <Field label="Unit / topic focus (optional)">
          <input
            type="text"
            value={unitFocus}
            onChange={(e) => setUnitFocus(e.target.value)}
            placeholder="e.g. Unit 3 · Cell Transport"
          />
        </Field>
        <Field label="Global Context / Framing Lens">
          <select value={globalContext} onChange={(e) => setGlobalContext(e.target.value)}>
            {IB_FAST_PAPER_GLOBAL_CONTEXTS.map((gc) => (
              <option key={gc} value={gc}>
                {gc}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Assessment style">
          <select value={style} onChange={(e) => setStyle(e.target.value as BlueprintStyle)}>
            <option value="mock_exam">Full Mock Exam</option>
            <option value="past_paper_sim">Past-Paper Simulation</option>
            <option value="topic_test">Topic Test</option>
            <option value="homework_sprint">Homework / Quick Sprint</option>
          </select>
        </Field>
      </div>

      <div className="blueprint-marks-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <strong style={{ fontSize: '0.84rem' }}>Target total marks:</strong>
          {MARK_PRESETS.map((m) => (
            <button
              type="button"
              key={m}
              className={'palette-mood-chip ' + (targetMarks === m ? 'selected' : '')}
              onClick={() => setTargetMarks(m)}
            >
              {m} pts
            </button>
          ))}
          <input
            type="number"
            min={10}
            max={200}
            aria-label="Custom target total marks"
            value={targetMarks}
            onChange={(e) => setTargetMarks(Math.max(10, Math.min(200, Number(e.target.value) || 10)))}
            style={{ width: 76, padding: '0.3rem 0.5rem', fontSize: '0.82rem' }}
          />
        </div>
        <div className="muted-copy" style={{ fontVariantNumeric: 'tabular-nums' }}>
          {blueprint.actualTotalMarks} / {blueprint.targetTotalMarks} marks · {blueprint.durationMinutes} min · {totalSlots} questions
        </div>
      </div>

      {/* Visual Editable Blueprint Tree */}
      <div className="blueprint-tree">
        <div className="card-head-inline" style={{ marginBottom: '0.5rem' }}>
          <div>
            <div className="eyebrow">PROPOSED BLUEPRINT · {blueprint.actualTotalMarks} MARKS · {blueprint.durationMinutes} MIN</div>
            <small className="muted-copy">{blueprint.rationaleNote}</small>
          </div>
          <div style={{ display: 'flex', gap: '0.45rem' }}>
            <Button type="button" variant="secondary" onClick={() => setShowSlotEdits((v) => !v)}>
              <SlidersHorizontal size={13} /> {showSlotEdits ? 'Done adjusting' : 'Adjust blueprint'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                setBlueprint(
                  buildAssessmentBlueprint({
                    subjectName: activeSubjectName,
                    programme: activeSubject?.curriculum || programme,
                    globalContext,
                    unitFocus,
                    targetTotalMarks: targetMarks,
                    style,
                    criteria: syncedCriteria,
                    resources: syncedResources,
                    ...parsedStructureOptions,
                  }),
                )
              }
            >
              <RefreshCw size={13} /> Reset auto-split
            </Button>
          </div>
        </div>

        {blueprint.validationIssues.length > 0 && (
          <div className="blueprint-issue-banner">
            <AlertTriangle size={14} /> {blueprint.validationIssues.join(' · ')}
          </div>
        )}

        <div className="blueprint-sections-stack">
          {blueprint.sections.map((sec) => (
            <div className="blueprint-section-box" key={sec.code}>
              <div className="blueprint-section-head">
                <strong>{sec.title}</strong>
                <span>{sec.targetMarks} marks · ~{sec.estimatedMinutes} min</span>
              </div>
              <div className="blueprint-slot-list">
                {sec.slots.map((slot) => (
                  <div className="blueprint-slot-row" key={slot.slotId}>
                    <div className="blueprint-slot-main">
                      <code>{slot.slotId}</code>
                      <span>
                        <strong>{slot.commandWord}</strong> · {slot.focusTopic}
                      </span>
                      <small className="muted-copy">
                        {slot.criterionName} ({slot.aoTag})
                        {slot.linkedResources.length > 0 && (
                          <>
                            {' · '}
                            <Link2 size={11} style={{ verticalAlign: 'middle' }} /> {slot.linkedResources.join(', ')}
                          </>
                        )}
                      </small>
                    </div>
                    <div className="blueprint-slot-marks">
                      {showSlotEdits ? (
                        <input
                          type="number"
                          min={1}
                          max={40}
                          aria-label={`${slot.slotId} marks`}
                          value={slot.marks}
                          onChange={(e) =>
                            setBlueprint((prev) =>
                              updateBlueprintSlotMarks(prev, slot.slotId, Number(e.target.value)),
                            )
                          }
                          style={{ width: 62, padding: '0.22rem 0.4rem', fontSize: '0.8rem' }}
                        />
                      ) : (
                        <strong>{slot.marks} marks</strong>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* Criteria & AO Coverage Summary */}
        <div className="blueprint-coverage-grid">
          <div className="blueprint-cov-box">
            <div className="eyebrow">CRITERIA COVERAGE</div>
            {blueprint.criteriaCoverage.map((c) => (
              <div className="blueprint-cov-line" key={c.name}>
                <span><CheckCircle2 size={12} /> {c.name}</span>
                <strong>{c.marks} pts ({c.sharePct}%)</strong>
              </div>
            ))}
          </div>
          <div className="blueprint-cov-box">
            <div className="eyebrow">ASSESSMENT OBJECTIVES (AO)</div>
            {blueprint.aoCoverage.map((a) => (
              <div className="blueprint-cov-line" key={a.ao}>
                <span><CheckCircle2 size={12} /> {a.ao}</span>
                <strong>{a.marks} pts ({a.sharePct}%)</strong>
              </div>
            ))}
          </div>
        </div>
        {/* Deterministic Pre-Generation Validator Checklist */}
        <div className="blueprint-validator-strip">
          <div className="eyebrow" style={{ marginBottom: '0.35rem' }}>
            CONSTRAINT VALIDATOR — CHECKED BEFORE GENERATION
          </div>
          <div className="blueprint-validator-grid">
            {complianceChecks.map((ck) => (
              <div key={ck.id} className={`validator-check-item ${ck.status}`}>
                {ck.status === 'pass' ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
                <span>
                  <strong>{ck.label}:</strong> {ck.detail}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="import-commit-bar">
        <span className="muted-copy">
          {blockingConflicts.length > 0 ? (
            <span className="status-text-error">
              <AlertTriangle size={13} /> Resolve instruction conflict above before generating
            </span>
          ) : blueprint.validationIssues.length === 0 ? (
            <span className="status-text-ok">
              <CheckCircle2 size={13} /> Exact sum verified: {blueprint.actualTotalMarks} marks (tolerance: 0)
            </span>
          ) : (
            <span className="status-text-error">{blueprint.validationIssues[0]}</span>
          )}
        </span>
        <div className="folder-upload-actions">
          {onInsertDraftQuestions && (
            <Button
              type="button"
              variant="secondary"
              disabled={busy || blockingConflicts.length > 0 || blueprint.validationIssues.length > 0}
              onClick={() => void handleGenerateFullPaper(true)}
            >
              <FilePlus2 size={14} /> Open exact scaffold (0 quota)
            </Button>
          )}
          <Button
            type="button"
            variant="primary"
            disabled={busy || blockingConflicts.length > 0 || blueprint.validationIssues.length > 0}
            onClick={() => void handleGenerateFullPaper(false)}
          >
            <Sparkles size={15} />
            {busy ? `Authoring ${blueprint.actualTotalMarks}-mark paper…` : `Generate ${blueprint.actualTotalMarks}-mark paper`}
          </Button>
        </div>
      </div>
    </div>
  );
}
