import React, { useMemo, useState } from 'react';
import { Brain, CalendarDays, CheckCircle2, Sparkles, Target } from 'lucide-react';
import {
  buildGdinaProfile,
  generateSevenDayPlan,
  observationsFromPublishedResults,
  type SkillObservation,
} from '../lib/study/diagnosticStudyPlan';
import { Badge, Popover, Progress, StatTile, Tabs } from './ui/pt-ui';

export function DiagnosticStudyPlanCard({
  questions,
  subject,
  studentId,
  submittedAtMs,
}: {
  questions: any[];
  subject: string;
  studentId: string;
  submittedAtMs?: number;
}) {
  const [activeDay, setActiveDay] = useState('1');
  const plan = useMemo(() => {
    const observations = observationsFromPublishedResults(questions || [], {
      submittedAtMs,
      nowMs: Date.now(),
      strandFallback: subject,
    });
    const gdina = buildGdinaProfile(
      (questions || []).map((question) => ({
        id: String(question.id),
        commandTerm: String(question.bloom_level || 'respond').toLowerCase(),
        criterionNames: (question.criteria || []).map((criterion: any) => String(criterion.name || '')).filter(Boolean),
        correct:
          question.marks_awarded != null && Number(question.marks) > 0
            ? Number(question.marks_awarded) / Number(question.marks) >= 0.5
            : typeof question.practice_correct === 'boolean'
              ? question.practice_correct
              : null,
      })),
    );
    const enriched: SkillObservation[] = observations.map((observation) => ({
      ...observation,
      gdinaMastery:
        gdina.mastery[observation.strand] ??
        gdina.mastery[`cmd:${observation.commandTerm}`] ??
        undefined,
    }));
    return { plan: generateSevenDayPlan({ studentId, subject, nowMs: Date.now(), skills: enriched }), gdina };
  }, [questions, subject, studentId, submittedAtMs]);

  const { plan: generated, gdina } = plan;
  const day = generated.days.find((item) => String(item.day) === activeDay) || generated.days[0];

  if (!generated.totalDrills) {
    return (
      <section className="section-card pt-diagnostic-plan" aria-label="Diagnostic study plan">
        <div className="section-heading">
          <div>
            <div className="eyebrow">
              <Brain size={13} /> DIAGNOSTIC STUDY PLAN
            </div>
            <h2>A 7-day plan will appear here</h2>
            <p>{generated.summary}</p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="section-card pt-diagnostic-plan" aria-label="Diagnostic study plan">
      <div className="section-heading">
        <div>
          <div className="eyebrow">
            <Brain size={13} /> DIAGNOSTIC STUDY PLAN · SPACED REPETITION
          </div>
          <h2>{generated.headline}</h2>
          <p>{generated.summary}</p>
          {generated.strengths.length > 0 && (
            <div className="pt-plan-strengths">
              {generated.strengths.map((strength) => (
                <Badge key={strength} tone="success">
                  <CheckCircle2 size={11} /> {strength}
                </Badge>
              ))}
            </div>
          )}
        </div>
        <Popover
          ariaLabel="How the study plan is calculated"
          trigger={
            <button type="button" className="text-button">
              How this is calculated
            </button>
          }
        >
          <div className="pt-how-calc">
            <strong>Diagnostic engine</strong>
            <p>{generated.calculatedNote}</p>
            <ul>
              <li>Continuous-time BKT with a power-law forgetting ODE updates each skill after the paper.</li>
              <li>
                {gdina.used
                  ? gdina.note
                  : `${gdina.note} Attributes considered: ${gdina.attributes.length}.`}
              </li>
              <li>Priority = 50% mastery gap + 30% forgetting risk + 20% skill non-mastery.</li>
              <li>Spaced reviews are scheduled at +2 and +5 days after the first drill.</li>
            </ul>
          </div>
        </Popover>
      </div>

      <div className="pt-queue-stats">
        <StatTile label="Drills" value={generated.totalDrills} hint="Across 7 days" tone="accent" />
        <StatTile label="Total minutes" value={generated.totalMinutes} hint={`About ${Math.round(generated.totalMinutes / 7)} per day`} />
        <StatTile label="Command terms" value={generated.focusCommandTerms.length} hint={generated.focusCommandTerms.slice(0, 3).join(', ')} />
        <StatTile label="Skills profiled" value={generated.masteryProfile.length} hint={gdina.used ? 'G-DINA + CT-BKT' : 'CT-BKT fallback'} tone="success" />
      </div>

      <div className="pt-mastery-strip">
        {generated.masteryProfile.slice(0, 6).map((skill) => (
          <div key={skill.skillId} className={`pt-mastery-chip is-${skill.status}`}>
            <div>
              <strong>{skill.label}</strong>
              <Badge tone={skill.status === 'secure' ? 'success' : skill.status === 'developing' ? 'accent' : skill.status === 'fragile' ? 'warning' : 'danger'}>
                {skill.status.replace('_', ' ')}
              </Badge>
            </div>
            <Progress value={skill.blendedMastery * 100} tone={skill.status === 'secure' ? 'success' : 'warning'} />
            <small>{skill.rationale}</small>
          </div>
        ))}
      </div>

      <Tabs
        ariaLabel="Study plan days"
        value={activeDay}
        onChange={setActiveDay}
        items={generated.days.map((item) => ({ id: String(item.day), label: `Day ${item.day}`, count: item.drills.length }))}
      />

      {day && (
        <div className="pt-day-panel">
          <div className="pt-day-head">
            <div>
              <div className="eyebrow">
                <CalendarDays size={12} /> DAY {day.day} · {day.dateIso}
              </div>
              <h3>{day.theme}</h3>
              <p>{day.minutes} minutes · {day.drills.length} micro-drill{day.drills.length === 1 ? '' : 's'}</p>
            </div>
            <Badge tone="accent">
              <Target size={11} /> {day.focusCommandTerms.join(' · ') || 'Maintenance'}
            </Badge>
          </div>
          <div className="pt-drill-grid">
            {day.drills.map((drill) => (
              <article key={drill.id} className={`pt-drill-card is-${drill.difficulty}`}>
                <div className="pt-drill-head">
                  <Badge tone={drill.kind === 'spaced_review' ? 'info' : drill.difficulty === 'warmup' ? 'success' : drill.difficulty === 'core' ? 'accent' : 'warning'}>
                    {drill.kind.replace('_', ' ')}
                  </Badge>
                  <span>{drill.minutes}m</span>
                </div>
                <strong>{drill.title}</strong>
                <p>{drill.rationale}</p>
                <small>
                  <Sparkles size={11} /> {drill.selfCheck}
                </small>
              </article>
            ))}
            {day.drills.length === 0 && <p className="simple-empty">Rest day: no drills scheduled.</p>}
          </div>
        </div>
      )}
    </section>
  );
}
