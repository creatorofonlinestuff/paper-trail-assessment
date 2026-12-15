import React, { useMemo, useState } from 'react';
import { BookOpen, Copy, Search, X } from 'lucide-react';
import { MathText } from './MathText';

interface FormulaEntry {
  subject: 'Mathematics' | 'Physics' | 'Chemistry' | 'Economics';
  name: string;
  latex: string;
}

const FORMULA_BOOKLET: FormulaEntry[] = [
  { subject: 'Mathematics', name: 'Quadratic Formula', latex: '$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$' },
  { subject: 'Mathematics', name: 'Compound Interest', latex: '$FV = PV \\left(1 + \\frac{r}{100k}\\right)^{kn}$' },
  { subject: 'Mathematics', name: 'Sine Rule', latex: '$\\frac{a}{\\sin A} = \\frac{b}{\\sin B} = \\frac{c}{\\sin C}$' },
  { subject: 'Mathematics', name: 'Cosine Rule', latex: '$c^2 = a^2 + b^2 - 2ab\\cos C$' },
  { subject: 'Mathematics', name: 'Normal Distribution z-score', latex: '$z = \\frac{x - \\mu}{\\sigma}$' },
  { subject: 'Mathematics', name: 'Derivative Power Rule', latex: '$\\frac{d}{dx}(x^n) = nx^{n-1}$' },
  { subject: 'Physics', name: 'SUVAT Kinematics', latex: '$v^2 = u^2 + 2as,\\quad s = ut + \\frac{1}{2}at^2$' },
  { subject: 'Physics', name: 'Newton’s Second Law', latex: '$F_{\\text{net}} = ma = \\frac{\\Delta p}{\\Delta t}$' },
  { subject: 'Physics', name: 'Kinetic & Potential Energy', latex: '$E_k = \\frac{1}{2}mv^2,\\quad \\Delta E_p = mg\\Delta h$' },
  { subject: 'Physics', name: 'Wave Equation & Snell’s Law', latex: '$v = f\\lambda,\\quad n_1\\sin\\theta_1 = n_2\\sin\\theta_2$' },
  { subject: 'Physics', name: 'Ohm’s Law & Power', latex: '$V = IR,\\quad P = VI = I^2R$' },
  { subject: 'Chemistry', name: 'Ideal Gas Law', latex: '$PV = nRT\\quad (R = 8.31\\text{ J mol}^{-1}\\text{K}^{-1})$' },
  { subject: 'Chemistry', name: 'Enthalpy Change', latex: '$q = mc\\Delta T,\\quad \\Delta H = -\\frac{q}{n}$' },
  { subject: 'Chemistry', name: 'pH & Gibbs Free Energy', latex: '$\\text{pH} = -\\log_{10}[H^+],\\quad \\Delta G^\\circ = \\Delta H^\\circ - T\\Delta S^\\circ$' },
  { subject: 'Economics', name: 'Price Elasticity of Demand', latex: '$\\text{PED} = \\frac{\\%\\Delta Q_d}{\\%\\Delta P}$' },
  { subject: 'Economics', name: 'Keynesian Multiplier', latex: '$k = \\frac{1}{1 - \\text{MPC}} = \\frac{1}{\\text{MPW}}$' },
  { subject: 'Economics', name: 'GDP (Expenditure)', latex: '$Y = C + I + G + (X - M)$' },
];

export function FormulaBookletDrawer({
  open,
  onClose,
  onInsertFormula,
}: {
  open: boolean;
  onClose: () => void;
  onInsertFormula?: (latex: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [subjectFilter, setSubjectFilter] = useState<string>('All');
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return FORMULA_BOOKLET.filter((f) => {
      if (subjectFilter !== 'All' && f.subject !== subjectFilter) return false;
      if (!q) return true;
      return f.name.toLowerCase().includes(q) || f.subject.toLowerCase().includes(q);
    });
  }, [query, subjectFilter]);

  if (!open) return null;

  return (
    <aside className="exam-tool-drawer formula-booklet-drawer" role="dialog" aria-label="IB and IGCSE Formula Booklet">
      <div className="formula-drawer-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <BookOpen size={15} />
          <strong>IB / IGCSE Formula Booklet</strong>
        </div>
        <button type="button" className="icon-button" aria-label="Close formula booklet" onClick={onClose}>
          <X size={15} />
        </button>
      </div>

      <div className="formula-filter-row">
        <div className="formula-search-box">
          <Search size={13} />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search formulas…"
          />
        </div>
        <div className="formula-subject-pills">
          {['All', 'Mathematics', 'Physics', 'Chemistry', 'Economics'].map((subj) => (
            <button
              key={subj}
              type="button"
              className={'yt-ctrl-btn ' + (subjectFilter === subj ? 'active' : '')}
              onClick={() => setSubjectFilter(subj)}
            >
              {subj}
            </button>
          ))}
        </div>
      </div>

      <div className="formula-list">
        {filtered.map((item, idx) => (
          <div key={`${item.subject}-${item.name}`} className="formula-card">
            <div className="formula-card-head">
              <span className="formula-subj-tag">{item.subject}</span>
              <strong>{item.name}</strong>
              <button
                type="button"
                className="yt-ctrl-btn"
                onClick={() => {
                  if (onInsertFormula) {
                    onInsertFormula(item.latex);
                  } else if (navigator.clipboard) {
                    navigator.clipboard.writeText(item.latex).catch(() => {});
                  }
                  setCopiedIdx(idx);
                  window.setTimeout(() => setCopiedIdx(null), 1200);
                }}
                title={onInsertFormula ? 'Insert formula into active answer' : 'Copy LaTeX'}
              >
                <Copy size={11} /> {copiedIdx === idx ? 'Inserted' : onInsertFormula ? 'Insert' : 'Copy'}
              </button>
            </div>
            <div className="formula-math-preview">
              <MathText text={item.latex} />
            </div>
          </div>
        ))}
      </div>
    </aside>
  );
}
