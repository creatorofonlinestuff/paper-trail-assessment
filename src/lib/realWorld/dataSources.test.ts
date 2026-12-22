import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REAL_WORLD_PROVIDER_CATALOG,
  RealWorldDataError,
  createMemoryDatasetCache,
  datasetCacheKey,
  datasetCitationBadge,
  datasetToStimulusBlocks,
  fetchRealWorldDataset,
  parseNasaPower,
  parseOpenMeteo,
  parseRealWorldQuery,
  parseUsgs,
  parseWorldBank,
  validateDatasetCitations,
  type AdapterContext,
  type RealWorldDataset,
  type RealWorldQuery,
} from './dataSources';
import { normalizeStimulusDocument } from '../stimuli/stimulusDocument';

const NOW = Date.UTC(2026, 11, 22, 9, 0, 0);

function context(fetchImpl: typeof fetch, timeoutMs = 1_000): AdapterContext {
  return { fetchImpl, now: () => NOW, timeoutMs };
}

const json = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });

const worldBankPayload = [
  { page: 1 },
  [
    { date: '2024', value: 8_100_000_000, indicator: { value: 'Population, total' }, country: { value: 'World' } },
    { date: '2023', value: 8_000_000_000, indicator: { value: 'Population, total' }, country: { value: 'World' } },
    { date: '2022', value: null, indicator: { value: 'Population, total' }, country: { value: 'World' } },
  ],
];

test('the World Bank adapter builds an official URL and keeps real rows', () => {
  const query: RealWorldQuery = { provider: 'world_bank', country: 'WLD', indicator: 'SP.POP.TOTL', limit: 5 };
  const dataset = parseWorldBank(worldBankPayload, query, context(fetch));
  assert.equal(dataset.live, true);
  assert.equal(dataset.verified, true);
  assert.equal(dataset.sourceName, 'World Bank Open Data');
  assert.match(dataset.sourceUrl, /data\.worldbank\.org\/indicator\/SP\.POP\.TOTL\?locations=WLD/);
  assert.deepEqual(dataset.rows, [
    ['2024', '8100000000'],
    ['2023', '8000000000'],
  ]);
  assert.match(dataset.citation, /retrieved 2026-12-22/);
});

test('the Open-Meteo adapter maps daily climate arrays and pads missing values', () => {
  const dataset = parseOpenMeteo(
    {
      daily: {
        time: ['2026-12-20', '2026-12-21'],
        temperature_2m_max: [12.4, null],
        temperature_2m_min: [3.1, 2.8],
        precipitation_sum: [0, 4.2],
      },
    },
    { provider: 'open_meteo', latitude: 51.5, longitude: -0.12 },
    context(fetch),
  );
  assert.equal(dataset.columns.length, 4);
  assert.deepEqual(dataset.rows[0], ['2026-12-20', '12.4', '3.1', '0']);
  assert.deepEqual(dataset.rows[1], ['2026-12-21', '—', '2.8', '4.2']);
  assert.equal(dataset.sourceName, 'Open-Meteo Historical Weather');
});

test('the USGS adapter maps GeoJSON features', () => {
  const dataset = parseUsgs(
    {
      features: [
        {
          properties: { mag: 5.2, place: '10 km N of Example', time: Date.UTC(2026, 11, 20) },
          geometry: { coordinates: [12.3, 45.6, 10] },
        },
      ],
    },
    { provider: 'usgs', minMagnitude: 4 },
    context(fetch),
  );
  assert.equal(dataset.rows.length, 1);
  assert.equal(dataset.rows[0][1], '5.2');
  assert.equal(dataset.rows[0][2], '10 km N of Example');
  assert.equal(dataset.sourceName, 'USGS Earthquake Hazards Program');
});

test('the NASA POWER adapter pivots parameter maps into rows', () => {
  const dataset = parseNasaPower(
    {
      properties: {
        parameter: {
          T2M: { '20261220': 18.2, '20261221': 19.1 },
          PRECTOTCORR: { '20261220': 0, '20261221': 2.4 },
        },
      },
    },
    { provider: 'nasa_power', latitude: 28.6, longitude: 77.2 },
    context(fetch),
  );
  assert.deepEqual(dataset.columns, ['Date', 'T2M', 'PRECTOTCORR']);
  assert.deepEqual(dataset.rows[1], ['20261221', '19.1', '2.4']);
  assert.equal(dataset.sourceName, 'NASA POWER');
});

test('a successful fetch is cached and not repeated', async () => {
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return json(worldBankPayload);
  }) as unknown as typeof fetch;
  const cache = createMemoryDatasetCache(() => NOW);
  const query: RealWorldQuery = { provider: 'world_bank', country: 'WLD', indicator: 'SP.POP.TOTL' };
  const first = await fetchRealWorldDataset(query, { context: context(fetchImpl), cache });
  const second = await fetchRealWorldDataset(query, { context: context(fetchImpl), cache });
  assert.equal(calls, 1);
  assert.deepEqual(second, first);
});

test('an upstream failure is retryable and never becomes fake live data', async () => {
  const fetchImpl = (async () => json({ error: 'rate limited' }, 429)) as unknown as typeof fetch;
  await assert.rejects(
    () => fetchRealWorldDataset({ provider: 'world_bank' }, { context: context(fetchImpl) }),
    (error: unknown) => error instanceof RealWorldDataError && error.retryable && error.status === 429,
  );
});

test('a curated offline snapshot is clearly labelled when supplied', async () => {
  const fetchImpl = (async () => json({ error: 'down' }, 503)) as unknown as typeof fetch;
  const query: RealWorldQuery = { provider: 'world_bank', country: 'WLD', indicator: 'SP.POP.TOTL' };
  const curated: RealWorldDataset = {
    id: 'curated-1',
    provider: 'world_bank',
    title: 'Population, total · World',
    description: 'Pinned snapshot',
    sourceName: 'World Bank Open Data',
    sourceUrl: 'https://data.worldbank.org/indicator/SP.POP.TOTL',
    retrievedAt: '2026-01-01T00:00:00.000Z',
    live: true,
    verified: true,
    columns: ['Year', 'Value'],
    rows: [['2023', '8000000000']],
    citation: 'World Bank Open Data · pinned',
  };
  const dataset = await fetchRealWorldDataset(query, {
    context: context(fetchImpl),
    curated: { [datasetCacheKey(query)]: curated },
  });
  assert.equal(dataset.live, false);
  assert.equal(dataset.verified, false);
  assert.match(dataset.citation, /CURATED OFFLINE SNAPSHOT \(not live\)/);
  assert.match(String(dataset.notes), /Reconnect and retry/);
});

test('malformed JSON and timeouts surface as honest errors', async () => {
  const badJson = (async () => new Response('not json', { status: 200 })) as unknown as typeof fetch;
  await assert.rejects(() => fetchRealWorldDataset({ provider: 'usgs' }, { context: context(badJson) }));

  const hanging = ((_url: string, init: RequestInit) =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      });
    })) as unknown as typeof fetch;
  await assert.rejects(
    () => fetchRealWorldDataset({ provider: 'usgs' }, { context: context(hanging, 5) }),
    /timed out/,
  );
});

test('datasets compile into stimulus table + source blocks with retrieval metadata', () => {
  const dataset = parseWorldBank(worldBankPayload, { provider: 'world_bank', country: 'WLD', indicator: 'SP.POP.TOTL' }, context(fetch));
  const blocks = datasetToStimulusBlocks(dataset);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].type, 'table');
  assert.equal(blocks[1].type, 'source');
  if (blocks[1].type === 'source') {
    assert.equal(blocks[1].live, true);
    assert.equal(blocks[1].retrievedAt, dataset.retrievedAt);
    assert.equal(blocks[1].url, dataset.sourceUrl);
  }
});

test('citation validation blocks unverifiable sources and fake live claims', () => {
  const dataset = parseWorldBank(worldBankPayload, { provider: 'world_bank', country: 'WLD', indicator: 'SP.POP.TOTL' }, context(fetch));
  const good = normalizeStimulusDocument({
    title: 'Real data',
    blocks: [
      { type: 'table', columns: ['Year', 'Value'], rows: [['2024', '1']] },
      { type: 'source', citation: dataset.citation, url: dataset.sourceUrl, retrievedAt: dataset.retrievedAt, live: true },
    ],
  }).document;
  assert.deepEqual(validateDatasetCitations(good, [dataset], { requireSourceForTables: true }).violations, []);

  const unknown = normalizeStimulusDocument({
    title: 'Fake data',
    blocks: [
      { type: 'table', columns: ['x'], rows: [['1']] },
      { type: 'source', citation: 'Some invented source', live: true },
    ],
  }).document;
  const report = validateDatasetCitations(unknown, [dataset], { requireSourceForTables: true });
  assert.equal(report.ok, false);
  assert.ok(report.violations.some((violation) => violation.code === 'unverified_source'));
  assert.ok(report.violations.some((violation) => violation.code === 'fake_live_claim'));

  const missingSource = normalizeStimulusDocument({
    title: 'No source',
    blocks: [{ type: 'table', columns: ['x'], rows: [['1']] }],
  }).document;
  assert.ok(validateDatasetCitations(missingSource, [dataset], { requireSourceForTables: true }).violations.some((v) => v.code === 'missing_source'));
});

test('the citation badge distinguishes live from curated data', () => {
  const dataset = parseOpenMeteo(
    { daily: { time: ['2026-12-20'], temperature_2m_max: [1], temperature_2m_min: [0], precipitation_sum: [0] } },
    { provider: 'open_meteo' },
    context(fetch),
  );
  assert.match(datasetCitationBadge(dataset).label, /Verified 2026/);
  assert.equal(datasetCitationBadge({ ...dataset, live: false }).tone, 'curated');
  assert.match(datasetCitationBadge({ ...dataset, live: false }).label, /Curated offline/);
});

test('every catalogued provider is keyless', () => {
  assert.ok(REAL_WORLD_PROVIDER_CATALOG.length >= 4);
  assert.ok(REAL_WORLD_PROVIDER_CATALOG.every((provider) => provider.needsKey === false));
});

test('route query parsing rejects unknown providers and clamps coordinates', () => {
  assert.equal(parseRealWorldQuery({ provider: 'evil' }).ok, false);
  const parsed = parseRealWorldQuery({
    provider: 'open_meteo',
    latitude: '999',
    longitude: '-999',
    limit: '9999',
    country: 'gbr',
    indicator: 'x'.repeat(100),
  });
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.query.latitude, 90);
    assert.equal(parsed.query.longitude, -180);
    assert.equal(parsed.query.limit, 500);
    assert.equal(parsed.query.country, 'GBR');
    assert.equal(parsed.query.indicator?.length, 60);
  }
});
