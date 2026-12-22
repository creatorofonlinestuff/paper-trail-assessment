/**
 * Real-world public data adapters.
 *
 * Every dataset carries its official source URL, a retrieval timestamp and a
 * `live` flag. Nothing is invented: when an upstream API is down or rate
 * limited the caller gets a retryable error, or an explicitly labelled curated
 * offline snapshot if one was supplied. A failed fetch can never masquerade as
 * live data.
 *
 * Adapters use keyless public endpoints (World Bank, Open-Meteo, USGS, NASA
 * POWER) so they work without a search subscription.
 */

import type { StimulusBlock, StimulusDocument } from '../stimuli/stimulusDocument.ts';

export type RealWorldProviderId = 'world_bank' | 'open_meteo' | 'usgs' | 'nasa_power';

export interface RealWorldQuery {
  provider: RealWorldProviderId;
  country?: string;
  indicator?: string;
  latitude?: number;
  longitude?: number;
  startDate?: string;
  endDate?: string;
  minMagnitude?: number;
  limit?: number;
  parameters?: string;
}

export interface RealWorldDataset {
  id: string;
  provider: RealWorldProviderId;
  title: string;
  description: string;
  sourceName: string;
  sourceUrl: string;
  retrievedAt: string;
  live: boolean;
  verified: boolean;
  unit?: string;
  columns: string[];
  rows: string[][];
  citation: string;
  notes?: string;
}

export interface AdapterContext {
  fetchImpl: typeof fetch;
  now: () => number;
  timeoutMs: number;
}

export interface DatasetCache {
  get(key: string): RealWorldDataset | undefined;
  set(key: string, value: RealWorldDataset): void;
}

export interface FetchDatasetOptions {
  context?: Partial<AdapterContext>;
  cache?: DatasetCache;
  curated?: Record<string, RealWorldDataset>;
  cacheTtlMs?: number;
}

export class RealWorldDataError extends Error {
  readonly retryable: boolean;
  readonly status?: number;
  constructor(message: string, options: { retryable?: boolean; status?: number } = {}) {
    super(message);
    this.name = 'RealWorldDataError';
    this.retryable = options.retryable ?? false;
    this.status = options.status;
  }
}

const DEFAULT_TIMEOUT_MS = 12_000;
const DEFAULT_CACHE_TTL_MS = 6 * 3_600_000;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function hash(value: string): string {
  let result = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619) >>> 0;
  }
  return result.toString(36);
}

function isoDate(value: number): string {
  return new Date(value).toISOString().slice(0, 10);
}

function cleanCell(value: unknown): string {
  if (value == null || value === '') return '—';
  const number = Number(value);
  if (typeof value === 'number' && Number.isFinite(number)) {
    return Number.isInteger(number) ? String(number) : String(Math.round(number * 1000) / 1000);
  }
  return String(value).slice(0, 400);
}

function dataset(
  query: RealWorldQuery,
  context: AdapterContext,
  fields: Omit<RealWorldDataset, 'id' | 'provider' | 'retrievedAt' | 'live' | 'verified' | 'citation'> & {
    citationSource?: string;
  },
): RealWorldDataset {
  const retrievedAt = new Date(context.now()).toISOString();
  const sourceName = fields.sourceName;
  return {
    ...fields,
    id: `${query.provider}-${hash(JSON.stringify(query))}`,
    provider: query.provider,
    retrievedAt,
    live: true,
    verified: true,
    citation: `${sourceName} · ${fields.title} · retrieved ${retrievedAt.slice(0, 10)}`,
  };
}

export function buildWorldBankUrl(query: RealWorldQuery): string {
  const country = String(query.country || 'WLD').toUpperCase().slice(0, 3);
  const indicator = String(query.indicator || 'SP.POP.TOTL').slice(0, 60);
  const limit = clamp(Math.round(Number(query.limit) || 20), 1, 200);
  return `https://api.worldbank.org/v2/country/${encodeURIComponent(country)}/indicator/${encodeURIComponent(indicator)}?format=json&per_page=${limit}`;
}

export function parseWorldBank(payload: unknown, query: RealWorldQuery, context: AdapterContext): RealWorldDataset {
  const [meta, rows] = Array.isArray(payload) ? payload : [];
  if (!Array.isArray(rows)) throw new RealWorldDataError('World Bank returned an unexpected payload.');
  const indicatorName = String((rows[0] as any)?.indicator?.value || query.indicator || 'Indicator');
  const countryName = String((rows[0] as any)?.country?.value || query.country || 'World');
  const table = rows
    .filter((row: any) => row && row.value != null)
    .slice(0, 200)
    .map((row: any) => [String(row.date ?? ''), cleanCell(row.value)]);
  const sourceUrl = `https://data.worldbank.org/indicator/${encodeURIComponent(String(query.indicator || 'SP.POP.TOTL'))}?locations=${encodeURIComponent(String(query.country || 'WLD'))}`;
  return dataset(query, context, {
    title: `${indicatorName} · ${countryName}`,
    description: `Official World Bank time series for ${indicatorName} in ${countryName}.`,
    sourceName: 'World Bank Open Data',
    sourceUrl,
    columns: ['Year', 'Value'],
    rows: table,
    citationSource: sourceUrl,
    notes: meta && typeof meta === 'object' ? `World Bank API · page ${(meta as any).page ?? 1}` : undefined,
  });
}

export function buildOpenMeteoUrl(query: RealWorldQuery): string {
  const latitude = clamp(Number(query.latitude ?? 51.5), -90, 90);
  const longitude = clamp(Number(query.longitude ?? -0.12), -180, 180);
  const end = query.endDate || isoDate(Date.now());
  const start = query.startDate || isoDate(Date.now() - 30 * 86_400_000);
  return `https://archive-api.open-meteo.com/v1/archive?latitude=${latitude}&longitude=${longitude}&start_date=${start}&end_date=${end}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto`;
}

export function parseOpenMeteo(payload: unknown, query: RealWorldQuery, context: AdapterContext): RealWorldDataset {
  const daily = (payload as any)?.daily;
  if (!daily || !Array.isArray(daily.time)) throw new RealWorldDataError('Open-Meteo returned an unexpected payload.');
  const rows = daily.time.slice(0, 366).map((date: string, index: number) => [
    String(date),
    cleanCell(daily.temperature_2m_max?.[index]),
    cleanCell(daily.temperature_2m_min?.[index]),
    cleanCell(daily.precipitation_sum?.[index]),
  ]);
  const latitude = clamp(Number(query.latitude ?? 51.5), -90, 90);
  const longitude = clamp(Number(query.longitude ?? -0.12), -180, 180);
  return dataset(query, context, {
    title: `Daily climate · ${latitude.toFixed(2)}, ${longitude.toFixed(2)}`,
    description: 'ERA5 reanalysis archive served by Open-Meteo.',
    sourceName: 'Open-Meteo Historical Weather',
    sourceUrl: `https://open-meteo.com/en/docs/historical-weather-api?latitude=${latitude}&longitude=${longitude}`,
    unit: '°C · mm',
    columns: ['Date', 'Max temp (°C)', 'Min temp (°C)', 'Precipitation (mm)'],
    rows,
  });
}

export function buildUsgsUrl(query: RealWorldQuery): string {
  const end = query.endDate || isoDate(Date.now());
  const start = query.startDate || isoDate(Date.now() - 30 * 86_400_000);
  const limit = clamp(Math.round(Number(query.limit) || 50), 1, 500);
  return `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=${start}&endtime=${end}&minmagnitude=${clamp(Number(query.minMagnitude ?? 4), -1, 10)}&limit=${limit}`;
}

export function parseUsgs(payload: unknown, query: RealWorldQuery, context: AdapterContext): RealWorldDataset {
  const features = (payload as any)?.features;
  if (!Array.isArray(features)) throw new RealWorldDataError('USGS returned an unexpected payload.');
  const rows = features.slice(0, 500).map((feature: any) => {
    const properties = feature?.properties ?? {};
    const coordinates = feature?.geometry?.coordinates ?? [];
    return [
      properties.time ? new Date(Number(properties.time)).toISOString().slice(0, 16).replace('T', ' ') : '—',
      cleanCell(properties.mag),
      cleanCell(properties.place),
      cleanCell(coordinates[0]),
      cleanCell(coordinates[1]),
    ];
  });
  return dataset(query, context, {
    title: 'USGS earthquake catalogue',
    description: 'Official earthquake event feed from the United States Geological Survey.',
    sourceName: 'USGS Earthquake Hazards Program',
    sourceUrl: 'https://earthquake.usgs.gov/earthquakes/search/',
    unit: 'magnitude',
    columns: ['Time (UTC)', 'Magnitude', 'Place', 'Longitude', 'Latitude'],
    rows,
  });
}

export function buildNasaPowerUrl(query: RealWorldQuery): string {
  const latitude = clamp(Number(query.latitude ?? 28.6), -90, 90);
  const longitude = clamp(Number(query.longitude ?? 77.2), -180, 180);
  const end = (query.endDate || isoDate(Date.now())).replace(/-/g, '');
  const start = (query.startDate || isoDate(Date.now() - 30 * 86_400_000)).replace(/-/g, '');
  const parameters = String(query.parameters || 'T2M,PRECTOTCORR').slice(0, 60);
  return `https://power.larc.nasa.gov/api/temporal/daily/point?parameters=${encodeURIComponent(parameters)}&community=RE&longitude=${longitude}&latitude=${latitude}&start=${start}&end=${end}&format=JSON`;
}

export function parseNasaPower(payload: unknown, query: RealWorldQuery, context: AdapterContext): RealWorldDataset {
  const parameters = (payload as any)?.properties?.parameter;
  if (!parameters || typeof parameters !== 'object') throw new RealWorldDataError('NASA POWER returned an unexpected payload.');
  const names = Object.keys(parameters).slice(0, 6);
  const dates = Object.keys(parameters[names[0]] ?? {}).slice(0, 366);
  const rows = dates.map((date) => [date, ...names.map((name) => cleanCell(parameters[name]?.[date]))]);
  const latitude = clamp(Number(query.latitude ?? 28.6), -90, 90);
  const longitude = clamp(Number(query.longitude ?? 77.2), -180, 180);
  return dataset(query, context, {
    title: `NASA POWER daily meteorology · ${latitude.toFixed(2)}, ${longitude.toFixed(2)}`,
    description: 'NASA Prediction Of Worldwide Energy Resources daily point data.',
    sourceName: 'NASA POWER',
    sourceUrl: 'https://power.larc.nasa.gov/data-access-viewer/',
    columns: ['Date', ...names],
    rows,
  });
}

const ADAPTERS: Record<RealWorldProviderId, { url: (query: RealWorldQuery) => string; parse: (payload: unknown, query: RealWorldQuery, context: AdapterContext) => RealWorldDataset }> = {
  world_bank: { url: buildWorldBankUrl, parse: parseWorldBank },
  open_meteo: { url: buildOpenMeteoUrl, parse: parseOpenMeteo },
  usgs: { url: buildUsgsUrl, parse: parseUsgs },
  nasa_power: { url: buildNasaPowerUrl, parse: parseNasaPower },
};

export function createMemoryDatasetCache(now: () => number = Date.now): DatasetCache & { clear(): void } {
  const store = new Map<string, { value: RealWorldDataset; expiresAt: number }>();
  return {
    get(key) {
      const entry = store.get(key);
      if (!entry) return undefined;
      if (entry.expiresAt <= now()) {
        store.delete(key);
        return undefined;
      }
      return entry.value;
    },
    set(key, value) {
      store.set(key, { value, expiresAt: now() + DEFAULT_CACHE_TTL_MS });
    },
    clear() {
      store.clear();
    },
  };
}

export function datasetCacheKey(query: RealWorldQuery): string {
  const source = query as unknown as Record<string, unknown>;
  const sorted = Object.keys(source)
    .sort()
    .reduce<Record<string, unknown>>((result, key) => {
      result[key] = source[key];
      return result;
    }, {});
  return `${query.provider}:${JSON.stringify(sorted)}`;
}

export async function fetchRealWorldDataset(
  query: RealWorldQuery,
  options: FetchDatasetOptions = {},
): Promise<RealWorldDataset> {
  const adapter = ADAPTERS[query.provider];
  if (!adapter) throw new RealWorldDataError(`Unknown real-world provider "${query.provider}".`);
  const context: AdapterContext = {
    fetchImpl: options.context?.fetchImpl ?? fetch,
    now: options.context?.now ?? (() => Date.now()),
    timeoutMs: options.context?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  };
  const key = datasetCacheKey(query);
  const cached = options.cache?.get(key);
  if (cached) return cached;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), context.timeoutMs);
  try {
    const response = await context.fetchImpl(adapter.url(query), {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new RealWorldDataError(`Upstream ${query.provider} responded ${response.status}.`, {
        retryable: response.status === 429 || response.status >= 500,
        status: response.status,
      });
    }
    const payload = await response.json();
    const parsed = adapter.parse(payload, query, context);
    options.cache?.set(key, parsed);
    return parsed;
  } catch (error) {
    if (error instanceof RealWorldDataError) {
      const curated = options.curated?.[key];
      if (curated) {
        return {
          ...curated,
          live: false,
          verified: false,
          retrievedAt: curated.retrievedAt,
          citation: `${curated.sourceName} · ${curated.title} · CURATED OFFLINE SNAPSHOT (not live)`,
          notes: 'Curated offline snapshot. Reconnect and retry for live data.',
        };
      }
      throw error;
    }
    const message = String((error as Error)?.name === 'AbortError' ? `The ${query.provider} request timed out.` : (error as Error)?.message || 'Real-world data request failed.');
    const curated = options.curated?.[key];
    if (curated) {
      return {
        ...curated,
        live: false,
        verified: false,
        citation: `${curated.sourceName} · ${curated.title} · CURATED OFFLINE SNAPSHOT (not live)`,
        notes: 'Curated offline snapshot. Reconnect and retry for live data.',
      };
    }
    throw new RealWorldDataError(message, { retryable: true });
  } finally {
    clearTimeout(timer);
  }
}

export function datasetCitationBadge(dataset: RealWorldDataset): {
  label: string;
  url: string;
  retrievedAt: string;
  live: boolean;
  tone: 'live' | 'curated';
} {
  const year = dataset.retrievedAt.slice(0, 4);
  return {
    label: dataset.live
      ? `Source: ${dataset.sourceName} · Verified ${year}`
      : `Source: ${dataset.sourceName} · Curated offline (retrieved ${dataset.retrievedAt.slice(0, 10)})`,
    url: dataset.sourceUrl,
    retrievedAt: dataset.retrievedAt,
    live: dataset.live,
    tone: dataset.live ? 'live' : 'curated',
  };
}

export function datasetToStimulusBlocks(dataset: RealWorldDataset): StimulusBlock[] {
  const rows = dataset.rows.slice(0, 80).map((row) => dataset.columns.map((_, index) => String(row[index] ?? '')));
  return [
    {
      type: 'table',
      caption: `${dataset.title}${dataset.unit ? ` · ${dataset.unit}` : ''}`,
      columns: dataset.columns,
      rows,
      align: dataset.columns.map((_, index) => (index === 0 ? 'left' : 'right')),
    },
    {
      type: 'source',
      citation: dataset.citation,
      url: dataset.sourceUrl,
      retrievedAt: dataset.retrievedAt,
      verified: dataset.verified,
      live: dataset.live,
      provider: dataset.provider,
    },
  ];
}

export interface CitationViolation {
  code: string;
  message: string;
  blockIndex?: number;
}

export function validateDatasetCitations(
  document: StimulusDocument,
  datasets: RealWorldDataset[],
  options: { requireSourceForTables?: boolean } = {},
): { ok: boolean; violations: CitationViolation[] } {
  const violations: CitationViolation[] = [];
  const sourceBlocks = document.blocks
    .map((block, index) => ({ block, index }))
    .filter((entry): entry is { block: Extract<StimulusBlock, { type: 'source' }>; index: number } => entry.block.type === 'source');
  for (const { block, index } of sourceBlocks) {
    const matched = datasets.find(
      (dataset) => block.citation.includes(dataset.sourceName) || (block.url && block.url === dataset.sourceUrl),
    );
    if (!matched) {
      violations.push({
        code: 'unverified_source',
        message: `Source block "${block.citation.slice(0, 80)}" does not match any retrieved or curated dataset.`,
        blockIndex: index,
      });
    }
    if (block.live === true && !matched?.live) {
      violations.push({
        code: 'fake_live_claim',
        message: 'A source block claims live data but no live dataset backs it.',
        blockIndex: index,
      });
    }
    if (block.url && !/^https:\/\//i.test(block.url)) {
      violations.push({ code: 'unsafe_source_url', message: 'Source URLs must be HTTPS.', blockIndex: index });
    }
  }
  const hasTable = document.blocks.some((block) => block.type === 'table');
  if (options.requireSourceForTables && hasTable && sourceBlocks.length === 0) {
    violations.push({ code: 'missing_source', message: 'A data table must be accompanied by a source block.' });
  }
  return { ok: violations.length === 0, violations };
}

export const REAL_WORLD_PROVIDER_CATALOG: Array<{ id: RealWorldProviderId; label: string; homepage: string; needsKey: false }> = [
  { id: 'world_bank', label: 'World Bank Open Data', homepage: 'https://data.worldbank.org/', needsKey: false },
  { id: 'open_meteo', label: 'Open-Meteo Historical Weather', homepage: 'https://open-meteo.com/', needsKey: false },
  { id: 'usgs', label: 'USGS Earthquake Hazards', homepage: 'https://earthquake.usgs.gov/', needsKey: false },
  { id: 'nasa_power', label: 'NASA POWER', homepage: 'https://power.larc.nasa.gov/', needsKey: false },
];

const PROVIDERS = new Set<RealWorldProviderId>(['world_bank', 'open_meteo', 'usgs', 'nasa_power']);

function optionalNumber(value: unknown, min: number, max: number): number | undefined {
  const parsed = Number(value);
  if (value == null || value === '' || !Number.isFinite(parsed)) return undefined;
  return clamp(parsed, min, max);
}

function optionalString(value: unknown, max: number): string | undefined {
  const text = String(value ?? '').trim();
  return text ? text.slice(0, max) : undefined;
}

/** Validates free-form route input before it reaches a fixed official URL. */
export function parseRealWorldQuery(
  raw: Record<string, unknown>,
): { ok: true; query: RealWorldQuery } | { ok: false; error: string } {
  const provider = String(raw.provider ?? '').trim() as RealWorldProviderId;
  if (!PROVIDERS.has(provider)) {
    return { ok: false, error: `Unsupported provider. Use one of: ${[...PROVIDERS].join(', ')}.` };
  }
  return {
    ok: true,
    query: {
      provider,
      country: optionalString(raw.country, 3)?.toUpperCase(),
      indicator: optionalString(raw.indicator, 60),
      latitude: optionalNumber(raw.latitude, -90, 90),
      longitude: optionalNumber(raw.longitude, -180, 180),
      startDate: optionalString(raw.startDate, 10),
      endDate: optionalString(raw.endDate, 10),
      minMagnitude: optionalNumber(raw.minMagnitude, -1, 10),
      limit: optionalNumber(raw.limit, 1, 500),
      parameters: optionalString(raw.parameters, 60),
    },
  };
}
