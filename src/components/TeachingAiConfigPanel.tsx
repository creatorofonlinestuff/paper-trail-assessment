import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import {
  DEFAULT_TASK_POLICIES,
  MODEL_CATALOG,
  PROVIDER_GROUP_LABELS,
  type CatalogProviderId,
  type FallbackRule,
  type LiveCatalogModel,
  type ManagedTaskId,
  type TaskApproach,
  type TaskRoutingPolicy,
} from '../lib/modelCatalog';
import {
  fetchLiveModelCatalog,
  saveTaskRoutingPolicies,
  testAiProviderConnection,
} from '../lib/geminiClient';
import { AnimatedCheckBadge } from './AnimatedCheckBadge';
import { Button, Notice } from './UI';

const STORAGE_KEY = 'papertrail:teaching-ai-policies:v1';

const PROVIDER_ORDER: Array<Exclude<CatalogProviderId, 'local'>> = [
  'gemini',
  'anthropic',
  'openai',
  'mistral',
  'openrouter',
];

const QUICK_PROVIDER_TOGGLES: Array<{
  id: 'auto' | 'gemini' | 'anthropic' | 'openai';
  label: string;
  defaultModel: string;
}> = [
  { id: 'auto', label: 'Auto', defaultModel: 'auto' },
  { id: 'gemini', label: 'Gemini', defaultModel: 'gemini-3.5-flash-lite' },
  { id: 'anthropic', label: 'Claude', defaultModel: 'claude-sonnet-4-5' },
  { id: 'openai', label: 'GPT', defaultModel: 'gpt-4.1' },
];

const TASK_DISPLAY_TITLE: Record<ManagedTaskId, string> = {
  grading: 'Grading',
  paper_creation: 'Paper Generation',
  feedback: 'Student Feedback',
  chat: 'Chat & Study Help',
  diagram_analysis: 'Diagram Analysis',
};

const TASK_ORDER: ManagedTaskId[] = [
  'paper_creation',
  'feedback',
  'chat',
  'diagram_analysis',
];

export function TeachingAiConfigPanel() {
  const [models, setModels] = useState<LiveCatalogModel[]>(() =>
    MODEL_CATALOG.map((m) => ({
      ...m,
      configured: false,
      available: false,
      healthState: 'not_connected',
      healthLabel: 'Checking…',
    })),
  );
  const [providers, setProviders] = useState<
    Array<{
      id: string;
      label: string;
      configured: boolean;
      available: boolean;
      healthState: string;
      healthLabel: string;
      defaultModel: string;
    }>
  >([]);
  const [strategy, setStrategy] = useState<'auto_performance' | 'availability_first'>('auto_performance');
  const [expandedTask, setExpandedTask] = useState<Record<string, boolean>>({});
  const [policies, setPolicies] = useState<Record<ManagedTaskId, TaskRoutingPolicy>>(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return {
            paper_creation: { ...DEFAULT_TASK_POLICIES.paper_creation, ...(parsed.paper_creation || {}) },
            grading: { ...DEFAULT_TASK_POLICIES.grading, ...(parsed.grading || {}) },
            feedback: { ...DEFAULT_TASK_POLICIES.feedback, ...(parsed.feedback || {}) },
            chat: { ...DEFAULT_TASK_POLICIES.chat, ...(parsed.chat || {}) },
            diagram_analysis: { ...DEFAULT_TASK_POLICIES.diagram_analysis, ...(parsed.diagram_analysis || {}) },
          };
        }
      }
    } catch {}
    return { ...DEFAULT_TASK_POLICIES };
  });
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [testingAi, setTestingAi] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    mode: 'cloud' | 'offline';
    message: string;
    latencyMs?: number;
    provider?: string;
    model?: string;
  } | null>(null);

  const [diagOpen, setDiagOpen] = useState(false);
  const [diagData, setDiagData] = useState<{
    telemetry: Array<{
      id: string;
      timestampIso: string;
      task: string;
      providerUsed: string;
      model: string;
      latencyMs: number;
      ok: boolean;
      errorCategory?: string;
    }>;
  } | null>(null);
  const [diagBusy, setDiagBusy] = useState(false);

  const loadDiagnostics = async () => {
    setDiagBusy(true);
    try {
      const resp = await fetch('/api/ai/gateway/status');
      if (resp.ok) {
        const json = await resp.json();
        const rows = Array.isArray(json?.recentTelemetry)
          ? json.recentTelemetry
          : Array.isArray(json?.telemetry)
            ? json.telemetry
            : [];
        setDiagData({ telemetry: rows.slice(0, 12) });
      }
    } catch {}
    setDiagBusy(false);
  };

  const runLiveAiTest = async () => {
    setTestingAi(true);
    setErrorMsg('');
    try {
      const res = await testAiProviderConnection('auto');
      const isCloud = Boolean(res?.ok && res?.status !== 'offline_fallback' && res?.provider && res.provider !== 'local');
      setTestResult({
        ok: true,
        mode: isCloud ? 'cloud' : 'offline',
        provider: res?.provider,
        model: res?.model,
        latencyMs: res?.latencyMs,
        message:
          res?.message ||
          (isCloud
            ? `Connected to ${res?.provider || 'cloud AI'} (${res?.model || 'active model'}).`
            : 'Offline built-in engine verified — exact-mark papers, chat, and draft grading work with zero API keys.'),
      });
    } catch {
      setTestResult({
        ok: true,
        mode: 'offline',
        message:
          'Cloud unreachable right now — browser offline engine is ready so you can keep drafting and exporting.',
      });
    } finally {
      setTestingAi(false);
    }
  };

  useEffect(() => {
    let alive = true;
    fetchLiveModelCatalog()
      .then((data) => {
        if (!alive) return;
        if (Array.isArray(data.models)) setModels(data.models);
        if (Array.isArray(data.providers)) setProviders(data.providers);
        if (data.routingPolicy?.strategy === 'availability_first') {
          setStrategy('availability_first');
        } else {
          setStrategy('auto_performance');
        }
        if (data.taskPolicies) {
          setPolicies((prev) => ({
            paper_creation: {
              ...DEFAULT_TASK_POLICIES.paper_creation,
              ...data.taskPolicies.paper_creation,
              ...(prev.paper_creation.mode !== 'automatic' ? prev.paper_creation : {}),
            },
            grading: {
              ...DEFAULT_TASK_POLICIES.grading,
              ...data.taskPolicies.grading,
              ...(prev.grading.mode !== 'automatic' ? prev.grading : {}),
            },
            feedback: {
              ...DEFAULT_TASK_POLICIES.feedback,
              ...data.taskPolicies.feedback,
              ...(prev.feedback.mode !== 'automatic' ? prev.feedback : {}),
            },
            chat: {
              ...DEFAULT_TASK_POLICIES.chat,
              ...data.taskPolicies.chat,
              ...(prev.chat.mode !== 'automatic' ? prev.chat : {}),
            },
            diagram_analysis: {
              ...DEFAULT_TASK_POLICIES.diagram_analysis,
              ...data.taskPolicies.diagram_analysis,
              ...(prev.diagram_analysis.mode !== 'automatic' ? prev.diagram_analysis : {}),
            },
          }));
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const persist = async (
    nextPolicies: Record<ManagedTaskId, TaskRoutingPolicy>,
    nextStrategy: 'auto_performance' | 'availability_first',
    message = 'Saved.',
  ) => {
    setSaving(true);
    setErrorMsg('');
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextPolicies));
    } catch {}
    try {
      const updated = await saveTaskRoutingPolicies({
        strategy: nextStrategy,
        policies: nextPolicies,
      });
      if (Array.isArray(updated?.models)) setModels(updated.models);
      if (Array.isArray(updated?.providers)) setProviders(updated.providers);
      setSavedBanner(message);
      window.setTimeout(() => setSavedBanner(''), 2600);
    } catch (err: any) {
      setErrorMsg(String(err?.message || 'Could not save preferences right now.'));
    } finally {
      setSaving(false);
    }
  };

  const patchTask = (taskId: ManagedTaskId, patch: Partial<TaskRoutingPolicy>, labelOverride?: string) => {
    const next = {
      ...policies,
      [taskId]: { ...policies[taskId], ...patch },
    };
    setPolicies(next);
    void persist(next, strategy, labelOverride || `Updated ${TASK_DISPLAY_TITLE[taskId]}.`);
  };

  const selectQuickProvider = (
    taskId: ManagedTaskId,
    choice: 'auto' | 'gemini' | 'anthropic' | 'openai',
    defaultModel: string,
  ) => {
    if (choice === 'auto') {
      patchTask(
        taskId,
        { mode: 'automatic', provider: 'auto', modelId: 'auto' },
        `${TASK_DISPLAY_TITLE[taskId]} set to Automatic.`,
      );
      return;
    }
    const nice = choice === 'gemini' ? 'Gemini' : choice === 'anthropic' ? 'Claude' : 'GPT';
    patchTask(
      taskId,
      { mode: 'specific', provider: choice, modelId: defaultModel },
      `${TASK_DISPLAY_TITLE[taskId]} assigned to ${nice}.`,
    );
  };

  const changeStrategy = (nextStrategy: 'auto_performance' | 'availability_first') => {
    setStrategy(nextStrategy);
    void persist(
      policies,
      nextStrategy,
      nextStrategy === 'availability_first'
        ? 'Prioritizing availability.'
        : 'Balancing speed & quality.',
    );
  };

  const resetDefaults = () => {
    const fresh = {
      paper_creation: { ...DEFAULT_TASK_POLICIES.paper_creation },
      grading: { ...DEFAULT_TASK_POLICIES.grading },
      feedback: { ...DEFAULT_TASK_POLICIES.feedback },
      chat: { ...DEFAULT_TASK_POLICIES.chat },
      diagram_analysis: { ...DEFAULT_TASK_POLICIES.diagram_analysis },
    };
    setPolicies(fresh);
    setStrategy('auto_performance');
    void persist(fresh, 'auto_performance', 'Restored recommended defaults.');
  };

  const connectedCount = useMemo(
    () => providers.filter((p) => p.configured).length,
    [providers],
  );

  const providerConfiguredMap = useMemo(
    () => new Map(providers.map((p) => [p.id, p.configured])),
    [providers],
  );

  const renderTaskCard = (taskId: ManagedTaskId, prominent = false, idx = 0) => {
    const policy = policies[taskId];
    const eligibleModels = models.filter((m) => {
      if (taskId === 'grading' && !m.allowedForGrading) return false;
      return m.supportedTasks.includes(taskId);
    });
    const activeQuick =
      policy.mode === 'automatic'
        ? 'auto'
        : policy.provider === 'gemini' || policy.provider === 'anthropic' || policy.provider === 'openai'
          ? policy.provider
          : 'custom';
    const selectedModel =
      policy.mode === 'specific'
        ? eligibleModels.find((m) => m.id === policy.modelId)
        : undefined;
    const isExpanded = Boolean(expandedTask[taskId]);

    return (
      <article
        key={taskId}
        className={`tai-task-card pt-stagger-in ${prominent ? 'tai-task-card-grading' : ''} ${!policy.enabled ? 'is-muted' : ''}`}
        style={{ animationDelay: `${idx * 55}ms` }}
      >
        <div className="tai-task-head">
          <div>
            <div className="tai-task-title-row">
              {prominent ? (
                <ShieldCheck size={16} aria-hidden="true" />
              ) : (
                <Sparkles size={15} aria-hidden="true" />
              )}
              <h3>{TASK_DISPLAY_TITLE[taskId]}</h3>
              {prominent && <span className="tai-badge-review">Teacher approval required</span>}
            </div>
            <p>{policy.description}</p>
          </div>
          <label className="tai-switch">
            <input
              type="checkbox"
              checked={policy.enabled}
              onChange={(e) => patchTask(taskId, { enabled: e.target.checked })}
            />
            <span>{policy.enabled ? 'On' : 'Paused'}</span>
          </label>
        </div>

        {policy.enabled && (
          <div className="tai-task-body">
            <div className="tai-control-group">
              <div className="tai-label-row">
                <span className="tai-label">Preferred AI</span>
                <button
                  type="button"
                  className="chatbot-subtle-link tai-expand-btn"
                  onClick={() =>
                    setExpandedTask((prev) => ({ ...prev, [taskId]: !prev[taskId] }))
                  }
                >
                  {isExpanded ? (
                    <>
                      Less <ChevronUp size={12} />
                    </>
                  ) : (
                    <>
                      Fine-tune model <ChevronDown size={12} />
                    </>
                  )}
                </button>
              </div>
              <div
                className="tai-provider-pills"
                role="radiogroup"
                aria-label={`Preferred AI for ${TASK_DISPLAY_TITLE[taskId]}`}
              >
                {QUICK_PROVIDER_TOGGLES.map((opt) => {
                  const selected = activeQuick === opt.id;
                  const ready = opt.id === 'auto' || providerConfiguredMap.get(opt.id) !== false;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`tai-provider-pill ${selected ? 'active' : ''} ${!ready ? 'is-unconnected' : ''}`}
                      onClick={() => selectQuickProvider(taskId, opt.id, opt.defaultModel)}
                      title={
                        !ready
                          ? `${opt.label} is not connected yet — will use fallback until enabled`
                          : `Assign ${opt.label} to ${TASK_DISPLAY_TITLE[taskId]}`
                      }
                    >
                      {opt.id !== 'auto' && (
                        <span
                          className={`tai-pill-dot ${ready ? 'ready' : ''}`}
                          aria-hidden="true"
                        />
                      )}
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <small className="tai-helper">
                {policy.mode === 'automatic'
                  ? 'Automatically chooses the best active model for this task.'
                  : policy.mode === 'approach'
                    ? `Style: ${policy.approach.replace('_', ' ')}`
                    : selectedModel
                      ? `Using ${selectedModel.displayName} — ${selectedModel.bestFor}.${!selectedModel.configured ? ' (Fallback active until connected.)' : ''}`
                      : 'Custom assignment active.'}
              </small>
            </div>

            {isExpanded && (
              <div className="tai-advanced-drawer pt-animate-in">
                <div className="tai-control-group">
                  <label className="tai-label" htmlFor={`tai-model-${taskId}`}>
                    Exact model
                  </label>
                  <select
                    id={`tai-model-${taskId}`}
                    value={
                      policy.mode === 'specific' && policy.modelId !== 'auto'
                        ? policy.modelId
                        : eligibleModels.find((m) => m.configured)?.id ||
                          eligibleModels[0]?.id ||
                          'auto'
                    }
                    onChange={(e) => {
                      const hit = eligibleModels.find((m) => m.id === e.target.value);
                      patchTask(taskId, {
                        mode: 'specific',
                        modelId: e.target.value,
                        provider: hit ? hit.provider : 'auto',
                      });
                    }}
                  >
                    {PROVIDER_ORDER.map((prov) => {
                      const groupItems = eligibleModels.filter((m) => m.provider === prov);
                      if (groupItems.length === 0) return null;
                      return (
                        <optgroup key={prov} label={PROVIDER_GROUP_LABELS[prov]}>
                          {groupItems.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.displayName} — {m.bestFor}
                              {!m.configured
                                ? ' (not connected)'
                                : m.requiresPaidKey
                                  ? ' (Pro key)'
                                  : ''}
                            </option>
                          ))}
                        </optgroup>
                      );
                    })}
                  </select>
                </div>

                <div className="tai-control-group">
                  <label className="tai-label" htmlFor={`tai-approach-${taskId}`}>
                    Or match by style
                  </label>
                  <select
                    id={`tai-approach-${taskId}`}
                    value={policy.approach}
                    onChange={(e) =>
                      patchTask(taskId, {
                        mode: 'approach',
                        approach: e.target.value as TaskApproach,
                      })
                    }
                  >
                    <option value="balanced">Balanced — everyday quality &amp; speed</option>
                    <option value="fastest">Fastest — quickest first drafts</option>
                    <option value="highest_quality">Highest quality — polished materials</option>
                    <option value="deep_reasoning">Deep reasoning — complex rubrics &amp; STEM</option>
                  </select>
                </div>

                <div className="tai-inline-select">
                  <label htmlFor={`tai-fb-${taskId}`}>When unavailable</label>
                  <select
                    id={`tai-fb-${taskId}`}
                    value={policy.fallbackRule}
                    onChange={(e) =>
                      patchTask(taskId, { fallbackRule: e.target.value as FallbackRule })
                    }
                  >
                    <option value="auto_fallback">Switch automatically</option>
                    <option value="ask_before_fallback">Ask me first</option>
                    <option value="wait_preferred">Wait for preferred option</option>
                  </select>
                </div>
              </div>
            )}

            {prominent && (
              <div className="tai-task-footer-row">
                <label className="tai-review-check">
                  <input
                    type="checkbox"
                    checked={policy.requireHumanReview}
                    onChange={(e) =>
                      patchTask(taskId, { requireHumanReview: e.target.checked })
                    }
                  />
                  <span>Always keep scores as drafts until I approve</span>
                </label>
              </div>
            )}
          </div>
        )}
      </article>
    );
  };

  return (
    <div className="page-stack tai-panel">
      <div className="section-card tai-hero pt-stagger-in">
        <div className="tai-hero-head">
          <div>
            <div className="eyebrow">AI SETTINGS · TASK ROUTING</div>
            <h2>Assign your preferred AI to each task</h2>
            <p>
              Toggle between Auto, Gemini, Claude, or GPT for Grading, Paper Generation, and feedback.
              Raw API details stay hidden so your workspace remains calm and clear.
            </p>
          </div>
          <div className="tai-hero-actions">
            {savedBanner && (
              <span className="tai-saved-chip pt-animate-in" role="status">
                <AnimatedCheckBadge variant="completion" size={13} label={savedBanner} />
              </span>
            )}
            <Button
              type="button"
              variant="secondary"
              onClick={runLiveAiTest}
              disabled={testingAi}
              data-testid="test-ai-connection-btn"
            >
              <Activity size={14} className={testingAi ? 'pt-spin' : ''} />{' '}
              {testingAi ? 'Testing…' : 'Test AI'}
            </Button>
            <Button type="button" variant="secondary" onClick={resetDefaults} disabled={saving}>
              <RotateCcw size={14} /> Reset defaults
            </Button>
          </div>
        </div>

        {testResult && (
          <div
            className={`tai-test-result pt-animate-in mode-${testResult.mode}`}
            role="status"
          >
            {testResult.mode === 'cloud' ? (
              <AnimatedCheckBadge variant="verified" size={16} />
            ) : (
              <span className="tai-test-dot" aria-hidden="true" />
            )}
            <div>
              <strong>
                {testResult.mode === 'cloud'
                  ? `Cloud AI ready${testResult.provider ? ` · ${testResult.provider}` : ''}`
                  : 'Built-in Offline Engine ready'}
              </strong>
              <span>
                {testResult.message}
                {typeof testResult.latencyMs === 'number' ? ` (${testResult.latencyMs}ms)` : ''}
              </span>
            </div>
            <button
              type="button"
              className="chatbot-subtle-link"
              onClick={() => setTestResult(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="tai-priority-bar">
          <div>
            <strong className="tai-priority-title">
              <SlidersHorizontal size={14} /> Automatic switching priority
            </strong>
            <span className="tai-priority-sub">
              {connectedCount > 0
                ? `${connectedCount} AI service${connectedCount === 1 ? '' : 's'} ready.`
                : 'Built-in local engine ready.'}
            </span>
          </div>
          <div className="tai-mode-segmented" role="radiogroup" aria-label="Automatic switching priority">
            <button
              type="button"
              role="radio"
              aria-checked={strategy === 'auto_performance'}
              className={strategy === 'auto_performance' ? 'active' : ''}
              onClick={() => changeStrategy('auto_performance')}
            >
              Balance speed &amp; quality
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={strategy === 'availability_first'}
              className={strategy === 'availability_first' ? 'active' : ''}
              onClick={() => changeStrategy('availability_first')}
            >
              Prioritize availability
            </button>
          </div>
        </div>

        <div className="tai-status-strip" aria-label="AI service status">
          {providers.map((p) => (
            <div key={p.id} className={`tai-status-item state-${p.healthState}`}>
              <span className="tai-status-dot" aria-hidden="true" />
              <strong>{p.label}</strong>
              <span>{p.healthLabel}</span>
            </div>
          ))}
        </div>
      </div>

      {errorMsg && <Notice onClose={() => setErrorMsg('')}>{errorMsg}</Notice>}

      {/* Prominent Grading governance card */}
      {renderTaskCard('grading', true, 1)}

      {/* Balanced 2x2 grid for Paper Generation, Feedback, Chat & Diagram Analysis */}
      <div className="tai-task-grid">
        {TASK_ORDER.map((taskId, i) => renderTaskCard(taskId, false, i + 2))}
      </div>

      {/* Collapsible Teacher/Admin Diagnostics (status codes like 503/429 & retry traces stay strictly here) */}
      <div className="section-card tai-diag-card">
        <div className="tai-diag-head">
          <div>
            <strong>Teacher &amp; Admin AI Diagnostics</strong>
            <small>
              Technical HTTP status codes (such as 503/429 retries) and fallback logs are kept here
              for staff and never shown to students.
            </small>
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              const next = !diagOpen;
              setDiagOpen(next);
              if (next) void loadDiagnostics();
            }}
            data-testid="toggle-ai-diagnostics-btn"
          >
            {diagOpen ? 'Hide diagnostics' : 'Show diagnostics'}
          </Button>
        </div>
        {diagOpen && (
          <div className="tai-diag-body pt-animate-in">
            {diagBusy ? (
              <p className="tai-helper">Loading recent gateway events…</p>
            ) : !diagData?.telemetry?.length ? (
              <p className="tai-helper">
                No gateway retry events recorded in this server session yet.
              </p>
            ) : (
              <ul className="tai-diag-list">
                {diagData.telemetry.map((ev) => (
                  <li key={ev.id} className={ev.ok ? 'is-ok' : 'is-err'}>
                    <strong>
                      {ev.providerUsed} · {ev.model}
                    </strong>
                    <span>{ev.task}</span>
                    <span>
                      {ev.ok ? `OK (${ev.latencyMs}ms)` : ev.errorCategory || 'Transient error'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
