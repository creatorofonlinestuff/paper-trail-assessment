import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FilePlus2,
  Files,
  ImagePlus,
  Layers,
  RefreshCw,
  ScanEye,
  Settings2,
  Text,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  BatchDiagramItem,
  DiagramAnalyzerPreferences,
  StructuredDiagramAnalysis,
  buildBatchDiagramSummaryCsv,
  buildBatchDiagramSummaryMarkdown,
  buildStructuredDiagramMarkdown,
  formatDiagramTextByMode,
  normalizeDiagramLabels,
  summarizeDiagramPreferences,
} from '../lib/diagramBlocks';
import { analyzeQuestionDiagram } from '../lib/geminiClient';
import { compressImageToDataUrl } from '../lib/storageUtils';
import { MathText } from './MathText';
import { Button } from './UI';

interface DiagramAnalyzerPanelProps {
  imageDataUrl?: string;
  subject?: string;
  questionPrompt?: string;
  busy: boolean;
  analysis: StructuredDiagramAnalysis | null;
  preferences: DiagramAnalyzerPreferences;
  prefsChangedSinceAnalysis?: boolean;
  onOpenPreferences: () => void;
  onUploadFile: (file: File) => void;
  onRunAnalysis: () => void;
  onInsertIntoEditor: (markdown: string) => void;
  onInsertAsTextBlock: (markdown: string, diagramType: string) => void;
  onInsertIntoSource?: (markdown: string) => void;
}

export function DiagramAnalyzerPanel({
  imageDataUrl,
  subject = 'General',
  questionPrompt = '',
  busy,
  analysis,
  preferences,
  prefsChangedSinceAnalysis = false,
  onOpenPreferences,
  onUploadFile,
  onRunAnalysis,
  onInsertIntoEditor,
  onInsertAsTextBlock,
  onInsertIntoSource,
}: DiagramAnalyzerPanelProps) {
  const [includeOverview, setIncludeOverview] = useState(true);
  const [includeExtractedText, setIncludeExtractedText] = useState(preferences.extractOcrText);
  const [includeLabelsTable, setIncludeLabelsTable] = useState(preferences.extractLabels);
  const [includeSchematic, setIncludeSchematic] = useState(preferences.extractSchematic);
  const [includeStudyTips, setIncludeStudyTips] = useState(preferences.includeStudyTips);
  const [dragActive, setDragActive] = useState(false);

  // Batch Analyze state
  const [batchMode, setBatchMode] = useState(false);
  const [batchItems, setBatchItems] = useState<BatchDiagramItem[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchNotice, setBatchNotice] = useState('');

  // Sync default section visibility whenever the user saves new Diagram Preferences
  useEffect(() => {
    setIncludeExtractedText(preferences.extractOcrText);
    setIncludeLabelsTable(preferences.extractLabels);
    setIncludeSchematic(preferences.extractSchematic);
    setIncludeStudyTips(preferences.includeStudyTips);
  }, [
    preferences.extractOcrText,
    preferences.extractLabels,
    preferences.extractSchematic,
    preferences.includeStudyTips,
  ]);

  const mode = preferences.labelFormat;
  const renderValue = (text: string) => {
    const formatted = formatDiagramTextByMode(text, mode);
    if (mode === 'latex' && formatted.includes('$')) {
      return <MathText text={formatted} />;
    }
    return formatted;
  };

  const labels = analysis ? normalizeDiagramLabels(analysis, mode) : [];
  const extractedText = Array.isArray(analysis?.extracted_text)
    ? analysis!.extracted_text.map((s) => formatDiagramTextByMode(s, mode)).filter(Boolean)
    : [];
  const connections = Array.isArray(analysis?.connections)
    ? analysis!.connections.filter((c) => c?.from && c?.to)
    : [];

  const getMarkdown = () => {
    if (!analysis) return '';
    return buildStructuredDiagramMarkdown(analysis, {
      includeOverview,
      includeExtractedText,
      includeLabelsTable,
      includeSchematic,
      includeStudyTips,
      labelFormat: mode,
    });
  };

  const enqueueBatchFiles = async (fileList: FileList | File[]) => {
    setBatchNotice('');
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/'));
    if (!files.length) {
      setBatchNotice('Select one or more PNG, JPG, GIF, or WebP diagram images.');
      return;
    }

    const nextItems: BatchDiagramItem[] = [];
    for (const file of files.slice(0, 12)) {
      try {
        const dataUrl = await compressImageToDataUrl(file);
        nextItems.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          fileName: file.name,
          dataUrl,
          status: 'queued',
          analysis: null,
        });
      } catch (err: any) {
        nextItems.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          fileName: file.name,
          dataUrl: '',
          status: 'error',
          analysis: null,
          error: err?.message || 'Could not process image file.',
        });
      }
    }

    setBatchItems((prev) => [...prev, ...nextItems]);
    if (files.length > 12) {
      setBatchNotice('Added the first 12 images. Process this batch or clear to add more.');
    }
  };

  const runBatchAnalysis = async () => {
    if (batchBusy) return;
    const pending = batchItems.filter((item) => item.dataUrl && item.status !== 'done');
    if (!pending.length) {
      setBatchNotice('All uploaded images are already analyzed. Add more files or re-queue an item.');
      return;
    }

    setBatchBusy(true);
    setBatchNotice('');
    let succeeded = 0;
    let failed = 0;

    for (const target of pending) {
      setBatchItems((prev) =>
        prev.map((it) => (it.id === target.id ? { ...it, status: 'analyzing', error: undefined } : it)),
      );
      try {
        const res = await analyzeQuestionDiagram({
          dataUrl: target.dataUrl,
          subject,
          questionPrompt,
          preferences: {
            labelFormat: preferences.labelFormat,
            detailLevel: preferences.detailLevel,
            extractOcrText: preferences.extractOcrText,
            extractLabels: preferences.extractLabels,
            extractSchematic: preferences.extractSchematic,
            includeStudyTips: preferences.includeStudyTips,
          },
        });
        succeeded += 1;
        setBatchItems((prev) =>
          prev.map((it) =>
            it.id === target.id
              ? { ...it, status: 'done', analysis: res.analysis, error: undefined }
              : it,
          ),
        );
      } catch (err: any) {
        failed += 1;
        setBatchItems((prev) =>
          prev.map((it) =>
            it.id === target.id
              ? {
                  ...it,
                  status: 'error',
                  error: err?.message || 'Diagram analysis failed.',
                }
              : it,
          ),
        );
      }
    }

    setBatchBusy(false);
    setBatchNotice(
      `Batch complete: ${succeeded} analyzed${failed > 0 ? `, ${failed} failed` : ''}.`,
    );
  };

  const handleDownloadBatchCsv = () => {
    if (!batchItems.length) return;
    const csv = '\uFEFF' + buildBatchDiagramSummaryCsv(batchItems, mode);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `diagram-batch-summary-${batchItems.length}.csv`;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setBatchNotice(`Downloaded diagram-batch-summary-${batchItems.length}.csv`);
  };

  const completedBatch = batchItems.filter((it) => it.status === 'done' && it.analysis);
  const doneCount = completedBatch.length;
  const totalLabelsInBatch = completedBatch.reduce(
    (sum, it) => sum + normalizeDiagramLabels(it.analysis!, mode).length,
    0,
  );
  const totalOcrInBatch = completedBatch.reduce(
    (sum, it) => sum + (Array.isArray(it.analysis?.extracted_text) ? it.analysis!.extracted_text.length : 0),
    0,
  );

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setDragActive(false);
    const files = event.dataTransfer.files;
    if (!files || !files.length) return;
    if (batchMode || files.length > 1) {
      if (!batchMode) setBatchMode(true);
      void enqueueBatchFiles(files);
      return;
    }
    const file = files[0];
    if (file && file.type.startsWith('image/')) {
      onUploadFile(file);
    }
  };

  return (
    <section
      className="diagram-analyzer-panel"
      aria-label="Diagram Analyzer"
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={handleDrop}
    >
      <div className="diagram-analyzer-head">
        <div className="diagram-analyzer-title">
          <ScanEye size={16} />
          <div>
            <strong>Diagram Analyzer</strong>
            <span>
              {summarizeDiagramPreferences(preferences)} · Extracts readable text, label tables, and schematic structure.
            </span>
          </div>
        </div>
        <div className="diagram-analyzer-head-actions">
          <label
            className={`diagram-batch-toggle ${batchMode ? 'is-active' : ''}`}
            title="Enable multi-file upload and unified CSV summary report"
          >
            <input
              type="checkbox"
              checked={batchMode}
              onChange={(e) => setBatchMode(e.target.checked)}
              aria-label="Batch Analyze"
            />
            <Files size={13} />
            <span>Batch Analyze</span>
          </label>
          <Button
            type="button"
            variant="quiet"
            onClick={onOpenPreferences}
            title="Configure LaTeX vs plain text labels with live preview"
          >
            <Settings2 size={13} /> Preferences
          </Button>
          {batchMode ? (
            <>
              <label className="button secondary diagram-analyzer-upload-btn">
                <ImagePlus size={13} />
                Add images
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="sr-only"
                  onChange={(e) => {
                    const files = e.target.files;
                    if (files && files.length) void enqueueBatchFiles(files);
                    e.target.value = '';
                  }}
                />
              </label>
              <Button
                type="button"
                disabled={batchBusy || batchItems.filter((i) => i.dataUrl && i.status !== 'done').length === 0}
                onClick={() => void runBatchAnalysis()}
              >
                <ScanEye size={13} />
                {batchBusy ? 'Analyzing batch…' : `Analyze All (${batchItems.filter((i) => i.dataUrl && i.status !== 'done').length})`}
              </Button>
            </>
          ) : (
            <>
              <label className="button secondary diagram-analyzer-upload-btn">
                <ImagePlus size={13} />
                {imageDataUrl ? 'Replace diagram' : 'Upload diagram'}
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) onUploadFile(file);
                  }}
                />
              </label>
              <Button
                type="button"
                disabled={!imageDataUrl || busy}
                onClick={onRunAnalysis}
              >
                <ScanEye size={13} />
                {busy ? 'Extracting structure…' : analysis ? 'Re-analyze' : 'Extract Blocks'}
              </Button>
            </>
          )}
        </div>
      </div>

      {batchMode ? (
        <div className="diagram-batch-workspace">
          {batchItems.length === 0 ? (
            <div className={'diagram-analyzer-empty ' + (dragActive ? 'is-drag-over' : '')}>
              Drop <strong>multiple diagrams, graphs, or schematics</strong> here — or click{' '}
              <strong>Add images</strong> (up to 12 per batch). Generates a unified summary report and downloadable CSV of extracted text, labels, and connections.
            </div>
          ) : (
            <>
              <div className="diagram-batch-toolbar">
                <span className="tabular-nums">
                  {batchItems.length} {batchItems.length === 1 ? 'image' : 'images'} · {doneCount} completed
                  {doneCount > 0 ? ` · ${totalOcrInBatch} OCR items · ${totalLabelsInBatch} labels` : ''}
                </span>
                <div className="diagram-batch-toolbar-actions">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={batchItems.length === 0}
                    onClick={handleDownloadBatchCsv}
                  >
                    <Download size={13} /> Download Summary CSV
                  </Button>
                  <Button
                    type="button"
                    variant="quiet"
                    disabled={batchBusy}
                    onClick={() => {
                      setBatchItems([]);
                      setBatchNotice('');
                    }}
                  >
                    <Trash2 size={13} /> Clear queue
                  </Button>
                </div>
              </div>

              {batchNotice && (
                <div className="diagram-analyzer-stale-note" role="status">
                  <span>{batchNotice}</span>
                </div>
              )}

              <div className="diagram-batch-queue">
                {batchItems.map((item) => {
                  const itemLabels = item.analysis ? normalizeDiagramLabels(item.analysis, mode) : [];
                  const itemOcr = Array.isArray(item.analysis?.extracted_text)
                    ? item.analysis!.extracted_text.filter(Boolean)
                    : [];
                  return (
                    <div key={item.id} className={`diagram-batch-row is-${item.status}`}>
                      {item.dataUrl ? (
                        <img src={item.dataUrl} alt={item.fileName} className="diagram-batch-thumb" />
                      ) : (
                        <div className="diagram-batch-thumb is-empty" />
                      )}
                      <div className="diagram-batch-row-copy">
                        <strong>{item.fileName}</strong>
                        <small className="tabular-nums">
                          {item.status === 'queued' && 'Queued — ready to analyze'}
                          {item.status === 'analyzing' && 'Scanning diagram…'}
                          {item.status === 'done' && item.analysis && (
                            <>
                              <CheckCircle2 size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                              {item.analysis.diagram_type || 'Diagram'} · {itemOcr.length} OCR lines · {itemLabels.length} labels
                            </>
                          )}
                          {item.status === 'error' && (
                            <>
                              <XCircle size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                              {item.error || 'Analysis failed'}
                            </>
                          )}
                        </small>
                        {item.analysis?.overview && (
                          <p className="diagram-batch-row-overview">{renderValue(item.analysis.overview)}</p>
                        )}
                      </div>
                      <div className="diagram-batch-row-actions">
                        {item.status === 'error' && item.dataUrl && (
                          <button
                            type="button"
                            className="icon-button"
                            title="Re-queue image"
                            aria-label={`Re-queue ${item.fileName}`}
                            onClick={() =>
                              setBatchItems((prev) =>
                                prev.map((it) => (it.id === item.id ? { ...it, status: 'queued', error: undefined } : it)),
                              )
                            }
                          >
                            <RefreshCw size={13} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="icon-button danger-ink"
                          disabled={batchBusy}
                          title="Remove from batch"
                          aria-label={`Remove ${item.fileName}`}
                          onClick={() => setBatchItems((prev) => prev.filter((it) => it.id !== item.id))}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {completedBatch.length > 0 && (
                <div className="diagram-batch-summary">
                  <div className="diagram-analyzer-card is-wide">
                    <small>
                      Unified Batch Summary ({completedBatch.length} analyzed · {mode === 'latex' ? 'LaTeX' : 'Plain text'})
                    </small>
                    <table className="diagram-analyzer-mini-table">
                      <thead>
                        <tr>
                          <th>File</th>
                          <th>Type</th>
                          <th>Key Extracted Labels</th>
                          <th>Schematic / Structure</th>
                        </tr>
                      </thead>
                      <tbody>
                        {completedBatch.map((item) => {
                          const itemLabels = normalizeDiagramLabels(item.analysis!, mode);
                          return (
                            <tr key={`sum-${item.id}`}>
                              <td><strong>{item.fileName}</strong></td>
                              <td>{item.analysis!.diagram_type || 'Diagram'}</td>
                              <td>
                                {itemLabels.length > 0
                                  ? itemLabels.slice(0, 4).map((l, i) => (
                                      <span key={i}>
                                        {i > 0 ? ' · ' : ''}
                                        {renderValue(l.label)}
                                      </span>
                                    ))
                                  : '—'}
                              </td>
                              <td>
                                {item.analysis!.schematic_structure
                                  ? renderValue(item.analysis!.schematic_structure.slice(0, 120))
                                  : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="diagram-analyzer-insert-bar">
                    <Button
                      type="button"
                      onClick={() => {
                        const md = buildBatchDiagramSummaryMarkdown(batchItems, {
                          includeOverview,
                          includeExtractedText,
                          includeLabelsTable,
                          includeSchematic,
                          includeStudyTips,
                          labelFormat: mode,
                        });
                        if (md) onInsertIntoEditor(md);
                      }}
                    >
                      <Layers size={13} /> Insert Summary into Editor
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        const md = buildBatchDiagramSummaryMarkdown(batchItems, {
                          includeOverview,
                          includeExtractedText,
                          includeLabelsTable,
                          includeSchematic,
                          includeStudyTips,
                          labelFormat: mode,
                        });
                        if (md) onInsertAsTextBlock(md, `Batch Summary (${completedBatch.length} diagrams)`);
                      }}
                    >
                      <FilePlus2 size={13} /> Insert as New Text Block
                    </Button>
                    {onInsertIntoSource && (
                      <Button
                        type="button"
                        variant="quiet"
                        onClick={() => {
                          const md = buildBatchDiagramSummaryMarkdown(batchItems, {
                            includeOverview,
                            includeExtractedText,
                            includeLabelsTable,
                            includeSchematic,
                            includeStudyTips,
                            labelFormat: mode,
                          });
                          if (md) onInsertIntoSource(md);
                        }}
                      >
                        <Text size={13} /> Add to Supporting Text
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      ) : (
        <>
          {!imageDataUrl && !analysis && (
            <div className={'diagram-analyzer-empty ' + (dragActive ? 'is-drag-over' : '')}>
              Drop a diagram, graph, circuit, or historical source image here — or click{' '}
              <strong>Upload diagram</strong>. Toggle <strong>Batch Analyze</strong> to upload multiple images at once.
            </div>
          )}

          {imageDataUrl && !analysis && !busy && (
            <div className={'diagram-analyzer-ready ' + (dragActive ? 'is-drag-over' : '')}>
              Diagram image ready. Click <strong>Extract Blocks</strong> to parse with{' '}
              <strong>{mode === 'latex' ? 'LaTeX' : 'plain text'}</strong> labels ({preferences.detailLevel} detail).
            </div>
          )}

          {busy && (
            <div className="diagram-analyzer-ready is-busy" role="status">
              Scanning diagram ({mode === 'latex' ? 'LaTeX mode' : 'plain text mode'} ·{' '}
              {preferences.detailLevel})…
            </div>
          )}

          {analysis && prefsChangedSinceAnalysis && !busy && (
            <div className="diagram-analyzer-stale-note" role="status">
              <span>
                Preferences updated ({summarizeDiagramPreferences(preferences)}). Preview reflects local format immediately, or re-run for a fresh pass.
              </span>
              <Button type="button" variant="quiet" onClick={onRunAnalysis}>
                <RefreshCw size={12} /> Re-run
              </Button>
            </div>
          )}

          {analysis && (
            <div className="diagram-analyzer-results">
              <div className="diagram-analyzer-toggles">
                <span className="diagram-analyzer-type">
                  {analysis.diagram_type || 'Analyzed Diagram'}
                </span>
                <label>
                  <input
                    type="checkbox"
                    checked={includeOverview}
                    onChange={(e) => setIncludeOverview(e.target.checked)}
                  />
                  Overview
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={includeExtractedText}
                    onChange={(e) => setIncludeExtractedText(e.target.checked)}
                  />
                  Text ({extractedText.length})
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={includeLabelsTable}
                    onChange={(e) => setIncludeLabelsTable(e.target.checked)}
                  />
                  Labels table ({labels.length})
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={includeSchematic}
                    onChange={(e) => setIncludeSchematic(e.target.checked)}
                  />
                  Schematic flow ({connections.length || analysis.relationships?.length || 0})
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={includeStudyTips}
                    onChange={(e) => setIncludeStudyTips(e.target.checked)}
                  />
                  Study tips
                </label>
              </div>

              <div className="diagram-analyzer-grid">
                {includeOverview && analysis.overview && (
                  <div className="diagram-analyzer-card">
                    <small>Overview</small>
                    <p>{renderValue(analysis.overview)}</p>
                  </div>
                )}

                {includeExtractedText && extractedText.length > 0 && (
                  <div className="diagram-analyzer-card">
                    <small>Extracted Text &amp; Values (OCR)</small>
                    <ul>
                      {extractedText.map((line, idx) => (
                        <li key={idx}>{renderValue(line)}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {includeLabelsTable && labels.length > 0 && (
                  <div className="diagram-analyzer-card is-wide">
                    <small>
                      Structured Labels ({labels.length}) · {mode === 'latex' ? 'LaTeX' : 'Plain text'}
                    </small>
                    <table className="diagram-analyzer-mini-table">
                      <thead>
                        <tr>
                          <th>Label / Component</th>
                          <th>Role / Description</th>
                        </tr>
                      </thead>
                      <tbody>
                        {labels.map((item, idx) => (
                          <tr key={idx}>
                            <td>
                              <strong>{renderValue(item.label)}</strong>
                            </td>
                            <td>{renderValue(item.role)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {includeSchematic &&
                  (analysis.schematic_structure ||
                    connections.length > 0 ||
                    (analysis.relationships?.length ?? 0) > 0) && (
                    <div className="diagram-analyzer-card is-wide">
                      <small>Schematic Structure &amp; Connections</small>
                      {analysis.schematic_structure && (
                        <p>{renderValue(analysis.schematic_structure)}</p>
                      )}
                      {connections.length > 0 ? (
                        <ul>
                          {connections.map((c, idx) => (
                            <li key={idx}>
                              <strong>{renderValue(c.from)}</strong> →{' '}
                              <strong>{renderValue(c.to)}</strong>
                              {c.relation ? <>: {renderValue(c.relation)}</> : null}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        analysis.relationships?.length > 0 && (
                          <ul>
                            {analysis.relationships.map((r, idx) => (
                              <li key={idx}>{renderValue(r)}</li>
                            ))}
                          </ul>
                        )
                      )}
                    </div>
                  )}

                {includeStudyTips && analysis.study_tips?.length > 0 && (
                  <div className="diagram-analyzer-card is-wide">
                    <small>Study &amp; Interpretation Checks</small>
                    <ul>
                      {analysis.study_tips.map((tip, idx) => (
                        <li key={idx}>{renderValue(tip)}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <div className="diagram-analyzer-insert-bar">
                <Button
                  type="button"
                  onClick={() => {
                    const md = getMarkdown();
                    if (md) onInsertIntoEditor(md);
                  }}
                >
                  <Layers size={13} /> Insert into Question Editor
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    const md = getMarkdown();
                    if (md) onInsertAsTextBlock(md, analysis.diagram_type || 'Diagram');
                  }}
                >
                  <FilePlus2 size={13} /> Insert as New Text Block
                </Button>
                {onInsertIntoSource && (
                  <Button
                    type="button"
                    variant="quiet"
                    onClick={() => {
                      const md = getMarkdown();
                      if (md) onInsertIntoSource(md);
                    }}
                  >
                    <Text size={13} /> Add to Supporting Text
                  </Button>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
