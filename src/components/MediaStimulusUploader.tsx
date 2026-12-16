import React, { useState } from 'react';
import { ImagePlus, Search, Upload, Video, X } from 'lucide-react';
import { Field } from './UI';
import { parseYouTubeEmbed } from '../lib/paperUtils';
import { searchYouTubeVideos, type YouTubeVideoSearchItem } from '../lib/geminiClient';

const YOUTUBE_URL_RE =
  /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?[^\s]+|embed\/[^\s]+|shorts\/[^\s]+)|youtu\.be\/[^\s]+)/i;
const IMAGE_URL_RE = /^(?:https?:\/\/\S+\.(?:png|jpe?g|gif|webp|svg)(?:\?\S*)?|data:image\/[a-z0-9.+-]+;base64,\S+)$/i;

export function mediaLooksLikeImageLink(text: string): boolean {
  return IMAGE_URL_RE.test(String(text || '').trim());
}

export function mediaLooksLikeVideoLink(text: string): boolean {
  const trimmed = String(text || '').trim();
  return YOUTUBE_URL_RE.test(trimmed) || /^data:video\//i.test(trimmed);
}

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
  const [ytQuery, setYtQuery] = useState('');
  const [ytSearching, setYtSearching] = useState(false);
  const [ytResults, setYtResults] = useState<YouTubeVideoSearchItem[]>([]);
  const [ytError, setYtError] = useState('');

  const runYouTubeSearch = async () => {
    const q = ytQuery.trim();
    if (q.length < 2) {
      setYtError('Enter at least 2 characters to search verified YouTube clips.');
      return;
    }
    setYtSearching(true);
    setYtError('');
    try {
      const res = await searchYouTubeVideos(q, 4);
      setYtResults(res.items || []);
      if (!res.items?.length) {
        setYtError('No verified embeddable clips matched — try another keyword or paste a link directly.');
      }
    } catch (err: any) {
      setYtError(err?.message || 'YouTube search is temporarily unavailable.');
    } finally {
      setYtSearching(false);
    }
  };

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
    if (items) {
      for (const item of Array.from(items)) {
        if (item.type.indexOf('image') === 0 || item.type.indexOf('video') === 0) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            handleFile(file);
            return;
          }
        }
      }
    }
    const target = e.target as HTMLElement | null;
    const tag = target?.tagName || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    const text = String(e.clipboardData?.getData('text/plain') || '').trim();
    if (!text) return;
    if (mediaLooksLikeVideoLink(text)) {
      e.preventDefault();
      onChangeVideoUrl(text);
    } else if (mediaLooksLikeImageLink(text)) {
      e.preventDefault();
      onChangeImageUrl(text);
    }
  };

  const isLocalVideo = /^data:video\//i.test(videoUrl || '') || /^blob:/i.test(videoUrl || '');
  const parsedYt = !isLocalVideo ? parseYouTubeEmbed(videoUrl || '', 0, 0) : null;

  return (
    <div
      className={`media-stimulus-shell${dragOver ? ' is-dragging' : ''}`}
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
    >
      <div className="media-stimulus-head">
        <div className="media-stimulus-title">
          <span className="media-stimulus-icon">
            <ImagePlus size={16} />
          </span>
          <div>
            <strong>Multimedia stimulus</strong>
            <span>Drop, upload, or press Ctrl+V to paste a screenshot or video.</span>
          </div>
        </div>
        <label className="media-stimulus-pin">
          <input
            type="checkbox"
            checked={isSectionStimulus}
            onChange={(e) => onChangeIsSectionStimulus(e.target.checked)}
          />
          <span>Pin as section stimulus</span>
        </label>
      </div>

      <div className="media-stimulus-grid">
        <Field label="Image URL or pasted image">
          <div className="media-stimulus-input-row">
            <input
              type="text"
              value={imageUrl || ''}
              onChange={(e) => onChangeImageUrl(e.target.value)}
              placeholder="Paste image URL or Ctrl+V screenshot..."
            />
            {imageUrl && (
              <button
                type="button"
                className="icon-button"
                onClick={() => onChangeImageUrl('')}
                aria-label="Remove image"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </Field>
        <Field label="Video / YouTube URL">
          <div className="media-stimulus-input-row">
            <input
              type="text"
              value={videoUrl || ''}
              onChange={(e) => onChangeVideoUrl(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=..."
            />
            {videoUrl && (
              <button
                type="button"
                className="icon-button"
                onClick={() => onChangeVideoUrl('')}
                aria-label="Remove video"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </Field>
      </div>

      <div className="media-yt-search">
        <div className="media-yt-search-bar">
          <input
            type="text"
            value={ytQuery}
            onChange={(e) => setYtQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void runYouTubeSearch();
              }
            }}
            placeholder="Search verified educational YouTube clips for this stimulus..."
            aria-label="Search verified YouTube clips"
          />
          <button type="button" className="media-file-btn" disabled={ytSearching} onClick={() => void runYouTubeSearch()}>
            <Search size={14} />
            <span>{ytSearching ? 'Searching...' : 'Search YouTube'}</span>
          </button>
        </div>
        {ytError && <small className="yt-search-error">{ytError}</small>}
        {ytResults.length > 0 && (
          <div className="yt-search-results">
            {ytResults.map((item) => (
              <button
                key={item.videoId}
                type="button"
                className="yt-result-card"
                onClick={() => {
                  onChangeVideoUrl(item.watchUrl || `https://www.youtube.com/watch?v=${item.videoId}`);
                  setYtResults([]);
                  setYtError('');
                }}
              >
                {item.thumbnailUrl ? (
                  <img src={item.thumbnailUrl} alt={item.title} />
                ) : (
                  <div className="yt-result-thumb-fallback">
                    <Video size={16} />
                  </div>
                )}
                <div>
                  <strong>{item.title}</strong>
                  <span>{item.channelTitle}</span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="media-stimulus-actions">
        <label className="media-file-btn">
          <Upload size={14} />
          <span>{imageUrl ? 'Replace image' : 'Upload image'}</span>
          <input
            type="file"
            accept="image/*"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) handleFile(file);
            }}
          />
        </label>
        <label className="media-file-btn">
          <Video size={14} />
          <span>{videoUrl ? 'Replace video' : 'Upload video'}</span>
          <input
            type="file"
            accept="video/*"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) handleFile(file);
            }}
          />
        </label>
        <span className="media-stimulus-hint">Ctrl+V and drag-and-drop work anywhere in this panel.</span>
      </div>

      {(imageUrl || videoUrl) && (
        <div className="media-stimulus-meta">
          <Field label="Caption / figure title">
            <input
              type="text"
              value={caption || ''}
              onChange={(e) => onChangeCaption(e.target.value)}
              placeholder="Figure 1.1: Experimental data and apparatus..."
            />
          </Field>
          <Field label="Display size">
            <select
              value={imageSize || 'standard'}
              onChange={(e) => onChangeImageSize(e.target.value as 'compact' | 'standard' | 'full')}
            >
              <option value="compact">Compact</option>
              <option value="standard">Standard</option>
              <option value="full">Full width</option>
            </select>
          </Field>
        </div>
      )}

      {imageUrl && (
        <div className={`media-stimulus-preview is-${imageSize || 'standard'}`}>
          <img src={imageUrl} alt={caption || 'Stimulus preview'} />
          {caption && <div className="media-stimulus-caption">{caption}</div>}
        </div>
      )}

      {isLocalVideo && (
        <div className="media-stimulus-preview is-video">
          <video controls src={videoUrl} />
          {caption && <div className="media-stimulus-caption">{caption}</div>}
        </div>
      )}

      {parsedYt && (
        <div className="media-stimulus-preview is-video">
          <iframe
            src={parsedYt.embedUrl}
            title={caption || 'YouTube stimulus'}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
          {caption && <div className="media-stimulus-caption">{caption}</div>}
        </div>
      )}
    </div>
  );
}
