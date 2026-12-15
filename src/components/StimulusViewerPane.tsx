import React, { useMemo, useRef, useState } from 'react';
import {
  Download,
  Eraser,
  FileText,
  Highlighter,
  Image as ImageIcon,
  StickyNote,
  Video,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { MathText } from './MathText';
import { FunctionPlotter } from './FunctionPlotter';
import { TimestampedYouTubePlayer } from './TimestampedYouTubePlayer';
import { ReferenceFileItem, parseYouTubeEmbed } from '../lib/paperUtils';

export type HighlightColor = 'yellow' | 'cyan' | 'pink';

export interface TextHighlight {
  id: string;
  text: string;
  color: HighlightColor;
  note?: string;
}

export interface StimulusViewerPaneProps {
  question: any;
  questionIndex: number;
  highlights: TextHighlight[];
  onAddHighlight: (hl: TextHighlight) => void;
  onUpdateHighlightNote?: (id: string, note: string) => void;
  onRemoveHighlight: (id: string) => void;
  onClearHighlights: () => void;
  scratchpadText: string;
  onScratchpadChange: (text: string) => void;
  onCiteTimestamp: (citationTag: string, seconds: number) => void;
  onOpenLightbox: (src: string, caption: string) => void;
  sharedVideoTimeSec?: number | null;
  onVideoTimeUpdate?: (seconds: number) => void;
  disabled?: boolean;
}

export function StimulusViewerPane({
  question,
  questionIndex,
  highlights,
  onAddHighlight,
  onUpdateHighlightNote,
  onRemoveHighlight,
  onClearHighlights,
  scratchpadText,
  onScratchpadChange,
  onCiteTimestamp,
  onOpenLightbox,
  sharedVideoTimeSec,
  onVideoTimeUpdate,
  disabled = false,
}: StimulusViewerPaneProps) {
  const youtubeSpec = useMemo(
    () =>
      parseYouTubeEmbed(
        question?.youtube_url || '',
        question?.youtube_start || 0,
        question?.youtube_end || 0,
      ),
    [question?.youtube_url, question?.youtube_start, question?.youtube_end],
  );

  const hasPassage = Boolean(question?.source && String(question.source).trim());
  const hasDiagram = Boolean(question?.image_data_url || question?.graph_config);
  const hasVideo = Boolean(youtubeSpec || question?.video_data_url);
  const hasFiles = Array.isArray(question?.reference_files) && question.reference_files.length > 0;

  const availableTabs = useMemo(() => {
    const tabs: Array<{ id: 'all' | 'passage' | 'video' | 'diagram'; label: string }> = [
      { id: 'all', label: 'All Sources' },
    ];
    if (hasPassage) tabs.push({ id: 'passage', label: 'Passage & Data' });
    if (hasVideo) tabs.push({ id: 'video', label: 'Video Case Study' });
    if (hasDiagram) tabs.push({ id: 'diagram', label: 'Figures & Graphs' });
    return tabs;
  }, [hasPassage, hasVideo, hasDiagram]);

  const [activeTab, setActiveTab] = useState<'all' | 'passage' | 'video' | 'diagram'>('all');
  const [activeColor, setActiveColor] = useState<HighlightColor>('yellow');
  const [scratchpadOpen, setScratchpadOpen] = useState(false);
  const [diagramZoom, setDiagramZoom] = useState<number>(100);
  const passageRef = useRef<HTMLDivElement | null>(null);

  const handleHighlightSelection = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const selectedText = sel.toString().trim();
    if (!selectedText || selectedText.length < 2) return;
    if (passageRef.current && sel.anchorNode && !passageRef.current.contains(sel.anchorNode)) {
      return;
    }
    onAddHighlight({
      id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      text: selectedText.slice(0, 400),
      color: activeColor,
    });
    sel.removeAllRanges();
  };

  const renderHighlightedSource = (sourceText: string) => {
    if (!highlights.length) {
      return <MathText as="div" text={sourceText} />;
    }
    // Render base passage with MathText and show saved highlight chips below for reliable KaTeX + table compatibility
    return (
      <>
        <MathText as="div" text={sourceText} />
        <div className="stimulus-saved-highlights" aria-label="Highlighted excerpts">
          <div className="stimulus-highlights-head">
            <span>Saved Highlights ({highlights.length})</span>
            <button
              type="button"
              className="stimulus-hl-clear-btn"
              onClick={onClearHighlights}
              title="Clear all highlights for this question"
            >
              <Eraser size={12} /> Clear
            </button>
          </div>
          <div className="stimulus-hl-chips">
            {highlights.map((hl) => (
              <div key={hl.id} className={`stimulus-hl-chip-card hl-${hl.color}`}>
                <div className="stimulus-hl-chip-top">
                  <mark className={`hl-mark-${hl.color}`}>{hl.text}</mark>
                  <button
                    type="button"
                    aria-label="Remove highlight"
                    onClick={() => onRemoveHighlight(hl.id)}
                  >
                    ×
                  </button>
                </div>
                {onUpdateHighlightNote && (
                  <input
                    type="text"
                    className="stimulus-margin-note-input"
                    value={hl.note || ''}
                    onChange={(e) => onUpdateHighlightNote(hl.id, e.target.value)}
                    placeholder="Add margin note to this highlight…"
                    disabled={disabled}
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      </>
    );
  };

  return (
    <div className="stimulus-pane-shell">
      <div className="stimulus-pane-toolbar">
        <div className="stimulus-tab-strip" role="tablist" aria-label="Stimulus sources">
          {availableTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={'stimulus-tab-btn ' + (activeTab === tab.id ? 'active' : '')}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.id === 'passage' && <FileText size={13} />}
              {tab.id === 'video' && <Video size={13} />}
              {tab.id === 'diagram' && <ImageIcon size={13} />}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        <div className="stimulus-tool-actions">
          {hasPassage && (activeTab === 'all' || activeTab === 'passage') && (
            <div className="highlighter-bar" role="group" aria-label="Text highlighter">
              <span className="hl-label">
                <Highlighter size={12} />
              </span>
              {(['yellow', 'cyan', 'pink'] as HighlightColor[]).map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`hl-swatch hl-swatch-${c} ${activeColor === c ? 'active' : ''}`}
                  onClick={() => setActiveColor(c)}
                  title={`Select ${c} highlighter`}
                  aria-label={`${c} highlighter`}
                />
              ))}
              <button
                type="button"
                className="stimulus-action-pill"
                onClick={handleHighlightSelection}
                title="Select text in passage then click to highlight"
              >
                Highlight Selection
              </button>
            </div>
          )}

          <button
            type="button"
            className={'stimulus-action-pill ' + (scratchpadOpen ? 'active' : '')}
            onClick={() => setScratchpadOpen((o) => !o)}
            title="Toggle inline scratchpad notes"
          >
            <StickyNote size={13} />
            <span>Scratchpad{scratchpadText.trim() ? ' •' : ''}</span>
          </button>
        </div>
      </div>

      {scratchpadOpen && (
        <div className="stimulus-scratchpad-drawer">
          <div className="stimulus-scratchpad-head">
            <strong>Candidate Scratchpad (Private Notes — Not Graded)</strong>
            <span>Auto-saved locally</span>
          </div>
          <textarea
            value={scratchpadText}
            onChange={(e) => onScratchpadChange(e.target.value)}
            placeholder="Jot down formulas, essay outlines, or source observations for this question…"
            rows={4}
            disabled={disabled}
          />
        </div>
      )}

      <div className="exam-stimulus-stack">
        {hasPassage && (activeTab === 'all' || activeTab === 'passage') && (
          <div
            ref={passageRef}
            className="exam-source stimulus-passage-box"
            onMouseUp={handleHighlightSelection}
          >
            <div className="eyebrow" style={{ marginBottom: 8 }}>
              SOURCE PASSAGE / DATA
            </div>
            {renderHighlightedSource(String(question.source))}
          </div>
        )}

        {youtubeSpec && (activeTab === 'all' || activeTab === 'video') && (
          <TimestampedYouTubePlayer
            youtubeUrl={question.youtube_url}
            startSeconds={question.youtube_start || 0}
            endSeconds={question.youtube_end || 0}
            title={`Video Case Study · Q${question.label || questionIndex + 1}`}
            syncKey={youtubeSpec.id}
            externalSyncSeconds={sharedVideoTimeSec}
            onTimeUpdate={onVideoTimeUpdate}
            onCiteTimestamp={onCiteTimestamp}
            disabled={disabled}
          />
        )}

        {question?.video_data_url && (activeTab === 'all' || activeTab === 'video') && (
          <div className="question-media-preview">
            <video controls className="exam-video-player" src={question.video_data_url} />
          </div>
        )}

        {question?.graph_config && (activeTab === 'all' || activeTab === 'diagram') && (
          <div className="exam-stimulus-graph">
            <FunctionPlotter graphConfig={question.graph_config} height={240} />
          </div>
        )}

        {question?.image_data_url && (activeTab === 'all' || activeTab === 'diagram') && (
          <div className="question-media-preview exam-diagram-zoomable">
            <div className="diagram-zoom-toolbar">
              <span className="eyebrow" style={{ margin: 0 }}>
                FIGURE / DIAGRAM
              </span>
              <div className="diagram-zoom-controls">
                <button
                  type="button"
                  className="yt-ctrl-btn"
                  onClick={() => setDiagramZoom((z) => Math.max(75, z - 25))}
                  title="Zoom out"
                >
                  <ZoomOut size={12} />
                </button>
                <span className="diagram-zoom-pct">{diagramZoom}%</span>
                <button
                  type="button"
                  className="yt-ctrl-btn"
                  onClick={() => setDiagramZoom((z) => Math.min(200, z + 25))}
                  title="Zoom in"
                >
                  <ZoomIn size={12} />
                </button>
                <button
                  type="button"
                  className="yt-ctrl-btn"
                  onClick={() =>
                    onOpenLightbox(
                      question.image_data_url,
                      question.media_caption || `Diagram for Question ${question.label || questionIndex + 1}`,
                    )
                  }
                >
                  Inspect Full
                </button>
              </div>
            </div>
            <div className="diagram-zoom-viewport">
              <img
                src={question.image_data_url}
                alt={question.media_caption || `Diagram for question ${question.label || questionIndex + 1}`}
                style={{ width: `${diagramZoom}%`, maxWidth: 'none' }}
              />
            </div>
            {question.media_caption && (
              <small className="media-figure-caption">{question.media_caption}</small>
            )}
          </div>
        )}

        {hasFiles && activeTab === 'all' && (
          <div className="ref-files-list">
            <strong>Question Files:</strong>
            {question.reference_files.map((rf: ReferenceFileItem, rfIdx: number) => (
              <a key={rfIdx} href={rf.data_url} download={rf.name} className="ref-file-chip">
                <Download size={12} /> {rf.name}
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
