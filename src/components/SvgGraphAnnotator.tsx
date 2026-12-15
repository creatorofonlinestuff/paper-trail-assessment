import React, { useMemo, useState } from 'react';
import { LineChart, Plus, RotateCcw, Trash2 } from 'lucide-react';

type GraphPreset = 'cartesian' | 'kinematics' | 'supply_demand';

interface PlotPoint {
  id: string;
  label: string;
  x: number; // -10..10 or 0..10
  y: number;
}

export function SvgGraphAnnotator({
  onInsertSummary,
  disabled = false,
}: {
  onInsertSummary?: (summary: string) => void;
  disabled?: boolean;
}) {
  const [preset, setPreset] = useState<GraphPreset>('cartesian');
  const [points, setPoints] = useState<PlotPoint[]>([
    { id: 'p1', label: 'A', x: 2, y: 4 },
    { id: 'p2', label: 'B', x: 6, y: 7 },
  ]);
  const [connectLines, setConnectLines] = useState(true);

  const width = 360;
  const height = 220;
  const pad = 28;

  const domain = useMemo(() => {
    if (preset === 'cartesian') return { xMin: -10, xMax: 10, yMin: -10, yMax: 10, xLabel: 'x', yLabel: 'y' };
    if (preset === 'kinematics') return { xMin: 0, xMax: 10, yMin: 0, yMax: 20, xLabel: 't (s)', yLabel: 'v (m/s)' };
    return { xMin: 0, xMax: 10, yMin: 0, yMax: 10, xLabel: 'Quantity (Q)', yLabel: 'Price (P)' };
  }, [preset]);

  const toSvgX = (x: number) =>
    pad + ((x - domain.xMin) / (domain.xMax - domain.xMin)) * (width - pad * 2);
  const toSvgY = (y: number) =>
    height - pad - ((y - domain.yMin) / (domain.yMax - domain.yMin)) * (height - pad * 2);

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (disabled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * width;
    const py = ((e.clientY - rect.top) / rect.height) * height;
    const rawX = domain.xMin + ((px - pad) / (width - pad * 2)) * (domain.xMax - domain.xMin);
    const rawY = domain.yMin + ((height - pad - py) / (height - pad * 2)) * (domain.yMax - domain.yMin);
    const snappedX = Math.round(Math.max(domain.xMin, Math.min(domain.xMax, rawX)) * 2) / 2;
    const snappedY = Math.round(Math.max(domain.yMin, Math.min(domain.yMax, rawY)) * 2) / 2;
    const nextLabel = String.fromCharCode(65 + (points.length % 26));
    setPoints((prev) => [
      ...prev,
      { id: `pt-${Date.now()}`, label: nextLabel, x: snappedX, y: snappedY },
    ]);
  };

  const presetCurves = useMemo(() => {
    if (preset === 'supply_demand') {
      return (
        <>
          <line x1={toSvgX(1)} y1={toSvgY(9)} x2={toSvgX(9)} y2={toSvgY(1)} stroke="#2563eb" strokeWidth="1.8" strokeDasharray="4 2" />
          <text x={toSvgX(8.6)} y={toSvgY(1.4)} fontSize="10" fill="#2563eb" fontWeight="700">D</text>
          <line x1={toSvgX(1)} y1={toSvgY(1)} x2={toSvgX(9)} y2={toSvgY(9)} stroke="#059669" strokeWidth="1.8" strokeDasharray="4 2" />
          <text x={toSvgX(8.6)} y={toSvgY(8.8)} fontSize="10" fill="#059669" fontWeight="700">S</text>
        </>
      );
    }
    if (preset === 'kinematics') {
      return (
        <polyline
          fill="none"
          stroke="#6366f1"
          strokeWidth="1.8"
          strokeDasharray="4 2"
          points={`${toSvgX(0)},${toSvgY(0)} ${toSvgX(4)},${toSvgY(14)} ${toSvgX(8)},${toSvgY(14)} ${toSvgX(10)},${toSvgY(4)}`}
        />
      );
    }
    return null;
  }, [preset, domain]);

  const sortedPolyline = useMemo(() => {
    if (!connectLines || points.length < 2) return '';
    return points.map((p) => `${toSvgX(p.x)},${toSvgY(p.y)}`).join(' ');
  }, [points, connectLines, domain]);

  return (
    <div className="svg-plotter-card">
      <div className="svg-plotter-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <LineChart size={14} />
          <strong style={{ fontSize: 12 }}>Interactive Vector Graph</strong>
          {(['cartesian', 'kinematics', 'supply_demand'] as GraphPreset[]).map((p) => (
            <button
              key={p}
              type="button"
              className={'yt-ctrl-btn ' + (preset === p ? 'active' : '')}
              onClick={() => setPreset(p)}
            >
              {p === 'cartesian' ? 'Cartesian' : p === 'kinematics' ? 'Kinematics (v–t)' : 'Supply & Demand'}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            type="button"
            className={'yt-ctrl-btn ' + (connectLines ? 'active' : '')}
            onClick={() => setConnectLines((c) => !c)}
          >
            Connect
          </button>
          <button
            type="button"
            className="yt-ctrl-btn"
            onClick={() => setPoints([])}
            title="Clear plotted points"
          >
            <Trash2 size={11} /> Clear
          </button>
          {onInsertSummary && (
            <button
              type="button"
              className="yt-cite-btn"
              disabled={disabled || points.length === 0}
              onClick={() => {
                const summary = `[Graph (${preset}): ${points
                  .map((p) => `${p.label}(${p.x}, ${p.y})`)
                  .join(', ')}]`;
                onInsertSummary(summary);
              }}
            >
              <Plus size={11} /> Insert Plot into Answer
            </button>
          )}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="svg-plotter-canvas"
        onClick={handleSvgClick}
        role="img"
        aria-label="Interactive coordinate graph canvas"
      >
        {/* Grid lines */}
        {Array.from({ length: 5 }).map((_, idx) => {
          const frac = idx / 4;
          const gx = pad + frac * (width - pad * 2);
          const gy = pad + frac * (height - pad * 2);
          return (
            <g key={idx}>
              <line x1={gx} y1={pad} x2={gx} y2={height - pad} stroke="#e4e4e7" strokeWidth="1" />
              <line x1={pad} y1={gy} x2={width - pad} y2={gy} stroke="#e4e4e7" strokeWidth="1" />
            </g>
          );
        })}

        {/* Axes */}
        <line
          x1={pad}
          y1={domain.yMin < 0 ? toSvgY(0) : height - pad}
          x2={width - pad}
          y2={domain.yMin < 0 ? toSvgY(0) : height - pad}
          stroke="#52525b"
          strokeWidth="1.5"
        />
        <line
          x1={domain.xMin < 0 ? toSvgX(0) : pad}
          y1={pad}
          x2={domain.xMin < 0 ? toSvgX(0) : pad}
          y2={height - pad}
          stroke="#52525b"
          strokeWidth="1.5"
        />

        <text x={width - pad} y={height - 8} fontSize="10" fill="#52525b" textAnchor="end">
          {domain.xLabel}
        </text>
        <text x={pad + 4} y={pad - 8} fontSize="10" fill="#52525b">
          {domain.yLabel}
        </text>

        {presetCurves}

        {sortedPolyline && (
          <polyline fill="none" stroke="#18181b" strokeWidth="2" points={sortedPolyline} />
        )}

        {points.map((pt) => (
          <g key={pt.id}>
            <circle cx={toSvgX(pt.x)} cy={toSvgY(pt.y)} r="4" fill="#18181b" />
            <text x={toSvgX(pt.x) + 6} y={toSvgY(pt.y) - 6} fontSize="10" fontWeight="700" fill="#18181b">
              {pt.label}({pt.x},{pt.y})
            </text>
          </g>
        ))}
      </svg>

      <div className="svg-plotter-hint">
        Click anywhere on the grid to plot &amp; label coordinates. Use <strong>Insert Plot into Answer</strong> to cite your points.
        {points.length > 0 && (
          <button
            type="button"
            className="yt-ctrl-btn"
            style={{ marginLeft: 8 }}
            onClick={() => setPoints((prev) => prev.slice(0, -1))}
          >
            <RotateCcw size={11} /> Undo
          </button>
        )}
      </div>
    </div>
  );
}
