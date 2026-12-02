import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import {
  evaluatePlotterExpression,
  GraphPlotConfig,
  parseGraphConfig,
} from '../lib/paperUtils';

interface PlotBounds {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

export function FunctionPlotter({
  graphConfig,
  interactive = true,
  height = 260,
  compact = false,
}: {
  graphConfig: string | GraphPlotConfig | null | undefined;
  interactive?: boolean;
  height?: number;
  compact?: boolean;
}) {
  const parsed = useMemo(() => {
    if (!graphConfig) return null;
    if (typeof graphConfig === 'string') return parseGraphConfig(graphConfig);
    if (Array.isArray(graphConfig.expressions) && graphConfig.expressions.length > 0) {
      return graphConfig;
    }
    return null;
  }, [graphConfig]);

  const [bounds, setBounds] = useState<PlotBounds>(() => ({
    xMin: parsed?.xMin ?? -10,
    xMax: parsed?.xMax ?? 10,
    yMin: parsed?.yMin ?? -6,
    yMax: parsed?.yMax ?? 10,
  }));

  useEffect(() => {
    if (!parsed) return;
    setBounds({
      xMin: parsed.xMin,
      xMax: parsed.xMax,
      yMin: parsed.yMin,
      yMax: parsed.yMax,
    });
  }, [parsed?.xMin, parsed?.xMax, parsed?.yMin, parsed?.yMax, parsed?.expressions?.map((e) => e.expr).join('|')]);

  const [hoverX, setHoverX] = useState<number | null>(null);
  const draggingRef = useRef<{
    startClientX: number;
    startClientY: number;
    startBounds: PlotBounds;
  } | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const width = 620;
  const pad = { top: 18, right: 20, bottom: 26, left: 36 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const xScale = useMemo(
    () => d3.scaleLinear().domain([bounds.xMin, bounds.xMax]).range([pad.left, pad.left + plotW]),
    [bounds.xMin, bounds.xMax, pad.left, plotW],
  );
  const yScale = useMemo(
    () => d3.scaleLinear().domain([bounds.yMin, bounds.yMax]).range([pad.top + plotH, pad.top]),
    [bounds.yMin, bounds.yMax, pad.top, plotH],
  );

  const xTicks = useMemo(() => xScale.ticks(7), [xScale]);
  const yTicks = useMemo(() => yScale.ticks(5), [yScale]);

  const curvePaths = useMemo(() => {
    if (!parsed) return [];
    const steps = 240;
    const xSpan = bounds.xMax - bounds.xMin;
    const ySpan = bounds.yMax - bounds.yMin;
    const jumpCutoff = ySpan * 1.45;
    const lineGen = d3
      .line<[number, number]>()
      .x((d) => xScale(d[0]))
      .y((d) => yScale(d[1]));

    return parsed.expressions.map((curve) => {
      const segments: Array<Array<[number, number]>> = [];
      let current: Array<[number, number]> = [];
      let prevY: number | null = null;

      for (let i = 0; i <= steps; i += 1) {
        const x = bounds.xMin + (i / steps) * xSpan;
        const y = evaluatePlotterExpression(curve.expr, x);
        if (y === null || !Number.isFinite(y) || y < bounds.yMin - ySpan * 2 || y > bounds.yMax + ySpan * 2) {
          if (current.length >= 2) segments.push(current);
          current = [];
          prevY = null;
          continue;
        }
        if (prevY !== null && Math.abs(y - prevY) > jumpCutoff) {
          if (current.length >= 2) segments.push(current);
          current = [[x, y]];
        } else {
          current.push([x, y]);
        }
        prevY = y;
      }
      if (current.length >= 2) segments.push(current);

      const d = segments
        .map((seg) => lineGen(seg) || '')
        .filter(Boolean)
        .join(' ');

      const yIntercept =
        0 >= bounds.xMin && 0 <= bounds.xMax ? evaluatePlotterExpression(curve.expr, 0) : null;

      return {
        ...curve,
        d,
        yIntercept:
          yIntercept !== null && Number.isFinite(yIntercept)
            ? Number(yIntercept.toFixed(2))
            : null,
      };
    });
  }, [parsed, bounds, xScale, yScale]);

  const hoverReadings = useMemo(() => {
    if (!parsed || hoverX === null) return [];
    return parsed.expressions.map((curve) => {
      const y = evaluatePlotterExpression(curve.expr, hoverX);
      return {
        id: curve.id,
        expr: curve.expr,
        color: curve.color,
        y: y !== null && Number.isFinite(y) ? y : null,
      };
    });
  }, [parsed, hoverX]);

  if (!parsed) return null;

  const zoomBy = (factor: number) => {
    const cx = (bounds.xMin + bounds.xMax) / 2;
    const cy = (bounds.yMin + bounds.yMax) / 2;
    const hx = ((bounds.xMax - bounds.xMin) * factor) / 2;
    const hy = ((bounds.yMax - bounds.yMin) * factor) / 2;
    setBounds({
      xMin: cx - hx,
      xMax: cx + hx,
      yMin: cy - hy,
      yMax: cy + hy,
    });
  };

  const resetView = () => {
    setBounds({
      xMin: parsed.xMin,
      xMax: parsed.xMax,
      yMin: parsed.yMin,
      yMax: parsed.yMax,
    });
  };

  const clientToPlotX = (clientX: number) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return null;
    const svgX = ((clientX - rect.left) / rect.width) * width;
    if (svgX < pad.left || svgX > pad.left + plotW) return null;
    return xScale.invert(svgX);
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!interactive) return;
    (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
    draggingRef.current = {
      startClientX: e.clientX,
      startClientY: e.clientY,
      startBounds: { ...bounds },
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!interactive) return;
    if (draggingRef.current && svgRef.current) {
      const rect = svgRef.current.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const dxFrac = (e.clientX - draggingRef.current.startClientX) / rect.width;
        const dyFrac = (e.clientY - draggingRef.current.startClientY) / rect.height;
        const sb = draggingRef.current.startBounds;
        const dxWorld = dxFrac * (sb.xMax - sb.xMin) * (width / plotW);
        const dyWorld = dyFrac * (sb.yMax - sb.yMin) * (height / plotH);
        setBounds({
          xMin: sb.xMin - dxWorld,
          xMax: sb.xMax - dxWorld,
          yMin: sb.yMin + dyWorld,
          yMax: sb.yMax + dyWorld,
        });
      }
      return;
    }
    const worldX = clientToPlotX(e.clientX);
    setHoverX(worldX);
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    draggingRef.current = null;
    try {
      if ((e.currentTarget as SVGSVGElement).hasPointerCapture(e.pointerId)) {
        (e.currentTarget as SVGSVGElement).releasePointerCapture(e.pointerId);
      }
    } catch {}
  };

  const zeroX = xScale(0);
  const zeroY = yScale(0);
  const showZeroX = zeroX >= pad.left && zeroX <= pad.left + plotW;
  const showZeroY = zeroY >= pad.top && zeroY <= pad.top + plotH;

  return (
    <div className={`plotter-card ${compact ? 'compact' : ''}`}>
      <div className="plotter-toolbar">
        <div className="plotter-legend">
          {parsed.title && <strong className="plotter-title">{parsed.title}</strong>}
          {curvePaths.map((curve) => (
            <span key={curve.id} className="plotter-legend-item">
              <i style={{ background: curve.color }} />
              <code>{curve.expr}</code>
              {curve.yIntercept !== null && !compact && (
                <small title="y-intercept">(0, {curve.yIntercept})</small>
              )}
            </span>
          ))}
        </div>
        <div className="plotter-controls">
          {hoverX !== null && hoverReadings.length > 0 && (
            <span className="plotter-readout">
              x = {hoverX.toFixed(2)}
              {hoverReadings.map((r) =>
                r.y !== null ? ` · y=${r.y.toFixed(2)}` : '',
              )}
            </span>
          )}
          {interactive && (
            <>
              <button
                type="button"
                className="plotter-btn"
                title="Zoom in"
                aria-label="Zoom in graph"
                onClick={() => zoomBy(0.7)}
              >
                <ZoomIn size={13} />
              </button>
              <button
                type="button"
                className="plotter-btn"
                title="Zoom out"
                aria-label="Zoom out graph"
                onClick={() => zoomBy(1.4)}
              >
                <ZoomOut size={13} />
              </button>
              <button
                type="button"
                className="plotter-btn"
                title="Reset graph view"
                aria-label="Reset graph view"
                onClick={resetView}
              >
                <RotateCcw size={13} />
              </button>
            </>
          )}
        </div>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        className={`plotter-svg ${interactive ? 'interactive' : ''}`}
        role="img"
        aria-label={parsed.title || 'Interactive function graph'}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          draggingRef.current = null;
          setHoverX(null);
        }}
      >
        <defs>
          <clipPath id="plotter-clip-rect">
            <rect x={pad.left} y={pad.top} width={plotW} height={plotH} />
          </clipPath>
        </defs>

        <rect
          x={pad.left}
          y={pad.top}
          width={plotW}
          height={plotH}
          className="plotter-bg"
        />

        {/* Gridlines */}
        <g clipPath="url(#plotter-clip-rect)">
          {xTicks.map((t) => (
            <line
              key={`gx-${t}`}
              x1={xScale(t)}
              x2={xScale(t)}
              y1={pad.top}
              y2={pad.top + plotH}
              className="plotter-grid"
            />
          ))}
          {yTicks.map((t) => (
            <line
              key={`gy-${t}`}
              x1={pad.left}
              x2={pad.left + plotW}
              y1={yScale(t)}
              y2={yScale(t)}
              className="plotter-grid"
            />
          ))}

          {/* Origin axes */}
          {showZeroX && (
            <line
              x1={zeroX}
              x2={zeroX}
              y1={pad.top}
              y2={pad.top + plotH}
              className="plotter-axis-main"
            />
          )}
          {showZeroY && (
            <line
              x1={pad.left}
              x2={pad.left + plotW}
              y1={zeroY}
              y2={zeroY}
              className="plotter-axis-main"
            />
          )}

          {/* Plotted Curves */}
          {curvePaths.map((curve) =>
            curve.d ? (
              <path
                key={curve.id}
                d={curve.d}
                fill="none"
                stroke={curve.color}
                strokeWidth={2.4}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null,
          )}

          {/* Hover Crosshair */}
          {hoverX !== null && (
            <>
              <line
                x1={xScale(hoverX)}
                x2={xScale(hoverX)}
                y1={pad.top}
                y2={pad.top + plotH}
                className="plotter-crosshair"
              />
              {hoverReadings.map((r) =>
                r.y !== null && r.y >= bounds.yMin && r.y <= bounds.yMax ? (
                  <circle
                    key={`dot-${r.id}`}
                    cx={xScale(hoverX)}
                    cy={yScale(r.y)}
                    r={4.2}
                    fill={r.color}
                    stroke="#fff"
                    strokeWidth={1.6}
                  />
                ) : null,
              )}
            </>
          )}
        </g>

        {/* Tick labels */}
        <g className="plotter-ticks">
          {xTicks.map((t) => (
            <text
              key={`tx-${t}`}
              x={xScale(t)}
              y={pad.top + plotH + 15}
              textAnchor="middle"
            >
              {Math.abs(t) < 1e-6 ? '0' : Number(t.toFixed(1))}
            </text>
          ))}
          {yTicks.map((t) => (
            <text
              key={`ty-${t}`}
              x={pad.left - 6}
              y={yScale(t) + 3.5}
              textAnchor="end"
            >
              {Math.abs(t) < 1e-6 ? '0' : Number(t.toFixed(1))}
            </text>
          ))}
        </g>

        <rect
          x={pad.left}
          y={pad.top}
          width={plotW}
          height={plotH}
          fill="none"
          className="plotter-border"
        />
      </svg>
    </div>
  );
}
