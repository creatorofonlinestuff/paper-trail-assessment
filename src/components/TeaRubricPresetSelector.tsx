import React, { useMemo, useState } from 'react';
import { BookMarked, Check, Layers, ShieldCheck, Sparkles } from 'lucide-react';
import {
  RUBRIC_TEMPLATES,
  RubricTemplate,
  TASK_AI_LEVEL_META,
  TaskAiLevel,
  getRecommendedAiLevelForTemplate,
  getRubricFrameworks,
  getTaskAiLevelMeta,
  loadCustomRubricTemplates,
  loadRubricTagOverrides,
  mergeRubricTemplatesWithCustom,
} from '../lib/rubricTemplates';
import { Button } from './UI';

export interface TeaRubricPresetSelectorProps {
  selectedTemplateId?: string;
  aiSupportLevel: TaskAiLevel;
  activeQuestionLabel?: string;
  hasActiveQuestion: boolean;
  disabled?: boolean;
  onSelectTemplateId: (id: string) => void;
  onChangeAiSupportLevel: (level: TaskAiLevel) => void;
  onLoadCriteriaToPaper: (template: RubricTemplate, recommendedAi: TaskAiLevel) => void;
  onApplyToActiveQuestion: (template: RubricTemplate, syncMarks: boolean, recommendedAi: TaskAiLevel) => void;
  onOpenFullLibrary: () => void;
}

const AI_LEVEL_ORDER: TaskAiLevel[] = ['ai_off', 'hints_only', 'coach', 'open'];

export function TeaRubricPresetSelector({
  selectedTemplateId,
  aiSupportLevel,
  activeQuestionLabel,
  hasActiveQuestion,
  disabled,
  onSelectTemplateId,
  onChangeAiSupportLevel,
  onLoadCriteriaToPaper,
  onApplyToActiveQuestion,
  onOpenFullLibrary,
}: TeaRubricPresetSelectorProps) {
  const [syncMarks, setSyncMarks] = useState(true);
  const [justLoadedAction, setJustLoadedAction] = useState<'paper' | 'question' | null>(null);

  const allTemplates = useMemo(
    () =>
      mergeRubricTemplatesWithCustom(
        RUBRIC_TEMPLATES,
        loadCustomRubricTemplates(),
        loadRubricTagOverrides(),
      ),
    [],
  );

  const selectedTemplate = useMemo(
    () => allTemplates.find((t) => t.id === selectedTemplateId) || allTemplates[0],
    [allTemplates, selectedTemplateId],
  );

  const frameworks = useMemo(() => getRubricFrameworks(), []);
  const customTemplates = useMemo(() => allTemplates.filter((t) => t.isCustom), [allTemplates]);

  const recommendedAi = selectedTemplate ? getRecommendedAiLevelForTemplate(selectedTemplate) : 'hints_only';
  const activeAiMeta = getTaskAiLevelMeta(aiSupportLevel);

  const markJustLoaded = (kind: 'paper' | 'question') => {
    setJustLoadedAction(kind);
    window.setTimeout(() => {
      setJustLoadedAction((cur) => (cur === kind ? null : cur));
    }, 2400);
  };

  return (
    <section
      className="tea-preset-bar"
      aria-label="TEA Rubric Preset Selector & AI Guardrail Mode"
      data-testid="tea-rubric-preset-selector"
    >
      <div className="tea-preset-row">
        <div className="tea-preset-select-col">
          <div className="tea-preset-label-row">
            <BookMarked size={14} className="tea-preset-icon" />
            <label htmlFor="builder-tea-rubric-select" className="tea-preset-title">
              TEA Rubric Preset
            </label>
            {selectedTemplate && (
              <span className="tea-preset-scale-note">
                {selectedTemplate.standardCode} · <strong>{selectedTemplate.totalPoints} pts</strong>
              </span>
            )}
          </div>

          <div className="tea-preset-controls">
            <select
              id="builder-tea-rubric-select"
              className="tea-preset-select"
              disabled={disabled}
              value={selectedTemplate?.id || ''}
              onChange={(e) => onSelectTemplateId(e.target.value)}
            >
              {customTemplates.length > 0 && (
                <optgroup label="Your Custom Rubrics">
                  {customTemplates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.title} ({tpl.totalPoints} pts)
                    </option>
                  ))}
                </optgroup>
              )}
              {frameworks.map((fw) => {
                const items = allTemplates.filter((t) => !t.isCustom && t.framework === fw);
                if (!items.length) return null;
                return (
                  <optgroup key={fw} label={fw}>
                    {items.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.title} ({tpl.totalPoints} pts)
                      </option>
                    ))}
                  </optgroup>
                );
              })}
            </select>

            <div className="tea-preset-actions">
              <Button
                type="button"
                variant="secondary"
                disabled={disabled || !selectedTemplate}
                data-testid="tea-load-paper-criteria-btn"
                onClick={() => {
                  if (!selectedTemplate) return;
                  onLoadCriteriaToPaper(selectedTemplate, recommendedAi);
                  markJustLoaded('paper');
                }}
              >
                {justLoadedAction === 'paper' ? (
                  <span className="pt-inline-check-pop">
                    <Check size={14} /> Loaded Criteria
                  </span>
                ) : (
                  <>
                    <Layers size={14} /> Load Criteria to Paper
                  </>
                )}
              </Button>

              <Button
                type="button"
                variant="primary"
                disabled={disabled || !selectedTemplate || !hasActiveQuestion}
                data-testid="tea-apply-active-q-btn"
                onClick={() => {
                  if (!selectedTemplate) return;
                  onApplyToActiveQuestion(selectedTemplate, syncMarks, recommendedAi);
                  markJustLoaded('question');
                }}
                title={
                  hasActiveQuestion
                    ? `Insert TEA markscheme criteria into ${activeQuestionLabel || 'active question'}`
                    : 'Select a question below first'
                }
              >
                {justLoadedAction === 'question' ? (
                  <span className="pt-inline-check-pop">
                    <Check size={14} /> Applied to {activeQuestionLabel || 'Q'}
                  </span>
                ) : (
                  <>
                    <Sparkles size={14} /> Apply to {activeQuestionLabel || 'Active Q'}
                  </>
                )}
              </Button>

              <Button type="button" variant="quiet" onClick={onOpenFullLibrary}>
                Full Guide
              </Button>
            </div>
          </div>

          {selectedTemplate && (
            <div className="tea-preset-meta">
              <div className="tea-preset-traits">
                {selectedTemplate.traits.map((tr) => (
                  <span key={tr.name} className="tea-trait-item">
                    {tr.name} <em>(0–{tr.maxPoints})</em>
                  </span>
                ))}
                <label className="tea-sync-marks-toggle">
                  <input
                    type="checkbox"
                    checked={syncMarks}
                    disabled={disabled}
                    onChange={(e) => setSyncMarks(e.target.checked)}
                  />
                  <span>Sync question marks ({selectedTemplate.totalPoints}m)</span>
                </label>
              </div>
              {selectedTemplate.scoringRule && (
                <p className="tea-preset-rule">
                  <strong>Scoring criterion:</strong> {selectedTemplate.scoringRule}
                </p>
              )}
            </div>
          )}
        </div>

        <div className="tea-ai-guardrail-col">
          <div className="tea-preset-label-row">
            <ShieldCheck size={14} className="tea-preset-icon" />
            <span className="tea-preset-title">Task AI Guardrail</span>
            {recommendedAi !== aiSupportLevel && selectedTemplate && (
              <button
                type="button"
                className="tea-ai-recommend-link"
                disabled={disabled}
                onClick={() => onChangeAiSupportLevel(recommendedAi)}
                title="Match the research-recommended AI level for this rubric"
              >
                Use suggested ({TASK_AI_LEVEL_META[recommendedAi].shortLabel})
              </button>
            )}
          </div>
          <div className="tea-ai-segmented" role="radiogroup" aria-label="Per-task AI support level">
            {AI_LEVEL_ORDER.map((lvl) => {
              const meta = TASK_AI_LEVEL_META[lvl];
              const active = aiSupportLevel === lvl;
              return (
                <button
                  key={lvl}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={disabled}
                  data-testid={`ai-guardrail-${lvl}`}
                  className={`tea-ai-seg-btn tone-${meta.badgeTone} ${active ? 'active' : ''}`}
                  onClick={() => onChangeAiSupportLevel(lvl)}
                  title={meta.teacherNote}
                >
                  {meta.shortLabel}
                </button>
              );
            })}
          </div>
          <p className="tea-ai-student-preview">
            <strong>Student rule:</strong> {activeAiMeta.studentBanner}
          </p>
        </div>
      </div>
    </section>
  );
}
