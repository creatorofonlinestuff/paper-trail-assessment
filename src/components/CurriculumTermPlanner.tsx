import React, { useMemo, useState } from 'react';
import { Badge, Progress, StatTile } from './ui/pt-ui';
import {
  buildTermProgressReport,
  normalizeUnitPlanTopic,
  validateTermHeader,
} from '../lib/curriculum/termPlanner';
import type { CriterionCode } from '../lib/psychometrics/adaptiveBootstrap';

interface PlannerTopic {
  id: string;
  title: string;
  keyConcept: string;
  statementOfInquiry: string;
  atlSkills: string[];
}

interface PlannerTerm {
  id: string;
  termNumber: number;
  title: string;
  startDate: string;
  endDate: string;
  topics: PlannerTopic[];
}

interface CriterionEntry {
  id: string;
  termId: string;
  criterionCode: CriterionCode;
  levelAchieved: number;
  maxLevel: number;
  gradedAtMs: number;
  assessmentTitle: string;
}

interface PortfolioArtifact {
  id: string;
  termId: string;
  title: string;
  artifactKind: string;
  contentMarkdown: string;
  teacherFeedback: string | null;
}

const SUBJECT_ID = 'preview-subject';

const seedTerms: PlannerTerm[] = [
  {
    id: 'term-1',
    termNumber: 1,
    title: 'Term 1 · Foundations',
    startDate: '2026-09-01',
    endDate: '2026-12-15',
    topics: [
      {
        id: 'topic-1',
        title: 'Cells & transport',
        keyConcept: 'Systems',
        statementOfInquiry: 'How do cells exchange matter with their environment?',
        atlSkills: ['Research', 'Critical thinking'],
      },
      {
        id: 'topic-2',
        title: 'Forces & equilibrium',
        keyConcept: 'Relationships',
        statementOfInquiry: 'When does a system stop changing?',
        atlSkills: ['Problem solving'],
      },
    ],
  },
  {
    id: 'term-2',
    termNumber: 2,
    title: 'Term 2 · Mechanics',
    startDate: '2027-01-08',
    endDate: '2027-04-02',
    topics: [
      {
        id: 'topic-3',
        title: 'Waves',
        keyConcept: 'Change',
        statementOfInquiry: 'How does energy travel without matter travelling with it?',
        atlSkills: ['Communication'],
      },
    ],
  },
];

const seedEntries: CriterionEntry[] = [
  { id: 'e1', termId: 'term-1', criterionCode: 'A', levelAchieved: 5, maxLevel: 8, gradedAtMs: 1_760_000_000_000, assessmentTitle: 'Cells quiz' },
  { id: 'e2', termId: 'term-1', criterionCode: 'A', levelAchieved: 7, maxLevel: 8, gradedAtMs: 1_760_500_000_000, assessmentTitle: 'Transport lab' },
  { id: 'e3', termId: 'term-1', criterionCode: 'B', levelAchieved: 3, maxLevel: 8, gradedAtMs: 1_760_700_000_000, assessmentTitle: 'Data analysis' },
  { id: 'e4', termId: 'term-1', criterionCode: 'C', levelAchieved: 6, maxLevel: 8, gradedAtMs: 1_760_900_000_000, assessmentTitle: 'Osmosis write-up' },
  { id: 'e5', termId: 'term-2', criterionCode: 'A', levelAchieved: 4, maxLevel: 8, gradedAtMs: 1_780_000_000_000, assessmentTitle: 'Wave basics' },
];

const seedArtifacts: PortfolioArtifact[] = [
  {
    id: 'a1',
    termId: 'term-1',
    title: 'Osmosis lab evidence',
    artifactKind: 'lab_evidence',
    contentMarkdown: 'Potato cores in sucrose solutions; mass change plotted against concentration.',
    teacherFeedback: 'Good method. Add the uncertainty for the balance readings.',
  },
  {
    id: 'a2',
    termId: 'term-2',
    title: 'Wave research clip',
    artifactKind: 'web_clip',
    contentMarkdown: '> Interference patterns appear when two coherent waves overlap.\n\nSource: physics.example',
    teacherFeedback: null,
  },
];

let idCounter = 100;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${idCounter}`;
}

export interface CurriculumTermPlannerProps {
  studentName?: string;
  subjectTitle?: string;
}

export function CurriculumTermPlanner({
  studentName = 'Avery Chen',
  subjectTitle = 'Physics',
}: CurriculumTermPlannerProps) {
  const [terms, setTerms] = useState<PlannerTerm[]>(seedTerms);
  const [activeTermId, setActiveTermId] = useState(seedTerms[0].id);
  const [entries, setEntries] = useState<CriterionEntry[]>(seedEntries);
  const [artifacts, setArtifacts] = useState<PortfolioArtifact[]>(seedArtifacts);
  const [message, setMessage] = useState('');

  const [termDraft, setTermDraft] = useState({ termNumber: '3', title: 'Term 3 · Energy', startDate: '', endDate: '' });
  const [topicDraft, setTopicDraft] = useState({ title: '', keyConcept: '', statementOfInquiry: '', atlSkills: '' });
  const [gradeDraft, setGradeDraft] = useState<{ criterionCode: CriterionCode; levelAchieved: string }>({
    criterionCode: 'A',
    levelAchieved: '6',
  });
  const [artifactDraft, setArtifactDraft] = useState({ title: '', contentMarkdown: '' });
  const [feedbackDrafts, setFeedbackDrafts] = useState<Record<string, string>>({});

  const activeTerm = terms.find((term) => term.id === activeTermId) ?? terms[0];
  const termEntries = entries.filter((entry) => entry.termId === activeTerm?.id);
  const termArtifacts = artifacts.filter((artifact) => artifact.termId === activeTerm?.id);

  const report = useMemo(
    () =>
      buildTermProgressReport({
        studentName,
        subjectTitle,
        termTitle: activeTerm?.title ?? 'Term',
        entries: termEntries,
      }),
    [activeTerm?.title, subjectTitle, studentName, termEntries],
  );

  function addTerm(event: React.FormEvent) {
    event.preventDefault();
    const header = {
      subjectId: SUBJECT_ID,
      termNumber: Number(termDraft.termNumber),
      termTitle: termDraft.title,
      startDate: termDraft.startDate || null,
      endDate: termDraft.endDate || null,
    };
    const validation = validateTermHeader(header);
    if (!validation.ok) {
      setMessage(validation.issues.join(' '));
      return;
    }
    if (terms.some((term) => term.termNumber === header.termNumber)) {
      setMessage(`Term ${header.termNumber} already exists.`);
      return;
    }
    const term: PlannerTerm = {
      id: nextId('term'),
      termNumber: header.termNumber,
      title: termDraft.title.trim(),
      startDate: termDraft.startDate,
      endDate: termDraft.endDate,
      topics: [],
    };
    setTerms((current) => [...current, term]);
    setActiveTermId(term.id);
    setTermDraft({ termNumber: String(header.termNumber + 1), title: '', startDate: '', endDate: '' });
    setMessage(`Added ${term.title}.`);
  }

  function addTopic(event: React.FormEvent) {
    event.preventDefault();
    if (!activeTerm) return;
    const topic = normalizeUnitPlanTopic(
      {
        title: topicDraft.title,
        keyConcept: topicDraft.keyConcept,
        statementOfInquiry: topicDraft.statementOfInquiry,
        atlSkills: topicDraft.atlSkills.split(',').map((skill) => skill.trim()).filter(Boolean),
      },
      activeTerm.topics.length,
    );
    if (!topicDraft.title.trim()) {
      setMessage('A topic title is required.');
      return;
    }
    setTerms((current) =>
      current.map((term) =>
        term.id === activeTerm.id
          ? {
              ...term,
              topics: [
                ...term.topics,
                {
                  id: nextId('topic'),
                  title: topic.title,
                  keyConcept: topic.keyConcept,
                  statementOfInquiry: topic.statementOfInquiry,
                  atlSkills: topic.atlSkills,
                },
              ],
            }
          : term,
      ),
    );
    setTopicDraft({ title: '', keyConcept: '', statementOfInquiry: '', atlSkills: '' });
    setMessage(`Added topic "${topic.title}".`);
  }

  function addGrade(event: React.FormEvent) {
    event.preventDefault();
    if (!activeTerm) return;
    const level = Number(gradeDraft.levelAchieved);
    if (!Number.isInteger(level) || level < 0 || level > 8) {
      setMessage('Criterion levels are integers from 0 to 8.');
      return;
    }
    setEntries((current) => [
      ...current,
      {
        id: nextId('entry'),
        termId: activeTerm.id,
        criterionCode: gradeDraft.criterionCode,
        levelAchieved: level,
        maxLevel: 8,
        gradedAtMs: Date.now(),
        assessmentTitle: 'Manual entry',
      },
    ]);
    setMessage(`Recorded Criterion ${gradeDraft.criterionCode} at level ${level}.`);
  }

  function addArtifact(event: React.FormEvent) {
    event.preventDefault();
    if (!activeTerm) return;
    if (!artifactDraft.title.trim() || !artifactDraft.contentMarkdown.trim()) {
      setMessage('Artifact title and evidence are required.');
      return;
    }
    setArtifacts((current) => [
      ...current,
      {
        id: nextId('artifact'),
        termId: activeTerm.id,
        title: artifactDraft.title.trim(),
        artifactKind: 'reflection',
        contentMarkdown: artifactDraft.contentMarkdown.trim(),
        teacherFeedback: null,
      },
    ]);
    setArtifactDraft({ title: '', contentMarkdown: '' });
    setMessage('Portfolio artifact saved.');
  }

  function saveFeedback(artifactId: string) {
    const feedback = (feedbackDrafts[artifactId] ?? '').trim();
    if (!feedback) return;
    setArtifacts((current) =>
      current.map((artifact) => (artifact.id === artifactId ? { ...artifact, teacherFeedback: feedback } : artifact)),
    );
    setFeedbackDrafts((current) => ({ ...current, [artifactId]: '' }));
    setMessage('Teacher feedback posted to the portfolio thread.');
  }

  return (
    <section className="pt-planner" aria-labelledby="term-planner-heading">
      <header className="pt-planner-head">
        <div>
          <div className="eyebrow">SUBJECT → TERM → TOPIC · TERM PLANNER</div>
          <h1 id="term-planner-heading">Curriculum term planner</h1>
          <p>
            Unit-plan fields, longitudinal MYP criterion best fit and student evidence in one workspace.
          </p>
        </div>
        <Badge tone="accent">{terms.length} terms</Badge>
      </header>

      {message && (
        <p className="pt-planner-message" role="status">
          {message}
        </p>
      )}

      <div className="pt-planner-grid">
        <div className="pt-planner-column">
          <div className="section-card">
            <div className="section-heading">
              <div>
                <div className="eyebrow">SUBJECT</div>
                <h2>{subjectTitle}</h2>
              </div>
            </div>
            <div className="pt-term-chips" aria-label="Academic terms">
              {terms.map((term) => (
                <button
                  key={term.id}
                  type="button"
                  className={`pt-term-chip${term.id === activeTerm?.id ? ' is-active' : ''}`}
                  aria-pressed={term.id === activeTerm?.id}
                  onClick={() => setActiveTermId(term.id)}
                >
                  <strong>Term {term.termNumber}</strong>
                  <span>{term.title}</span>
                </button>
              ))}
            </div>

            <form className="pt-planner-form" onSubmit={addTerm}>
              <h3>Add a term</h3>
              <div className="pt-planner-form-row">
                <label>
                  Term number
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={termDraft.termNumber}
                    onChange={(event) => setTermDraft({ ...termDraft, termNumber: event.target.value })}
                  />
                </label>
                <label>
                  Title
                  <input
                    value={termDraft.title}
                    maxLength={160}
                    placeholder="Term 3 · Energy"
                    onChange={(event) => setTermDraft({ ...termDraft, title: event.target.value })}
                  />
                </label>
              </div>
              <div className="pt-planner-form-row">
                <label>
                  Start
                  <input
                    type="date"
                    value={termDraft.startDate}
                    onChange={(event) => setTermDraft({ ...termDraft, startDate: event.target.value })}
                  />
                </label>
                <label>
                  End
                  <input
                    type="date"
                    value={termDraft.endDate}
                    onChange={(event) => setTermDraft({ ...termDraft, endDate: event.target.value })}
                  />
                </label>
              </div>
              <button type="submit" className="pt-primary-button">
                Add term
              </button>
            </form>
          </div>

          <div className="section-card">
            <div className="section-heading">
              <div>
                <div className="eyebrow">UNIT PLAN</div>
                <h2>{activeTerm?.title ?? 'Term'}</h2>
                <p>{activeTerm?.topics.length ?? 0} topics in sequence.</p>
              </div>
            </div>

            <ol className="pt-topic-list">
              {(activeTerm?.topics ?? []).map((topic, index) => (
                <li key={topic.id} className="pt-topic-card">
                  <div className="pt-topic-index">{index + 1}</div>
                  <div>
                    <h3>{topic.title}</h3>
                    <p>
                      <strong>Key concept:</strong> {topic.keyConcept || 'Not set'} ·{' '}
                      <strong>Statement of inquiry:</strong> {topic.statementOfInquiry || 'Not set'}
                    </p>
                    <div className="pt-topic-badges">
                      {topic.atlSkills.map((skill) => (
                        <Badge key={skill} tone="info">
                          ATL · {skill}
                        </Badge>
                      ))}
                    </div>
                  </div>
                </li>
              ))}
              {(activeTerm?.topics.length ?? 0) === 0 && <li className="pt-muted">No topics yet.</li>}
            </ol>

            <form className="pt-planner-form" onSubmit={addTopic}>
              <h3>Add a topic</h3>
              <label>
                Title
                <input
                  value={topicDraft.title}
                  maxLength={160}
                  placeholder="Electric circuits"
                  onChange={(event) => setTopicDraft({ ...topicDraft, title: event.target.value })}
                />
              </label>
              <div className="pt-planner-form-row">
                <label>
                  Key concept
                  <input
                    value={topicDraft.keyConcept}
                    maxLength={160}
                    placeholder="Systems"
                    onChange={(event) => setTopicDraft({ ...topicDraft, keyConcept: event.target.value })}
                  />
                </label>
                <label>
                  ATL skills (comma separated)
                  <input
                    value={topicDraft.atlSkills}
                    placeholder="Research, Thinking"
                    onChange={(event) => setTopicDraft({ ...topicDraft, atlSkills: event.target.value })}
                  />
                </label>
              </div>
              <label>
                Statement of inquiry
                <textarea
                  rows={2}
                  value={topicDraft.statementOfInquiry}
                  onChange={(event) => setTopicDraft({ ...topicDraft, statementOfInquiry: event.target.value })}
                />
              </label>
              <button type="submit" className="pt-primary-button">
                Add topic
              </button>
            </form>
          </div>
        </div>

        <div className="pt-planner-column">
          <div className="section-card">
            <div className="section-heading">
              <div>
                <div className="eyebrow">CRITERION GRADEBOOK</div>
                <h2>Longitudinal best fit</h2>
                <p>{studentName} · {activeTerm?.title}</p>
              </div>
              <Badge tone={report.needsAttention.length ? 'warning' : 'success'}>
                Overall {report.overallBestFit}/8
              </Badge>
            </div>

            <Progress value={(report.overallBestFit / 8) * 100} label="Overall best fit" />

            <div className="pt-stat-grid">
              {report.criteria.map((criterion) => (
                <StatTile
                  key={criterion.criterionCode}
                  label={`Criterion ${criterion.criterionCode}`}
                  value={`Level ${criterion.bestFitLevel}`}
                  hint={`${criterion.trend.replace('_', ' ')} · mean ${criterion.meanLevel} · ${criterion.sampleCount} tasks`}
                  tone={criterion.trend === 'needs_attention' ? 'warning' : criterion.trend === 'improving' ? 'success' : 'neutral'}
                />
              ))}
              {report.criteria.length === 0 && <p className="pt-muted">No criterion evidence yet.</p>}
            </div>

            <form className="pt-planner-form" onSubmit={addGrade}>
              <h3>Record a criterion level</h3>
              <div className="pt-planner-form-row">
                <label>
                  Criterion
                  <select
                    value={gradeDraft.criterionCode}
                    onChange={(event) =>
                      setGradeDraft({ ...gradeDraft, criterionCode: event.target.value as CriterionCode })
                    }
                  >
                    {(['A', 'B', 'C', 'D', 'OVERALL'] as CriterionCode[]).map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Level (0–8)
                  <input
                    type="number"
                    min={0}
                    max={8}
                    value={gradeDraft.levelAchieved}
                    onChange={(event) => setGradeDraft({ ...gradeDraft, levelAchieved: event.target.value })}
                  />
                </label>
              </div>
              <button type="submit" className="pt-primary-button">
                Record level
              </button>
            </form>
          </div>

          <div className="section-card">
            <div className="section-heading">
              <div>
                <div className="eyebrow">EVIDENCE OF LEARNING</div>
                <h2>Term portfolio</h2>
                <p>{termArtifacts.length} artifacts with teacher feedback threads.</p>
              </div>
            </div>

            <ul className="pt-artifact-list">
              {termArtifacts.map((artifact) => (
                <li key={artifact.id} className="pt-artifact-card">
                  <div className="pt-artifact-head">
                    <h3>{artifact.title}</h3>
                    <Badge tone="neutral">{artifact.artifactKind.replace('_', ' ')}</Badge>
                  </div>
                  <p>{artifact.contentMarkdown}</p>
                  {artifact.teacherFeedback ? (
                    <blockquote className="pt-feedback">{artifact.teacherFeedback}</blockquote>
                  ) : (
                    <p className="pt-muted">No teacher feedback yet.</p>
                  )}
                  <div className="pt-feedback-form">
                    <label htmlFor={`feedback-${artifact.id}`}>Teacher feedback</label>
                    <input
                      id={`feedback-${artifact.id}`}
                      value={feedbackDrafts[artifact.id] ?? ''}
                      placeholder="Add actionable feedback"
                      onChange={(event) =>
                        setFeedbackDrafts({ ...feedbackDrafts, [artifact.id]: event.target.value })
                      }
                    />
                    <button type="button" className="pt-secondary-button" onClick={() => saveFeedback(artifact.id)}>
                      Post feedback
                    </button>
                  </div>
                </li>
              ))}
              {termArtifacts.length === 0 && <li className="pt-muted">No artifacts in this term.</li>}
            </ul>

            <form className="pt-planner-form" onSubmit={addArtifact}>
              <h3>Add an artifact</h3>
              <label>
                Title
                <input
                  value={artifactDraft.title}
                  maxLength={160}
                  onChange={(event) => setArtifactDraft({ ...artifactDraft, title: event.target.value })}
                />
              </label>
              <label>
                Reflection or evidence
                <textarea
                  rows={3}
                  value={artifactDraft.contentMarkdown}
                  onChange={(event) => setArtifactDraft({ ...artifactDraft, contentMarkdown: event.target.value })}
                />
              </label>
              <button type="submit" className="pt-primary-button">
                Save artifact
              </button>
            </form>
          </div>
        </div>
      </div>
    </section>
  );
}
