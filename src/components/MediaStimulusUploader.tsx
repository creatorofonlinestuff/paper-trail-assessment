import React, { useState, useRef } from 'react';
import { ImagePlus, Link2, Upload, Video, X, Check } from 'lucide-react';
import { Button, Field } from './UI';
import { parseYouTubeEmbed } from '../lib/paperUtils';

export function MediaStimulusUploader({
  imageUrl = '',
  videoUrl = '',
  caption = '',
  imageSize = 'standard',
  isSectionStimulus = false,
  onChangeImageUrl,
  onChangeVideoUrl,
  onChangeCaption,
  onChangeImageSize,
  onChangeIsSectionStimulus,
}: {
  imageUrl?: string;
  videoUrl?: string;
  caption?: string;
  imageSize?: 'compact' | 'standard' | 'full';
  isSectionStimulus?: boolean;
  onChangeImageUrl: (url: string) => void;
  onChangeVideoUrl: (url: string) => void;
  onChangeCaption: (cap: string) => void;
  onChangeImageSize: (size: 'compact' | 'standard' | 'full') => void;
  onChangeIsSectionStimulus: (val: boolean) => void;
}) {
  const [dragOver, setDragOver] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const handleFile = (file: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const dataUrl = String(e.target?.result || '');
      if (file.type.startsWith('video/')) {
        onChangeVideoUrl(dataUrl);
      } else {
        onChangeImageUrl(dataUrl);
      }
    };
    reader.readAsDataURL(file);
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.indexOf('image') === 0 || item.type.indexOf('video') === 0) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          handleFile(file);
          break;
        }
      }
    }
  };

  const parsedYt = parseYouTubeEmbed(videoUrl || '', 0, 0);

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onPaste={handlePaste}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const file = e.dataTransfer?.files?.[0];
        if (file) handleFile(file);
      }}
      style={{
        border: `2px dashed ${dragOver ? 'var(--accent-primary)' : 'var(--line)'}`,
        borderRadius: 12,
        padding: 16,
        background: dragOver ? 'var(--soft)' : 'var(--surface)',
        outline: 'none',
        transition: 'all 150ms ease',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600 }}>
          <ImagePlus size={15} style={{ color: 'var(--accent-primary)' }} />
          <span>Multimedia Stimulus (Drop or Ctrl+V Paste anywhere)</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={isSectionStimulus}
              onChange={(e) => onChangeIsSectionStimulus(e.target.checked)}
            />
            <span>Pin as Section Stimulus</span>
          </label>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 }}>
        <Field label="Image URL or Base64">
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="text"
              value={imageUrl || ''}
              onChange={(e) => onChangeImageUrl(e.target.value)}
              placeholder="Paste image URL or Ctrl+V screenshot…"
              style={{ width: '100%', padding: '8px 10px', fontSize: 13, borderRadius: 8, border: '1px solid var(--line)', background: 'var(--bg)', color: 'var(--ink)' }}
            />
            {imageUrl && (
              <button type="button" className="icon-button" onClick={() => onChangeImageUrl('')} aria-label="Remove image">
                <X size={14} />
              </button>
            )}
          </div>
        </Field>
        <Field label="YouTube / Video URL">
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="text"
              value={videoUrl || ''}
              onChange={(e) => onChangeVideoUrl(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=..."
              style={{ width: '100%', padding: '8px 10px', fontSize: 13, borderRadius: 8, border: '1px solid var(--line)', background: 'var(--bg)', color: 'var(--ink)' }}
            />
            {videoUrl && (
              <button type="button" className="icon-button" onClick={() => onChangeVideoUrl('')} aria-label="Remove video">
                <X size={14} />
              </button>
            )}
          </div>
        </Field>
      </div>

      {(imageUrl || videoUrl) && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 10, alignItems: 'center', marginBottom: 12 }}>
          <Field label="Caption / Figure Title">
            <input
              type="text"
              value={caption || ''}
              onChange={(e) => onChangeCaption(e.target.value)}
              placeholder="Figure 1.1: Experimental Data & Apparatus..."
              style={{ width: '100%', padding: '6px 10px', fontSize: 13, borderRadius: 6, border: '1px solid var(--line)', background: 'var(--bg)', color: 'var(--ink)' }}
            />
          </Field>
          <Field label="Size">
            <select
              value={imageSize || 'standard'}
              onChange={(e) => onChangeImageSize(e.target.value as any)}
              style={{ padding: '7px 10px', fontSize: 13, borderRadius: 6, border: '1px solid var(--line)', background: 'var(--bg)', color: 'var(--ink)' }}
            >
              <option value="compact">Compact</option>
              <option value="standard">Standard</option>
              <option value="full">Full-Width</option>
            </select>
          </Field>
        </div>
      )}

      {imageUrl && (
        <div style={{ marginTop: 8, textAlign: 'center', background: 'var(--bg)', padding: 10, borderRadius: 8 }}>
          <img
            src={imageUrl}
            alt={caption || 'Stimulus preview'}
            style={{
              maxHeight: imageSize === 'compact' ? 140 : imageSize === 'full' ? 320 : 220,
              maxWidth: '100%',
              objectFit: 'contain',
              borderRadius: 6,
            }}
          />
          {caption && <div style={{ fontSize: 12, fontStyle: 'italic', marginTop: 4, opacity: 0.8 }}>{caption}</div>}
        </div>
      )}

      {parsedYt && (
        <div style={{ marginTop: 8, position: 'relative', paddingBottom: '56.25%', height: 0, borderRadius: 8, overflow: 'hidden' }}>
          <iframe
            src={parsedYt.embedUrl}
            title={caption || 'YouTube stimulus'}
            style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', border: 0 }}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        </div>
      )}
    </div>
  );
}
