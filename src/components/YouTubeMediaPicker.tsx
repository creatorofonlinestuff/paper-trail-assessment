import React, { useState } from 'react';
import { Search, Video, X } from 'lucide-react';
import { parseYouTubeEmbed } from '../lib/paperUtils';
import { searchYouTubeVideos, type YouTubeVideoSearchItem } from '../lib/geminiClient';
import { Button, Field } from './UI';

export function parseFlexibleTimestamp(raw: string): number {
  const s = String(raw || '').trim();
  if (!s) return 0;
  if (/^\d+$/.test(s)) return Math.max(0, Number(s) || 0);
  const parts = s.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

export function formatMmSs(totalSec: number): string {
  const s = Math.max(0, Math.round(Number(totalSec) || 0));
  if (!s) return '';
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m}:${String(rem).padStart(2, '0')}` : String(rem);
}

export function YouTubeMediaPicker({
  youtubeUrl,
  youtubeStart = 0,
  youtubeEnd = 0,
  defaultSearchTopic = '',
  onChangeUrl,
  onChangeStart,
  onChangeEnd,
}: {
  youtubeUrl: string;
  youtubeStart?: number;
  youtubeEnd?: number;
  defaultSearchTopic?: string;
  onChangeUrl: (nextUrl: string) => void;
  onChangeStart: (sec: number) => void;
  onChangeEnd: (sec: number) => void;
}) {
  const [searchQuery, setSearchQuery] = useState(defaultSearchTopic);
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<YouTubeVideoSearchItem[]>([]);
  const [searchError, setSearchError] = useState('');
  const [startDraft, setStartDraft] = useState<string>(() => formatMmSs(youtubeStart));
  const [endDraft, setEndDraft] = useState<string>(() => formatMmSs(youtubeEnd));

  const parsed = parseYouTubeEmbed(youtubeUrl || '', youtubeStart || 0, youtubeEnd || 0);

  const runSearch = async () => {
    const q = (searchQuery || defaultSearchTopic || '').trim();
    if (q.length < 2) {
      setSearchError('Enter at least 2 characters to search YouTube.');
      return;
    }
    setSearching(true);
    setSearchError('');
    try {
      const res = await searchYouTubeVideos(q, 4);
      setResults(res.items || []);
      if (!res.items?.length) {
        setSearchError('No embeddable YouTube clips matched — try another keyword or paste a link directly.');
      }
    } catch (err: any) {
      setSearchError(err?.message || 'YouTube search is temporarily unavailable.');
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="yt-picker-shell">
      <div className="youtube-embed-row">
        <Field
          label="Embed YouTube Video (privacy-enhanced)"
          hint={
            youtubeUrl?.trim()
              ? parsed
                ? `Valid nocookie embed ready (${parsed.id})`
                : 'Enter a valid youtube.com/watch?v=..., youtu.be/..., or /shorts/ link'
              : 'Paste a YouTube link or search below — supports mm:ss start/end segments'
          }
        >
          <div className="yt-url-input-wrap">
            <input
              value={youtubeUrl || ''}
              onChange={(e) => onChangeUrl(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=... or youtu.be/..."
            />
            {youtubeUrl?.trim() && (
              <button
                type="button"
                className="icon-button"
                aria-label="Clear YouTube URL"
                onClick={() => onChangeUrl('')}
              >
                <X size={14} />
              </button>
            )}
          </div>
        </Field>
        <Field label="Start (sec or mm:ss)">
          <input
            type="text"
            value={startDraft || formatMmSs(youtubeStart)}
            onChange={(e) => {
              setStartDraft(e.target.value);
              onChangeStart(parseFlexibleTimestamp(e.target.value));
            }}
            placeholder="0 or 1:15"
          />
        </Field>
        <Field label="End (sec or mm:ss)">
          <input
            type="text"
            value={endDraft || formatMmSs(youtubeEnd)}
            onChange={(e) => {
              setEndDraft(e.target.value);
              onChangeEnd(parseFlexibleTimestamp(e.target.value));
            }}
            placeholder="0 or 3:40"
          />
        </Field>
      </div>

      <div className="yt-search-bar">
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void runSearch();
            }
          }}
          placeholder="Search YouTube educational videos (e.g. Khan Academy mathematical induction)…"
          aria-label="Search YouTube videos"
        />
        <Button type="button" variant="secondary" disabled={searching} onClick={() => void runSearch()}>
          <Search size={14} /> {searching ? 'Searching…' : 'Search YouTube'}
        </Button>
      </div>

      {searchError && <small className="yt-search-error">{searchError}</small>}

      {results.length > 0 && (
        <div className="yt-search-results">
          {results.map((item) => (
            <button
              key={item.videoId}
              type="button"
              className="yt-result-card"
              onClick={() => {
                onChangeUrl(item.watchUrl || `https://www.youtube.com/watch?v=${item.videoId}`);
                setResults([]);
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

      {parsed && (
        <div className="yt-live-preview-frame">
          <iframe
            src={parsed.embedUrl}
            title={`YouTube stimulus preview (${parsed.id})`}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            loading="lazy"
          />
        </div>
      )}
    </div>
  );
}
