/**
 * Teacher console for prerequisite-aware remediation and printable OMR papers.
 *
 * Strictly pt-ui. The BKT plan recomputes live as the teacher records a
 * correct/missed micro-quiz response; the print tab builds the deterministic
 * booklet and can decode a synthetic scan through the real OMR pipeline.
 */

import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  FileDown,
  GitBranch,
  Printer,
  ScanLine,
  XCircle,
} from 'lucide-react';
import {
  Badge,
  Disclosure,
  Progress,
  Sheet,
  StatTile,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Tabs,
} from './ui/pt-ui';
import {
  BKT_DEFAULTS,
  buildKnowledgeGraph,
  bktUpdate,
  prescribeRemediation,
  type KnowledgeNode,
} from '../lib/math/knowledgeGraph';
import {
  buildExamBooklet,
  renderBookletHtml,
  renderOmrSheetSvg,
  type BookletModel,
} from '../lib/print/examBookletEngine';
import { decodeOmrSheet, type OmrDecodeResult } from '../lib/print/omrDecoder';

const NOW = Date.UTC(2026, 0, 2, 9, 0, 0);

const GRAPH_NODES: KnowledgeNode[] = [
  { id: 'fractions', name: 'Fractions & ratios' },
  { id: 'algebra', name: 'Algebraic manipulation', prerequisites: ['fractions'] },
  { id: 'graphing', name: 'Graphing functions', prerequisites: ['algebra'] },
  { id: 'quadratics', name: 'Quadratic functions', prerequisites: ['algebra'] },
  { id: 'calculus', name: 'Introductory calculus', prerequisites: ['quadratics', 'graphing'] },
];

const INITIAL_MASTERY: Record<string, number> = {
  fractions: 0.42,
  algebra: 0.22,
  graphing: 0.55,
  quadratics: 0.48,
  calculus: 0.12,
};

const SAMPLE_QUESTIONS = [
  {
    id: 'bq1',
    prompt: 'Describe the role of the water potential gradient in osmosis.',
    marks: 4,
    options: ['Water moves to lower potential', 'Solutes move to higher potential', 'Water moves to higher potential', 'Cells actively pump water'],
    correctOptionIndex: 0,
    stimulus: 'A potato cylinder is placed in distilled water and in 0.5 mol dm⁻³ sucrose.',
  },
  {
    id: 'bq2',
    prompt: 'Explain why net movement stops at equilibrium.',
    marks: 6,
    type: 'extended' as const,
  },
  {
    id: 'bq3',
    prompt: 'Calculate the solute potential of the cell (show units).',
    marks: 3,
    type: 'numeric' as const,
  },
  {
    id: 'bq4',
    prompt: 'Evaluate the reliability of the data in Table 2.',
    marks: 8,
    type: 'extended' as const,
  },
];

function buildSampleBooklet(): BookletModel {
  return buildExamBooklet({
    assessmentId: 'preview_booklet',
    title: 'Biology Paper 2 · Cells & Transport',
    subject: 'Biology',
    code: 'BIO-P2',
    durationMinutes: 90,
    seed: 'preview-print-run',
    nowMs: NOW,
    sections: [
      { id: 'a', title: 'Section A · Short answers', instructions: 'Answer all questions.', questions: SAMPLE_QUESTIONS.slice(0, 2) },
      { id: 'b', title: 'Section B · Extended response', questions: SAMPLE_QUESTIONS.slice(2) },
    ],
    omr: { questionCount: 4, choiceCount: 4, studentIdDigits: 7 },
  });
}

/** Draws the OMR template into a canvas exactly like a clean scan would look. */
function renderSyntheticScan(model: BookletModel, answers: Record<string, string>): ImageData | null {
  if (typeof document === 'undefined') return null;
  const width = 600;
  const height = 848;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  const scaleX = width / model.omr.width;
  const scaleY = height / model.omr.height;
  context.fillStyle = '#000';
  for (const fiducial of model.omr.fiducials) {
    const half = (fiducial.size / 2) * scaleX;
    context.fillRect(fiducial.x * scaleX - half, fiducial.y * scaleY - half, half * 2, half * 2);
  }
  for (const bubble of model.omr.bubbles) {
    const cx = bubble.cx * scaleX;
    const cy = bubble.cy * scaleY;
    const radius = bubble.r * scaleX;
    context.beginPath();
    context.arc(cx, cy, radius, 0, Math.PI * 2);
    context.strokeStyle = '#333';
    context.lineWidth = 1;
    context.stroke();
    if (answers[bubble.block] === bubble.label) {
      context.beginPath();
      context.arc(cx, cy, radius * 0.8, 0, Math.PI * 2);
      context.fillStyle = '#000';
      context.fill();
    }
  }
  return context.getImageData(0, 0, width, height);
}

export function LearningRecoveryConsole() {
  const [tab, setTab] = useState<'plan' | 'print'>('plan');
  const [mastery, setMastery] = useState<Record<string, number>>(INITIAL_MASTERY);
  const [lastUpdate, setLastUpdate] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [decode, setDecode] = useState<OmrDecodeResult | null>(null);

  const { graph, cycles } = useMemo(() => buildKnowledgeGraph(GRAPH_NODES), []);
  const plan = useMemo(
    () => prescribeRemediation({ graph, mastery, targetId: 'calculus', questionsPerTopic: 3, nowMs: NOW }),
    [graph, mastery],
  );
  const booklet = useMemo(buildSampleBooklet, []);

  const record = (topicId: string, correct: boolean) => {
    const before = mastery[topicId] ?? BKT_DEFAULTS.pInit;
    const after = bktUpdate(before, correct);
    setMastery((previous) => ({ ...previous, [topicId]: Number(after.toFixed(4)) }));
    setLastUpdate(
      `${graph.nodes.get(topicId)?.name || topicId}: ${correct ? 'correct' : 'missed'} · BKT ${Math.round(before * 100)}% → ${Math.round(after * 100)}%`,
    );
  };

  const downloadBooklet = () => {
    const html = renderBookletHtml(booklet);
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${booklet.assessmentId}-${booklet.versionLabel}.html`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const printBooklet = () => {
    if (typeof window === 'undefined') return;
    const popup = window.open('', '_blank', 'noopener,noreferrer');
    if (!popup) return;
    popup.document.write(renderBookletHtml(booklet));
    popup.document.close();
    popup.focus();
    popup.print();
  };

  const simulateScan = () => {
    const answers: Record<string, string> = {};
    booklet.omr.questionIds.forEach((questionId, index) => {
      const key = booklet.answerKey[questionId];
      answers[questionId] =
        key?.correctOptionIndex != null ? booklet.omr.choiceLabels[key.correctOptionIndex] : booklet.omr.choiceLabels[index % booklet.omr.choiceLabels.length];
    });
    const image = renderSyntheticScan(booklet, answers);
    if (!image) return;
    setDecode(decodeOmrSheet({ width: image.width, height: image.height, data: image.data }, booklet.omr));
  };

  return (
    <section className="section-card" aria-label="Learning recovery and printable OMR">
      <div className="section-heading">
        <div>
          <div className="eyebrow">
            <GitBranch size={13} /> PREREQUISITE-AWARE RECOVERY
          </div>
          <h2>BKT remediation and printable OMR in one console</h2>
          <p>Shapley credit finds the bottleneck, BKT updates as you record responses, and the print run is repeatable.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Badge tone={cycles.length ? 'danger' : 'success'}>
            {cycles.length ? `${cycles.length} cycle(s)` : 'DAG acyclic'}
          </Badge>
          <Badge tone="accent">target: calculus</Badge>
          <Badge tone="outline">{booklet.versionLabel}</Badge>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 10, marginBottom: 14 }}>
        <StatTile label="Readiness" value={`${Math.round(plan.readiness * 100)}%`} hint="weakest prerequisite" tone={plan.readiness < 0.4 ? 'warning' : 'success'} />
        <StatTile label="Assigned" value={plan.assigned.length} hint={`${plan.skipped.length} skipped`} tone="accent" />
        <StatTile label="Estimated" value={`${plan.estimatedMinutes}m`} hint="micro-quizzes" />
        <StatTile label="OMR bubbles" value={booklet.omr.bubbles.length} hint="fiducials + answers" />
      </div>

      <Tabs
        ariaLabel="Recovery console views"
        value={tab}
        onChange={(id) => setTab(id as 'plan' | 'print')}
        items={[
          { id: 'plan', label: 'Prerequisite plan', count: plan.assigned.length },
          { id: 'print', label: 'Print & OMR' },
        ]}
      />

      {tab === 'plan' && (
        <div style={{ display: 'grid', gap: 12, marginTop: 14 }}>
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <small className="muted">Target readiness · {plan.targetName}</small>
              <small className="muted">{Math.round(plan.readiness * 100)}%</small>
            </div>
            <Progress value={plan.readiness * 100} tone={plan.readiness < 0.4 ? 'warning' : 'success'} label="Target readiness" />
          </div>

          {lastUpdate && <p className="muted small-note" style={{ margin: 0 }}>{lastUpdate}</p>}

          <div style={{ display: 'grid', gap: 10 }}>
            {plan.assigned.length === 0 ? (
              <p className="muted">Every prerequisite is above the mastery threshold. The target is ready.</p>
            ) : (
              plan.assigned.map((item) => (
                <div key={item.topicId} className="section-card" style={{ margin: 0, padding: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                    <strong style={{ fontSize: 13 }}>{item.name}</strong>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <Badge tone="outline">Shapley {item.shapley.toFixed(3)}</Badge>
                      <Badge tone={item.mastery < 0.3 ? 'danger' : item.mastery < 0.6 ? 'warning' : 'success'}>
                        {Math.round(item.mastery * 100)}% mastery
                      </Badge>
                      {item.blockedBy.length > 0 && <Badge tone="warning">{item.blockedBy.length} prereq gap</Badge>}
                    </div>
                  </div>
                  <Progress value={item.mastery * 100} tone={item.mastery < 0.3 ? 'danger' : item.mastery < 0.6 ? 'warning' : 'success'} label={`${item.name} mastery`} />
                  <p className="muted small-note" style={{ margin: '4px 0 8px' }}>{item.reason}</p>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                    <button type="button" className="text-button" onClick={() => record(item.topicId, true)}>
                      <CheckCircle2 size={13} /> Record correct
                    </button>
                    <button type="button" className="text-button" onClick={() => record(item.topicId, false)}>
                      <XCircle size={13} /> Record miss
                    </button>
                  </div>
                  <Disclosure summary={`Micro-quiz · ${item.microQuiz.length} questions · ${item.microQuiz.reduce((sum, question) => sum + question.marks, 0)} marks`}>
                    <ol style={{ margin: 0, paddingLeft: 18 }}>
                      {item.microQuiz.map((question) => (
                        <li key={question.id} style={{ marginBottom: 8 }}>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                            <Badge tone="outline">{question.commandTerm}</Badge>
                            <span>{question.prompt}</span>
                            <Badge tone="neutral">{question.marks}m</Badge>
                          </div>
                          {question.scaffold && <small className="muted">{question.scaffold}</small>}
                        </li>
                      ))}
                    </ol>
                  </Disclosure>
                </div>
              ))
            )}
          </div>

          <Disclosure summary="How the plan is chosen">
            <p>
              The prerequisite closure of the target is matched with Tarjan’s cycle guard. BKT turns each
              correct/missed response into a mastery belief. Shapley values split the weakest-link readiness floor across
              the prerequisites, so a topic earns credit only when mastering it actually lifts the floor. Priority is
              deficit × (0.25 + Shapley), and the plan is emitted in topological order so a prerequisite is always
              practised before its dependents.
            </p>
          </Disclosure>
        </div>
      )}

      {tab === 'print' && (
        <div style={{ display: 'grid', gap: 12, marginTop: 14 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
            <StatTile label="Questions" value={booklet.questionCount} hint={`${booklet.sections.length} sections`} tone="accent" />
            <StatTile label="Total marks" value={booklet.totalMarks} hint={`${booklet.durationMinutes} minutes`} />
            <StatTile label="Seed" value={<span style={{ fontSize: 11, fontFamily: 'monospace' }}>{booklet.seed.slice(0, 10)}</span>} hint="Repeatable booklet seed" />
            <StatTile label="Warnings" value={booklet.warnings.length} tone={booklet.warnings.length ? 'warning' : 'success'} />
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="text-button" onClick={() => setDrawerOpen(true)}>
              <ScanLine size={13} /> Open print/OMR drawer
            </button>
            <button type="button" className="text-button" onClick={printBooklet}>
              <Printer size={13} /> Print booklet
            </button>
            <button type="button" className="text-button" onClick={downloadBooklet}>
              <FileDown size={13} /> Download HTML
            </button>
          </div>

          <div style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 10, background: 'var(--paper)', overflow: 'hidden' }}>
            <div dangerouslySetInnerHTML={{ __html: renderOmrSheetSvg(booklet.omr, { title: `${booklet.title} · ${booklet.versionLabel}` }) }} />
          </div>

          <Disclosure summary="Print determinism">
            <p>
              The same seed reproduces the question order, the option order, the correct-option mapping and the exact OMR
              geometry. Printing twice yields the same paper; a different seed is a different version, which is why the
              version label is printed on the cover and the OMR sheet.
            </p>
          </Disclosure>
        </div>
      )}

      <Sheet
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={<span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><ScanLine size={16} /> Print &amp; OMR</span>}
        footer={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center' }}>
            <small className="muted" style={{ flex: '1 1 160px' }}>
              {decode
                ? `Decoded in ${decode.elapsedMs.toFixed(1)} ms · Otsu ${decode.otsuThreshold}`
                : 'Generate the sheet, then simulate a scan to run the decoder.'}
            </small>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="text-button" onClick={simulateScan}>
                <ScanLine size={13} /> Simulate scan
              </button>
              <button type="button" className="text-button" onClick={downloadBooklet}>
                <FileDown size={13} /> Download
              </button>
            </div>
          </div>
        }
      >
        <div style={{ display: 'grid', gap: 12 }}>
          <div style={{ border: '1px solid var(--line)', borderRadius: 10, overflow: 'hidden', background: '#fff' }}>
            <div dangerouslySetInnerHTML={{ __html: renderOmrSheetSvg(booklet.omr, { title: booklet.title }) }} />
          </div>

          {decode && (
            <div style={{ display: 'grid', gap: 10 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 8 }}>
                <StatTile label="Decoded" value={Object.values(decode.answers).filter(Boolean).length} hint={`${decode.blank.length} blank`} tone="success" />
                <StatTile label="Ambiguous" value={decode.ambiguous.length} tone={decode.ambiguous.length ? 'warning' : 'neutral'} />
                <StatTile label="Decode time" value={`${decode.elapsedMs.toFixed(1)} ms`} hint="< 50 ms budget" tone="accent" />
                <StatTile label="Student ID" value={decode.studentId} hint="no id bubbles marked" />
              </div>
              <Table>
                <THead>
                  <TR>
                    <TH>Question</TH>
                    <TH>Answer</TH>
                    <TH>Confidence</TH>
                  </TR>
                </THead>
                <TBody>
                  {booklet.omr.questionIds.map((questionId, index) => (
                    <TR key={questionId}>
                      <TD>{index + 1}</TD>
                      <TD>
                        <Badge tone={decode.answers[questionId] ? 'success' : 'warning'}>
                          {decode.answers[questionId] ?? 'blank'}
                        </Badge>
                      </TD>
                      <TD>{decode.confidence[questionId]?.toFixed(3)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          )}

          <Disclosure summary="How the OMR decoder works">
            <p>
              The four corner fiducials give a homography between the printed template and the photographed page.
              Otsu binarizes the scan, each bubble is sampled in template coordinates after the projective correction,
              and the darkest choice per row wins. A close runner-up is flagged ambiguous instead of silently guessed.
            </p>
          </Disclosure>
        </div>
      </Sheet>
    </section>
  );
}
