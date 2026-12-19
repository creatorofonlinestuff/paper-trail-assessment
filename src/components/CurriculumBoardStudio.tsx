import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  GraduationCap,
  Plus,
  Redo2,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
} from 'lucide-react';
import { Button, Empty, Field, Notice } from './UI';
import { useUndoableState } from '../hooks/useUndoableState';
import {
  BUILT_IN_CURRICULUM_TEMPLATES,
  getCurriculumTemplate,
  type CurriculumTemplate,
} from '../lib/curriculum/builtInFrameworks';
import {
  mapScoreToBand,
  normalizeFrameworkDefinition,
  validateCompetencyTree,
  validateFrameworkDefinition,
} from '../lib/curriculum/frameworkDefinition';
import { projectFrameworkResult } from '../lib/curriculum/aggregationEngine';
import { compileBoardSystemPrompt } from '../lib/curriculum/promptCompiler';
import type {
  CompetencyNodeDefinition,
  FrameworkVersionDefinition,
  TelemetryPoint,
} from '../lib/curriculum/types';
import { readLocalJson, writeLocalJson } from '../lib/storageUtils';

const SAVED_BOARDS_KEY = 'papertrail:curriculum-boards:v1';
const SAMPLE_SCORE_PATTERN = [0.55, 0.72, 0.68, 0.84, 0.62, 0.9];

interface SavedBoard {
  id: string;
  name: string;
  savedAt: string;
  definition: FrameworkVersionDefinition;
  nodes: CompetencyNodeDefinition[];
}

function sampleEvents(nodes: CompetencyNodeDefinition[]): TelemetryPoint[] {
  if (!nodes.length) return [];
  return SAMPLE_SCORE_PATTERN.map((normalizedScore, index) => ({
    nodeId: nodes[index % nodes.length].code,
    normalizedScore,
    timestampMs: Date.UTC(2026, 0, 10 + index),
    weight: 1,
  }));
}

function loadSavedBoards(): SavedBoard[] {
  const saved = readLocalJson<SavedBoard[]>(SAVED_BOARDS_KEY);
  return Array.isArray(saved) ? saved : [];
}

interface BoardDraft {
  templateId: string;
  definition: FrameworkVersionDefinition;
  nodes: CompetencyNodeDefinition[];
}

export function CurriculumBoardStudio() {
  const boardHistory = useUndoableState<BoardDraft>(
    {
      templateId: BUILT_IN_CURRICULUM_TEMPLATES[0].id,
      definition: getCurriculumTemplate(BUILT_IN_CURRICULUM_TEMPLATES[0].id).definition,
      nodes: getCurriculumTemplate(BUILT_IN_CURRICULUM_TEMPLATES[0].id).nodes,
    },
    60,
  );
  const { templateId, definition, nodes } = boardHistory.value;
  const lastEditAtRef = useRef(0);
  const commit = (updater: (current: BoardDraft) => BoardDraft, forceNewStep = false) => {
    const now = Date.now();
    const coalesce = !forceNewStep && now - lastEditAtRef.current < 700;
    lastEditAtRef.current = now;
    boardHistory.set(updater, { coalesce });
  };
  const setDefinition = (updater: React.SetStateAction<FrameworkVersionDefinition>) =>
    commit((current) => ({
      ...current,
      definition: typeof updater === 'function' ? (updater as (prev: FrameworkVersionDefinition) => FrameworkVersionDefinition)(current.definition) : updater,
    }));
  const setNodes = (updater: React.SetStateAction<CompetencyNodeDefinition[]>) =>
    commit((current) => ({
      ...current,
      nodes: typeof updater === 'function' ? (updater as (prev: CompetencyNodeDefinition[]) => CompetencyNodeDefinition[])(current.nodes) : updater,
    }));
  const [savedBoards, setSavedBoards] = useState<SavedBoard[]>(loadSavedBoards);
  const [notice, setNotice] = useState('');
  const [promptOpen, setPromptOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return;
      if (typing) return;
      event.preventDefault();
      if (event.shiftKey) {
        boardHistory.redo();
      } else {
        boardHistory.undo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [boardHistory]);

  const issues = useMemo(
    () => [...validateFrameworkDefinition(definition), ...validateCompetencyTree(nodes)],
    [definition, nodes],
  );

  const compiledPrompt = useMemo(
    () => compileBoardSystemPrompt(definition, nodes),
    [definition, nodes],
  );

  const simulations = useMemo(() => {
    const boards: CurriculumTemplate[] = [
      { id: 'current', summary: 'Current board', definition, nodes },
      ...BUILT_IN_CURRICULUM_TEMPLATES.filter((template) => template.id !== templateId),
    ];
    return boards.map((board) => ({
      id: board.id,
      name: board.definition.name,
      method: board.definition.aggregationRules.method,
      projection: projectFrameworkResult(sampleEvents(board.nodes), board.definition, board.nodes),
    }));
  }, [definition, nodes, templateId]);

  const sampleProficiency = simulations[0]?.projection.proficiency ?? null;
  const sampleBand =
    sampleProficiency != null ? mapScoreToBand(sampleProficiency, definition.scaleConfig) : null;

  const loadTemplate = (id: string) => {
    const template = getCurriculumTemplate(id);
    commit(() => ({
      templateId: id,
      definition: normalizeFrameworkDefinition(template.definition),
      nodes: template.nodes.map((node) => ({ ...node, rubricDescriptors: { ...(node.rubricDescriptors || {}) } })),
    }), true);
    setNotice('');
  };

  const patchDefinition = (patch: Partial<FrameworkVersionDefinition>) =>
    setDefinition((current) => normalizeFrameworkDefinition({ ...current, ...patch }));

  const patchBand = (index: number, patch: Record<string, unknown>) =>
    setDefinition((current) => {
      const bands = current.scaleConfig.bands.map((band, i) => (i === index ? { ...band, ...patch } : band));
      return normalizeFrameworkDefinition({ ...current, scaleConfig: { ...current.scaleConfig, bands } });
    });

  const addBand = () =>
    setDefinition((current) => {
      const last = current.scaleConfig.bands[current.scaleConfig.bands.length - 1];
      const nextMin = last ? Math.min(100, last.maxPct + 1) : 0;
      const bands = [
        ...current.scaleConfig.bands,
        {
          id: `band_${current.scaleConfig.bands.length + 1}`,
          label: 'New band',
          gradeCode: String(current.scaleConfig.bands.length + 1),
          minPct: nextMin,
          maxPct: 100,
        },
      ];
      return normalizeFrameworkDefinition({ ...current, scaleConfig: { ...current.scaleConfig, bands } });
    });

  const removeBand = (index: number) =>
    setDefinition((current) =>
      normalizeFrameworkDefinition({
        ...current,
        scaleConfig: {
          ...current.scaleConfig,
          bands: current.scaleConfig.bands.filter((_, i) => i !== index),
        },
      }),
    );

  const patchNode = (index: number, patch: Partial<CompetencyNodeDefinition>) =>
    setNodes((current) => current.map((node, i) => (i === index ? { ...node, ...patch } : node)));

  const addNode = () =>
    setNodes((current) => [
      ...current,
      { code: `NODE-${current.length + 1}`, title: 'New competency', weightMultiplier: 1 },
    ]);

  const saveBoard = () => {
    const board: SavedBoard = {
      id: `board_${Date.now()}`,
      name: definition.name,
      savedAt: new Date().toISOString(),
      definition,
      nodes,
    };
    const next = [board, ...savedBoards].slice(0, 20);
    setSavedBoards(next);
    writeLocalJson(SAVED_BOARDS_KEY, next);
    setNotice(`Saved "${definition.name}" on this device.`);
  };

  const deleteBoard = (id: string) => {
    const next = savedBoards.filter((board) => board.id !== id);
    setSavedBoards(next);
    writeLocalJson(SAVED_BOARDS_KEY, next);
  };

  const openBoard = (board: SavedBoard) => {
    commit(() => ({
      templateId: 'custom',
      definition: normalizeFrameworkDefinition(board.definition),
      nodes: board.nodes,
    }), true);
    setNotice(`Loaded "${board.name}".`);
  };

  return (
    <div className="page-stack curriculum-studio">
      <div className="page-heading">
        <div>
          <div className="eyebrow">HYPER-ADAPTIVE CURRICULUM ENGINE</div>
          <h1>Board Architect Studio</h1>
          <p>
            Any board is data: scale bands, aggregation logic, terminology, competency tree and an AI
            grading directive. Preview the compiled prompt and simulate outcomes before publishing.
          </p>
        </div>
        <div className="curriculum-history-actions">
          <Button
            type="button"
            variant="secondary"
            disabled={!boardHistory.canUndo}
            onClick={() => boardHistory.undo()}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 size={14} /> Undo
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={!boardHistory.canRedo}
            onClick={() => boardHistory.redo()}
            title="Redo (Ctrl+Shift+Z)"
          >
            <Redo2 size={14} /> Redo
          </Button>
          <span className="curriculum-chip">{boardHistory.historyDepth} steps back</span>
        </div>
      </div>

      {notice && <Notice onClose={() => setNotice('')}>{notice}</Notice>}

      <section className="section-card">
        <div className="section-heading">
          <div>
            <h2>1. Start from a board</h2>
            <p>Templates are fully editable. Experimental boards can be saved and compared side by side.</p>
          </div>
          <Button type="button" variant="secondary" onClick={saveBoard}>
            <Save size={15} /> Save board
          </Button>
        </div>
        <div className="curriculum-template-grid">
          {BUILT_IN_CURRICULUM_TEMPLATES.map((template) => (
            <button
              key={template.id}
              type="button"
              className={'curriculum-template-card ' + (templateId === template.id ? 'selected' : '')}
              onClick={() => loadTemplate(template.id)}
            >
              <GraduationCap size={18} />
              <strong>{template.definition.name}</strong>
              <span>{template.summary}</span>
              <em>{template.definition.aggregationRules.method.replace(/_/g, ' ')}</em>
            </button>
          ))}
        </div>
      </section>

      <div className="curriculum-columns">
        <section className="section-card">
          <div className="section-heading">
            <div>
              <h2>2. Framework definition</h2>
              <p>Scale, aggregation, terminology and the AI directive.</p>
            </div>
          </div>
          <div className="form-grid">
            <Field label="Framework name">
              <input value={definition.name} onChange={(e) => patchDefinition({ name: e.target.value })} />
            </Field>
            <Field label="Version">
              <input value={definition.version} onChange={(e) => patchDefinition({ version: e.target.value })} />
            </Field>
            <Field label="Scale type">
              <select
                value={definition.scaleConfig.type}
                onChange={(e) =>
                  patchDefinition({
                    scaleConfig: { ...definition.scaleConfig, type: e.target.value as any },
                  })
                }
              >
                <option value="ordinal_band">Ordinal band</option>
                <option value="numeric">Numeric</option>
                <option value="boolean_mastery">Mastery</option>
              </select>
            </Field>
            <Field label="Aggregation method">
              <select
                value={definition.aggregationRules.method}
                onChange={(e) =>
                  patchDefinition({
                    aggregationRules: { ...definition.aggregationRules, method: e.target.value as any },
                  })
                }
              >
                <option value="weighted_mean">Weighted mean</option>
                <option value="decaying_avg">Decaying average</option>
                <option value="conjunctive_hurdle">Conjunctive hurdle</option>
                <option value="best_fit_mode">Best fit</option>
                <option value="narrative_only">Narrative only</option>
              </select>
            </Field>
            {definition.aggregationRules.method === 'conjunctive_hurdle' && (
              <Field label="Hurdle threshold (0-1)">
                <input
                  type="number"
                  step="0.05"
                  min="0.01"
                  max="1"
                  value={definition.aggregationRules.minimumThresholdPerNode ?? 0.75}
                  onChange={(e) =>
                    patchDefinition({
                      aggregationRules: {
                        ...definition.aggregationRules,
                        minimumThresholdPerNode: Number(e.target.value),
                      },
                    })
                  }
                />
              </Field>
            )}
            {(definition.aggregationRules.method === 'decaying_avg' ||
              definition.aggregationRules.method === 'best_fit_mode') && (
              <Field label="Recency bias (0-1)">
                <input
                  type="number"
                  step="0.05"
                  min="0.05"
                  max="1"
                  value={definition.aggregationRules.recencyBias ?? 0.65}
                  onChange={(e) =>
                    patchDefinition({
                      aggregationRules: { ...definition.aggregationRules, recencyBias: Number(e.target.value) },
                    })
                  }
                />
              </Field>
            )}
          </div>

          <h3 className="curriculum-subhead">Terminology</h3>
          <div className="form-grid">
            {(['assessment', 'criterion', 'term', 'grade'] as const).map((key) => (
              <Field key={key} label={`Word for "${key}"`}>
                <input
                  value={definition.terminologyMap[key] || ''}
                  onChange={(e) =>
                    patchDefinition({
                      terminologyMap: { ...definition.terminologyMap, [key]: e.target.value },
                    })
                  }
                />
              </Field>
            ))}
          </div>

          <h3 className="curriculum-subhead">AI pedagogical directive (treated as untrusted data)</h3>
          <textarea
            className="curriculum-directive"
            rows={4}
            maxLength={4000}
            value={definition.aiPedagogicalDirective}
            onChange={(e) => patchDefinition({ aiPedagogicalDirective: e.target.value })}
            placeholder="e.g. Award achievement levels using holistic best-fit descriptors, not fractional points."
          />

          <h3 className="curriculum-subhead">Scale bands</h3>
          <div className="curriculum-band-list">
            {definition.scaleConfig.bands.map((band, index) => (
              <div className="curriculum-band-row" key={`${band.id}-${index}`}>
                <input
                  aria-label={`Band ${index + 1} label`}
                  value={band.label}
                  onChange={(e) => patchBand(index, { label: e.target.value })}
                />
                <input
                  aria-label={`Band ${index + 1} grade code`}
                  className="curriculum-band-code"
                  value={band.gradeCode}
                  onChange={(e) => patchBand(index, { gradeCode: e.target.value })}
                />
                <input
                  aria-label={`Band ${index + 1} minimum percent`}
                  type="number"
                  min={0}
                  max={100}
                  value={band.minPct}
                  onChange={(e) => patchBand(index, { minPct: Number(e.target.value) })}
                />
                <input
                  aria-label={`Band ${index + 1} maximum percent`}
                  type="number"
                  min={0}
                  max={100}
                  value={band.maxPct}
                  onChange={(e) => patchBand(index, { maxPct: Number(e.target.value) })}
                />
                <button type="button" className="icon-button" aria-label="Remove band" onClick={() => removeBand(index)}>
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
          <Button type="button" variant="secondary" onClick={addBand}>
            <Plus size={14} /> Add band
          </Button>
        </section>

        <section className="section-card">
          <div className="section-heading">
            <div>
              <h2>3. Competency tree</h2>
              <p>Recursive nodes with rubric descriptors and weights.</p>
            </div>
            <Button type="button" variant="secondary" onClick={addNode}>
              <Plus size={14} /> Add node
            </Button>
          </div>
          <div className="curriculum-node-list">
            {nodes.map((node, index) => (
              <div className="curriculum-node-card" key={`${node.code}-${index}`}>
                <div className="curriculum-node-row">
                  <input
                    aria-label="Competency code"
                    className="curriculum-node-code"
                    value={node.code}
                    onChange={(e) => patchNode(index, { code: e.target.value })}
                  />
                  <input
                    aria-label="Competency title"
                    value={node.title}
                    onChange={(e) => patchNode(index, { title: e.target.value })}
                  />
                  <input
                    aria-label="Weight multiplier"
                    className="curriculum-node-weight"
                    type="number"
                    min={0.1}
                    max={100}
                    step="0.1"
                    value={node.weightMultiplier ?? 1}
                    onChange={(e) => patchNode(index, { weightMultiplier: Number(e.target.value) })}
                  />
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Remove ${node.code}`}
                    onClick={() => setNodes((current) => current.filter((_, i) => i !== index))}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                <input
                  aria-label="Parent competency code"
                  placeholder="Parent code (optional)"
                  value={node.parentCode || ''}
                  onChange={(e) => patchNode(index, { parentCode: e.target.value || null })}
                />
              </div>
            ))}
          </div>

          <div className={'curriculum-validation ' + (issues.length ? 'has-issues' : 'is-valid')}>
            {issues.length ? (
              <>
                <AlertTriangle size={16} />
                <ul>
                  {issues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              </>
            ) : (
              <>
                <CheckCircle2 size={16} />
                <span>Definition is internally consistent and safe to compile.</span>
              </>
            )}
          </div>

          <div className="curriculum-prompt-head">
            <Button type="button" variant="secondary" onClick={() => setPromptOpen((open) => !open)}>
              <Eye size={14} /> {promptOpen ? 'Hide' : 'Preview'} compiled AI prompt
            </Button>
            <span className="curriculum-prompt-meta">{compiledPrompt.length} chars</span>
          </div>
          {promptOpen && <pre className="curriculum-prompt-preview">{compiledPrompt}</pre>}
        </section>
      </div>

      <section className="section-card">
        <div className="section-heading">
          <div>
            <h2>4. What-if simulator</h2>
            <p>
              The same demo evidence pattern is replayed through each board's own competency nodes. Raw
              telemetry never changes when rules do.
            </p>
          </div>
          <span className="curriculum-chip">
            <Sparkles size={13} /> {sampleBand ? `Current band: ${sampleBand.label}` : 'Current band: not yet mapped'}
          </span>
        </div>
        <div className="curriculum-sim-table">
          <div className="curriculum-sim-head">
            <span>Board</span>
            <span>Method</span>
            <span>Result</span>
            <span>Band</span>
            <span>Diagnostic</span>
          </div>
          {simulations.map((simulation) => (
            <div className="curriculum-sim-row" key={simulation.id}>
              <strong>{simulation.name}</strong>
              <span>{simulation.method.replace(/_/g, ' ')}</span>
              <span>
                {simulation.projection.proficiency != null
                  ? `${Math.round(simulation.projection.proficiency * 100)}%`
                  : 'Narrative'}
              </span>
              <span>{simulation.projection.band?.label || '—'}</span>
              <span className="curriculum-sim-diagnostic">{simulation.projection.diagnostic}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="section-card">
        <div className="section-heading">
          <div>
            <h2>Saved boards</h2>
            <p>Device-local drafts; publish them to the framework tables when ready.</p>
          </div>
          <span className="curriculum-chip">
            <ShieldCheck size={13} /> AES-sealed exam delivery stays unchanged
          </span>
        </div>
        {savedBoards.length === 0 ? (
          <Empty title="No saved boards yet" text="Architect a board above and click Save board." />
        ) : (
          <div className="curriculum-saved-list">
            {savedBoards.map((board) => (
              <div className="curriculum-saved-row" key={board.id}>
                <div>
                  <strong>{board.name}</strong>
                  <span>
                    v{board.definition.version} · {board.nodes.length} nodes ·{' '}
                    {new Date(board.savedAt).toLocaleString()}
                  </span>
                </div>
                <div className="curriculum-saved-actions">
                  <Button type="button" variant="secondary" onClick={() => openBoard(board)}>
                    Open
                  </Button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Delete ${board.name}`}
                    onClick={() => deleteBoard(board.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
