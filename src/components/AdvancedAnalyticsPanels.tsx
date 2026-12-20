import React, { useMemo, useState } from 'react';
import { Radar, Scale, Users } from 'lucide-react';
import { spectralCollusion } from '../lib/integrity/advancedIntegrity';
import { gDinaEm } from '../lib/psychometrics/advancedPsychometrics';
import { mfrmCalibrate, type FacetRecord } from '../lib/psychometrics/learningScience';
import { Empty } from './UI';

interface MatrixAttempt {
  id: string;
  student_id?: string;
  student?: { display_name?: string; email?: string };
  status?: string;
}

interface MatrixQuestion {
  id: string;
  label?: string;
  prompt?: string;
  marks?: number;
  criteria?: Array<{ criterion_id: string; max_marks?: number }>;
  criteria_json?: Array<{ criterion_id: string; max_marks?: number }>;
}

interface MatrixResponse {
  attempt_id: string;
  question_id: string;
  marks_awarded?: number | null;
  criterion_marks?: Record<string, number>;
  graded_by?: string;
  gradedBy?: string;
  grader_uid?: string;
  teacher_uid?: string;
  rater?: string;
}

interface StudentVector {
  uid: string;
  name: string;
  vector: number[];
  gradedCount: number;
}

function studentName(attempt: MatrixAttempt): string {
  return attempt.student?.display_name || attempt.student?.email || attempt.student_id || attempt.id;
}

function buildStudentVectors(attempts: MatrixAttempt[], questions: MatrixQuestion[], responses: MatrixResponse[]): StudentVector[] {
  const gradable = questions.filter((question) => Number(question.marks || 0) > 0);
  const byAttempt = new Map<string, Map<string, MatrixResponse>>();
  for (const response of responses) {
    if (!byAttempt.has(response.attempt_id)) byAttempt.set(response.attempt_id, new Map());
    byAttempt.get(response.attempt_id)!.set(response.question_id, response);
  }
  return attempts
    .map((attempt) => {
      const answers = byAttempt.get(attempt.id) ?? new Map<string, MatrixResponse>();
      const vector = gradable.map((question) => {
        const response = answers.get(question.id);
        if (!response || response.marks_awarded == null) return 0;
        const max = Number(question.marks || 1);
        return Number(response.marks_awarded) / max >= 0.5 ? 1 : 0;
      });
      const gradedCount = gradable.filter((question) => answers.get(question.id)?.marks_awarded != null).length;
      return { uid: attempt.student_id || attempt.id, name: studentName(attempt), vector, gradedCount };
    })
    .filter((student) => student.gradedCount >= 3);
}

function CollusionRiskPanel({ students }: { students: StudentVector[] }) {
  const report = useMemo(() => (students.length >= 3 ? spectralCollusion(students.map((student) => student.vector)) : null), [students]);
  if (!report) {
    return (
      <article className="admin-ws-card">
        <h3><Users size={15} /> Collusion risk</h3>
        <Empty title="Not enough graded scripts" text="Three or more students with at least three graded answers are needed for the spectral comparison." />
      </article>
    );
  }
  const riskiest = [...report.pairs].sort((left, right) => right.risk - left.risk).slice(0, 5);
  return (
    <article className="admin-ws-card">
      <h3><Users size={15} /> Collusion risk</h3>
      <p className="muted small-note">
        Normalized-Laplacian clustering over answer agreement (Wesley&apos;s index). Highest pair risk{' '}
        <strong>{Math.round(report.maxRisk * 100)}%</strong>.
      </p>
      <div className="admin-risk-list">
        {riskiest.map((pair) => (
          <div className="admin-risk-row" key={`${pair.i}-${pair.j}`}>
            <span className="admin-risk-names">
              {students[pair.i].name} <span className="muted">vs</span> {students[pair.j].name}
            </span>
            <span className="admin-risk-track" aria-hidden="true">
              <i style={{ width: `${Math.round(pair.risk * 100)}%` }} />
            </span>
            <strong>{Math.round(pair.risk * 100)}%</strong>
          </div>
        ))}
      </div>
      <p className="muted small-note">
        Clusters: {report.clusters.map((cluster, index) => `${students[index].name.split(' ')[0]} (${cluster > 0 ? 'A' : 'B'})`).join(' · ')}
      </p>
      <details>
        <summary>How this is calculated</summary>
        <code>
          W_ij = max(0, (agreements - disagreements) / items); L_sym = I - D^(-1/2) W D^(-1/2); partition by the Fiedler
          vector; risk = similarity within cluster.
        </code>
      </details>
    </article>
  );
}

function StrandRadarPanel({ questions, criteria, students }: { questions: MatrixQuestion[]; criteria: Array<{ id: string; name?: string }>; students: StudentVector[] }) {
  const [selected, setSelected] = useState(0);
  const model = useMemo(() => {
    const attributeIds: string[] = [];
    for (const question of questions) {
      const links = question.criteria || question.criteria_json || [];
      for (const link of links) {
        if (link.criterion_id && !attributeIds.includes(link.criterion_id)) attributeIds.push(link.criterion_id);
      }
    }
    const attributes = attributeIds.slice(0, 8);
    if (attributes.length < 2 || questions.length < 4 || students.length < 5) return null;
    const qMatrix = questions.map((question) => {
      const links = question.criteria || question.criteria_json || [];
      return attributes.map((attribute) => (links.some((link) => link.criterion_id === attribute) ? 1 : 0));
    });
    if (qMatrix.some((row) => row.every((value) => value === 0))) return null;
    const responses = students.map((student) => student.vector.slice(0, questions.length));
    const result = gDinaEm(qMatrix, responses, { maxIterations: 200 });
    const labels = attributes.map((id) => criteria.find((criterion) => criterion.id === id)?.name || id.slice(0, 6));
    return { attributes, labels, result };
  }, [questions, criteria, students]);

  if (!students.length) {
    return (
      <article className="admin-ws-card">
        <h3><Radar size={15} /> G-DINA strand radar</h3>
        <Empty title="No graded responses yet" text="The cognitive-diagnosis radar appears once students have graded answers tagged to criteria." />
      </article>
    );
  }
  if (!model) {
    return (
      <article className="admin-ws-card">
        <h3><Radar size={15} /> G-DINA strand radar</h3>
        <Empty
          title="Strands not mapped yet"
          text="Link questions to at least two criteria (strands) and collect five graded scripts to run the G-DINA diagnosis."
        />
      </article>
    );
  }

  const student = students[Math.min(selected, students.length - 1)];
  const mastery = model.result.attributeMastery[Math.min(selected, students.length - 1)] || [];
  const count = model.labels.length;
  const center = 90;
  const radius = 62;
  const point = (index: number, value: number) => {
    const angle = (Math.PI * 2 * index) / count - Math.PI / 2;
    return [center + Math.cos(angle) * radius * value, center + Math.sin(angle) * radius * value] as const;
  };
  const polygon = mastery.map((value, index) => point(index, Math.max(0.05, value)).join(',')).join(' ');

  return (
    <article className="admin-ws-card">
      <h3><Radar size={15} /> G-DINA strand radar</h3>
      <div className="admin-radar-controls">
        <label>
          <span>Student</span>
          <select value={selected} onChange={(event) => setSelected(Number(event.target.value))}>
            {students.map((entry, index) => (
              <option key={entry.uid} value={index}>
                {entry.name}
              </option>
            ))}
          </select>
        </label>
        <span className="muted small-note">Slip/guess fitted by EM over {model.attributes.length} attributes.</span>
      </div>
      <div className="admin-radar">
        <svg viewBox="0 0 180 180" role="img" aria-label={`Attribute mastery radar for ${student.name}`}>
          {[0.25, 0.5, 0.75, 1].map((ring) => (
            <polygon
              key={ring}
              points={Array.from({ length: count }, (_, index) => point(index, ring).join(',')).join(' ')}
              fill="none"
              stroke="var(--line)"
              strokeWidth="0.7"
            />
          ))}
          {model.labels.map((label, index) => {
            const [x, y] = point(index, 1.18);
            return (
              <text key={label} x={x} y={y} textAnchor="middle" dominantBaseline="middle" fontSize="7" fill="var(--muted)">
                {label.length > 12 ? `${label.slice(0, 11)}…` : label}
              </text>
            );
          })}
          <polygon points={polygon} fill="color-mix(in srgb, var(--action) 26%, transparent)" stroke="var(--action)" strokeWidth="1.6" />
          {mastery.map((value, index) => {
            const [x, y] = point(index, Math.max(0.05, value));
            return <circle key={index} cx={x} cy={y} r="2.4" fill="var(--action-strong)" />;
          })}
        </svg>
        <ul className="admin-radar-legend">
          {model.labels.map((label, index) => (
            <li key={label}>
              <span>{label}</span>
              <strong>{Math.round((mastery[index] || 0) * 100)}%</strong>
            </li>
          ))}
        </ul>
      </div>
      <details>
        <summary>How this is calculated</summary>
        <code>
          P(X=1|alpha) = g + (1 - s - g) * prod(Q_jk * alpha_k); slip, guess and attribute prevalence fitted by EM; radar =
          marginal posterior mastery per attribute.
        </code>
      </details>
    </article>
  );
}

function GraderCalibrationPanel({ responses }: { responses: MatrixResponse[] }) {
  const records: FacetRecord[] = [];
  for (const response of responses) {
    if (response.marks_awarded == null) continue;
    const rater = response.graded_by || response.gradedBy || response.grader_uid || response.teacher_uid || response.rater;
    if (!rater) continue;
    records.push({
      student: String(response.attempt_id),
      task: String(response.question_id),
      rater: String(rater),
      score: Number(response.marks_awarded) > 0 ? 1 : 0,
      maxScore: 1,
    });
  }
  const result = useMemo(() => (records.length >= 8 ? mfrmCalibrate(records) : null), [responses]);
  if (!result) {
    return (
      <article className="admin-ws-card">
        <h3><Scale size={15} /> Grader calibration</h3>
        <Empty
          title="Rater-level scores not recorded yet"
          text="Calibration runs when graded responses carry the grader identity (graded_by) and at least eight scores exist."
        />
      </article>
    );
  }
  const raters = Object.keys(result.severities).sort();
  const worstSeverity = Math.max(...raters.map((key) => Math.abs(result.severities[key])), 0.001);
  return (
    <article className="admin-ws-card">
      <h3><Scale size={15} /> Grader calibration</h3>
      <p className="muted small-note">
        Many-facet Rasch severities with Sinkhorn-Knopp transport drift, {result.iterations} iterations,
        log-likelihood {result.logLikelihood.toFixed(2)}.
      </p>
      <div className="admin-risk-list">
        {raters.map((key) => {
          const fit = result.raterFit[key];
          const width = Math.round((Math.abs(result.severities[key]) / worstSeverity) * 100);
          return (
            <div className="admin-risk-row" key={key}>
              <span className="admin-risk-names">{key}</span>
              <span className="admin-risk-track" aria-hidden="true">
                <i style={{ width: `${width}%` }} />
              </span>
              <strong>{result.severities[key] >= 0 ? '+' : ''}{result.severities[key].toFixed(2)}</strong>
              <span className={`admin-role-pill ${fit.infit >= 0.5 && fit.infit <= 1.5 ? 'role-admin' : 'role-sub_admin'}`}>
                infit {fit.infit.toFixed(2)}
              </span>
            </div>
          );
        })}
      </div>
      <details>
        <summary>How this is calculated</summary>
        <code>
          logit P = theta_student - delta_task - phi_rater; facets by JMLE; phi drift = sum(P[c][d] (d - c)) from the
          Sinkhorn-Knopp transport plan between observed and expected score histograms.
        </code>
      </details>
    </article>
  );
}

/** Real-data analytics panels for the grading matrix. */
export function AdvancedAnalyticsPanels({
  questions,
  criteria,
  attempts,
  responses,
}: {
  questions: MatrixQuestion[];
  criteria: Array<{ id: string; name?: string }>;
  attempts: MatrixAttempt[];
  responses: MatrixResponse[];
}) {
  const students = useMemo(() => buildStudentVectors(attempts, questions, responses), [attempts, questions, responses]);
  const gradable = useMemo(() => questions.filter((question) => Number(question.marks || 0) > 0), [questions]);
  return (
    <section className="admin-ws-section advanced-analytics-panels" aria-label="Advanced assessment analytics">
      <div className="admin-ws-section-head">
        <div>
          <h2>Advanced analytics</h2>
          <p>Computed from this paper&apos;s graded responses - nothing is estimated when data is missing.</p>
        </div>
      </div>
      <div className="admin-ws-insight-grid">
        <CollusionRiskPanel students={students} />
        <GraderCalibrationPanel responses={responses} />
        <StrandRadarPanel questions={gradable} criteria={criteria} students={students} />
      </div>
    </section>
  );
}
