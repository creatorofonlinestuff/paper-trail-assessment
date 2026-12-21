import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Brush, Hand, RotateCcw, Sparkles, Trash2, Wand2 } from 'lucide-react';

export interface SmudgePreset {
  id: string;
  label: string;
  colors: string[];
}

const SMUDGE_PRESETS: SmudgePreset[] = [
  {
    id: 'nordic-sage',
    label: 'Nordic Wash',
    colors: ['#1D3557', '#457B9D', '#84A98C', '#E9C46A', '#F4F1DE'],
  },
  {
    id: 'terracotta-dusk',
    label: 'Terracotta Dusk',
    colors: ['#2B2D42', '#9B2226', '#CA6702', '#EE9B00', '#FAF3E8'],
  },
  {
    id: 'espresso-gold',
    label: 'Library Study',
    colors: ['#1F1A17', '#4A3728', '#B8893D', '#D9C2A3', '#F7F3EC'],
  },
  {
    id: 'aurora-ink',
    label: 'Aurora Ink',
    colors: ['#0F172A', '#1E40AF', '#0D9488', '#8B5CF6', '#ECFEFF'],
  },
  {
    id: 'plum-linen',
    label: 'Plum & Linen',
    colors: ['#24162B', '#6D2E46', '#A26769', '#D5B9B2', '#F8F4F1'],
  },
  {
    id: 'botanical-slate',
    label: 'Botanical Mist',
    colors: ['#162B27', '#2D6A4F', '#52B788', '#D8F3DC', '#F4F8F6'],
  },
];

const PIGMENT_WELLS = [
  '#16283C',
  '#1F4E5F',
  '#2D6A4F',
  '#84A98C',
  '#B8893D',
  '#CA6702',
  '#9B2226',
  '#6D2E46',
  '#4F46E5',
  '#0EA5E9',
  '#E9C46A',
  '#F5EFE6',
];

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((c) => c.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function colorDist(a: [number, number, number], b: [number, number, number]): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Extracts 5 visually distinct dominant colors from the canvas via quantized bucketing.
 */
function extractDominantColors(canvas: HTMLCanvasElement, count = 5): string[] {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return ['#1D3557', '#457B9D', '#84A98C', '#E9C46A', '#F4F1DE'];
  const { width, height } = canvas;
  const img = ctx.getImageData(0, 0, width, height).data;
  const buckets = new Map<string, { r: number; g: number; b: number; n: number }>();
  const step = 6;

  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      if (img[i + 3] < 120) continue;
      const r = img[i];
      const g = img[i + 1];
      const b = img[i + 2];
      const key = `${r >> 5}-${g >> 5}-${b >> 5}`;
      const cur = buckets.get(key) || { r: 0, g: 0, b: 0, n: 0 };
      cur.r += r;
      cur.g += g;
      cur.b += b;
      cur.n += 1;
      buckets.set(key, cur);
    }
  }

  const sorted = Array.from(buckets.values())
    .sort((a, b) => b.n - a.n)
    .map((b) => [b.r / b.n, b.g / b.n, b.b / b.n] as [number, number, number]);

  const picked: Array<[number, number, number]> = [];
  for (const cand of sorted) {
    if (picked.every((p) => colorDist(p, cand) >= 48)) {
      picked.push(cand);
      if (picked.length >= count) break;
    }
  }
  for (const cand of sorted) {
    if (picked.length >= count) break;
    if (picked.every((p) => colorDist(p, cand) >= 22)) {
      picked.push(cand);
    }
  }
  return picked.map(([r, g, b]) => rgbToHex(r, g, b));
}

export function SmudgeColorCanvas({
  onExtractColors,
}: {
  onExtractColors: (colors: string[], label: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const historyRef = useRef<ImageData[]>([]);
  const drawingRef = useRef(false);
  const lastPosRef = useRef<{ x: number; y: number } | null>(null);
  const extractTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const pendingPointRef = useRef<{ x: number; y: number } | null>(null);
  // The parent passes a fresh inline callback on every render. Keeping it in a
  // ref stops that from re-creating the render pipeline and wiping the canvas.
  const extractColorsRef = useRef(onExtractColors);
  useEffect(() => {
    extractColorsRef.current = onExtractColors;
  }, [onExtractColors]);

  const [tool, setTool] = useState<'paint' | 'smudge'>('smudge');
  const [pigment, setPigment] = useState('#457B9D');
  const [brushSize, setBrushSize] = useState(58);
  const [swatches, setSwatches] = useState<string[]>(SMUDGE_PRESETS[0].colors);
  const [activePreset, setActivePreset] = useState<string>(SMUDGE_PRESETS[0].id);

  const scheduleExtract = useCallback((label = 'Smudged color block') => {
    if (extractTimerRef.current) window.clearTimeout(extractTimerRef.current);
    extractTimerRef.current = window.setTimeout(() => {
      const c = canvasRef.current;
      if (!c) return;
      const next = extractDominantColors(c, 5);
      if (next.length > 0) {
        setSwatches(next);
        extractColorsRef.current(next, label);
      }
    }, 120);
  }, []);

  const pushHistory = useCallback(() => {
    const c = canvasRef.current;
    const ctx = c?.getContext('2d', { willReadFrequently: true });
    if (!c || !ctx) return;
    historyRef.current.push(ctx.getImageData(0, 0, c.width, c.height));
    if (historyRef.current.length > 14) historyRef.current.shift();
  }, []);

  const renderPresetWash = useCallback(
    (preset: SmudgePreset, triggerEmit = true) => {
      const c = canvasRef.current;
      const ctx = c?.getContext('2d', { willReadFrequently: true });
      if (!c || !ctx) return;
      const { width, height } = c;
      ctx.save();
      ctx.filter = 'none';
      // Soft diagonal base wash
      const base = ctx.createLinearGradient(0, 0, width, height);
      base.addColorStop(0, preset.colors[0]);
      base.addColorStop(0.55, preset.colors[1] || preset.colors[0]);
      base.addColorStop(1, preset.colors[preset.colors.length - 1]);
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, width, height);

      // Organic radial color blobs for a rich, painterly smudged-block look
      const positions = [
        [0.14, 0.32, 0.36],
        [0.36, 0.72, 0.34],
        [0.54, 0.28, 0.35],
        [0.74, 0.68, 0.34],
        [0.88, 0.26, 0.28],
      ];
      const drawOrder = [...preset.colors.entries()].reverse();
      drawOrder.forEach(([idx, hex]) => {
        const [px, py, pr] = positions[idx % positions.length];
        const cx = width * px;
        const cy = height * py;
        const rad = Math.max(width, height) * pr;
        const g = ctx.createRadialGradient(cx, cy, rad * 0.12, cx, cy, rad);
        g.addColorStop(0, hex);
        g.addColorStop(0.5, `${hex}D8`);
        g.addColorStop(1, `${hex}00`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, width, height);
      });
      ctx.restore();
      setActivePreset(preset.id);
      setSwatches(preset.colors);
      if (triggerEmit) {
        scheduleExtract(`Smudge wash · ${preset.label}`);
      }
    },
    [scheduleExtract],
  );

  useEffect(() => {
    renderPresetWash(SMUDGE_PRESETS[0], false);
    return () => {
      if (extractTimerRef.current) window.clearTimeout(extractTimerRef.current);
      if (rafRef.current != null) window.cancelAnimationFrame(rafRef.current);
    };
  }, [renderPresetWash]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current;
    if (!c) return { x: 0, y: 0 };
    const rect = c.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * c.width,
      y: ((e.clientY - rect.top) / rect.height) * c.height,
    };
  };

  const paintBlob = (x: number, y: number, color: string, radius: number, alpha = 0.55) => {
    const c = canvasRef.current;
    const ctx = c?.getContext('2d', { willReadFrequently: true });
    if (!c || !ctx) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    const g = ctx.createRadialGradient(x, y, radius * 0.1, x, y, radius);
    g.addColorStop(0, color);
    g.addColorStop(0.55, `${color}AA`);
    g.addColorStop(1, `${color}00`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  const smudgeStep = (
    from: { x: number; y: number },
    to: { x: number; y: number },
    radius: number,
  ) => {
    const c = canvasRef.current;
    const ctx = c?.getContext('2d', { willReadFrequently: true });
    if (!c || !ctx) return;
    const sx = Math.max(0, Math.min(c.width - 1, Math.round(from.x)));
    const sy = Math.max(0, Math.min(c.height - 1, Math.round(from.y)));
    const pixel = ctx.getImageData(sx, sy, 1, 1).data;
    const sampled = rgbToHex(pixel[0], pixel[1], pixel[2]);

    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dist = Math.hypot(dx, dy);
    const steps = Math.max(1, Math.ceil(dist / 8));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      paintBlob(from.x + dx * t, from.y + dy * t, sampled, radius, 0.34);
    }
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pushHistory();
    drawingRef.current = true;
    const pt = getCanvasPoint(e);
    lastPosRef.current = pt;
    if (tool === 'paint') {
      paintBlob(pt.x, pt.y, pigment, brushSize, 0.65);
    } else {
      smudgeStep(pt, { x: pt.x + 1, y: pt.y + 1 }, brushSize);
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const pt = getCanvasPoint(e);
    pendingPointRef.current = pt;
    if (rafRef.current != null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      const next = pendingPointRef.current;
      pendingPointRef.current = null;
      if (!drawingRef.current || !next) return;
      const prev = lastPosRef.current || next;
      if (tool === 'paint') {
        paintBlob(next.x, next.y, pigment, brushSize, 0.42);
      } else {
        smudgeStep(prev, next, brushSize);
      }
      lastPosRef.current = next;
    });
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (rafRef.current != null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    pendingPointRef.current = null;
    drawingRef.current = false;
    lastPosRef.current = null;
    scheduleExtract('Custom smudged canvas');
  };

  const handleMeshBlend = () => {
    const c = canvasRef.current;
    const ctx = c?.getContext('2d', { willReadFrequently: true });
    if (!c || !ctx) return;
    pushHistory();
    const tmp = document.createElement('canvas');
    tmp.width = c.width;
    tmp.height = c.height;
    const tctx = tmp.getContext('2d');
    if (!tctx) return;
    tctx.drawImage(c, 0, 0);
    ctx.save();
    ctx.filter = 'blur(18px) saturate(1.08)';
    ctx.drawImage(tmp, -12, -12, c.width + 24, c.height + 24);
    ctx.restore();
    scheduleExtract('Soft mesh blend');
  };

  const handleUndo = () => {
    const c = canvasRef.current;
    const ctx = c?.getContext('2d', { willReadFrequently: true });
    const prev = historyRef.current.pop();
    if (!c || !ctx || !prev) return;
    ctx.putImageData(prev, 0, 0);
    scheduleExtract('Smudge canvas');
  };

  const handleClear = () => {
    const c = canvasRef.current;
    const ctx = c?.getContext('2d', { willReadFrequently: true });
    if (!c || !ctx) return;
    pushHistory();
    ctx.fillStyle = '#F6F4EF';
    ctx.fillRect(0, 0, c.width, c.height);
    setActivePreset('');
    setTool('paint');
    setSwatches(['#F6F4EF', pigment]);
  };

  return (
    <div className="smudge-studio">
      <div className="smudge-presets-row" role="list" aria-label="Artistic color wash presets">
        {SMUDGE_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`smudge-preset-chip ${activePreset === p.id ? 'active' : ''}`}
            onClick={() => {
              pushHistory();
              renderPresetWash(p, true);
            }}
          >
            <span
              className="smudge-preset-preview"
              style={{
                background: `linear-gradient(125deg, ${p.colors[0]}, ${p.colors[2]}, ${p.colors[4] || p.colors[3]})`,
              }}
              aria-hidden="true"
            />
            {p.label}
          </button>
        ))}
      </div>

      <div className="smudge-canvas-frame">
        <canvas
          ref={canvasRef}
          width={640}
          height={230}
          className={`smudge-canvas mode-${tool}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          aria-label="Interactive smudged color block canvas — drag to smudge or paint organic colors"
        />
        <span className="smudge-canvas-hint">
          {tool === 'smudge'
            ? 'Drag anywhere to smear & blend colors'
            : 'Click & drag to paint soft color blobs'}
        </span>
      </div>

      <div className="smudge-toolbar">
        <div className="smudge-tool-toggle" role="radiogroup" aria-label="Canvas tool">
          <button
            type="button"
            role="radio"
            aria-checked={tool === 'smudge'}
            className={tool === 'smudge' ? 'active' : ''}
            onClick={() => setTool('smudge')}
          >
            <Hand size={13} /> Smudge
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={tool === 'paint'}
            className={tool === 'paint' ? 'active' : ''}
            onClick={() => setTool('paint')}
          >
            <Brush size={13} /> Paint blob
          </button>
        </div>

        <label className="smudge-size-slider">
          <span>Size</span>
          <input
            type="range"
            min={26}
            max={110}
            value={brushSize}
            onChange={(e) => setBrushSize(Number(e.target.value))}
          />
        </label>

        <div className="smudge-action-btns">
          <button type="button" className="smudge-mini-btn" onClick={handleMeshBlend} title="Soften & mesh-blend canvas">
            <Wand2 size={13} /> Blend
          </button>
          <button type="button" className="smudge-mini-btn" onClick={handleUndo} title="Undo last stroke">
            <RotateCcw size={13} /> Undo
          </button>
          <button type="button" className="smudge-mini-btn" onClick={handleClear} title="Clear to warm paper">
            <Trash2 size={13} /> Clear
          </button>
        </div>
      </div>

      <div className="smudge-pigments-row">
        <span className="smudge-row-label">Pigments</span>
        <div className="smudge-wells">
          {PIGMENT_WELLS.map((hex) => (
            <button
              key={hex}
              type="button"
              className={`smudge-well ${pigment.toUpperCase() === hex ? 'selected' : ''}`}
              style={{ background: hex }}
              aria-label={`Select pigment ${hex}`}
              title={`Paint with ${hex}`}
              onClick={() => {
                setPigment(hex);
                setTool('paint');
              }}
            />
          ))}
          <label className="smudge-custom-picker" title="Pick custom hex pigment">
            <input
              type="color"
              value={pigment}
              onChange={(e) => {
                setPigment(e.target.value.toUpperCase());
                setTool('paint');
              }}
              aria-label="Custom pigment color"
            />
            <span>+</span>
          </label>
        </div>
      </div>

      <div className="smudge-extracted-row">
        <span className="smudge-row-label">
          <Sparkles size={12} /> Extracted
        </span>
        <div className="smudge-swatch-pills">
          {swatches.map((hex, i) => (
            <button
              key={`${hex}-${i}`}
              type="button"
              className="smudge-swatch-pill"
              onClick={() => onExtractColors([hex, ...swatches.filter((c) => c !== hex)], `Primary ${hex}`)}
              title={`Prioritize ${hex} as seed color`}
            >
              <span className="swatch-dot" style={{ background: hex }} />
              <code>{hex}</code>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
