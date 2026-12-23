import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CircleDot, Copy, GitBranch, LineChart, Plus, RefreshCw, RotateCcw, Sparkles, Trash2, Zap } from 'lucide-react';
import { renderDiagramSvg, type DiagramForce, type DiagramKind, type DiagramSpec } from '../lib/diagrams/technicalDiagram';
import { lockDiagramContext } from '../lib/stimuli/contextLock';
import { isAbortError, StudioGenerationError, StudioRequestController } from '../lib/builder/studioAiClient';
import { diagramAiPayloadSchema, repairJsonText } from '../lib/builder/studioSchemas';
import { draftDiagramFromDescription } from '../lib/builder/diagramDraft';
import { applyDiagramSeed, pqFingerprint } from '../lib/builder/studioState';
import { createPcg64, seedFromString, seedToHex } from '../lib/math/pcg64';
import { Badge, Popover, Tabs } from './ui/pt-ui';
import { Button, Field, Notice } from './UI';

const KIND_GROUPS: Record<'physics' | 'charts' | 'geometry', Array<{ id: DiagramKind; label: string }>> = {
  physics: [
    { id: 'free_body', label: 'Free body' },
    { id: 'incline', label: 'Inclined plane' },
    { id: 'conical_pendulum', label: 'Pendulum' },
    { id: 'circuit', label: 'Circuit' },
  ],
  charts: [{ id: 'axes_chart', label: 'Axes & data' }],
  geometry: [{ id: 'geometry', label: 'Geometry' }],
};

const DEFAULT_FORCES: DiagramForce[] = [
  { label: 'N', angleDeg: 90, magnitude: 2 },
  { label: 'mg', angleDeg: 270, magnitude: 2 },
  { label: 'Ff', angleDeg: 180, magnitude: 1 },
];

function pointsToText(points: Array<{ x: number; y: number }>): string {
  return points.map((point) => `${point.x}, ${point.y}`).join('\n');
}

function textToPoints(text: string): Array<{ x: number; y: number }> {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => line.split(/[,\s]+/).map(Number))
    .filter((pair) => pair.length >= 2 && Number.isFinite(pair[0]) && Number.isFinite(pair[1]))
    .slice(0, 120)
    .map(([x, y]) => ({ x, y }));
}

export function DiagramStudio({
  initialSpec,
  initialSeed,
  onInsert,
  onGenerate,
  onGenerated,
  onStateChange,
  compact = false,
  questionContext = '',
}: {
  initialSpec?: DiagramSpec;
  initialSeed?: string;
  onInsert?: (svg: string, spec: DiagramSpec, meta?: { seed: string; ariaTitle: string; ariaDescription: string }) => void;
  onGenerate?: (request: { system: string; user: string; signal: AbortSignal }) => Promise<unknown>;
  onGenerated?: (spec: DiagramSpec, seed: string) => void;
  onStateChange?: (state: { spec: DiagramSpec; seed: string; ariaTitle: string; ariaDescription: string }) => void;
  compact?: boolean;
  /** The question stem this diagram must stay consistent with. */
  questionContext?: string;
}) {
  const [group, setGroup] = useState<'physics' | 'charts' | 'geometry'>(
    initialSpec?.kind === 'axes_chart' ? 'charts' : initialSpec?.kind === 'geometry' ? 'geometry' : 'physics',
  );
  const [spec, setSpec] = useState<DiagramSpec>(
    initialSpec || {
      kind: 'incline',
      title: 'Inclined plane',
      angleDeg: 30,
      bodyLabel: 'm = 2 kg',
      forces: DEFAULT_FORCES,
      caption: 'Resolve weight into components along and perpendicular to the plane.',
    },
  );
  const [seed, setSeed] = useState(initialSeed || seedToHex(seedFromString(`${initialSpec?.kind || 'diagram'}:${initialSpec?.title || ''}`)));
  const [ariaTitle, setAriaTitle] = useState(String(initialSpec?.title || 'Technical diagram'));
  const [ariaDescription, setAriaDescription] = useState(String(initialSpec?.ariaDescription || initialSpec?.caption || ''));
  const [describeText, setDescribeText] = useState('');
  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState('');
  const [demandText, setDemandText] = useState('0, 80\n40, 40\n80, 5');
  const [supplyText, setSupplyText] = useState('0, 5\n40, 40\n80, 85');
  const requestRef = useRef<StudioRequestController | null>(null);
  const propagatedRef = useRef(false);
  const initialKey = JSON.stringify({ spec: initialSpec || null, seed: initialSeed || '' });

  useEffect(() => {
    if (initialSpec) setSpec(initialSpec);
    if (initialSeed) setSeed(initialSeed);
    // Restores arrive as a new serialized value; local edits do not recreate it.
  }, [initialKey]);

  useEffect(() => {
    if (!propagatedRef.current) {
      propagatedRef.current = true;
      return;
    }
    onStateChange?.({ spec, seed, ariaTitle, ariaDescription });
  }, [spec, seed, ariaTitle, ariaDescription]);

  useEffect(() => () => requestRef.current?.cancel(), []);

  const patch = (change: Partial<DiagramSpec>) => setSpec((current) => ({ ...current, ...change }));
  const setForce = (index: number, change: Partial<DiagramForce>) =>
    patch({ forces: (spec.forces || []).map((force, i) => (i === index ? { ...force, ...change } : force)) });

  const chartSpec: DiagramSpec = {
    ...spec,
    kind: 'axes_chart',
    series: [
      { name: 'Demand', points: textToPoints(demandText) },
      { name: 'Supply', points: textToPoints(supplyText), kind: 'dashed' },
    ],
  };
  const effectiveSpec: DiagramSpec = {
    ...(spec.kind === 'axes_chart' ? chartSpec : spec),
    ariaDescription: ariaDescription || spec.caption,
  };
  const rendered = useMemo(() => renderDiagramSvg(effectiveSpec), [effectiveSpec]);
  const contextLock = useMemo(
    () => lockDiagramContext([questionContext, describeText].filter(Boolean).join('\n'), effectiveSpec),
    [questionContext, describeText, effectiveSpec],
  );
  const contextErrors = contextLock.issues.filter((entry) => entry.severity === 'error');

  const reRoll = () => {
    const nextSeed = seedToHex(createPcg64(seed).nextUint64());
    setSeed(nextSeed);
    setSpec((current) => applyDiagramSeed(current, nextSeed));
    setNotice('Parameters re-rolled from the new seed.');
  };

  const generate = async () => {
    if (!onGenerate) return;
    if (!describeText.trim()) {
      setNotice('Describe the diagram you want first.');
      return;
    }
    const controller = requestRef.current ?? (requestRef.current = new StudioRequestController());
    const signal = controller.begin();
    setGenerating(true);
    try {
      const reply = await onGenerate({
        system:
          'You design deterministic technical diagrams for a school assessment builder. Return JSON only with a diagram kind and numeric parameters. Never return SVG markup or prose.',
        user: describeText.trim(),
        signal,
      });
      if (signal.aborted) return;
      const parsed = diagramAiPayloadSchema.safeParse(repairJsonText(reply));
      if (!parsed.success) {
        const issues = parsed.error.issues.slice(0, 6).map((issue) => `${issue.path.join('.') || 'payload'}: ${issue.message}`);
        const draft = draftDiagramFromDescription(describeText, spec, seed);
        setSpec(draft);
        setAriaTitle(draft.title || 'Technical diagram');
        setAriaDescription(draft.ariaDescription || describeText);
        onGenerated?.(draft, seed);
        setNotice(`The AI diagram needs a fix: ${issues.join('; ')}. A draft was drawn from your description instead - adjust it before inserting.`);
        return;
      }
      const payload = parsed.data;
      const nextSeed = payload.seed && /^[0-9a-f]{1,32}$/i.test(payload.seed) ? payload.seed : seed;
      const nextSpec: DiagramSpec = {
        kind: payload.kind,
        title: payload.title,
        caption: payload.caption,
        width: payload.width,
        height: payload.height,
        xLabel: payload.xLabel,
        yLabel: payload.yLabel,
        xUnit: payload.xUnit,
        yUnit: payload.yUnit,
        series: payload.series,
        annotations: payload.annotations,
        angleDeg: payload.angleDeg,
        forces: payload.forces,
        bodyLabel: payload.bodyLabel,
        circuit: payload.circuit,
        geometry: payload.geometry,
        ariaDescription: payload.ariaDescription || payload.caption,
      };
      setSpec(nextSpec);
      setSeed(nextSeed);
      setAriaTitle(payload.ariaTitle || payload.title || 'Technical diagram');
      setAriaDescription(payload.ariaDescription || payload.caption || describeText);
      onGenerated?.(nextSpec, nextSeed);
      setNotice('Diagram parameters generated. Adjust anything before inserting.');
    } catch (error: any) {
      if (isAbortError(error)) {
        if (requestRef.current?.didTimeOut) {
          setNotice('The AI request timed out after 25 seconds. Nothing was lost - try again.');
        }
        return;
      }
      const draft = draftDiagramFromDescription(describeText, spec, seed);
      setSpec(draft);
      setAriaTitle(draft.title || 'Technical diagram');
      setAriaDescription(draft.ariaDescription || describeText);
      onGenerated?.(draft, seed);
      setNotice(
        `${error instanceof StudioGenerationError ? error.message : error?.message || 'Could not generate the diagram right now.'} A draft was drawn from your description instead - adjust it before inserting.`,
      );
    } finally {
      setGenerating(false);
    }
  };

  const switchKind = (kind: DiagramKind) => {
    setNotice('');
    if (kind === 'axes_chart') {
      patch({
        kind,
        title: spec.title || 'Data chart',
        xLabel: spec.xLabel || 'Quantity',
        yLabel: spec.yLabel || 'Price',
        xUnit: spec.xUnit || 'units',
        yUnit: spec.yUnit || 'USD',
      });
      return;
    }
    if (kind === 'circuit') {
      patch({
        kind,
        title: 'Series circuit',
        circuit: [
          { kind: 'battery', label: '12 V' },
          { kind: 'resistor', label: 'R1 = 4 Ω' },
          { kind: 'bulb', label: 'Lamp' },
        ],
      });
      return;
    }
    if (kind === 'geometry') {
      patch({ kind, title: 'Right triangle', geometry: [{ kind: 'triangle', label: 'a² + b² = c²', x: 140, y: 300 }] });
      return;
    }
    patch({ kind, title: kind === 'conical_pendulum' ? 'Conical pendulum' : kind === 'incline' ? 'Inclined plane' : 'Free-body diagram' });
  };

  return (
    <section className={`diagram-studio ${compact ? 'is-compact' : ''}`} aria-label="Technical diagram studio">
      <div className="diagram-studio-head">
        <div>
          <div className="eyebrow">
            <GitBranch size={13} /> PRECISE VECTOR DIAGRAMS
          </div>
          <h3>Diagram Studio</h3>
          <p>Structured specs in, crisp labeled SVG out - no raster image model, no out-of-scope pictures.</p>
        </div>
        <div className="diagram-studio-head-actions">
          <Badge tone={rendered.ok ? 'success' : 'danger'}>{rendered.ok ? 'SVG ready' : 'Needs input'}</Badge>
          <Popover
            ariaLabel="How the diagram is calculated"
            align="end"
            trigger={<button type="button" className="text-button">How this is calculated</button>}
          >
            <div className="pt-how-calc">
              <strong>Spec → SVG</strong>
              <p>
                Numbers are clamped to a fixed viewBox, labels are XML-escaped, and each series becomes a scaled
                polyline. Force arrows use polar coordinates from the body origin. The same spec always produces the
                same bytes, so printed papers never drift.
              </p>
            </div>
          </Popover>
        </div>
      </div>

      {notice && (
        <Notice tone="error" onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}

      <div className="diagram-studio-grid">
        <div className="diagram-studio-controls">
          <Tabs
            ariaLabel="Diagram family"
            value={group}
            onChange={(id) => {
              setGroup(id);
              switchKind(KIND_GROUPS[id][0].id);
            }}
            items={[
              { id: 'physics', label: 'Physics' },
              { id: 'charts', label: 'Charts' },
              { id: 'geometry', label: 'Geometry' },
            ]}
          />
          <div className="diagram-kind-row" role="group" aria-label="Diagram kind">
            {KIND_GROUPS[group].map((kind) => (
              <button
                key={kind.id}
                type="button"
                className={spec.kind === kind.id ? 'is-active' : ''}
                onClick={() => switchKind(kind.id)}
              >
                {kind.id === 'axes_chart' ? <LineChart size={13} /> : kind.id === 'circuit' ? <Zap size={13} /> : <CircleDot size={13} />}
                {kind.label}
              </button>
            ))}
          </div>

          <Field label="Title">
            <input value={spec.title || ''} onChange={(event) => patch({ title: event.target.value })} maxLength={120} />
          </Field>

          {(spec.kind === 'free_body' || spec.kind === 'incline' || spec.kind === 'conical_pendulum') && (
            <>
              <Field label={`Angle: ${Math.round(Number(spec.angleDeg || 0))}°`}>
                <input
                  type="range"
                  min={0}
                  max={75}
                  value={Number(spec.angleDeg || 0)}
                  onChange={(event) => patch({ angleDeg: Number(event.target.value) })}
                />
              </Field>
              <Field label="Body label">
                <input value={spec.bodyLabel || ''} onChange={(event) => patch({ bodyLabel: event.target.value })} maxLength={40} />
              </Field>
            </>
          )}

          {spec.kind !== 'axes_chart' && spec.kind !== 'circuit' && spec.kind !== 'conical_pendulum' && (
            <div className="diagram-force-editor">
              <div className="diagram-force-head">
                <strong>Vectors</strong>
                <Button
                  type="button"
                  variant="quiet"
                  onClick={() => patch({ forces: [...(spec.forces || []), { label: 'F', angleDeg: 0, magnitude: 1 }] })}
                >
                  <Plus size={12} /> Add vector
                </Button>
              </div>
              {(spec.forces || []).map((force, index) => (
                <div className="diagram-force-row" key={index}>
                  <input value={force.label} aria-label={`Vector ${index + 1} label`} maxLength={16} onChange={(event) => setForce(index, { label: event.target.value })} />
                  <input
                    type="number"
                    aria-label={`Vector ${index + 1} angle`}
                    value={force.angleDeg}
                    onChange={(event) => setForce(index, { angleDeg: Number(event.target.value) })}
                  />
                  <input
                    type="number"
                    min={-2}
                    max={4}
                    step={0.5}
                    aria-label={`Vector ${index + 1} magnitude`}
                    value={force.magnitude}
                    onChange={(event) => setForce(index, { magnitude: Number(event.target.value) })}
                  />
                  <button
                    type="button"
                    className="icon-button danger-ink"
                    aria-label={`Remove vector ${index + 1}`}
                    onClick={() => patch({ forces: (spec.forces || []).filter((_, i) => i !== index) })}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
              <small className="muted small-note">Label · angle in degrees (0 = right, 90 = up) · relative magnitude.</small>
            </div>
          )}

          {spec.kind === 'axes_chart' && (
            <div className="diagram-chart-editor">
              <div className="form-grid">
                <Field label="X axis">
                  <input value={spec.xLabel || ''} onChange={(event) => patch({ xLabel: event.target.value })} />
                </Field>
                <Field label="X unit">
                  <input value={spec.xUnit || ''} onChange={(event) => patch({ xUnit: event.target.value })} />
                </Field>
                <Field label="Y axis">
                  <input value={spec.yLabel || ''} onChange={(event) => patch({ yLabel: event.target.value })} />
                </Field>
                <Field label="Y unit">
                  <input value={spec.yUnit || ''} onChange={(event) => patch({ yUnit: event.target.value })} />
                </Field>
              </div>
              <div className="form-grid">
                <Field label="Demand points (x, y)">
                  <textarea rows={4} value={demandText} onChange={(event) => setDemandText(event.target.value)} />
                </Field>
                <Field label="Supply points (x, y)">
                  <textarea rows={4} value={supplyText} onChange={(event) => setSupplyText(event.target.value)} />
                </Field>
              </div>
            </div>
          )}

          {spec.kind === 'circuit' && (
            <div className="diagram-circuit-editor">
              {(spec.circuit || []).map((component, index) => (
                <Field key={index} label={`${component.kind} label`}>
                  <input
                    value={component.label}
                    onChange={(event) =>
                      patch({ circuit: (spec.circuit || []).map((item, i) => (i === index ? { ...item, label: event.target.value } : item)) })
                    }
                  />
                </Field>
              ))}
            </div>
          )}

          {spec.kind === 'geometry' && (
            <Field label="Shape label">
              <input
                value={spec.geometry?.[0]?.label || ''}
                onChange={(event) => patch({ geometry: [{ ...(spec.geometry?.[0] || { kind: 'triangle' }), label: event.target.value }] })}
              />
            </Field>
          )}

          {onGenerate && (
            <div className="diagram-ai-row">
              <Field label="Describe a diagram (AI drafts the parameters, the SVG engine draws it)">
                <input
                  value={describeText}
                  onChange={(event) => setDescribeText(event.target.value)}
                  placeholder="Free-body diagram of a 2 kg block on a 30° incline with friction…"
                  maxLength={400}
                />
              </Field>
              <div className="diagram-studio-actions">
                <Button type="button" onClick={() => void generate()} disabled={generating}>
                  <Sparkles size={13} /> {generating ? 'Generating…' : 'Draft parameters'}
                </Button>
                {generating && (
                  <Button
                    type="button"
                    variant="quiet"
                    onClick={() => {
                      requestRef.current?.cancel();
                      setGenerating(false);
                    }}
                  >
                    Cancel
                  </Button>
                )}
              </div>
            </div>
          )}

          <div className="diagram-seed-row">
            <Field label="PCG64 seed">
              <input value={seed} onChange={(event) => setSeed(event.target.value)} maxLength={32} />
            </Field>
            <Button type="button" variant="secondary" onClick={reRoll}>
              <RefreshCw size={13} /> Re-roll parameters
            </Button>
            <Badge tone="neutral">PQ {pqFingerprint(JSON.stringify(spec)) || '—'}</Badge>
          </div>

          <div className="form-grid">
            <Field label="ARIA title">
              <input value={ariaTitle} onChange={(event) => setAriaTitle(event.target.value)} maxLength={160} />
            </Field>
            <Field label="ARIA description">
              <textarea rows={2} value={ariaDescription} onChange={(event) => setAriaDescription(event.target.value)} maxLength={400} />
            </Field>
          </div>

          <div className="diagram-studio-actions">
            <Button type="button" variant="secondary" onClick={() => setSpec(initialSpec || { kind: 'incline', angleDeg: 30, forces: DEFAULT_FORCES })}>
              <RotateCcw size={13} /> Reset
            </Button>
            <Button
              type="button"
              onClick={() => {
                if (!rendered.ok) {
                  setNotice(rendered.issues.join(' '));
                  return;
                }
                if (contextErrors.length) {
                  setNotice(contextErrors.map((entry) => entry.message).join(' '));
                  return;
                }
                onInsert?.(rendered.svg, effectiveSpec, {
                  seed,
                  ariaTitle: ariaTitle || effectiveSpec.title || 'Technical diagram',
                  ariaDescription: ariaDescription || effectiveSpec.caption || '',
                });
              }}
              disabled={!rendered.ok}
            >
              <Copy size={13} /> Use this diagram
            </Button>
          </div>
        </div>

        <div className="diagram-studio-preview" aria-live="polite">
          {rendered.ok ? (
            <div dangerouslySetInnerHTML={{ __html: rendered.svg }} />
          ) : (
            <div className="diagram-empty">
              <GitBranch size={26} />
              <p>{rendered.issues.join(' ') || 'Add data to draw the figure.'}</p>
            </div>
          )}
          <small className="muted small-note">
            {rendered.width}×{rendered.height} viewBox · {rendered.ok ? 'inline SVG, print-safe' : 'no output yet'}
          </small>
          {contextLock.issues.length > 0 && (
            <div className="muted small-note" aria-live="polite">
              <Badge tone={contextLock.ok ? 'neutral' : 'danger'}>
                {contextLock.ok ? 'Context locked' : 'Context mismatch'}
              </Badge>
              <ul>
                {contextLock.issues.slice(0, 6).map((entry, index) => (
                  <li key={`${entry.code}-${index}`} style={entry.severity === 'error' ? { color: 'var(--pt-danger, #b42318)' } : undefined}>
                    {entry.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
