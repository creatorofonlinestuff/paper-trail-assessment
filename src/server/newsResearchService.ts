/**
 * Lightweight current-affairs research for case-study synthesis.
 *
 * Order: NewsAPI (if NEWS_API_KEY is configured) → Google News RSS (no key
 * required) → empty result. Never throws: paper generation must not fail just
 * because news is unavailable.
 */

export interface NewsResearchItem {
  title: string;
  source: string;
  publishedAt: string;
  url: string;
  snippet: string;
}

export interface NewsResearchResult {
  items: NewsResearchItem[];
  source: 'newsapi' | 'google_news_rss' | 'none';
  notice?: string;
}

function isKeyConfigured(envVar: string): boolean {
  const val = String(process.env[envVar] || '').trim();
  if (!val) return false;
  if (/^MY_.*_KEY$/i.test(val) || val === 'placeholder' || val === 'changeme') return false;
  return val.length >= 8;
}

function stripHtml(value: string): string {
  return String(value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeXml(value: string): string {
  return stripHtml(value)
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&hellip;/g, '…');
}

async function fetchWithTimeout(url: string, timeoutMs: number, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchNewsApi(query: string, limit: number, timeoutMs: number): Promise<NewsResearchItem[]> {
  const key = String(process.env.NEWS_API_KEY || '').trim();
  const url = new URL('https://newsapi.org/v2/everything');
  url.searchParams.set('q', query);
  url.searchParams.set('language', 'en');
  url.searchParams.set('sortBy', 'relevancy');
  url.searchParams.set('pageSize', String(Math.max(1, Math.min(20, limit))));
  const resp = await fetchWithTimeout(url.toString(), timeoutMs, {
    headers: { 'X-Api-Key': key, 'User-Agent': 'Papertrail Assessment Studio' },
  });
  if (!resp.ok) throw new Error(`NewsAPI HTTP ${resp.status}`);
  const payload: any = await resp.json();
  const articles = Array.isArray(payload?.articles) ? payload.articles : [];
  return articles
    .map((a: any) => ({
      title: String(a?.title || '').slice(0, 200),
      source: String(a?.source?.name || 'News').slice(0, 60),
      publishedAt: String(a?.publishedAt || '').slice(0, 40),
      url: String(a?.url || ''),
      snippet: String(a?.description || '').slice(0, 320),
    }))
    .filter((i: NewsResearchItem) => i.title);
}

function parseGoogleNewsRss(xml: string, limit: number): NewsResearchItem[] {
  const items: NewsResearchItem[] = [];
  const blocks = String(xml || '').match(/<item>[\s\S]*?<\/item>/gi) || [];
  for (const block of blocks) {
    if (items.length >= limit) break;
    const titleRaw = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '';
    const link = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || '';
    const pubDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || '';
    const description = block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || '';
    const source = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] || '';
    const title = decodeXml(titleRaw).replace(/\s+-\s+[^-]+$/, '').trim();
    if (!title) continue;
    items.push({
      title: title.slice(0, 200),
      source: decodeXml(source).slice(0, 60) || 'Google News',
      publishedAt: String(pubDate || '').slice(0, 40),
      url: decodeXml(link),
      snippet: decodeXml(description).slice(0, 320),
    });
  }
  return items;
}

async function fetchGoogleNewsRss(query: string, limit: number, timeoutMs: number): Promise<NewsResearchItem[]> {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;
  const resp = await fetchWithTimeout(url, timeoutMs, {
    headers: { 'User-Agent': 'Papertrail Assessment Studio' },
  });
  if (!resp.ok) throw new Error(`Google News RSS HTTP ${resp.status}`);
  return parseGoogleNewsRss(await resp.text(), limit);
}

export async function fetchRecentNews(
  query: string,
  limit = 5,
  timeoutMs = 6500,
): Promise<NewsResearchResult> {
  const cleanQuery = String(query || '').trim().slice(0, 220);
  if (!cleanQuery) return { items: [], source: 'none' };
  const cappedLimit = Math.max(1, Math.min(12, Math.round(Number(limit) || 5)));

  if (isKeyConfigured('NEWS_API_KEY')) {
    try {
      const items = await fetchNewsApi(cleanQuery, cappedLimit, timeoutMs);
      if (items.length) return { items, source: 'newsapi' };
    } catch {
      // fall through to the keyless RSS feed
    }
  }

  try {
    const items = await fetchGoogleNewsRss(cleanQuery, cappedLimit, timeoutMs);
    return {
      items,
      source: items.length ? 'google_news_rss' : 'none',
      notice: items.length ? undefined : 'No current-affairs items found for this topic.',
    };
  } catch (err: any) {
    return { items: [], source: 'none', notice: String(err?.message || 'News lookup unavailable').slice(0, 160) };
  }
}
