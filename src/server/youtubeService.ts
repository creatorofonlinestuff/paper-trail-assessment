import { validateSafeYouTubeUrl } from '../lib/aiQuotaGate.ts';

export interface VerifiedYouTubeVideo {
  videoId: string;
  title: string;
  channelTitle: string;
  thumbnailUrl: string;
  watchUrl: string;
  embedUrl: string;
}

export interface DiscoverYouTubeOptions {
  query: string;
  limit?: number;
  geminiSearch?: () => Promise<{ text?: string; sources?: Array<{ uri?: string }> }>;
}

function buildYouTubeItem(
  videoId: string,
  meta: { title?: string; authorName?: string; thumbnailUrl?: string } = {},
): VerifiedYouTubeVideo {
  return {
    videoId,
    title: String(meta.title || 'Educational Video').slice(0, 200),
    channelTitle: String(meta.authorName || 'YouTube').slice(0, 120),
    thumbnailUrl: String(meta.thumbnailUrl || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`),
    watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
    embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?rel=0&modestbranding=1`,
  };
}

async function fetchOEmbed(
  watchUrl: string,
  timeoutMs = 4000,
): Promise<{ ok: boolean; meta?: { title?: string; authorName?: string; thumbnailUrl?: string }; status?: number; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;
    const resp = await fetch(oembedUrl, { signal: controller.signal });
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        error:
          resp.status === 404 || resp.status === 401 || resp.status === 403
            ? 'This YouTube video is private, age-restricted, removed, or unavailable for embedding.'
            : `YouTube returned HTTP ${resp.status} while verifying this clip.`,
      };
    }
    const meta: any = await resp.json().catch(() => null);
    if (!meta?.title) {
      return { ok: false, error: 'YouTube did not return embed metadata for this clip.' };
    }
    return {
      ok: true,
      meta: {
        title: String(meta.title || ''),
        authorName: String(meta.author_name || ''),
        thumbnailUrl: String(meta.thumbnail_url || ''),
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.name === 'AbortError' ? 'YouTube verification timed out.' : 'Could not reach YouTube to verify this clip.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyYouTubeVideo(
  rawUrl: string,
  timeoutMs = 4500,
): Promise<
  | { ok: true; video: VerifiedYouTubeVideo; verified: true }
  | { ok: false; error: string; verified: false; invalidUrl?: boolean }
> {
  const check = validateSafeYouTubeUrl(rawUrl);
  if (!check.valid || !check.videoId || !check.normalizedUrl) {
    return { ok: false, error: check.error || 'Enter a valid YouTube URL.', verified: false, invalidUrl: true };
  }
  const oembed = await fetchOEmbed(check.normalizedUrl, timeoutMs);
  if (!oembed.ok) {
    return { ok: false, error: oembed.error || 'Could not verify this YouTube video.', verified: false };
  }
  return {
    ok: true,
    verified: true,
    video: buildYouTubeItem(check.videoId, oembed.meta || {}),
  };
}

export async function discoverEducationalYouTubeVideos(
  opts: DiscoverYouTubeOptions,
): Promise<{ items: VerifiedYouTubeVideo[]; source: 'youtube_data_api' | 'gemini_search_oembed' }> {
  const cleanQuery = String(opts.query || '').trim().slice(0, 160);
  const limit = Math.max(1, Math.min(8, Math.round(Number(opts.limit) || 4)));
  if (!cleanQuery) return { items: [], source: 'gemini_search_oembed' };

  const ytKey = String(process.env.YOUTUBE_API_KEY || '').trim();
  if (ytKey) {
    try {
      const url = new URL('https://www.googleapis.com/youtube/v3/search');
      url.searchParams.set('part', 'snippet');
      url.searchParams.set('type', 'video');
      url.searchParams.set('safeSearch', 'strict');
      url.searchParams.set('videoEmbeddable', 'true');
      url.searchParams.set('maxResults', String(limit));
      url.searchParams.set('q', cleanQuery);
      url.searchParams.set('key', ytKey);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      try {
        const resp = await fetch(url.toString(), { signal: controller.signal });
        if (resp.ok) {
          const payload: any = await resp.json();
          const items = (Array.isArray(payload?.items) ? payload.items : [])
            .map((it: any) => {
              const vid = String(it?.id?.videoId || '').trim();
              if (!/^[A-Za-z0-9_-]{11}$/.test(vid)) return null;
              return buildYouTubeItem(vid, {
                title: String(it?.snippet?.title || 'Educational Video'),
                authorName: String(it?.snippet?.channelTitle || 'YouTube'),
                thumbnailUrl: String(
                  it?.snippet?.thumbnails?.medium?.url ||
                    it?.snippet?.thumbnails?.default?.url ||
                    `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
                ),
              });
            })
            .filter(Boolean) as VerifiedYouTubeVideo[];
          if (items.length > 0) {
            return { items, source: 'youtube_data_api' };
          }
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Fall through to Gemini Search + oEmbed verification
    }
  }

  const candidateUrls: string[] = [];
  const seenIds = new Set<string>();
  const addCandidate = (raw: string) => {
    const check = validateSafeYouTubeUrl(raw);
    if (check.valid && check.videoId && !seenIds.has(check.videoId)) {
      seenIds.add(check.videoId);
      candidateUrls.push(check.normalizedUrl!);
    }
  };

  if (opts.geminiSearch) {
    try {
      const search = await opts.geminiSearch();
      const text = String(search?.text || '');
      const urlMatches = text.match(/https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\/[^\s)>\]"']+/gi) || [];
      urlMatches.forEach(addCandidate);
      (search?.sources || []).forEach((s) => addCandidate(String(s?.uri || '')));
    } catch {
      // Search grounding unavailable — return empty so caller can degrade gracefully
    }
  }

  const verified: VerifiedYouTubeVideo[] = [];
  await Promise.all(
    candidateUrls.slice(0, limit + 2).map(async (watchUrl) => {
      const check = validateSafeYouTubeUrl(watchUrl);
      if (!check.valid || !check.videoId) return;
      const oembed = await fetchOEmbed(watchUrl, 3500);
      if (!oembed.ok) return;
      verified.push(buildYouTubeItem(check.videoId, oembed.meta || {}));
    }),
  );

  return { items: verified.slice(0, limit), source: 'gemini_search_oembed' };
}
