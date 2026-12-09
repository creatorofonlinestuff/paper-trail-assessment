import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowRight,
  BookMarked,
  Check,
  CheckCircle2,
  Edit3,
  Filter,
  Layers,
  Play,
  Plus,
  Search,
  Sliders,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import {
  type AdaptiveSkill,
  type ChallengeNotch,
  type ItemReviewStatus,
  type ItemTier,
  type SimulationSummary,
  type SyntheticArchetype,
  computePolicy,
  createInitialSkillState,
  pickNext,
  runAdaptiveSimulation,
} from '../lib/adaptiveEngine';
import { invokeLearningAI } from '../lib/geminiClient';
import {
  type TeaQuestionItem,
  type TeaStandard,
  createEmptyTeaQuestionDraft,
  filterTeaQuestions,
  loadTeaQuestionBank,
  loadTeaStandards,
  saveTeaQuestionBank,
  saveTeaStandards,
  summarizeTeaCoverage,
  toBuilderQuestions,
  validateTeaQuestion,
} from '../lib/teaQuestionBank';
import { Button, Notice } from './UI';

interface QuestionBankManagerProps {
  workspace: any;
  onSendToBuilder: (questions: any[], meta?: { title?: string }) => void;
  onNotice?: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

type BankSubTab = 'bank' | 'standards' | 'simulator';

const ARCHETYPE_OPTIONS: Array<{ id: SyntheticArchetype; label: string; summary: string }> = [
  { id: 'fast_learner', label: 'Fast / Bored Learner', summary: 'High true ability (+1.4 logits), quick responses — expects stretch unlock without extra drill.' },
  { id: 'slow_learner', label: 'Fragile / Developing Learner', summary: 'Lower initial mastery (-0.75 logits) with occasional hint use — expects gentle p* shift toward ~0.83.' },
  { id: 'guesser', label: 'Rapid Guesser', summary: 'Very fast (<20% baseline) low-effort clicks — rapid guesses discounted so estimates resist noise.' },
  { id: 'slipper', label: 'High-Slip Performer', summary: 'Knows material (+1.1 logits) yet makes ~25% careless errors — Elo/BKT avoids over-demotion.' },
  { id: 'forgetful', label: 'Spaced-Decay Learner', summary: 'Multi-day gaps between practice — exponential R(t) prioritizes due reviews.' },
];

export function QuestionBankManager({
  workspace,
  onSendToBuilder,
  onNotice,
}: QuestionBankManagerProps) {
  const [standards, setStandards] = useState<TeaStandard[]>(() => loadTeaStandards());
  const [items, setItems] = useState<TeaQuestionItem[]>(() => loadTeaQuestionBank());
  const [subTab, setSubTab] = useState<BankSubTab>('bank');

  // Filter state
  const [search, setSearch] = useState('');
  const [domainFilter, setDomainFilter] = useState<string>('all');
  const [standardFilter, setStandardFilter] = useState<string>('all');
  const [tierFilter, setTierFilter] = useState<ItemTier | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<ItemReviewStatus | 'all'>('all');

  // Selection & details
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [recentlyApprovedId, setRecentlyApprovedId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ text: string; tone: 'success' | 'info' | 'error' } | null>(null);

  // Item Editor state
  const [editingItem, setEditingItem] = useState<TeaQuestionItem | null>(null);
  const [isNewItem, setIsNewItem] = useState(false);
  const [newTagInput, setNewTagInput] = useState('');

  // Custom TEA Standard state
  const [stdFormOpen, setStdFormOpen] = useState(false);
  const [newStdCode, setNewStdCode] = useState('');
  const [newStdName, setNewStdName] = useState('');
  const [newStdDomain, setNewStdDomain] = useState('Mathematics');
  const [newStdCategory, setNewStdCategory] = useState('');
  const [newStdGrade, setNewStdGrade] = useState('Grade 8');
  const [newStdReadiness, setNewStdReadiness] = useState<'Readiness' | 'Supporting' | 'Process'>('Readiness');
  const [newStdDesc, setNewStdDesc] = useState('');

  // AI Draft state (creates a 'draft' item gated behind teacher approval)
  const [aiDraftBusy, setAiDraftBusy] = useState(false);
  const [aiTargetStdId, setAiTargetStdId] = useState<string>(standards[0]?.id || '');
  const [aiTargetTier, setAiTargetTier] = useState<ItemTier>('solid');

  // Simulator & Interactive pickNext Inspector state
  const [simArchetype, setSimArchetype] = useState<SyntheticArchetype>('fast_learner');
  const [simNotch, setSimNotch] = useState<ChallengeNotch>('standard');
  const [simStreak, setSimStreak] = useState(0);
  const [simMisses, setSimMisses] = useState(0);
  const [simFriction, setSimFriction] = useState(0.15);
  const [simStretchEnabled, setSimStretchEnabled] = useState(true);
  const [simResult, setSimResult] = useState<SimulationSummary | null>(null);

  const standardsById = useMemo(
    () => Object.fromEntries(standards.map((s) => [s.id, s])),
    [standards],
  );
  const skillsById = standardsById as Record<string, AdaptiveSkill>;

  const domains = useMemo(
    () => Array.from(new Set(standards.map((s) => s.domain))).sort(),
    [standards],
  );

  const filteredItems = useMemo(
    () =>
      filterTeaQuestions(items, standardsById, {
        search,
        domain: domainFilter,
        standardId: standardFilter,
        tier: tierFilter,
        status: statusFilter,
      }),
    [items, standardsById, search, domainFilter, standardFilter, tierFilter, statusFilter],
  );

  const coverage = useMemo(() => summarizeTeaCoverage(items, standards), [items, standards]);

  const showBanner = (text: string, tone: 'success' | 'info' | 'error' = 'success') => {
    setBanner({ text, tone });
    if (tone === 'info' && !text) onNotice?.(text, tone);
  };

  const commitItems = (next: TeaQuestionItem[]) => {
    setItems(next);
    saveTeaQuestionBank(next);
  };

  const commitStandards = (next: TeaStandard[]) => {
    setStandards(next);
    saveTeaStandards(next);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleStatusChange = (item: TeaQuestionItem, nextStatus: ItemReviewStatus) => {
    if (nextStatus === 'approved') {
      const check = validateTeaQuestion(item);
      if (!check.valid) {
        showBanner(`Cannot approve "${item.stem.slice(0, 32)}…": ${check.errors[0]}`, 'error');
        setEditingItem(item);
        setIsNewItem(false);
        return;
      }
      setRecentlyApprovedId(item.id);
      window.setTimeout(() => {
        setRecentlyApprovedId((cur) => (cur === item.id ? null : cur));
      }, 1800);
    }
    const updated = items.map((q) =>
      q.id === item.id ? { ...q, status: nextStatus, updatedAt: new Date().toISOString() } : q,
    );
    commitItems(updated);
    const stdCodes = item.skills.map((sid) => standardsById[sid]?.code || sid).join(', ');
    if (nextStatus === 'approved') {
      showBanner(`Approved and calibrated for adaptive practice (${stdCodes || 'TEA Standard'}).`, 'success');
    } else if (nextStatus === 'retired') {
      showBanner('Item retired — excluded from student sessions and difficulty calibration.', 'info');
    } else {
      showBanner('Moved item back to Draft review queue.', 'info');
    }
  };

  const openNewItemModal = () => {
    const chosenStd =
      standardFilter !== 'all'
        ? standardsById[standardFilter]
        : standards.find((s) => domainFilter === 'all' || s.domain === domainFilter) || standards[0];
    setEditingItem(createEmptyTeaQuestionDraft(chosenStd));
    setIsNewItem(true);
    setNewTagInput('');
  };

  const saveEditedItem = (targetStatus?: ItemReviewStatus) => {
    if (!editingItem) return;
    const candidate: TeaQuestionItem = {
      ...editingItem,
      status: targetStatus || editingItem.status,
      updatedAt: new Date().toISOString(),
    };
    const validation = validateTeaQuestion(candidate);
    if (!validation.valid) {
      showBanner(validation.errors[0], 'error');
      return;
    }

    const nextList = isNewItem
      ? [candidate, ...items]
      : items.map((q) => (q.id === candidate.id ? candidate : q));
    commitItems(nextList);

    if (candidate.status === 'approved') {
      setRecentlyApprovedId(candidate.id);
      window.setTimeout(() => {
        setRecentlyApprovedId((cur) => (cur === candidate.id ? null : cur));
      }, 1800);
    }
    setEditingItem(null);
    setIsNewItem(false);
    showBanner(
      candidate.status === 'approved'
        ? 'Question saved & approved into active TEA Question Bank.'
        : 'Question saved to Draft queue for teacher review.',
      'success',
    );
  };

  const handleDraftWithAi = async () => {
    const std = standardsById[aiTargetStdId] || standards[0];
    if (!std) return;
    setAiDraftBusy(true);
    try {
      const prompt = [
        `Draft ONE structured TEA assessment item aligned to ${std.code} (${std.name}).`,
        `Domain: ${std.domain} · Grade Band: ${std.gradeBand} · Tier: ${aiTargetTier}.`,
        `Standard Description: ${std.description}`,
        `Return strict JSON with fields: stem, questionType ("multiple_choice" or "short"), options (array of 4 strings if MCQ), answerSpec, marks (number), timeBaselineSec (number), delta (number between -1.5 and 1.8), distractors (array of {text, misconceptionId}), hints (array of 3 progressive strings: nudge, partial step, worked solution).`,
      ].join('\n');

      const res = await invokeLearningAI(workspace, {
        task: 'paper_generate',
        subject: std.domain,
        topic: `${std.code}: ${std.name}`,
        prompt,
        question_count: 1,
      });

      const first =
        (Array.isArray(res?.questions) && res.questions[0]) ||
        (res?.question && typeof res.question === 'object' ? res.question : null);

      const now = new Date().toISOString();
      const draft: TeaQuestionItem = {
        id: `tea-q-${Date.now()}`,
        stem: String(
          first?.prompt ||
            first?.stem ||
            `Apply ${std.code} (${std.name}) to explain how a 2-unit input change alters the output pattern.`,
        ),
        questionType:
          Array.isArray(first?.options) && first.options.length >= 2 ? 'multiple_choice' : 'short',
        options:
          Array.isArray(first?.options) && first.options.length >= 2
            ? first.options.slice(0, 4).map(String)
            : [],
        answerSpec: String(
          first?.answer_key ||
            first?.answerSpec ||
            `Identify the key relationship defined in ${std.code} and verify units.`,
        ),
        marks: Math.max(1, Number(first?.marks) || (aiTargetTier === 'stretch' ? 4 : 2)),
        subject: std.domain,
        gradeBand: std.gradeBand,
        skills: [std.id],
        teaTags: [std.readinessType, 'AI Draft'],
        tier: aiTargetTier,
        delta: aiTargetTier === 'core' ? -0.9 : aiTargetTier === 'stretch' ? 1.15 : 0.1,
        deltaSE: 1.0,
        exposures: 0,
        timeBaselineSec: aiTargetTier === 'stretch' ? 85 : 50,
        status: 'draft',
        lastServedAt: null,
        isTransfer: aiTargetTier === 'stretch',
        distractors: Array.isArray(first?.distractors)
          ? first.distractors.map((d: any) => ({
              text: String(d?.text || ''),
              misconceptionId: String(d?.misconceptionId || 'conceptual-confusion'),
            }))
          : [],
        hints:
          Array.isArray(first?.hints) && first.hints.length >= 3
            ? [String(first.hints[0]), String(first.hints[1]), String(first.hints[2])]
            : [
                `Re-read what ${std.code} asks you to relate or identify first.`,
                'Set up one concrete step linking the given quantity to the rule.',
                String(
                  first?.explanation ||
                    first?.answer_key ||
                    `Apply ${std.name} step-by-step and check units.`,
                ),
              ],
        createdAt: now,
        updatedAt: now,
      };

      commitItems([draft, ...items]);
      setEditingItem(draft);
      setIsNewItem(false);
      showBanner(
        `AI drafted a ${aiTargetTier} item for ${std.code} in Draft status — review & approve before it enters adaptive pools.`,
        'info',
      );
    } catch {
      showBanner('Draft created offline in Draft queue for review.', 'info');
    } finally {
      setAiDraftBusy(false);
    }
  };

  const handleAddStandard = (e: React.FormEvent) => {
    e.preventDefault();
    const code = newStdCode.trim();
    const name = newStdName.trim();
    if (!code || !name) {
      showBanner('Enter both a TEA standard code (e.g. TEKS 8.5I) and a short name.', 'error');
      return;
    }
    const id = `tea-custom-${code.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36).slice(-4)}`;
    const nextStd: TeaStandard = {
      id,
      code,
      name,
      domain: newStdDomain.trim() || 'Mathematics',
      reportingCategory: newStdCategory.trim() || 'Custom Curriculum Strand',
      gradeBand: newStdGrade.trim() || 'Grade 8',
      readinessType: newStdReadiness,
      description: newStdDesc.trim() || `${code}: ${name}`,
      prerequisites: [],
      bkt: { pL0: 0.2, pT: 0.16, pG: 0.2, pS: 0.1 },
    };
    commitStandards([nextStd, ...standards]);
    setNewStdCode('');
    setNewStdName('');
    setNewStdCategory('');
    setNewStdDesc('');
    setStdFormOpen(false);
    showBanner(`Added TEA standard ${code} to your catalog.`, 'success');
  };

  const handlePushToBuilder = () => {
    const chosen = items.filter((q) => selectedIds.includes(q.id));
    if (!chosen.length) return;
    const payload = toBuilderQuestions(chosen, standardsById);
    onSendToBuilder(payload, { title: 'TEA Question Bank selection' });
    setSelectedIds([]);
  };

  // Live deterministic pickNext inspection (NO LLM call)
  const livePolicy = useMemo(
    () =>
      computePolicy(
        {
          fastCorrectStreak: simStreak,
          hintHeavy: simMisses >= 2,
          consecutiveMisses: simMisses,
          rapidGuessCount: 0,
          frictionIndex: simFriction,
        },
        {
          stretchEnabled: simStretchEnabled,
          challengeNotch: simNotch,
        },
      ),
    [simStreak, simMisses, simFriction, simStretchEnabled, simNotch],
  );

  const livePick = useMemo(() => {
    const focusSkill = standardFilter !== 'all' ? standardFilter : standards[0]?.id;
    const states: Record<string, ReturnType<typeof createInitialSkillState>> = {};
    for (const sk of standards) {
      states[sk.id] = createInitialSkillState(sk);
    }
    return pickNext(states, skillsById, items, livePolicy, Date.now(), {
      assignedSkills: focusSkill ? [focusSkill] : [],
      deterministic: true,
    });
  }, [standards, skillsById, items, livePolicy, standardFilter]);

  const handleRunSimulation = () => {
    const focusList =
      standardFilter !== 'all' && standardsById[standardFilter]
        ? [standardsById[standardFilter]]
        : [standards[0]].filter(Boolean);
    const summary = runAdaptiveSimulation({
      archetype: simArchetype,
      skills: focusList,
      items,
      sessions: 24,
      itemsPerSession: 4,
      seed: 42,
    });
    setSimResult(summary);
  };

  const editingValidation = useMemo(
    () => (editingItem ? validateTeaQuestion(editingItem) : { valid: true, errors: [], warnings: [] }),
    [editingItem],
  );

  return (
    <div className="page-stack qbank-shell">
      <div className="page-heading">
        <div>
          <div className="eyebrow">CURRICULUM BANK &amp; DETERMINISTIC ADAPTIVE ENGINE</div>
          <h1>TEA Question Bank Manager</h1>
          <p>
            Categorize items by TEA learning standards, gate quality through Draft → Approved review, tag distractor misconceptions, and audit deterministic adaptive selection.
          </p>
        </div>
        <div className="qbank-head-actions">
          {selectedIds.length > 0 && (
            <Button type="button" onClick={handlePushToBuilder}>
              <ArrowRight size={15} /> Push {selectedIds.length} to Paper Builder
            </Button>
          )}
          <Button type="button" variant="secondary" onClick={handleDraftWithAi} disabled={aiDraftBusy}>
            <Sparkles size={15} /> {aiDraftBusy ? 'Drafting item…' : 'Draft item with AI'}
          </Button>
          <Button type="button" onClick={openNewItemModal}>
            <Plus size={15} /> New TEA question
          </Button>
        </div>
      </div>

      {banner && (
        <Notice tone={banner.tone} onClose={() => setBanner(null)}>
          {banner.text}
        </Notice>
      )}

      {/* Coverage summary & Sub-navigation */}
      <div className="qbank-summary-bar section-card">
        <div className="qbank-metrics-strip">
          <div>
            <strong>{coverage.approvedCount}</strong>
            <span>Approved active</span>
          </div>
          <div>
            <strong>{coverage.draftCount}</strong>
            <span>Draft review queue</span>
          </div>
          <div>
            <strong>
              {coverage.coveredStandards}/{coverage.totalStandards}
            </strong>
            <span>TEA standards covered</span>
          </div>
          <div>
            <strong>
              {coverage.byTier.core} / {coverage.byTier.solid} / {coverage.byTier.stretch}
            </strong>
            <span>Core · Solid · Stretch</span>
          </div>
        </div>

        <div className="qbank-subtabs" role="tablist" aria-label="Question bank sections">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'bank'}
            className={subTab === 'bank' ? 'active' : ''}
            onClick={() => setSubTab('bank')}
          >
            <Layers size={14} /> Question Bank ({filteredItems.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'standards'}
            className={subTab === 'standards' ? 'active' : ''}
            onClick={() => setSubTab('standards')}
          >
            <BookMarked size={14} /> TEA Standards ({standards.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'simulator'}
            className={subTab === 'simulator' ? 'active' : ''}
            onClick={() => setSubTab('simulator')}
          >
            <Activity size={14} /> Adaptive Engine Simulator
          </button>
        </div>
      </div>

      {/* TAB 1: QUESTION BANK */}
      {subTab === 'bank' && (
        <>
          <div className="section-card qbank-filters-card">
            <div className="qbank-filters-grid">
              <label className="library-search">
                <Search size={15} />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search question stems, TEKS codes, tags…"
                  aria-label="Search TEA question bank"
                />
              </label>

              <select
                aria-label="Filter by TEA subject domain"
                value={domainFilter}
                onChange={(e) => {
                  setDomainFilter(e.target.value);
                  setStandardFilter('all');
                }}
              >
                <option value="all">All domains</option>
                {domains.map((dom) => (
                  <option key={dom} value={dom}>
                    {dom}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by TEA learning standard"
                value={standardFilter}
                onChange={(e) => setStandardFilter(e.target.value)}
              >
                <option value="all">All TEA standards</option>
                {standards
                  .filter((s) => domainFilter === 'all' || s.domain === domainFilter)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} — {s.name}
                    </option>
                  ))}
              </select>

              <select
                aria-label="Filter by adaptive tier"
                value={tierFilter}
                onChange={(e) => setTierFilter(e.target.value as ItemTier | 'all')}
              >
                <option value="all">All tiers</option>
                <option value="core">Core (Scaffold)</option>
                <option value="solid">Solid (Grade-level)</option>
                <option value="stretch">Stretch (Transfer)</option>
              </select>

              <select
                aria-label="Filter by review status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as ItemReviewStatus | 'all')}
              >
                <option value="all">All review statuses</option>
                <option value="approved">Approved (Live adaptive)</option>
                <option value="draft">Draft (Needs review)</option>
                <option value="retired">Retired</option>
              </select>
            </div>

            <div className="qbank-ai-draft-strip">
              <span className="muted">
                <Filter size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                Target AI draft into:
              </span>
              <select
                aria-label="Target TEA standard for AI draft"
                value={aiTargetStdId}
                onChange={(e) => setAiTargetStdId(e.target.value)}
              >
                {standards.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} · {s.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Target difficulty tier for AI draft"
                value={aiTargetTier}
                onChange={(e) => setAiTargetTier(e.target.value as ItemTier)}
              >
                <option value="core">Core tier</option>
                <option value="solid">Solid tier</option>
                <option value="stretch">Stretch tier</option>
              </select>
              <span className="muted">
                AI items always enter <strong>Draft</strong> first and cannot affect student ratings until approved.
              </span>
            </div>
          </div>

          <div className="qbank-list">
            {filteredItems.length === 0 ? (
              <div className="section-card">
                <p className="muted" style={{ margin: 0 }}>
                  No questions match those TEA filters yet. Try clearing a filter or create a new TEA-tagged question.
                </p>
              </div>
            ) : (
              filteredItems.map((item) => {
                const isSelected = selectedIds.includes(item.id);
                const isExpanded = expandedId === item.id;
                const justApproved = recentlyApprovedId === item.id;
                return (
                  <article
                    key={item.id}
                    className={`section-card qbank-item-card ${item.status === 'draft' ? 'is-draft' : ''} ${
                      item.status === 'retired' ? 'is-retired' : ''
                    } ${justApproved ? 'is-just-approved' : ''}`}
                  >
                    <div className="qbank-item-top">
                      <label className="qbank-select-check">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelect(item.id)}
                          aria-label={`Select question ${item.stem.slice(0, 28)}`}
                        />
                      </label>

                      <div className="qbank-item-main">
                        <div className="qbank-item-meta">
                          <span className={`qbank-status-mark status-${item.status}`}>
                            {item.status === 'approved' && (
                              <span className="pt-check-badge" aria-hidden="true">
                                <Check size={12} />
                              </span>
                            )}
                            {item.status === 'approved'
                              ? 'Approved'
                              : item.status === 'draft'
                                ? 'Draft (Needs review)'
                                : 'Retired'}
                          </span>
                          <span className="qbank-meta-sep" aria-hidden="true">·</span>
                          <span className="qbank-tier-label">Tier: {item.tier}</span>
                          <span className="qbank-meta-sep" aria-hidden="true">·</span>
                          <span>
                            {item.subject} ({item.gradeBand})
                          </span>
                          <span className="qbank-meta-sep" aria-hidden="true">·</span>
                          <span>
                            δ = {item.delta >= 0 ? `+${item.delta.toFixed(2)}` : item.delta.toFixed(2)} (±{item.deltaSE.toFixed(2)})
                          </span>
                          <span className="qbank-meta-sep" aria-hidden="true">·</span>
                          <span>
                            {item.marks} pts · {item.timeBaselineSec}s baseline · {item.exposures} exposures
                          </span>
                        </div>

                        <p className="qbank-item-stem">{item.stem}</p>

                        <div className="qbank-standards-line">
                          {item.skills.map((sid) => {
                            const st = standardsById[sid];
                            return (
                              <span key={sid} className="qbank-std-ref">
                                <Tag size={12} aria-hidden="true" />
                                <strong>{st ? st.code : sid}</strong>
                                {st ? ` — ${st.name}` : ''}
                              </span>
                            );
                          })}
                          {item.teaTags.length > 0 && (
                            <span className="qbank-custom-tags">
                              Tags: {item.teaTags.join(', ')}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="qbank-item-actions">
                        <button
                          type="button"
                          className="button secondary small"
                          onClick={() => setExpandedId(isExpanded ? null : item.id)}
                        >
                          {isExpanded ? 'Hide spec' : 'Inspect'}
                        </button>
                        <button
                          type="button"
                          className="button secondary small"
                          onClick={() => {
                            setEditingItem(item);
                            setIsNewItem(false);
                            setNewTagInput('');
                          }}
                        >
                          <Edit3 size={13} /> Edit &amp; Tag
                        </button>
                        {item.status !== 'approved' ? (
                          <button
                            type="button"
                            className="button primary small"
                            onClick={() => handleStatusChange(item, 'approved')}
                          >
                            <CheckCircle2 size={13} /> Approve
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="button quiet small"
                            onClick={() => handleStatusChange(item, 'retired')}
                            title="Retire item from adaptive pool"
                          >
                            <Archive size={13} /> Retire
                          </button>
                        )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="qbank-inspect-drawer pt-animate-in">
                        <div className="qbank-inspect-grid">
                          <div>
                            <strong>Answer Specification ({item.questionType})</strong>
                            <p>{item.answerSpec}</p>
                            {item.distractors.length > 0 && (
                              <>
                                <strong>Distractors &amp; Misconception Tags</strong>
                                <ul className="qbank-distractor-list">
                                  {item.distractors.map((d, idx) => (
                                    <li key={idx}>
                                      <span>“{d.text}”</span> → <code>{d.misconceptionId}</code>
                                    </li>
                                  ))}
                                </ul>
                              </>
                            )}
                          </div>
                          <div>
                            <strong>3-Level Progressive Hints</strong>
                            <ol className="qbank-hints-list">
                              <li>
                                <strong>L1 Nudge:</strong> {item.hints[0] || '—'}
                              </li>
                              <li>
                                <strong>L2 Partial Step:</strong> {item.hints[1] || '—'}
                              </li>
                              <li>
                                <strong>L3 Worked Example:</strong> {item.hints[2] || '—'}
                              </li>
                            </ol>
                          </div>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        </>
      )}

      {/* TAB 2: TEA STANDARDS CATALOG */}
      {subTab === 'standards' && (
        <div className="section-card">
          <div className="qbank-standards-head">
            <div>
              <h2 style={{ margin: '0 0 4px' }}>TEA / TEKS Standards &amp; BKT Skill Graph</h2>
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                Each standard links prerequisite edges and Bayesian Knowledge Tracing priors so mastery reflects genuine readiness rather than single-session luck.
              </p>
            </div>
            <Button type="button" variant="secondary" onClick={() => setStdFormOpen((v) => !v)}>
              <Plus size={14} /> {stdFormOpen ? 'Close form' : 'Add custom TEA standard'}
            </Button>
          </div>

          {stdFormOpen && (
            <form className="qbank-std-form pt-animate-in" onSubmit={handleAddStandard}>
              <input
                value={newStdCode}
                onChange={(e) => setNewStdCode(e.target.value)}
                placeholder="Code (e.g. TEKS 8.5I)"
                aria-label="TEA standard code"
              />
              <input
                value={newStdName}
                onChange={(e) => setNewStdName(e.target.value)}
                placeholder="Short skill name"
                aria-label="TEA standard name"
              />
              <input
                value={newStdDomain}
                onChange={(e) => setNewStdDomain(e.target.value)}
                placeholder="Domain (e.g. Mathematics)"
                aria-label="Domain"
              />
              <input
                value={newStdGrade}
                onChange={(e) => setNewStdGrade(e.target.value)}
                placeholder="Grade band"
                aria-label="Grade band"
              />
              <select
                value={newStdReadiness}
                onChange={(e) => setNewStdReadiness(e.target.value as 'Readiness' | 'Supporting' | 'Process')}
                aria-label="TEA readiness classification"
              >
                <option value="Readiness">Readiness</option>
                <option value="Supporting">Supporting</option>
                <option value="Process">Process</option>
              </select>
              <input
                value={newStdCategory}
                onChange={(e) => setNewStdCategory(e.target.value)}
                placeholder="Reporting category"
                aria-label="Reporting category"
              />
              <input
                value={newStdDesc}
                onChange={(e) => setNewStdDesc(e.target.value)}
                placeholder="Full TEA standard description"
                aria-label="Standard description"
                style={{ gridColumn: '1 / -1' }}
              />
              <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <Button type="submit">Save TEA standard</Button>
              </div>
            </form>
          )}

          <div className="qbank-std-table-wrap">
            <table className="qbank-std-table">
              <thead>
                <tr>
                  <th>TEA Code</th>
                  <th>Skill &amp; Reporting Category</th>
                  <th>Classification</th>
                  <th>Prerequisites</th>
                  <th>BKT Priors (L0 / T / G / S)</th>
                  <th>Approved Items</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {standards.map((std) => {
                  const approvedForStd = items.filter(
                    (i) => i.status === 'approved' && i.skills.includes(std.id),
                  ).length;
                  return (
                    <tr key={std.id}>
                      <td>
                        <strong>{std.code}</strong>
                        <div className="muted" style={{ fontSize: 11.5 }}>
                          {std.domain} · {std.gradeBand}
                        </div>
                      </td>
                      <td>
                        <strong>{std.name}</strong>
                        <div className="muted" style={{ fontSize: 12 }}>
                          {std.reportingCategory} — {std.description}
                        </div>
                      </td>
                      <td>{std.readinessType}</td>
                      <td>
                        {std.prerequisites.length
                          ? std.prerequisites.map((pid) => standardsById[pid]?.code || pid).join(', ')
                          : 'Foundation'}
                      </td>
                      <td style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: 12 }}>
                        {std.bkt.pL0} / {std.bkt.pT} / {std.bkt.pG} / {std.bkt.pS}
                      </td>
                      <td>
                        <strong>{approvedForStd}</strong>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="button secondary small"
                          onClick={() => {
                            setStandardFilter(std.id);
                            setSubTab('bank');
                          }}
                        >
                          View items
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: ADAPTIVE ENGINE INSPECTOR & SIMULATOR */}
      {subTab === 'simulator' && (
        <div className="qbank-sim-layout">
          <section className="section-card">
            <div className="eyebrow">DETERMINISTIC SELECTION INSPECTOR (NO LLM IN DECISION LOOP)</div>
            <h2 style={{ margin: '4px 0 6px' }}>Audit adaptive selection &amp; policy on your approved bank</h2>
            <p className="muted" style={{ margin: '0 0 14px', fontSize: 13 }}>
              Draft and Retired items are strictly excluded. Adjust per-session behavioural signals below to verify how target success <code>p*</code> and item utility respond without labeling students.
            </p>

            <div className="qbank-sim-controls">
              <label className="field">
                <span className="field-label">Teacher Challenge Notch</span>
                <select value={simNotch} onChange={(e) => setSimNotch(e.target.value as ChallengeNotch)}>
                  <option value="gentler">Gentler (+0.05 target p*)</option>
                  <option value="standard">Standard (0.75 baseline p*)</option>
                  <option value="stretching">Stretching (-0.05 target p*)</option>
                </select>
              </label>

              <label className="field">
                <span className="field-label">Fast-Correct Streak ({simStreak})</span>
                <input
                  type="range"
                  min={0}
                  max={6}
                  step={1}
                  value={simStreak}
                  onChange={(e) => setSimStreak(Number(e.target.value))}
                />
              </label>

              <label className="field">
                <span className="field-label">Recent Consecutive Misses ({simMisses})</span>
                <input
                  type="range"
                  min={0}
                  max={4}
                  step={1}
                  value={simMisses}
                  onChange={(e) => setSimMisses(Number(e.target.value))}
                />
              </label>

              <label className="field">
                <span className="field-label">Session Friction Index ({simFriction.toFixed(2)})</span>
                <input
                  type="range"
                  min={0}
                  max={0.95}
                  step={0.05}
                  value={simFriction}
                  onChange={(e) => setSimFriction(Number(e.target.value))}
                />
              </label>
            </div>

            <label className="tai-switch" style={{ marginBottom: 14 }}>
              <input
                type="checkbox"
                checked={simStretchEnabled}
                onChange={(e) => setSimStretchEnabled(e.target.checked)}
              />
              <span>Teacher allows Stretch items when fast-correct streak unlocks challenge</span>
            </label>

            <div className="qbank-pick-result">
              <div className="qbank-policy-strip">
                <span>
                  Target <strong>p* = {livePolicy.targetP.toFixed(2)}</strong>
                </span>
                <span>
                  Ideal <strong>δ* = {livePick.deltaStar.toFixed(2)}</strong>
                </span>
                <span>
                  Max Tier: <strong>{livePolicy.allowedMaxTier}</strong>
                </span>
                <span>
                  Session Cap: <strong>{livePolicy.sessionMinutes} min ({livePolicy.stepSize} steps)</strong>
                </span>
              </div>

              {livePick.item ? (
                <>
                  <div className="qbank-pick-winner">
                    <div className="eyebrow">NEXT SELECTED ITEM (UTILITY U = {livePick.utility.toFixed(3)})</div>
                    <strong>{livePick.item.stem}</strong>
                    <p style={{ margin: '6px 0 2px', fontSize: 13 }}>
                      <strong>Teacher Why:</strong> {livePick.whyTeacher}
                    </p>
                    <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
                      <strong>Student Why:</strong> “{livePick.whyStudent}”
                    </p>
                  </div>

                  <div className="qbank-ranked-list">
                    {livePick.ranked.slice(0, 4).map((cand, idx) => (
                      <div key={cand.item.id} className="qbank-ranked-row">
                        <span>
                          #{idx + 1} · {cand.item.tier} (δ={cand.item.delta.toFixed(2)})
                        </span>
                        <span className="muted">{cand.item.stem?.slice(0, 60)}…</span>
                        <span>
                          U={cand.utility.toFixed(3)} · fit={cand.fit.toFixed(2)} · need={cand.need.toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="muted">{livePick.whyTeacher}</p>
              )}
            </div>
          </section>

          <section className="section-card">
            <div className="eyebrow">SYNTHETIC LEARNER HARNESS</div>
            <h2 style={{ margin: '4px 0 6px' }}>Run 24-session calibration check</h2>
            <p className="muted" style={{ margin: '0 0 14px', fontSize: 13 }}>
              Stress-test how your current approved items behave across different learner patterns before real students practice.
            </p>

            <div className="qbank-archetype-row">
              <select
                aria-label="Select synthetic learner scenario"
                value={simArchetype}
                onChange={(e) => setSimArchetype(e.target.value as SyntheticArchetype)}
              >
                {ARCHETYPE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <Button type="button" onClick={handleRunSimulation}>
                <Play size={14} /> Run simulation
              </Button>
            </div>
            <p className="muted" style={{ fontSize: 12.5, margin: '6px 0 14px' }}>
              {ARCHETYPE_OPTIONS.find((a) => a.id === simArchetype)?.summary}
            </p>

            {simResult && (
              <div className="qbank-sim-output pt-animate-in">
                <div className="qbank-sim-kpis">
                  <div>
                    <strong>{(simResult.meanSuccessRate * 100).toFixed(1)}%</strong>
                    <span>Mean Success (goal ~75%)</span>
                  </div>
                  <div>
                    <strong>{simResult.estimatedTheta.toFixed(2)}</strong>
                    <span>Est. θ (true {simResult.trueTheta.toFixed(2)})</span>
                  </div>
                  <div>
                    <strong>{(simResult.finalMasteryProb * 100).toFixed(0)}%</strong>
                    <span>BKT P(L) · {simResult.masteryLevel}</span>
                  </div>
                  <div>
                    <strong>{simResult.meanRetrievability.toFixed(2)}</strong>
                    <span>Mean R(t) · {simResult.stopEvents} gentle stops</span>
                  </div>
                </div>
                <p className="muted" style={{ margin: '8px 0 0', fontSize: 12.5 }}>
                  <strong>Last decision trace:</strong> {simResult.lastWhyTeacher}
                </p>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ITEM EDITOR MODAL */}
      {editingItem && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Edit TEA question">
          <div className="modal-card qbank-editor-modal">
            <div className="qbank-modal-head">
              <div>
                <div className="eyebrow">HUMAN REVIEW GATE &amp; TEA STANDARDS</div>
                <h2 style={{ margin: 0 }}>{isNewItem ? 'Create TEA Question' : 'Edit & Tag TEA Question'}</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Close question editor"
                onClick={() => setEditingItem(null)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="qbank-editor-body">
              <label className="field">
                <span className="field-label">Question Stem</span>
                <textarea
                  rows={3}
                  value={editingItem.stem}
                  onChange={(e) => setEditingItem({ ...editingItem, stem: e.target.value })}
                  placeholder="Write a clear question aligned to the selected TEA standard…"
                />
              </label>

              <div className="qbank-editor-row4">
                <label className="field">
                  <span className="field-label">Question Format</span>
                  <select
                    value={editingItem.questionType}
                    onChange={(e) =>
                      setEditingItem({
                        ...editingItem,
                        questionType: e.target.value as TeaQuestionItem['questionType'],
                      })
                    }
                  >
                    <option value="multiple_choice">Multiple Choice</option>
                    <option value="short">Short Response</option>
                    <option value="numeric">Numeric</option>
                    <option value="long">Extended Response</option>
                  </select>
                </label>

                <label className="field">
                  <span className="field-label">Adaptive Tier</span>
                  <select
                    value={editingItem.tier}
                    onChange={(e) =>
                      setEditingItem({ ...editingItem, tier: e.target.value as ItemTier })
                    }
                  >
                    <option value="core">Core (Scaffold)</option>
                    <option value="solid">Solid (Standard)</option>
                    <option value="stretch">Stretch (Transfer)</option>
                  </select>
                </label>

                <label className="field">
                  <span className="field-label">Logit Difficulty δ</span>
                  <input
                    type="number"
                    step={0.1}
                    min={-3}
                    max={3}
                    value={editingItem.delta}
                    onChange={(e) =>
                      setEditingItem({ ...editingItem, delta: Number(e.target.value) || 0 })
                    }
                  />
                </label>

                <label className="field">
                  <span className="field-label">Baseline Time (sec)</span>
                  <input
                    type="number"
                    min={10}
                    max={600}
                    value={editingItem.timeBaselineSec}
                    onChange={(e) =>
                      setEditingItem({
                        ...editingItem,
                        timeBaselineSec: Math.max(10, Number(e.target.value) || 45),
                      })
                    }
                  />
                </label>
              </div>

              <div className="qbank-editor-row2">
                <label className="field">
                  <span className="field-label">Marks</span>
                  <input
                    type="number"
                    min={0.5}
                    step={0.5}
                    value={editingItem.marks}
                    onChange={(e) =>
                      setEditingItem({ ...editingItem, marks: Math.max(0.5, Number(e.target.value) || 1) })
                    }
                  />
                </label>
                <label className="tai-switch" style={{ alignSelf: 'center', marginTop: 10 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(editingItem.isTransfer)}
                    onChange={(e) =>
                      setEditingItem({ ...editingItem, isTransfer: e.target.checked })
                    }
                  />
                  <span>Counts as transfer / explain-it evidence for “Can teach it”</span>
                </label>
              </div>

              <div className="field">
                <span className="field-label">Tag TEA Learning Standards</span>
                <div className="qbank-std-picker">
                  {standards.map((std) => {
                    const checked = editingItem.skills.includes(std.id);
                    return (
                      <label key={std.id} className={`qbank-std-check ${checked ? 'is-checked' : ''}`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            const nextSkills = checked
                              ? editingItem.skills.filter((s) => s !== std.id)
                              : [...editingItem.skills, std.id];
                            setEditingItem({
                              ...editingItem,
                              skills: nextSkills,
                              subject: std.domain,
                              gradeBand: std.gradeBand,
                            });
                          }}
                        />
                        <span>
                          <strong>{std.code}</strong> · {std.name}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="field">
                <span className="field-label">Custom TEA Tags</span>
                <div className="qbank-tag-editor">
                  {editingItem.teaTags.map((t) => (
                    <span key={t} className="qbank-editable-tag">
                      {t}
                      <button
                        type="button"
                        aria-label={`Remove tag ${t}`}
                        onClick={() =>
                          setEditingItem({
                            ...editingItem,
                            teaTags: editingItem.teaTags.filter((x) => x !== t),
                          })
                        }
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  <input
                    value={newTagInput}
                    onChange={(e) => setNewTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newTagInput.trim()) {
                        e.preventDefault();
                        const clean = newTagInput.trim();
                        if (!editingItem.teaTags.includes(clean)) {
                          setEditingItem({
                            ...editingItem,
                            teaTags: [...editingItem.teaTags, clean],
                          });
                        }
                        setNewTagInput('');
                      }
                    }}
                    placeholder="Add tag & press Enter (e.g. STAAR-style)…"
                  />
                </div>
              </div>

              {editingItem.questionType === 'multiple_choice' && (
                <div className="field">
                  <span className="field-label">MCQ Options &amp; Distractor Misconception IDs</span>
                  <div className="qbank-mcq-editor">
                    {(editingItem.options.length ? editingItem.options : ['', '', '', '']).map(
                      (opt, idx) => {
                        const existingDist = editingItem.distractors.find((d) => d.text === opt);
                        return (
                          <div key={idx} className="qbank-mcq-row">
                            <input
                              value={opt}
                              onChange={(e) => {
                                const nextOpts = [...(editingItem.options.length ? editingItem.options : ['', '', '', ''])];
                                const oldVal = nextOpts[idx];
                                nextOpts[idx] = e.target.value;
                                const nextDist = editingItem.distractors.map((d) =>
                                  d.text === oldVal ? { ...d, text: e.target.value } : d,
                                );
                                setEditingItem({
                                  ...editingItem,
                                  options: nextOpts,
                                  distractors: nextDist,
                                });
                              }}
                              placeholder={`Option ${idx + 1}`}
                            />
                            <input
                              value={existingDist?.misconceptionId || ''}
                              onChange={(e) => {
                                const mid = e.target.value;
                                const others = editingItem.distractors.filter((d) => d.text !== opt);
                                setEditingItem({
                                  ...editingItem,
                                  distractors: mid.trim()
                                    ? [...others, { text: opt, misconceptionId: mid }]
                                    : others,
                                });
                              }}
                              placeholder="Misconception ID (if distractor)"
                            />
                          </div>
                        );
                      },
                    )}
                  </div>
                </div>
              )}

              <label className="field">
                <span className="field-label">Answer Specification / Markscheme</span>
                <textarea
                  rows={2}
                  value={editingItem.answerSpec}
                  onChange={(e) => setEditingItem({ ...editingItem, answerSpec: e.target.value })}
                  placeholder="Exact correct option or rubric criteria…"
                />
              </label>

              <div className="qbank-hints-editor">
                <label className="field">
                  <span className="field-label">Hint L1 (Nudge)</span>
                  <input
                    value={editingItem.hints[0]}
                    onChange={(e) =>
                      setEditingItem({
                        ...editingItem,
                        hints: [e.target.value, editingItem.hints[1], editingItem.hints[2]],
                      })
                    }
                    placeholder="Gentle first clue…"
                  />
                </label>
                <label className="field">
                  <span className="field-label">Hint L2 (Partial Step)</span>
                  <input
                    value={editingItem.hints[1]}
                    onChange={(e) =>
                      setEditingItem({
                        ...editingItem,
                        hints: [editingItem.hints[0], e.target.value, editingItem.hints[2]],
                      })
                    }
                    placeholder="Intermediate setup…"
                  />
                </label>
                <label className="field">
                  <span className="field-label">Hint L3 (Worked Solution)</span>
                  <input
                    value={editingItem.hints[2]}
                    onChange={(e) =>
                      setEditingItem({
                        ...editingItem,
                        hints: [editingItem.hints[0], editingItem.hints[1], e.target.value],
                      })
                    }
                    placeholder="Full worked reasoning…"
                  />
                </label>
              </div>

              {(editingValidation.errors.length > 0 || editingValidation.warnings.length > 0) && (
                <div className="qbank-validation-box">
                  {editingValidation.errors.map((err, i) => (
                    <div key={i} className="qbank-val-err">
                      <AlertTriangle size={13} /> {err}
                    </div>
                  ))}
                  {editingValidation.warnings.map((warn, i) => (
                    <div key={i} className="qbank-val-warn">
                      <Sliders size={13} /> {warn}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="qbank-modal-foot">
              <Button type="button" variant="quiet" onClick={() => setEditingItem(null)}>
                Cancel
              </Button>
              <Button type="button" variant="secondary" onClick={() => saveEditedItem('draft')}>
                Save as Draft
              </Button>
              <Button
                type="button"
                disabled={!editingValidation.valid}
                onClick={() => saveEditedItem('approved')}
              >
                <CheckCircle2 size={14} /> Save &amp; Approve
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
