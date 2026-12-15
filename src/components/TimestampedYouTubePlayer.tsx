import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Lock, Quote, Repeat, RotateCcw, Unlock, Video } from 'lucide-react';
import { parseYouTubeEmbed } from '../lib/paperUtils';

declare global {
  interface Window {
    YT?: {
      Player?: new (
        element: HTMLElement | string,
        options: {
          videoId: string;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (event: { target: YtPlayerInstance }) => void;
            onStateChange?: (event: { data: number; target: YtPlayerInstance }) => void;
          };
        },
      ) => YtPlayerInstance;
      PlayerState?: {
        ENDED: number;
        PLAYING: number;
        PAUSED: number;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

interface YtPlayerInstance {
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  setPlaybackRate: (suggestedRate: number) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  destroy: () => void;
}

export interface TimestampedYouTubePlayerProps {
  youtubeUrl: string;
  startSeconds?: number;
  endSeconds?: number;
  title?: string;
  /** Optional shared sync channel key across sub-questions */
  syncKey?: string;
  /** Optional external timestamp sync (in seconds) */
  externalSyncSeconds?: number | null;
  onTimeUpdate?: (seconds: number) => void;
  onCiteTimestamp?: (citationTag: string, seconds: number) => void;
  disabled?: boolean;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2] as const;

export function formatVideoTimestamp(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

let ytApiPromise: Promise<boolean> | null = null;

function loadYouTubeIframeApi(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.YT?.Player) return Promise.resolve(true);
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector('script[src*="youtube.com/iframe_api"]');
    const prevReady = window.onYouTubeIframeAPIReady;
    const timeout = window.setTimeout(() => resolve(Boolean(window.YT?.Player)), 4500);

    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timeout);
      if (typeof prevReady === 'function') prevReady();
      resolve(true);
    };

    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        window.clearTimeout(timeout);
        resolve(false);
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

export function TimestampedYouTubePlayer({
  youtubeUrl,
  startSeconds = 0,
  endSeconds = 0,
  title = 'Video Case Study',
  syncKey,
  externalSyncSeconds,
  onTimeUpdate,
  onCiteTimestamp,
  disabled = false,
}: TimestampedYouTubePlayerProps) {
  const spec = useMemo(
    () => parseYouTubeEmbed(youtubeUrl, startSeconds, endSeconds),
    [youtubeUrl, startSeconds, endSeconds],
  );
  const containerId = useId().replace(/:/g, '_');
  const mountRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YtPlayerInstance | null>(null);

  const [apiReady, setApiReady] = useState(false);
  const [fallbackMode, setFallbackMode] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [lockBoundaries, setLockBoundaries] = useState<boolean>(
    Boolean(spec && (spec.start > 0 || spec.end > 0)),
  );
  const [loopSegment, setLoopSegment] = useState<boolean>(Boolean(spec && spec.end > spec.start));
  const [currentSec, setCurrentSec] = useState<number>(spec?.start || 0);
  const [citeFeedback, setCiteFeedback] = useState(false);

  const effectiveStart = spec?.start || 0;
  const effectiveEnd = spec?.end && spec.end > effectiveStart ? spec.end : 0;

  useEffect(() => {
    setCurrentSec(effectiveStart);
    setLockBoundaries(Boolean(effectiveStart > 0 || effectiveEnd > 0));
    setLoopSegment(Boolean(effectiveEnd > effectiveStart));
  }, [spec?.id, effectiveStart, effectiveEnd]);

  useEffect(() => {
    if (!spec) return;
    let cancelled = false;

    loadYouTubeIframeApi().then((loaded) => {
      if (cancelled) return;
      if (!loaded || !window.YT?.Player || !mountRef.current) {
        setFallbackMode(true);
        return;
      }

      setFallbackMode(false);
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {
          // ignore
        }
        playerRef.current = null;
      }

      const player = new window.YT.Player(mountRef.current, {
        videoId: spec.id,
        playerVars: {
          rel: 0,
          modestbranding: 1,
          enablejsapi: 1,
          origin: window.location.origin,
          ...(effectiveStart > 0 ? { start: effectiveStart } : {}),
          ...(effectiveEnd > 0 ? { end: effectiveEnd } : {}),
        },
        events: {
          onReady: (ev) => {
            if (cancelled) return;
            playerRef.current = ev.target;
            setApiReady(true);
            if (effectiveStart > 0) {
              ev.target.seekTo(effectiveStart, true);
            }
          },
          onStateChange: (ev) => {
            if (cancelled) return;
            if (ev.data === 0 && loopSegment) {
              ev.target.seekTo(effectiveStart, true);
              ev.target.playVideo();
            }
          },
        },
      });
      playerRef.current = player;
    });

    return () => {
      cancelled = true;
      setApiReady(false);
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {
          // ignore
        }
        playerRef.current = null;
      }
    };
  }, [spec?.id, effectiveStart, effectiveEnd]);

  // Boundary enforcement, looping, and shared stimulus time sync
  useEffect(() => {
    if (!apiReady || !playerRef.current) return;
    const timer = window.setInterval(() => {
      const p = playerRef.current;
      if (!p || typeof p.getCurrentTime !== 'function') return;
      const t = p.getCurrentTime();
      if (!Number.isFinite(t)) return;

      const floored = Math.floor(t);
      setCurrentSec(floored);
      onTimeUpdate?.(floored);

      if (lockBoundaries && effectiveStart > 0 && t < effectiveStart - 0.5) {
        p.seekTo(effectiveStart, true);
      } else if (effectiveEnd > 0 && t >= effectiveEnd) {
        if (loopSegment) {
          p.seekTo(effectiveStart, true);
          p.playVideo();
        } else if (lockBoundaries) {
          p.pauseVideo();
          p.seekTo(effectiveEnd, true);
        }
      }
    }, 500);

    return () => window.clearInterval(timer);
  }, [apiReady, lockBoundaries, loopSegment, effectiveStart, effectiveEnd, onTimeUpdate]);

  // External stimulus sync
  useEffect(() => {
    if (
      externalSyncSeconds == null ||
      !Number.isFinite(externalSyncSeconds) ||
      !playerRef.current ||
      !apiReady
    ) {
      return;
    }
    const clamped =
      effectiveEnd > 0
        ? Math.min(effectiveEnd, Math.max(effectiveStart, externalSyncSeconds))
        : Math.max(effectiveStart, externalSyncSeconds);
    playerRef.current.seekTo(clamped, true);
    setCurrentSec(Math.floor(clamped));
  }, [externalSyncSeconds, syncKey, apiReady, effectiveStart, effectiveEnd]);

  const handleSpeedChange = useCallback((rate: number) => {
    setPlaybackRate(rate);
    if (playerRef.current && typeof playerRef.current.setPlaybackRate === 'function') {
      try {
        playerRef.current.setPlaybackRate(rate);
      } catch {
        // ignore
      }
    }
  }, []);

  const handleJumpToStart = useCallback(() => {
    if (playerRef.current && typeof playerRef.current.seekTo === 'function') {
      playerRef.current.seekTo(effectiveStart, true);
      setCurrentSec(effectiveStart);
    }
  }, [effectiveStart]);

  const handleCiteTimestamp = useCallback(() => {
    let sec = currentSec;
    if (playerRef.current && typeof playerRef.current.getCurrentTime === 'function') {
      const live = playerRef.current.getCurrentTime();
      if (Number.isFinite(live)) sec = Math.floor(live);
    }
    const tag = `[Video @ ${formatVideoTimestamp(sec)}]`;
    onCiteTimestamp?.(tag, sec);
    setCiteFeedback(true);
    window.setTimeout(() => setCiteFeedback(false), 1600);
  }, [currentSec, onCiteTimestamp]);

  if (!spec) return null;

  return (
    <div className="exam-youtube-card yt-case-study-plugin" data-sync-key={syncKey || spec.id}>
      <div className="yt-plugin-header">
        <div className="yt-plugin-title-group">
          <Video size={14} />
          <span className="eyebrow" style={{ margin: 0 }}>
            {title}
          </span>
          {(effectiveStart > 0 || effectiveEnd > 0) && (
            <span className="yt-segment-pill">
              Segment {formatVideoTimestamp(effectiveStart)}
              {effectiveEnd > 0 ? ` – ${formatVideoTimestamp(effectiveEnd)}` : '+'}
            </span>
          )}
        </div>
        <span className="yt-live-time-pill" aria-label="Current playback timestamp">
          {formatVideoTimestamp(currentSec)}
        </span>
      </div>

      <div className="exam-youtube-frame-wrap">
        {fallbackMode ? (
          <iframe
            src={spec.embedUrl}
            title={title}
            allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        ) : (
          <div id={`yt-player-${containerId}`} ref={mountRef} className="yt-api-mount" />
        )}
      </div>

      <div className="yt-plugin-controls">
        <div className="yt-speed-group" role="group" aria-label="Playback speed">
          <span className="yt-control-label">Speed</span>
          {SPEED_OPTIONS.map((rate) => (
            <button
              key={rate}
              type="button"
              className={'yt-ctrl-btn ' + (playbackRate === rate ? 'active' : '')}
              onClick={() => handleSpeedChange(rate)}
              disabled={fallbackMode}
              title={`Set playback speed to ${rate}x`}
            >
              {rate}x
            </button>
          ))}
        </div>

        <div className="yt-boundary-group">
          {(effectiveStart > 0 || effectiveEnd > 0) && (
            <>
              <button
                type="button"
                className={'yt-ctrl-btn ' + (lockBoundaries ? 'active' : '')}
                onClick={() => setLockBoundaries((v) => !v)}
                title="Lock playback within assigned start/end timestamps"
              >
                {lockBoundaries ? <Lock size={12} /> : <Unlock size={12} />}
                <span>{lockBoundaries ? 'Locked' : 'Free'}</span>
              </button>
              {effectiveEnd > effectiveStart && (
                <button
                  type="button"
                  className={'yt-ctrl-btn ' + (loopSegment ? 'active' : '')}
                  onClick={() => setLoopSegment((v) => !v)}
                  title="Loop assigned video segment"
                >
                  <Repeat size={12} />
                  <span>Loop</span>
                </button>
              )}
              <button
                type="button"
                className="yt-ctrl-btn"
                onClick={handleJumpToStart}
                disabled={fallbackMode}
                title="Jump to segment start"
              >
                <RotateCcw size={12} />
                <span>Start</span>
              </button>
            </>
          )}

          {onCiteTimestamp && (
            <button
              type="button"
              className="yt-cite-btn"
              onClick={handleCiteTimestamp}
              disabled={disabled}
              title="Insert [Video @ MM:SS] into your active answer"
            >
              <Quote size={12} />
              <span>{citeFeedback ? 'Cited!' : `Cite ${formatVideoTimestamp(currentSec)}`}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
