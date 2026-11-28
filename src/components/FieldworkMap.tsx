import React, { useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
} from '@vis.gl/react-google-maps';
import { ExternalLink, MapPin, Search, Sparkles } from 'lucide-react';
import { MapsGroundingPlace, searchMapsGrounding } from '../lib/geminiClient';
import { messageOf } from '../lib/storageUtils';
import { Button, Notice } from './UI';

interface CaseStudySite {
  id: string;
  name: string;
  region: string;
  theme: string;
  lat: number;
  lng: number;
  summary: string;
  promptIdea: string;
}

const PRESET_SITES: CaseStudySite[] = [
  {
    id: 'aral-sea',
    name: 'Aral Sea Basin (Moynaq)',
    region: 'Uzbekistan / Kazakhstan',
    theme: 'Freshwater depletion & irrigation',
    lat: 43.768,
    lng: 59.021,
    summary: 'Historic endorheic basin illustrating upstream river diversion, salinization, and local livelihood adaptation.',
    promptIdea: 'Evaluate two consequences of large-scale cotton irrigation on communities around the Aral Sea.',
  },
  {
    id: 'singapore-marina',
    name: 'Marina Barrage & NEWater',
    region: 'Singapore',
    theme: 'Urban water security',
    lat: 1.2805,
    lng: 103.8711,
    summary: 'Closed-loop urban catchment reservoir, desalination, and reclaimed water model for coastal resilience.',
    promptIdea: 'Explain how closed-loop catchment design reduces vulnerability to seasonal rainfall deficits.',
  },
  {
    id: 'cape-town',
    name: 'Theewaterskloof Dam',
    region: 'Western Cape, South Africa',
    theme: 'Climate variability & Day Zero policy',
    lat: -34.035,
    lng: 19.208,
    summary: 'Major municipal supply reservoir studied for demand-side conservation tariffs and equitable water governance.',
    promptIdea: 'Compare demand-management policies versus supply expansion during multi-year drought.',
  },
  {
    id: 'mekong-delta',
    name: 'Mekong River Delta (Can Tho)',
    region: 'Vietnam',
    theme: 'Transboundary rivers & agriculture',
    lat: 10.0452,
    lng: 105.7469,
    summary: 'Low-lying alluvial delta facing sediment trapping, salinity intrusion, and transboundary dam coordination.',
    promptIdea: 'Analyse why international river basin agreements matter for food security in the Mekong Delta.',
  },
];

export function FieldworkMap({ onQuotaExceeded }: { onQuotaExceeded?: () => void } = {}) {
  const apiKey = ((import.meta as any).env?.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  const [selectedSite, setSelectedSite] = useState<CaseStudySite>(PRESET_SITES[1]);
  const [infoOpen, setInfoOpen] = useState(true);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [groundingText, setGroundingText] = useState('');
  const [places, setPlaces] = useState<MapsGroundingPlace[]>([]);

  const runSearch = async (event: React.FormEvent) => {
    event.preventDefault();
    const clean = query.trim();
    if (clean.length < 2) {
      setNotice('Enter a city, river basin, or environmental fieldwork topic.');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      const res = await searchMapsGrounding({
        query: clean,
        lat: selectedSite.lat,
        lng: selectedSite.lng,
      });
      setGroundingText(res.text || '');
      setPlaces(res.places || []);
      if (!res.text && !(res.places || []).length) {
        setNotice('No grounded places were returned for that query. Try a broader location.');
      }
    } catch (err) {
      setNotice(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fieldwork-workspace">
      <section className="section-card fieldwork-card">
        <div className="resource-search-intro">
          <div className="paper-mark">
            <MapPin size={18} />
          </div>
          <div>
            <h2>Geography &amp; I&amp;S fieldwork explorer</h2>
            <p>
              Explore TEA case-study sites on an interactive Google Map and discover real fieldwork locations with Gemini
              Maps grounding.
            </p>
          </div>
        </div>

        <div className="fieldwork-site-chips" role="group" aria-label="Preset case study locations">
          {PRESET_SITES.map((site) => (
            <button
              key={site.id}
              type="button"
              className={`fieldwork-site-btn ${selectedSite.id === site.id ? 'selected' : ''}`}
              onClick={() => {
                setSelectedSite(site);
                setInfoOpen(true);
              }}
            >
              <strong>{site.name}</strong>
              <span>{site.theme}</span>
            </button>
          ))}
        </div>

        <div className="fieldwork-map-wrap">
          {apiKey ? (
            <APIProvider
              apiKey={apiKey}
              libraries={['marker']}
              language="en"
              region="US"
              onError={() => onQuotaExceeded?.()}
            >
              <GoogleMap
                mapId="DEMO_MAP_ID"
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                defaultCenter={{ lat: selectedSite.lat, lng: selectedSite.lng }}
                center={{ lat: selectedSite.lat, lng: selectedSite.lng }}
                defaultZoom={6}
                zoom={6}
                gestureHandling="greedy"
                style={{ width: '100%', height: '380px', borderRadius: '10px' }}
              >
                {PRESET_SITES.map((site) => (
                  <AdvancedMarker
                    key={site.id}
                    position={{ lat: site.lat, lng: site.lng }}
                    title={site.name}
                    onClick={() => {
                      setSelectedSite(site);
                      setInfoOpen(true);
                    }}
                  >
                    <Pin />
                  </AdvancedMarker>
                ))}
                {infoOpen && (
                  <InfoWindow
                    position={{ lat: selectedSite.lat, lng: selectedSite.lng }}
                    onCloseClick={() => setInfoOpen(false)}
                  >
                    <div className="map-infowindow">
                      <strong>{selectedSite.name}</strong>
                      <div>{selectedSite.region}</div>
                      <p>{selectedSite.summary}</p>
                    </div>
                  </InfoWindow>
                )}
              </GoogleMap>
            </APIProvider>
          ) : (
            <div className="fieldwork-map-fallback">
              <MapPin size={24} />
              <strong>Google Maps preview waiting for runtime key</strong>
              <p>
                Case-study coordinates ({selectedSite.name}: {selectedSite.lat.toFixed(3)}, {selectedSite.lng.toFixed(3)})
                and Gemini Maps grounding search remain ready below.
              </p>
            </div>
          )}
        </div>

        <div className="fieldwork-case-brief">
          <div className="eyebrow">ACTIVE CASE STUDY · {selectedSite.region.toUpperCase()}</div>
          <h3>{selectedSite.name}</h3>
          <p>{selectedSite.summary}</p>
          <small>TEA practice prompt: {selectedSite.promptIdea}</small>
        </div>
      </section>

      <section className="section-card fieldwork-grounding-card">
        <div className="section-heading">
          <div>
            <div className="eyebrow">GEMINI + GOOGLE MAPS GROUNDING</div>
            <h2>Find real-world fieldwork places</h2>
            <p>Search near the selected site or anywhere globally to gather verified Google Maps place links.</p>
          </div>
        </div>
        <form className="resource-search-form" onSubmit={runSearch}>
          <label className="sr-only" htmlFor="fieldwork-query">
            Fieldwork location query
          </label>
          <input
            id="fieldwork-query"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`e.g. water treatment & urban wetlands near ${selectedSite.region}`}
          />
          <Button type="submit" disabled={busy || query.trim().length < 2}>
            <Sparkles size={15} />
            {busy ? 'Grounding…' : 'Explore places'}
          </Button>
        </form>

        {notice && <Notice onClose={() => setNotice('')}>{notice}</Notice>}

        {groundingText && (
          <div className="fieldwork-grounding-summary">
            <p>{groundingText}</p>
          </div>
        )}

        {places.length > 0 && (
          <div className="fieldwork-places-list">
            {places.map((place, index) => (
              <article className="fieldwork-place-item" key={place.placeId || index}>
                <div>
                  <strong>{place.title}</strong>
                  {place.snippets?.length > 0 && <p>{place.snippets[0]}</p>}
                </div>
                {place.uri && (
                  <a href={place.uri} target="_blank" rel="noreferrer">
                    <ExternalLink size={14} /> Open in Google Maps
                  </a>
                )}
              </article>
            ))}
          </div>
        )}

        <p className="resource-note">
          Powered by Google Maps Platform and Gemini Maps Grounding. See{' '}
          <a
            href="https://developers.google.com/maps?utm_campaign=gmp_mcp_codeassist_v1_aistudio"
            target="_blank"
            rel="noreferrer"
          >
            Google Maps Platform documentation
          </a>
          .
        </p>
      </section>
    </div>
  );
}
