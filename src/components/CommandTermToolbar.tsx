import React from 'react';
import { Bold, Italic, Sigma } from 'lucide-react';

const COMMAND_TERMS = [
  'Analyse',
  'Evaluate',
  'Explain',
  'Outline',
  'Compare',
  'To what extent',
  'Deduce',
  'Show that',
] as const;

export function CommandTermToolbar({
  onInsert,
  onToggleMath,
  mathOpen = false,
}: {
  onInsert: (snippet: string) => void;
  onToggleMath?: () => void;
  mathOpen?: boolean;
}) {
  return (
    <div className="command-toolbar" role="toolbar" aria-label="Command terms and emphasis formatting">
      <div className="command-toolbar-group">
        <button
          type="button"
          className="cmd-fmt-btn"
          title="Insert bold text: **text**"
          onClick={() => onInsert('**key term** ')}
        >
          <Bold size={13} /> Bold
        </button>
        <button
          type="button"
          className="cmd-fmt-btn"
          title="Insert italic text: *text*"
          onClick={() => onInsert('*emphasis* ')}
        >
          <Italic size={13} /> Italic
        </button>
        {onToggleMath && (
          <button
            type="button"
            className={'cmd-fmt-btn ' + (mathOpen ? 'active' : '')}
            title="Toggle quick LaTeX formula bar"
            onClick={onToggleMath}
          >
            <Sigma size={13} /> Math
          </button>
        )}
      </div>
      <div className="command-toolbar-terms" aria-label="One-click bold command terms">
        <span className="command-toolbar-label">Command Terms:</span>
        {COMMAND_TERMS.map((term) => (
          <button
            key={term}
            type="button"
            className="cmd-term-btn"
            title={`Insert **${term}** into prompt`}
            onClick={() => onInsert(`**${term}** `)}
          >
            {term}
          </button>
        ))}
      </div>
    </div>
  );
}
