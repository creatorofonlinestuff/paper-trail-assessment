export interface DiagramLabelItem {
  label: string;
  role: string;
}

export interface DiagramConnectionItem {
  from: string;
  to: string;
  relation: string;
}

export interface StructuredDiagramAnalysis {
  diagram_type?: string;
  overview: string;
  extracted_text?: string[];
  labels?: DiagramLabelItem[];
  schematic_structure?: string;
  connections?: DiagramConnectionItem[];
  key_elements: string[];
  relationships: string[];
  study_tips: string[];
}

export type DiagramLabelFormat = 'latex' | 'plain';
export type DiagramDetailLevel = 'concise' | 'standard' | 'detailed';

export interface DiagramAnalyzerPreferences {
  labelFormat: DiagramLabelFormat;
  detailLevel: DiagramDetailLevel;
  autoAnalyzeOnUpload: boolean;
  extractOcrText: boolean;
  extractLabels: boolean;
  extractSchematic: boolean;
  includeStudyTips: boolean;
  autoUpdateCaption: boolean;
}

export const DEFAULT_DIAGRAM_PREFERENCES: DiagramAnalyzerPreferences = {
  labelFormat: 'latex',
  detailLevel: 'standard',
  autoAnalyzeOnUpload: true,
  extractOcrText: true,
  extractLabels: true,
  extractSchematic: true,
  includeStudyTips: false,
  autoUpdateCaption: true,
};

export const DIAGRAM_PREFS_STORAGE_KEY = 'papertrail_diagram_prefs_v1';

export function normalizeDiagramPreferences(
  raw?: Partial<DiagramAnalyzerPreferences> | null,
): DiagramAnalyzerPreferences {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    labelFormat: src.labelFormat === 'plain' ? 'plain' : 'latex',
    detailLevel:
      src.detailLevel === 'concise' || src.detailLevel === 'detailed'
        ? src.detailLevel
        : 'standard',
    autoAnalyzeOnUpload:
      typeof src.autoAnalyzeOnUpload === 'boolean'
        ? src.autoAnalyzeOnUpload
        : DEFAULT_DIAGRAM_PREFERENCES.autoAnalyzeOnUpload,
    extractOcrText:
      typeof src.extractOcrText === 'boolean'
        ? src.extractOcrText
        : DEFAULT_DIAGRAM_PREFERENCES.extractOcrText,
    extractLabels:
      typeof src.extractLabels === 'boolean'
        ? src.extractLabels
        : DEFAULT_DIAGRAM_PREFERENCES.extractLabels,
    extractSchematic:
      typeof src.extractSchematic === 'boolean'
        ? src.extractSchematic
        : DEFAULT_DIAGRAM_PREFERENCES.extractSchematic,
    includeStudyTips:
      typeof src.includeStudyTips === 'boolean'
        ? src.includeStudyTips
        : DEFAULT_DIAGRAM_PREFERENCES.includeStudyTips,
    autoUpdateCaption:
      typeof src.autoUpdateCaption === 'boolean'
        ? src.autoUpdateCaption
        : DEFAULT_DIAGRAM_PREFERENCES.autoUpdateCaption,
  };
}

export function loadDiagramPreferences(): DiagramAnalyzerPreferences {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_DIAGRAM_PREFERENCES };
  }
  try {
    const raw = window.localStorage.getItem(DIAGRAM_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DIAGRAM_PREFERENCES };
    return normalizeDiagramPreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_DIAGRAM_PREFERENCES };
  }
}

export function saveDiagramPreferences(prefs: DiagramAnalyzerPreferences): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      DIAGRAM_PREFS_STORAGE_KEY,
      JSON.stringify(normalizeDiagramPreferences(prefs)),
    );
  } catch {
    // Ignore storage quota errors in restricted browsing contexts
  }
}

export function summarizeDiagramPreferences(prefs: DiagramAnalyzerPreferences): string {
  const parts = [
    prefs.labelFormat === 'latex' ? 'LaTeX labels' : 'Plain text',
    prefs.detailLevel.charAt(0).toUpperCase() + prefs.detailLevel.slice(1),
    prefs.autoAnalyzeOnUpload ? 'Auto-run' : 'Manual run',
  ];
  return parts.join(' · ');
}

/**
 * Converts common inline/display LaTeX expressions into clean plain readable text
 * when a teacher chooses `labelFormat: 'plain'`.
 */
export function stripLatexToPlainText(input: string): string {
  let out = String(input || '');
  out = out.replace(/\$\$([\s\S]*?)\$\$/g, '$1');
  out = out.replace(/\$([^$]+)\$/g, '$1');
  out = out.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1)/($2)');
  out = out.replace(/\\sqrt\{([^{}]+)\}/g, 'sqrt($1)');
  out = out.replace(/\\text\{([^{}]+)\}/g, '$1');
  out = out.replace(/\\mathrm\{([^{}]+)\}/g, '$1');
  const replacements: Array<[RegExp, string]> = [
    [/\\Omega/g, 'Ω'],
    [/\\omega/g, 'ω'],
    [/\\Delta/g, 'Δ'],
    [/\\delta/g, 'δ'],
    [/\\theta/g, 'θ'],
    [/\\alpha/g, 'α'],
    [/\\beta/g, 'β'],
    [/\\gamma/g, 'γ'],
    [/\\lambda/g, 'λ'],
    [/\\mu/g, 'μ'],
    [/\\pi/g, 'π'],
    [/\\sigma/g, 'σ'],
    [/\\times/g, '×'],
    [/\\cdot/g, '·'],
    [/\\div/g, '÷'],
    [/\\pm/g, '±'],
    [/\\leq|\\le/g, '≤'],
    [/\\geq|\\ge/g, '≥'],
    [/\\neq|\\ne/g, '≠'],
    [/\\approx/g, '≈'],
    [/\\rightarrow|\\to/g, '→'],
    [/\\leftarrow/g, '←'],
    [/\\degree|\^\\circ/g, '°'],
    [/\\infty/g, '∞'],
  ];
  for (const [pattern, symbol] of replacements) {
    out = out.replace(pattern, symbol);
  }
  out = out.replace(/[_^]\{([^{}]+)\}/g, (_m, inner) => inner);
  out = out.replace(/\\([a-zA-Z]+)/g, '$1');
  return out.replace(/\s{2,}/g, ' ').trim();
}

export function formatDiagramTextByMode(
  text: string,
  labelFormat: DiagramLabelFormat = 'latex',
): string {
  const cleaned = String(text || '').trim();
  if (!cleaned) return '';
  return labelFormat === 'plain' ? stripLatexToPlainText(cleaned) : cleaned;
}

export interface DiagramMarkdownOptions {
  includeOverview?: boolean;
  includeExtractedText?: boolean;
  includeLabelsTable?: boolean;
  includeSchematic?: boolean;
  includeStudyTips?: boolean;
  labelFormat?: DiagramLabelFormat;
}

function escapeTableCell(text: string): string {
  return String(text || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

export function normalizeDiagramLabels(
  analysis: StructuredDiagramAnalysis,
  labelFormat: DiagramLabelFormat = 'latex',
): DiagramLabelItem[] {
  const fmt = (s: string) => formatDiagramTextByMode(s, labelFormat);
  if (Array.isArray(analysis.labels) && analysis.labels.length > 0) {
    return analysis.labels
      .map((item) => ({
        label: fmt(String(item?.label || '')),
        role: fmt(String(item?.role || '')) || 'Identified diagram label',
      }))
      .filter((item) => item.label.length > 0);
  }
  if (Array.isArray(analysis.key_elements) && analysis.key_elements.length > 0) {
    return analysis.key_elements
      .map((raw) => {
        const cleaned = String(raw || '').trim();
        const sep = cleaned.indexOf(':');
        if (sep > 0 && sep < 42) {
          return {
            label: fmt(cleaned.slice(0, sep)),
            role: fmt(cleaned.slice(sep + 1)) || 'Key element',
          };
        }
        return { label: fmt(cleaned), role: 'Key visual feature' };
      })
      .filter((item) => item.label.length > 0);
  }
  return [];
}

export function buildStructuredDiagramMarkdown(
  analysis: StructuredDiagramAnalysis,
  options: DiagramMarkdownOptions = {},
): string {
  const {
    includeOverview = true,
    includeExtractedText = true,
    includeLabelsTable = true,
    includeSchematic = true,
    includeStudyTips = false,
    labelFormat = 'latex',
  } = options;

  const fmt = (s: string) => formatDiagramTextByMode(s, labelFormat);
  const sections: string[] = [];
  const typeLabel = String(analysis.diagram_type || '').trim() || 'Diagram';

  if (includeOverview && analysis.overview) {
    sections.push(`**${typeLabel} — Structured Breakdown**\n${fmt(analysis.overview)}`);
  }

  const ocrLines = Array.isArray(analysis.extracted_text)
    ? analysis.extracted_text.map((s) => fmt(String(s || ''))).filter(Boolean)
    : [];
  if (includeExtractedText && ocrLines.length > 0) {
    sections.push(
      `**Extracted Text & Values**\n${ocrLines.map((line) => `- ${line}`).join('\n')}`,
    );
  }

  const labels = normalizeDiagramLabels(analysis, labelFormat);
  if (includeLabelsTable && labels.length > 0) {
    const rows = [
      '| Label / Component | Role / Description |',
      '| :--- | :--- |',
      ...labels.map(
        (item) => `| ${escapeTableCell(item.label)} | ${escapeTableCell(item.role)} |`,
      ),
    ];
    sections.push(`**Diagram Labels & Parts**\n\n${rows.join('\n')}`);
  }

  if (includeSchematic) {
    const schematicParts: string[] = [];
    if (analysis.schematic_structure && String(analysis.schematic_structure).trim()) {
      schematicParts.push(fmt(String(analysis.schematic_structure)));
    }
    const conns = Array.isArray(analysis.connections)
      ? analysis.connections.filter((c) => c?.from && c?.to)
      : [];
    if (conns.length > 0) {
      schematicParts.push(
        conns
          .map(
            (c) =>
              `- ${fmt(String(c.from))} → ${fmt(String(c.to))}${
                c.relation ? `: ${fmt(String(c.relation))}` : ''
              }`,
          )
          .join('\n'),
      );
    } else if (Array.isArray(analysis.relationships) && analysis.relationships.length > 0) {
      schematicParts.push(
        analysis.relationships
          .map((r) => fmt(String(r || '')))
          .filter(Boolean)
          .map((r) => `- ${r}`)
          .join('\n'),
      );
    }
    if (schematicParts.length > 0) {
      sections.push(`**Schematic Structure & Flow**\n${schematicParts.join('\n')}`);
    }
  }

  if (includeStudyTips && Array.isArray(analysis.study_tips) && analysis.study_tips.length > 0) {
    const tips = analysis.study_tips.map((t) => fmt(String(t || ''))).filter(Boolean);
    if (tips.length > 0) {
      sections.push(`**Study & Interpretation Checks**\n${tips.map((t) => `- ${t}`).join('\n')}`);
    }
  }

  return sections.join('\n\n').trim();
}

export interface BatchDiagramItem {
  id: string;
  fileName: string;
  dataUrl: string;
  status: 'queued' | 'analyzing' | 'done' | 'error';
  analysis: StructuredDiagramAnalysis | null;
  error?: string;
}

function escapeBatchCsvCell(value: unknown): string {
  let str = String(value ?? '');
  const trimmed = str.trimStart();
  if (trimmed.length > 0 && /^[=+@]/.test(trimmed)) {
    str = `'${str}`;
  } else if (trimmed.length > 0 && trimmed.startsWith('-') && !/^-\d+(\.\d+)?$/.test(trimmed)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildBatchDiagramSummaryCsv(
  items: BatchDiagramItem[],
  labelFormat: DiagramLabelFormat = 'latex',
): string {
  const headers = [
    'File Name',
    'Status',
    'Diagram Type',
    'Overview',
    'Extracted Text (OCR)',
    'Label Count',
    'Labels & Roles',
    'Schematic Structure',
    'Connections / Flow',
    'Error',
  ];

  const rows: string[] = [headers.map(escapeBatchCsvCell).join(',')];

  for (const item of items) {
    if (!item.analysis) {
      rows.push(
        [
          item.fileName,
          item.status,
          '',
          '',
          '',
          0,
          '',
          '',
          '',
          item.error || '',
        ]
          .map(escapeBatchCsvCell)
          .join(','),
      );
      continue;
    }

    const a = item.analysis;
    const fmt = (s: string) => formatDiagramTextByMode(s, labelFormat);
    const ocrLines = Array.isArray(a.extracted_text)
      ? a.extracted_text.map((s) => fmt(String(s || ''))).filter(Boolean)
      : [];
    const labels = normalizeDiagramLabels(a, labelFormat);
    const labelsText = labels.map((l) => `${l.label}: ${l.role}`).join(' ; ');
    const conns = Array.isArray(a.connections)
      ? a.connections
          .filter((c) => c?.from && c?.to)
          .map((c) => `${fmt(c.from)} -> ${fmt(c.to)}${c.relation ? ` (${fmt(c.relation)})` : ''}`)
      : [];
    const flowText =
      conns.length > 0
        ? conns.join(' ; ')
        : (a.relationships || []).map((r) => fmt(r)).filter(Boolean).join(' ; ');

    rows.push(
      [
        item.fileName,
        item.status,
        a.diagram_type || 'Diagram',
        fmt(a.overview || ''),
        ocrLines.join(' ; '),
        labels.length,
        labelsText,
        fmt(a.schematic_structure || ''),
        flowText,
        item.error || '',
      ]
        .map(escapeBatchCsvCell)
        .join(','),
    );
  }

  return rows.join('\r\n');
}

export function buildBatchDiagramSummaryMarkdown(
  items: BatchDiagramItem[],
  options: DiagramMarkdownOptions = {},
): string {
  const completed = items.filter((item) => item.status === 'done' && item.analysis);
  if (!completed.length) return '';

  const labelFormat = options.labelFormat || 'latex';
  const parts: string[] = [
    `### Batch Diagram Summary Report (${completed.length} ${completed.length === 1 ? 'image' : 'images'})`,
    '',
    '| # | Source File | Diagram Type | OCR Items | Labels | Schematic Connections |',
    '| :---: | :--- | :--- | :---: | :---: | :---: |',
    ...completed.map((item, idx) => {
      const a = item.analysis!;
      const ocrCount = Array.isArray(a.extracted_text) ? a.extracted_text.filter(Boolean).length : 0;
      const lblCount = normalizeDiagramLabels(a, labelFormat).length;
      const connCount = Array.isArray(a.connections) && a.connections.length
        ? a.connections.length
        : a.relationships?.length || 0;
      return `| ${idx + 1} | ${escapeTableCell(item.fileName)} | ${escapeTableCell(a.diagram_type || 'Diagram')} | ${ocrCount} | ${lblCount} | ${connCount} |`;
    }),
  ];

  for (const [idx, item] of completed.entries()) {
    const block = buildStructuredDiagramMarkdown(item.analysis!, options);
    if (block) {
      parts.push('', `#### ${idx + 1}. ${item.fileName}`, block);
    }
  }

  return parts.join('\n').trim();
}

export const DEFAULT_PREVIEW_LABELS: DiagramLabelItem[] = [
  { label: '$R_1 = 4.7\\,\\Omega$', role: 'Series resistor controlling branch current $I_1$' },
  { label: '$\\frac{dv}{dt} = 9.81\\,\\text{m s}^{-2}$', role: 'Slope of velocity–time curve at $t = 0$' },
  { label: '$\\theta = 30^\\circ$', role: 'Angle of inclination relative to horizontal datum' },
  { label: '$\\Delta H = -890\\,\\text{kJ mol}^{-1}$', role: 'Exothermic enthalpy change of combustion' },
];

/**
 * Lightweight heuristic converter for the Live Preview input so teachers can type
 * either raw plain text (e.g. "R_1 = 4 Ω, dv/dt") or LaTeX and immediately see both outputs.
 */
export function coerceLabelToLatexPreview(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.includes('$')) return trimmed;
  let expr = trimmed
    .replace(/Ω/g, '\\Omega')
    .replace(/Δ/g, '\\Delta ')
    .replace(/θ/g, '\\theta')
    .replace(/α/g, '\\alpha')
    .replace(/β/g, '\\beta')
    .replace(/λ/g, '\\lambda')
    .replace(/μ/g, '\\mu')
    .replace(/π/g, '\\pi')
    .replace(/°/g, '^\\circ')
    .replace(/×/g, '\\times ')
    .replace(/±/g, '\\pm ')
    .replace(/≤/g, '\\leq ')
    .replace(/≥/g, '\\geq ')
    .replace(/≠/g, '\\neq ')
    .replace(/≈/g, '\\approx ')
    .replace(/→|->/g, '\\to ')
    .replace(/([A-Za-z])(\d+)/g, '$1_$2')
    .replace(/\b([a-zA-Z]+)\/([a-zA-Z]+)\b/g, '\\frac{$1}{$2}');
  if (/[\\_^=]/.test(expr)) {
    expr = `$${expr.trim()}$`;
  }
  return expr;
}

export function buildLivePreviewLabels(
  sourceLabels: DiagramLabelItem[] | null | undefined,
  labelFormat: DiagramLabelFormat,
): Array<{ raw: string; formatted: string; role: string }> {
  const base =
    Array.isArray(sourceLabels) && sourceLabels.length > 0
      ? sourceLabels.slice(0, 5)
      : DEFAULT_PREVIEW_LABELS;

  return base.map((item) => {
    const raw = String(item.label || '').trim();
    const formatted =
      labelFormat === 'plain'
        ? stripLatexToPlainText(raw)
        : coerceLabelToLatexPreview(raw);
    const role =
      labelFormat === 'plain'
        ? stripLatexToPlainText(item.role || '')
        : String(item.role || '').trim();
    return { raw, formatted, role };
  });
}

