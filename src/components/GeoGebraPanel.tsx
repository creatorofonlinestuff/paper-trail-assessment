import React, { useState } from 'react';
import { ExternalLink, LineChart, RefreshCw, X } from 'lucide-react';
import { MathText } from './MathText';

export function GeoGebraPanel({
  configNote = '',
  onClose,
  inline = false,
}: {
  configNote?: string;
  onClose?: () => void;
  inline?: boolean;
}) {
  const [nonce, setNonce] = useState(0);
  const ggbUrl = `https://www.geogebra.org/classic?lang=en&cb=${nonce}`;

  return (
    <section
      className={inline ? 'geogebra-panel inline' : 'geogebra-panel'}
      aria-label="GeoGebra Classic Graphing Workspace"
    >
      <div className="geogebra-head">
        <span className="geogebra-title">
          <LineChart size={15} />
          <strong>GeoGebra Classic Graphing Tool</strong>
        </span>
        <div className="geogebra-actions">
          <button
            type="button"
            className="button secondary small"
            onClick={() => setNonce((n) => n + 1)}
            title="Reset GeoGebra canvas"
          >
            <RefreshCw size={13} /> Reset graph
          </button>
          <a
            href="https://www.geogebra.org/classic"
            target="_blank"
            rel="noopener noreferrer"
            className="button secondary small"
          >
            <ExternalLink size={13} /> Pop out
          </a>
          {onClose && (
            <button type="button" className="icon-button" aria-label="Close GeoGebra panel" onClick={onClose}>
              <X size={15} />
            </button>
          )}
        </div>
      </div>

      {configNote && (
        <div className="geogebra-hint">
          <span>Prompt / Equations to plot: </span>
          <MathText text={configNote} />
        </div>
      )}

      <div className="geogebra-frame-wrap">
        <iframe
          key={nonce}
          src={ggbUrl}
          title="GeoGebra Classic Interactive Grapher"
          className="geogebra-iframe"
          allow="fullscreen"
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"
        />
      </div>
    </section>
  );
}
