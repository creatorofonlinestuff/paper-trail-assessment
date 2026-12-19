import React, { useEffect, useMemo, useState } from 'react';
import {
  MODEL_CATALOG,
  PROVIDER_GROUP_LABELS,
  parseCustomModelId,
  type CatalogProviderId,
  type LiveCatalogModel,
  type ManagedTaskId,
  type SessionModelChoice,
} from '../lib/modelCatalog';
import { fetchLiveModelCatalog } from '../lib/geminiClient';

const PROVIDER_ORDER: Array<Exclude<CatalogProviderId, 'local'>> = [
  'gemini',
  'anthropic',
  'openai',
  'mistral',
  'openrouter',
];

function serializeChoice(choice: SessionModelChoice): string {
  if (choice.kind === 'specific' && choice.modelId) {
    return `model:${choice.modelId}`;
  }
  return `preset:${choice.preset || 'recommended'}`;
}

function parseChoice(value: string, catalog: LiveCatalogModel[]): SessionModelChoice {
  if (value.startsWith('model:')) {
    const id = value.slice('model:'.length);
    const hit = catalog.find((m) => m.id === id);
    if (hit) {
      return {
        kind: 'specific',
        preset: 'recommended',
        provider: hit.provider,
        modelId: hit.id,
      };
    }
  }
  const preset = (value.replace(/^preset:/, '') || 'recommended') as SessionModelChoice['preset'];
  return { kind: 'preset', preset };
}

export function SessionModelPicker({
  id,
  label = 'Model',
  scopeHint = 'This session',
  taskId,
  role = 'teacher',
  value,
  onChange,
  compact = false,
}: {
  id: string;
  label?: string;
  scopeHint?: string;
  taskId: ManagedTaskId;
  role?: 'teacher' | 'student';
  value: SessionModelChoice;
  onChange: (next: SessionModelChoice) => void;
  compact?: boolean;
}) {
  const [models, setModels] = useState<LiveCatalogModel[]>(() =>
    MODEL_CATALOG.map((m) => ({
      ...m,
      configured: true,
      available: true,
      healthState: 'working_well',
      healthLabel: 'Working well',
    })),
  );
  const [customDraft, setCustomDraft] = useState('');

  const applyCustomModel = () => {
    const parsed = parseCustomModelId(customDraft);
    if (!parsed) return;
    onChange({
      kind: 'specific',
      preset: 'recommended',
      provider: parsed.provider,
      modelId: `${parsed.provider}:${parsed.modelId}`,
    });
    setCustomDraft('');
  };

  useEffect(() => {
    let alive = true;
    fetchLiveModelCatalog()
      .then((res) => {
        if (!alive || !Array.isArray(res?.models)) return;
        setModels(res.models);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const filtered = useMemo(() => {
    return models.filter((m) => {
      if (role === 'student' && taskId === 'chat' && !m.allowedForStudentChat) return false;
      if (taskId === 'grading' && !m.allowedForGrading) return false;
      return m.supportedTasks.includes(taskId);
    });
  }, [models, role, taskId]);

  const grouped = useMemo(() => {
    return PROVIDER_ORDER.map((provider) => ({
      provider,
      label: PROVIDER_GROUP_LABELS[provider],
      items: filtered.filter((m) => m.provider === provider),
    })).filter((g) => g.items.length > 0);
  }, [filtered]);

  const selectedModel = useMemo(
    () => (value.kind === 'specific' ? models.find((m) => m.id === value.modelId) : undefined),
    [models, value],
  );

  return (
    <div className={`session-model-picker ${compact ? 'compact' : ''}`}>
      <div className="session-model-row">
        <label htmlFor={id}>{label}</label>
        <select
          id={id}
          value={serializeChoice(value)}
          onChange={(e) => onChange(parseChoice(e.target.value, models))}
          aria-label={`${label} (${scopeHint})`}
        >
          <optgroup label="Smart approach">
            <option value="preset:recommended">Recommended — best fit</option>
            <option value="preset:fast">Fast — quicker replies</option>
            <option value="preset:high_quality">High quality — richer output</option>
            {role === 'teacher' && (
              <option value="preset:deep">Deep reasoning — complex tasks</option>
            )}
          </optgroup>
          {grouped.map((group) => (
            <optgroup key={group.provider} label={group.label}>
              {group.items.map((m) => {
                const tag = !m.configured
                  ? ' · not connected'
                  : m.healthState === 'unavailable'
                    ? ' · paused'
                    : m.requiresPaidKey
                      ? ' · Pro key'
                      : '';
                return (
                  <option key={m.id} value={`model:${m.id}`}>
                    {m.displayName} ({m.bestFor}){tag}
                  </option>
                );
              })}
            </optgroup>
          ))}
        </select>
        {scopeHint && <span className="session-model-scope">{scopeHint}</span>}
      </div>
      {!compact && (
        <div className="session-model-custom">
          <input
            value={customDraft}
            onChange={(event) => setCustomDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                applyCustomModel();
              }
            }}
            placeholder="More models: provider:model-id (e.g. openai:gpt-6-mini)"
            aria-label="Custom model id"
          />
          <button type="button" onClick={applyCustomModel} disabled={!parseCustomModelId(customDraft)}>
            Use
          </button>
        </div>
      )}
      {!compact && selectedModel && (
        <div className="session-model-note">
          <span>{selectedModel.summary}</span>
          {!selectedModel.configured && (
            <em> · Falls back automatically to an active provider until connected.</em>
          )}
        </div>
      )}
      {!compact && value.kind === 'specific' && !selectedModel && (
        <div className="session-model-note">
          <span>
            Custom model “{value.modelId}” will be used for this session once its provider is connected.
          </span>
        </div>
      )}
    </div>
  );
}
