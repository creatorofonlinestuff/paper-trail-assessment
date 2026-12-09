import React, { useMemo, useState } from 'react';
import { ArrowRight, Compass, ShieldCheck, Sparkles, X } from 'lucide-react';
import { synthesizeClassPatterns } from '../lib/learningPsychology';

export function ClassInsightEmpathyCard({
  assessments,
  onOpenAiStudio,
  onOpenAnalytics,
}: {
  assessments: any[];
  onOpenAiStudio: () => void;
  onOpenAnalytics: () => void;
}) {
  const [dismissed, setDismissed] = useState(false);

  const insight = useMemo(() => {
    const ratios: number[] = [];
    for (const a of assessments || []) {
      const avg = Number(a?.avg_score_ratio ?? a?.average_ratio);
      if (Number.isFinite(avg) && avg >= 0 && avg <= 1) ratios.push(avg);
      else if (Number.isFinite(Number(a?.avg_score)) && Number(a?.total_marks) > 0) {
        ratios.push(Math.max(0, Math.min(1, Number(a.avg_score) / Number(a.total_marks))));
      }
    }
    return synthesizeClassPatterns({
      assessmentCount: (assessments || []).length,
      submissionRatios: ratios,
    });
  }, [assessments]);

  if (dismissed) return null;

  return (
    <section
      className={`section-card cie-card kind-${insight.kind} pt-stagger-in`}
      aria-label="Class pattern insight"
    >
      <div className="cie-head">
        <div className="cie-title-block">
          <div className="eyebrow">
            <Compass size={12} style={{ verticalAlign: '-1px', marginRight: 5 }} />
            CLASS INSIGHT · {insight.kindLabel.toUpperCase()}
          </div>
          <h3>{insight.headline}</h3>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="Dismiss class insight"
          onClick={() => setDismissed(true)}
        >
          <X size={15} />
        </button>
      </div>

      <ul className="cie-evidence">
        {insight.evidence.map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ul>

      <div className="cie-footer">
        <div className="cie-step">
          <strong>Suggested next step:</strong> <span>{insight.suggestedStep}</span>
        </div>
        <div className="cie-actions">
          <button type="button" className="chatbot-subtle-link" onClick={onOpenAnalytics}>
            View Analytics <ArrowRight size={12} />
          </button>
          <button type="button" className="cie-cta-btn" onClick={onOpenAiStudio}>
            <Sparkles size={13} /> Targeted practice
          </button>
        </div>
      </div>

      <div className="cie-trust-note">
        <ShieldCheck size={12} aria-hidden="true" />
        <span>
          Evidence, not labels — you can always override scores, exclude ambiguous items, or add
          context AI cannot see.
        </span>
      </div>
    </section>
  );
}
