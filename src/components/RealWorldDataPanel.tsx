import { useState } from 'react';
import {
  REAL_WORLD_PROVIDER_CATALOG,
  datasetCitationBadge,
  datasetToStimulusBlocks,
  type RealWorldDataset,
} from '../lib/realWorld/dataSources';
import { normalizeStimulusDocument } from '../lib/stimuli/stimulusDocument';
import { StimulusDocumentView } from './StimulusDocumentView';

export function RealWorldDataPanel() {
  const [provider, setProvider] = useState('world_bank');
  const [country, setCountry] = useState('IND');
  const [indicator, setIndicator] = useState('SP.POP.TOTL');
  const [latitude, setLatitude] = useState('28.61');
  const [longitude, setLongitude] = useState('77.21');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dataset, setDataset] = useState<RealWorldDataset | null>(null);

  const load = async () => {
    setBusy(true);
    setError('');
    try {
      const params = new URLSearchParams({ provider });
      if (provider === 'world_bank') {
        params.set('country', country);
        params.set('indicator', indicator);
      } else {
        params.set('latitude', latitude);
        params.set('longitude', longitude);
      }
      const response = await fetch(`/api/real-world/data?${params.toString()}`);
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.dataset) {
        setDataset(null);
        setError(String(payload?.error || 'Live data is unavailable right now. Retry or use a curated offline dataset.'));
        return;
      }
      setDataset(payload.dataset as RealWorldDataset);
    } catch {
      setDataset(null);
      setError('Could not reach the data service. Check your connection and retry.');
    } finally {
      setBusy(false);
    }
  };

  const badge = dataset ? datasetCitationBadge(dataset) : null;
  const document = dataset
    ? normalizeStimulusDocument({
        title: dataset.title,
        subject: 'Real-world data',
        kind: 'data_table',
        blocks: datasetToStimulusBlocks(dataset),
      }).document
    : null;

  return (
    <section className="section-card" aria-label="Real-world data grounding">
      <div className="section-heading">
        <div>
          <div className="eyebrow">REAL-WORLD DATA · VERIFIED SOURCES</div>
          <h2>Ground MYP Criterion C &amp; D in real public data</h2>
          <p>
            World Bank, Open-Meteo, USGS and NASA POWER are fetched from their official keyless
            endpoints. Every dataset keeps its source URL and retrieval date; a failure is shown as a
            failure, never as invented statistics.
          </p>
        </div>
      </div>

      <div className="real-world-controls">
        <label>
          <span>Provider</span>
          <select value={provider} onChange={(event) => setProvider(event.target.value)}>
            {REAL_WORLD_PROVIDER_CATALOG.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </select>
        </label>
        {provider === 'world_bank' ? (
          <>
            <label>
              <span>Country</span>
              <input value={country} onChange={(event) => setCountry(event.target.value.toUpperCase().slice(0, 3))} />
            </label>
            <label>
              <span>Indicator</span>
              <input value={indicator} onChange={(event) => setIndicator(event.target.value.slice(0, 60))} />
            </label>
          </>
        ) : (
          <>
            <label>
              <span>Latitude</span>
              <input value={latitude} onChange={(event) => setLatitude(event.target.value)} inputMode="decimal" />
            </label>
            <label>
              <span>Longitude</span>
              <input value={longitude} onChange={(event) => setLongitude(event.target.value)} inputMode="decimal" />
            </label>
          </>
        )}
        <button type="button" className="button" onClick={() => void load()} disabled={busy}>
          {busy ? 'Fetching verified data…' : 'Fetch verified data'}
        </button>
      </div>

      {busy ? (
        <div className="real-world-progress" role="status">
          <span className="pt-skeleton" style={{ height: 12, width: '55%' }} />
          <span className="pt-skeleton" style={{ height: 12, width: '35%' }} />
          <small>Fetching real-world data → validating shape → attaching source and retrieval date</small>
        </div>
      ) : null}

      {error ? (
        <div className="real-world-error" role="alert">
          <strong>No data was fabricated.</strong> {error}
          <button type="button" className="text-button" onClick={() => void load()}>
            Retry
          </button>
        </div>
      ) : null}

      {dataset && badge && document ? (
        <div className="page-stack">
          <div className={`real-world-badge tone-${badge.tone}`}>
            <span>{badge.label}</span>
            <a href={badge.url} target="_blank" rel="noreferrer">
              Open source ↗
            </a>
            {dataset.notes ? <small>{dataset.notes}</small> : null}
          </div>
          <StimulusDocumentView document={document} />
        </div>
      ) : null}
    </section>
  );
}
