import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Award,
  BookMarked,
  Bot,
  Brain,
  CheckCircle2,
  Download,
  ExternalLink,
  Gamepad2,
  Globe,
  GraduationCap,
  Headphones,
  Image,
  Languages,
  MapPin,
  MessageCircle,
  Mic,
  PlayCircle,
  Plus,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { WorkspaceClient } from '../lib/cloudClient';
import { generateStudyDiagram, invokeLearningAI, searchStatsAndArguments, WebSourceLink } from '../lib/geminiClient';
import { cleanSearchSnippet, computeAdaptiveDebateState } from '../lib/paperUtils';
import { extractStudyFileText, localCardsKey, messageOf, readLocalJson, writeLocalJson } from '../lib/storageUtils';
import { FieldworkMap } from './FieldworkMap';
import { LiveTranslatorWidget } from './LiveTranslatorWidget';
import { LiveVoiceCoach } from './LiveVoiceCoach';
import { MathText } from './MathText';
import { Button, Empty, Field, Notice, SpeechButton } from './UI';
import { TeachTheAiLab } from './TeachTheAiLab';
import { AdaptiveIntelligenceHub } from './AdaptiveIntelligenceHub';

export function StudyLibrary({
  profile,
  workspace,
  onQuotaExceeded,
  presetResourceIds = [],
}: {
  profile: { id: string };
  workspace: WorkspaceClient;
  onQuotaExceeded?: () => void;
  presetResourceIds?: string[];
}) {
  const [section, setSection] = useState<
    'sources' | 'cards' | 'debate' | 'teach' | 'studio' | 'diagrams' | 'map' | 'voice' | 'translator' | 'arena'
  >('sources');
  const sections: Array<
    [
      'sources' | 'cards' | 'debate' | 'teach' | 'studio' | 'diagrams' | 'map' | 'voice' | 'translator' | 'arena',
      string,
      React.ComponentType<{ size?: number }>,
    ]
  > = [
    ['sources', 'Find evidence', Search],
    ['cards', 'Flashcards', BookMarked],
    ['debate', 'Debate lab', MessageCircle],
    ['teach', 'Teach the AI', GraduationCap],
    ['studio', 'YouTube & Adaptive', PlayCircle],
    ['diagrams', 'Concept visuals', Image],
    ['map', 'Fieldwork map', MapPin],
    ['voice', 'Voice coach', Mic],
    ['translator', 'Live Translator', Languages],
    ['arena', 'Concept Arena', Gamepad2],
  ];

  return (
    <div className="page-stack study-lab-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">YOUR OWN STUDY DESK</div>
          <h1>Study lab</h1>
          <p>
            Find sources, practise flashcards, spar with an adaptive debater, translate live speech, or play the Concept
            Challenge Arena.
          </p>
        </div>
        <div className="study-lab-mark">
          <Brain size={22} />
          <span>Built around your material</span>
        </div>
      </div>
      <div className="study-lab-tabs" role="tablist" aria-label="Study lab tools">
        {sections.map(([key, label, Icon]) => (
          <button
            type="button"
            role="tab"
            aria-selected={section === key}
            className={section === key ? 'selected' : ''}
            key={key}
            onClick={() => setSection(key)}
          >
            <Icon size={16} />
            {label}
          </button>
        ))}
      </div>
      <div hidden={section !== 'sources'}>
        <AcademicSources workspace={workspace} />
      </div>
      <div hidden={section !== 'cards'}>
        <FlashcardLab profile={profile} workspace={workspace} />
      </div>
      <div hidden={section !== 'debate'}>
        <DebateLab workspace={workspace} />
      </div>
      <div hidden={section !== 'teach'}>
        <TeachTheAiLab />
      </div>
      <div hidden={section !== 'studio'}>
        <AdaptiveIntelligenceHub userId={profile.id} role="student" />
      </div>
      <div hidden={section !== 'diagrams'}>
        <DiagramStudio />
      </div>
      <div hidden={section !== 'map'}>
        <FieldworkMap onQuotaExceeded={onQuotaExceeded} />
      </div>
      <div hidden={section !== 'voice'}>
        <LiveVoiceCoach />
      </div>
      <div hidden={section !== 'translator'}>
        <LiveTranslatorWidget />
      </div>
      <div hidden={section !== 'arena'}>
        <ConceptChallengeArena profile={profile} workspace={workspace} />
      </div>
    </div>
  );
}

function AcademicSources({ workspace }: { workspace: WorkspaceClient }) {
  const [query, setQuery] = useState('');
  const [articles, setArticles] = useState<any[]>([]);
  const [papers, setPapers] = useState<any[]>([]);
  const [synthesis, setSynthesis] = useState<any>(null);
  const [liveStats, setLiveStats] = useState<{ text: string; sources: WebSourceLink[] } | null>(null);
  const [statsBusy, setStatsBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const search = async (event: React.FormEvent) => {
    event.preventDefault();
    const term = query.trim();
    if (term.length < 2) {
      setNotice('Enter at least two characters to search.');
      return;
    }
    setBusy(true);
    setNotice('');
    setArticles([]);
    setPapers([]);
    setSynthesis(null);
    try {
      const wikiParams = new URLSearchParams({
        action: 'query',
        list: 'search',
        srsearch: term,
        srnamespace: '0',
        srlimit: '4',
        format: 'json',
        origin: '*',
      });
      const [wikiResponse, researchResponse] = await Promise.all([
        fetch('https://en.wikipedia.org/w/api.php?' + wikiParams.toString(), {
          headers: { Accept: 'application/json' },
        }),
        fetch(
          'https://api.openalex.org/works?search=' +
            encodeURIComponent(term) +
            '&per-page=5&select=id,display_name,publication_year,authorships,doi,primary_location,type',
          { headers: { Accept: 'application/json' } },
        ),
      ]);
      if (!wikiResponse.ok && !researchResponse.ok) {
        throw new Error('Both source services are unavailable right now. Try again shortly.');
      }
      let foundArticles: any[] = [];
      let foundPapers: any[] = [];
      if (wikiResponse.ok) {
        const data = await wikiResponse.json();
        foundArticles = (data?.query?.search || []).map((page: any) => ({
          title: page.title,
          snippet: cleanSearchSnippet(page.snippet),
          url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(page.title.replace(/ /g, '_')),
        }));
      }
      if (researchResponse.ok) {
        const data = await researchResponse.json();
        foundPapers = data?.results || [];
      }
      setArticles(foundArticles);
      setPapers(foundPapers);
      if (!wikiResponse.ok || !researchResponse.ok) {
        setNotice('One source service did not respond. Results from the other one are still available.');
      } else if (!foundArticles.length && !foundPapers.length) {
        setNotice('No matches yet. Try a shorter topic or a different phrase.');
      }
    } catch (error) {
      setNotice(messageOf(error) || 'The source search is unavailable right now.');
    } finally {
      setBusy(false);
    }
  };

  const fetchLiveStats = async () => {
    const term = query.trim();
    if (term.length < 2) {
      setNotice('Enter a topic first to search live statistics.');
      return;
    }
    setStatsBusy(true);
    setNotice('');
    try {
      const data = await searchStatsAndArguments({ topic: term, mode: 'real_stats' });
      setLiveStats({ text: data.text, sources: data.sources || [] });
    } catch (error) {
      setNotice(messageOf(error) || 'Could not retrieve live statistics right now.');
    } finally {
      setStatsBusy(false);
    }
  };

  const synthesize = async () => {
    setAiBusy(true);
    setNotice('');
    setSynthesis(null);
    try {
      const data = await invokeLearningAI(workspace.rawSb, {
        task: 'source_synthesis',
        query: query.trim(),
        papers: papers.map((paper) => ({
          title: paper.display_name,
          year: paper.publication_year,
          type: paper.type,
        })),
        articles: articles.map((article) => ({ title: article.title, snippet: article.snippet })),
      });
      setSynthesis(data.synthesis || data);
    } catch (error) {
      setNotice(messageOf(error) || 'Gemini synthesis is unavailable right now.');
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <div className="source-workspace">
      <section className="section-card source-search-card">
        <div className="resource-search-intro">
          <div className="paper-mark">
            <Search size={18} />
          </div>
          <div>
            <h2>Start with a question</h2>
            <p>Search open research metadata, encyclopedia overviews, and live Google Search statistics.</p>
          </div>
        </div>
        <form className="resource-search-form" onSubmit={search}>
          <label className="sr-only" htmlFor="resource-search">
            Topic or concept
          </label>
          <input
            id="resource-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="For example, freshwater scarcity"
            maxLength={120}
          />
          <Button type="submit" disabled={busy || query.trim().length < 2}>
            <Search size={15} />
            {busy ? 'Finding sources…' : 'Find sources'}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={statsBusy || query.trim().length < 2}
            onClick={fetchLiveStats}
          >
            <Globe size={15} />
            {statsBusy ? 'Searching web…' : 'Live stats (Google Search)'}
          </Button>
        </form>
        {notice && <Notice tone={notice.startsWith('No matches') ? 'info' : 'error'}>{notice}</Notice>}
        {liveStats && (
          <div className="standout-card">
            <div className="eyebrow">GOOGLE SEARCH LIVE STATISTICS &amp; EVIDENCE</div>
            <div className="standout-body">{liveStats.text}</div>
            {liveStats.sources.length > 0 && (
              <div className="web-sources-list">
                <small>Verified Sources</small>
                {liveStats.sources.map((src, idx) => (
                  <a key={idx} href={src.uri} target="_blank" rel="noreferrer">
                    <ExternalLink size={12} />
                    <span>{src.title}</span>
                  </a>
                ))}
              </div>
            )}
          </div>
        )}
        {(papers.length > 0 || articles.length > 0) && (
          <div className="ai-key-actions" style={{ marginTop: 14 }}>
            <Button type="button" variant="secondary" disabled={aiBusy} onClick={synthesize}>
              <Sparkles size={15} />
              {aiBusy ? 'Synthesizing with Gemini…' : 'Synthesize research angles with Gemini'}
            </Button>
          </div>
        )}
        {synthesis && (
          <div className="source-synthesis-box">
            <div className="eyebrow">GEMINI RESEARCH GUIDE (CER + SIFT)</div>
            <h3>{synthesis.research_question}</h3>
            <p>{synthesis.cer_starter}</p>
            <div className="source-synthesis-angles">
              {(synthesis.angles || []).map((item: any, idx: number) => (
                <article key={idx}>
                  <strong>{item.angle}</strong>
                  <p>{item.how_to_use}</p>
                  <small>Verify: {item.verification_check}</small>
                </article>
              ))}
            </div>
          </div>
        )}
        {papers.length > 0 && (
          <div className="research-result-grid">
            <div className="research-results-heading">
              <span>OPEN RESEARCH</span>
              <small>OpenAlex</small>
            </div>
            {papers.map((paper) => {
              const authors = (paper.authorships || [])
                .slice(0, 2)
                .map((item: any) => item.author?.display_name)
                .filter(Boolean)
                .join(', ');
              const url = paper.doi || paper.id;
              return (
                <article className="research-result" key={paper.id}>
                  <div>
                    <h3>{paper.display_name || 'Untitled research'}</h3>
                    <p>
                      {authors || 'Author information unavailable'}
                      {paper.publication_year ? ' · ' + paper.publication_year : ''}
                      {paper.type ? ' · ' + paper.type : ''}
                    </p>
                  </div>
                  <a
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={'Open source: ' + (paper.display_name || 'research paper')}
                  >
                    <ArrowUpRight size={15} />
                  </a>
                </article>
              );
            })}
          </div>
        )}
        {articles.length > 0 && (
          <div className="resource-results">
            <div className="research-results-heading">
              <span>QUICK OVERVIEWS</span>
              <small>Wikipedia</small>
            </div>
            {articles.map((result) => (
              <article className="resource-result" key={result.title}>
                <div>
                  <h3>{result.title}</h3>
                  <p>{result.snippet || 'Open the article for an overview and reference list.'}</p>
                </div>
                <a
                  href={result.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={'Open ' + result.title + ' on Wikipedia'}
                >
                  <ExternalLink size={15} />
                  <span>Open</span>
                </a>
              </article>
            ))}
          </div>
        )}
        <p className="resource-note">
          Your search phrase is sent to OpenAlex and Wikimedia. OpenAlex returns research records, not a quality rating;
          check abstracts and full text through your school library.
        </p>
      </section>
      <section className="study-method-card">
        <div>
          <div className="eyebrow">MAKE SOURCES USEFUL</div>
          <h2>Try the “claim → evidence → why it matters” loop</h2>
          <p>
            Write one claim, attach a source that supports it, then explain the link in your own words. A source title
            alone is not evidence.
          </p>
        </div>
        <div className="method-steps">
          <span>CLAIM</span>
          <ArrowRight size={14} />
          <span>EVIDENCE</span>
          <ArrowRight size={14} />
          <span>REASONING</span>
        </div>
      </section>
    </div>
  );
}

function FlashcardLab({ profile, workspace }: { profile: { id: string }; workspace: WorkspaceClient }) {
  const [cards, setCards] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [localFallback, setLocalFallback] = useState(false);
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [subject, setSubject] = useState('');
  const [sourceText, setSourceText] = useState('');
  const [fileName, setFileName] = useState('');
  const [queue, setQueue] = useState<string[]>([]);
  const [revealed, setRevealed] = useState(false);

  const loadCards = useCallback(async () => {
    setLoading(true);
    try {
      const data = await workspace.listStudyCards();
      setLocalFallback(false);
      setCards(data || []);
    } catch (error) {
      setLocalFallback(true);
      setCards(readLocalJson(localCardsKey(profile.id)) || []);
      setNotice(messageOf(error));
    } finally {
      setLoading(false);
    }
  }, [workspace, profile.id]);

  useEffect(() => {
    loadCards();
  }, [loadCards]);

  const dueCards = cards.filter((card) => new Date(card.next_review_at || 0).getTime() <= Date.now());

  useEffect(() => {
    const dueIds = dueCards.map((card) => card.id);
    const dueSet = new Set(dueIds);
    setQueue((current) => {
      const kept = current.filter((id) => dueSet.has(id));
      const keptSet = new Set(kept);
      const added = dueIds.filter((id) => !keptSet.has(id));
      const next = [...kept, ...added];
      if (next.length === current.length && next.every((id, index) => id === current[index])) {
        return current;
      }
      return next;
    });
  }, [cards]);

  const activeCard = dueCards.find((card) => card.id === queue[0]) || dueCards[0] || null;

  const insertCardRows = async (rows: Array<{ subject?: string; front: string; back: string }>) => {
    if (localFallback) {
      const created = rows.map((r) => ({
        ...r,
        id: crypto.randomUUID(),
        interval_days: 0,
        review_count: 0,
        next_review_at: new Date().toISOString(),
      }));
      const next = [...created, ...cards];
      writeLocalJson(localCardsKey(profile.id), next);
      setCards(next);
      return;
    }
    await workspace.insertStudyCards(rows);
    await loadCards();
  };

  const addCard = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!front.trim() || !back.trim()) return;
    setBusy(true);
    setNotice('');
    try {
      await insertCardRows([
        {
          subject: subject.trim(),
          front: front.trim(),
          back: back.trim(),
        },
      ]);
      setFront('');
      setBack('');
      setNotice('Card saved. It is ready to study.');
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  const importFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setNotice('');
    try {
      setSourceText(await extractStudyFileText(file));
      setFileName(file.name);
      setNotice('Text extracted from ' + file.name + '. Review it before asking Gemini to make cards.');
    } catch (error) {
      setNotice(messageOf(error) || 'This file could not be read.');
    } finally {
      setBusy(false);
      event.target.value = '';
    }
  };

  const generateCards = async () => {
    if (sourceText.trim().length < 80) {
      setNotice('Paste or upload class notes first.');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      const data = await invokeLearningAI(workspace.rawSb, {
        task: 'flashcards',
        material: sourceText.slice(0, 18000),
        subject: subject.trim(),
        count: 12,
      });
      const generated = (data.cards || []).filter((card: any) => card.front && card.back).slice(0, 20);
      if (!generated.length) throw new Error('Gemini returned no usable cards. Try shorter or clearer notes.');
      const rows = generated.map((card: any) => ({
        subject: subject.trim(),
        front: String(card.front).slice(0, 800),
        back: String(card.back).slice(0, 1800),
      }));
      await insertCardRows(rows);
      setNotice(generated.length + ' draft cards saved. Read each answer and edit anything that does not match your notes.');
      setSourceText('');
      setFileName('');
    } catch (error) {
      setNotice(messageOf(error) || 'The card maker is unavailable right now.');
    } finally {
      setBusy(false);
    }
  };

  const reviewCard = async (rating: 'again' | 'hard' | 'good' | 'easy') => {
    if (!activeCard) return;
    const previous = Number(activeCard.interval_days || 0);
    const nextInterval =
      rating === 'again'
        ? 1
        : rating === 'hard'
          ? Math.max(1, Math.ceil(previous * 1.5))
          : rating === 'easy'
            ? previous
              ? Math.ceil(previous * 2.5)
              : 3
            : previous
              ? Math.ceil(previous * 2)
              : 1;
    const nextDate = new Date();
    nextDate.setDate(nextDate.getDate() + nextInterval);
    const patch = {
      interval_days: nextInterval,
      review_count: Number(activeCard.review_count || 0) + 1,
      last_reviewed_at: new Date().toISOString(),
      next_review_at: nextDate.toISOString(),
    };
    if (localFallback) {
      const updated = cards.map((card) => (card.id === activeCard.id ? { ...card, ...patch } : card));
      writeLocalJson(localCardsKey(profile.id), updated);
      setCards(updated);
      setQueue((current) => current.slice(1));
      setRevealed(false);
      return;
    }
    try {
      await workspace.reviewStudyCard(activeCard.id, patch);
      setCards((current) => current.map((card) => (card.id === activeCard.id ? { ...card, ...patch } : card)));
      setQueue((current) => current.slice(1));
      setRevealed(false);
    } catch (error) {
      setNotice(messageOf(error));
    }
  };

  const deleteCard = async (cardId: string) => {
    if (localFallback) {
      const next = cards.filter((card) => card.id !== cardId);
      writeLocalJson(localCardsKey(profile.id), next);
      setCards(next);
      setQueue((current) => current.filter((id) => id !== cardId));
      return;
    }
    try {
      await workspace.deleteStudyCard(cardId);
      setCards((current) => current.filter((card) => card.id !== cardId));
      setQueue((current) => current.filter((id) => id !== cardId));
    } catch (error) {
      setNotice(messageOf(error));
    }
  };

  return (
    <div className="flashcard-workspace">
      <div className="flashcard-intro-grid">
        <section className="section-card flashcard-create-card">
          <div className="section-heading">
            <div>
              <div className="eyebrow">YOUR NOTES, YOUR DECK</div>
              <h2>Make a study set</h2>
              <p>Add a single card, or upload notes to draft a set with Gemini.</p>
            </div>
            <div className="flashcard-badge">
              <BookMarked size={18} />
            </div>
          </div>
          <form onSubmit={addCard} className="flashcard-create-form">
            <Field label="Subject or topic">
              <input
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                placeholder="e.g. Water security"
                maxLength={80}
              />
            </Field>
            <div className="flashcard-pair">
              <Field label="Front">
                <textarea
                  rows={2}
                  value={front}
                  onChange={(event) => setFront(event.target.value)}
                  placeholder="What do you want to recall?"
                  maxLength={800}
                />
              </Field>
              <Field label="Back">
                <textarea
                  rows={2}
                  value={back}
                  onChange={(event) => setBack(event.target.value)}
                  placeholder="Answer in your own words"
                  maxLength={1800}
                />
              </Field>
            </div>
            <Button type="submit" variant="secondary" disabled={busy || !front.trim() || !back.trim()}>
              <Plus size={15} /> Save card
            </Button>
          </form>
          <div className="study-file-import">
            <label className="file-pick-label">
              <Upload size={16} /> {fileName ? 'Replace ' + fileName : 'Choose notes (PDF, DOCX, TXT, MD)'}
              <input type="file" accept=".pdf,.docx,.txt,.md,.csv" onChange={importFile} />
            </label>
            <label className="sr-only" htmlFor="flashcard-source">
              Notes to turn into flashcards
            </label>
            <textarea
              id="flashcard-source"
              rows={4}
              value={sourceText}
              onChange={(event) => setSourceText(event.target.value)}
              placeholder="Or paste a passage from your own notes here…"
              maxLength={18000}
            />
            <Button type="button" onClick={generateCards} disabled={busy || sourceText.trim().length < 80}>
              <Sparkles size={15} />
              {busy ? 'Working…' : 'Draft flashcards with Gemini'}
            </Button>
            <p className="ai-disclosure">
              Cards are drafts generated from your pasted notes for you to review.
            </p>
          </div>
        </section>

        <section className="flashcard-review-card">
          <div className="flashcard-review-top">
            <div>
              <div className="eyebrow">SPACED REVIEW</div>
              <h2>Ready when you are</h2>
              <p>Quick ratings set a sensible next review date. No streak pressure.</p>
            </div>
            <div className="due-count">
              <strong>{dueCards.length}</strong>
              <span>due</span>
            </div>
          </div>
          {activeCard ? (
            <div className="flashcard-flip-card">
              <span>{activeCard.subject || 'STUDY CARD'}</span>
              <strong>{revealed ? activeCard.back : activeCard.front}</strong>
              <SpeechButton text={revealed ? activeCard.back : activeCard.front} />
              <button type="button" className="text-button" onClick={() => setRevealed((value) => !value)}>
                {revealed ? 'Show prompt' : 'Show answer'} <RotateCcw size={14} />
              </button>
              {revealed && (
                <div className="flashcard-ratings">
                  <button type="button" onClick={() => reviewCard('again')}>
                    Again <small>1 day</small>
                  </button>
                  <button type="button" onClick={() => reviewCard('hard')}>
                    Hard <small>shorter gap</small>
                  </button>
                  <button type="button" onClick={() => reviewCard('good')}>
                    Got it <small>build the gap</small>
                  </button>
                  <button type="button" onClick={() => reviewCard('easy')}>
                    Easy <small>longer gap</small>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="flashcard-empty">
              {loading ? (
                <span className="spinner" />
              ) : dueCards.length === 0 && cards.length ? (
                <>
                  <CheckCircle2 size={24} />
                  <strong>You’re clear for today.</strong>
                  <span>Next review is already scheduled. You can still add or edit your set.</span>
                </>
              ) : (
                <>
                  <Headphones size={24} />
                  <strong>Your first card is one small step away.</strong>
                  <span>Make one yourself or draft a set from your notes.</span>
                </>
              )}
            </div>
          )}
        </section>
      </div>
      {notice && (
        <Notice
          tone={
            notice.includes('saved') || notice.includes('draft cards') || notice.includes('extracted')
              ? 'success'
              : 'error'
          }
          onClose={() => setNotice('')}
        >
          {notice}
        </Notice>
      )}
      <section className="section-card saved-cards-section">
        <div className="section-heading">
          <div>
            <h2>Your cards</h2>
            <p>
              {workspace.mode === 'cloud' ? 'Synced to your cloud account' : 'Saved locally'} · {cards.length} saved
            </p>
          </div>
          <div className="saved-cards-actions">
            <Button type="button" variant="secondary" onClick={loadCards}>
              <RotateCcw size={14} /> Refresh
            </Button>
            <Button
              type="button"
              onClick={() => {
                setQueue(dueCards.map((card) => card.id));
                setRevealed(false);
              }}
              disabled={!dueCards.length}
            >
              <BookMarked size={15} /> Study {dueCards.length} due
            </Button>
          </div>
        </div>
        {loading ? (
          <div className="loading-inline">
            <span className="spinner" /> Loading your cards…
          </div>
        ) : cards.length ? (
          <div className="study-card-list">
            {cards.slice(0, 30).map((card) => (
              <article key={card.id}>
                <div>
                  <span>{card.subject || 'Study card'}</span>
                  <strong>{card.front}</strong>
                  <small>
                    {card.interval_days
                      ? 'Review in ' + card.interval_days + ' day' + (card.interval_days === 1 ? '' : 's')
                      : 'Ready now'}
                  </small>
                </div>
                <button
                  type="button"
                  className="icon-button danger-ink"
                  aria-label={'Delete card ' + card.front}
                  onClick={() => deleteCard(card.id)}
                >
                  <Trash2 size={15} />
                </button>
              </article>
            ))}
          </div>
        ) : (
          <Empty
            title="Your card set starts here"
            text="Create a first card or turn a short set of class notes into a draft deck."
          />
        )}
      </section>
    </div>
  );
}

function DebateLab({ workspace }: { workspace: WorkspaceClient }) {
  const [activeTab, setActiveTab] = useState<'bot' | 'case'>('bot');

  // Interactive Bot State
  const [botMotion, setBotMotion] = useState('Nuclear energy is essential to achieve global net-zero emissions');
  const [botSide, setBotSide] = useState<'for' | 'against'>('for');
  const [botTurns, setBotTurns] = useState<
    Array<{
      speaker: 'student' | 'bot';
      text: string;
      scores?: { claim: number; evidence: number; rebuttal: number };
      critique?: string;
      challengeQuestion?: string;
      rigor?: string;
    }>
  >([]);
  const [botInput, setBotInput] = useState('');
  const [botBusy, setBotBusy] = useState(false);
  const [botNotice, setBotNotice] = useState('');
  const [roundScores, setRoundScores] = useState<Array<{ claim: number; evidence: number; rebuttal: number }>>([]);

  // Case Builder State
  const [motion, setMotion] = useState('');
  const [side, setSide] = useState('for');
  const [argument, setArgument] = useState('');
  const [sourceQuery, setSourceQuery] = useState('');
  const [sources, setSources] = useState<any[]>([]);
  const [standoutBrief, setStandoutBrief] = useState<{ text: string; sources: WebSourceLink[] } | null>(null);
  const [standoutBusy, setStandoutBusy] = useState(false);
  const [feedback, setFeedback] = useState<any>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const adaptiveState = computeAdaptiveDebateState(roundScores);

  const resetDebate = () => {
    setBotTurns([]);
    setRoundScores([]);
    setBotInput('');
    setBotNotice('');
  };

  const sendRebuttal = async (e: React.FormEvent) => {
    e.preventDefault();
    const studentText = botInput.trim();
    if (studentText.length < 20) {
      setBotNotice('Please provide at least a couple of sentences explaining your argument and evidence.');
      return;
    }
    setBotBusy(true);
    setBotNotice('');

    const newStudentTurn = {
      speaker: 'student' as const,
      text: studentText,
    };

    const updatedTurns = [...botTurns, newStudentTurn];
    setBotTurns(updatedTurns);
    setBotInput('');

    try {
      const historyPayload = botTurns.map((t) => ({
        speaker: t.speaker,
        text: t.text,
      }));

      const res = await invokeLearningAI(workspace.rawSb, {
        task: 'adaptive_debate_turn',
        motion: botMotion.trim(),
        side: botSide,
        argument: studentText,
        history: historyPayload,
      });

      const turnData = res?.turn || res;
      const scores = turnData.scores || { claim: 6, evidence: 6, rebuttal: 6 };
      const nextScores = [...roundScores, scores];
      setRoundScores(nextScores);

      const studentWithScore = {
        ...newStudentTurn,
        scores,
        critique: turnData.critique,
      };

      const botTurn = {
        speaker: 'bot' as const,
        text: turnData.counterargument || 'I acknowledge your point, but consider the alternative perspective.',
        challengeQuestion: turnData.challenge_question,
        rigor: turnData.target_rigor,
      };

      setBotTurns([...botTurns, studentWithScore, botTurn]);
    } catch (err) {
      setBotNotice(messageOf(err) || 'The debater bot is temporarily unavailable.');
    } finally {
      setBotBusy(false);
    }
  };

  const findEvidence = async () => {
    const term = sourceQuery.trim() || motion.trim();
    if (term.length < 2) {
      setNotice('Add a motion or topic to search.');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      const response = await fetch(
        'https://api.openalex.org/works?search=' +
          encodeURIComponent(term) +
          '&per-page=5&select=id,display_name,publication_year,authorships,doi,primary_location,type',
        { headers: { Accept: 'application/json' } },
      );
      if (!response.ok) throw new Error('OpenAlex search did not respond. Try again shortly.');
      const data = await response.json();
      setSources(data.results || []);
      if (!data.results?.length) setNotice('No research records found. Try a shorter phrase.');
    } catch (error) {
      setNotice(messageOf(error) || 'Could not find research records.');
    } finally {
      setBusy(false);
    }
  };

  const fetchStandoutArguments = async () => {
    const topic = motion.trim() || sourceQuery.trim();
    if (topic.length < 3) {
      setNotice('Enter a motion or topic first to generate standout arguments & live statistics.');
      return;
    }
    setStandoutBusy(true);
    setNotice('');
    try {
      const data = await searchStatsAndArguments({ topic, side, mode: 'standout_arguments' });
      setStandoutBrief({ text: data.text, sources: data.sources || [] });
    } catch (error) {
      setNotice(messageOf(error) || 'Could not fetch standout arguments right now.');
    } finally {
      setStandoutBusy(false);
    }
  };

  const coach = async (event: React.FormEvent) => {
    event.preventDefault();
    if (motion.trim().length < 5 || argument.trim().length < 40) {
      setNotice('Add a clear motion and at least a few sentences of your argument.');
      return;
    }
    setBusy(true);
    setNotice('');
    setFeedback(null);
    try {
      const data = await invokeLearningAI(workspace.rawSb, {
        task: 'debate',
        motion: motion.trim(),
        side,
        argument: argument.trim().slice(0, 5000),
        sources: sources.map((source) => ({
          title: source.display_name,
          year: source.publication_year,
          url: source.doi || source.id,
        })),
      });
      setFeedback(data.feedback || data);
    } catch (error) {
      setNotice(messageOf(error) || 'The debate coach is unavailable right now.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="debate-workspace">
      <section className="debate-intro-band">
        <div className="debate-orbit">
          <span>CLAIM</span>
          <ArrowRight size={13} />
          <span>EVIDENCE</span>
          <ArrowRight size={13} />
          <span>REPLY</span>
        </div>
        <div>
          <div className="eyebrow">THINK CLEARLY, NOT LOUDLY</div>
          <h2>Adaptive AI Debater &amp; Argument Lab</h2>
          <p>
            Spar in real-time with an adaptive Chief Examiner bot that challenges your evidence, exposes logical fallacies,
            and calibrates difficulty to your performance.
          </p>
        </div>
      </section>

      <div className="study-lab-tabs" style={{ marginBottom: '16px' }}>
        <button
          type="button"
          className={activeTab === 'bot' ? 'selected' : ''}
          onClick={() => setActiveTab('bot')}
        >
          <Bot size={16} /> Live Adaptive Debater Bot
        </button>
        <button
          type="button"
          className={activeTab === 'case' ? 'selected' : ''}
          onClick={() => setActiveTab('case')}
        >
          <MessageCircle size={16} /> Case Builder &amp; Live Stats
        </button>
      </div>

      {activeTab === 'bot' ? (
        <div className="adaptive-debater-layout" style={{ display: 'grid', gridTemplateColumns: 'minmax(280px, 1fr) 2fr', gap: '20px' }}>
          <section className="section-card debater-setup-card">
            <div className="section-heading">
              <div>
                <h2>Motion &amp; Stance</h2>
                <p>Pick a topic and your position to begin sparring.</p>
              </div>
            </div>
            <div className="stack-form">
              <Field label="Motion">
                <input
                  value={botMotion}
                  onChange={(e) => setBotMotion(e.target.value)}
                  placeholder="This house would…"
                  disabled={botTurns.length > 0}
                  maxLength={180}
                />
              </Field>
              <Field label="Your side">
                <select
                  value={botSide}
                  onChange={(e) => setBotSide(e.target.value as any)}
                  disabled={botTurns.length > 0}
                >
                  <option value="for">For the motion (Affirmative)</option>
                  <option value="against">Against the motion (Opposition)</option>
                </select>
              </Field>
              {botTurns.length === 0 && (
                <div className="quick-motion-chips" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <small style={{ fontWeight: 600, color: 'var(--ink-muted)' }}>Quick Motions</small>
                  {[
                    'Nuclear energy is essential to achieve global net-zero emissions',
                    'Universal Basic Income should replace targeted welfare schemes',
                    'Algorithmic AI decision-making should be banned in judicial sentencing',
                    'Economic growth and climate conservation are fundamentally incompatible',
                  ].map((m) => (
                    <button
                      key={m}
                      type="button"
                      className="text-button"
                      style={{ textAlign: 'left', fontSize: '12px', padding: '4px 6px', background: 'var(--soft)', borderRadius: '6px' }}
                      onClick={() => setBotMotion(m)}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              )}

              <div className="rigor-meter-card" style={{ marginTop: '16px', padding: '12px', background: 'var(--soft)', borderRadius: '10px', border: '1px solid var(--line-strong)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Adaptive Rigor Level</span>
                  <span className={`status-pill ${adaptiveState.rigor === 'rigorous' ? 'status-closed' : adaptiveState.rigor === 'accessible' ? 'status-draft' : 'status-open'}`} style={{ fontSize: '11px' }}>
                    {adaptiveState.rigor.toUpperCase()}
                  </span>
                </div>
                <div style={{ fontWeight: 600, fontSize: '13px', color: 'var(--ink)' }}>{adaptiveState.label}</div>
                {roundScores.length > 0 && (
                  <div style={{ marginTop: '8px', fontSize: '12px', color: 'var(--ink-muted)' }}>
                    Running average: <strong>{adaptiveState.avgScore} / 10</strong> across {roundScores.length} round{roundScores.length === 1 ? '' : 's'}
                  </div>
                )}
              </div>

              {botTurns.length > 0 && (
                <Button type="button" variant="quiet" onClick={resetDebate} style={{ marginTop: '12px' }}>
                  <RotateCcw size={14} /> Reset Debate
                </Button>
              )}
            </div>
          </section>

          <section className="section-card debater-arena-card" style={{ display: 'flex', flexDirection: 'column', minHeight: '520px' }}>
            <div className="section-heading" style={{ borderBottom: '1px solid var(--line)', paddingBottom: '12px', marginBottom: '14px' }}>
              <div>
                <div className="eyebrow">LIVE SPARRING ARENA</div>
                <h3 style={{ margin: 0 }}>{botMotion}</h3>
                <small style={{ color: 'var(--ink-muted)' }}>
                  You are arguing <strong>{botSide === 'for' ? 'in favour' : 'against'}</strong>. Sparring partner argues <strong>{botSide === 'for' ? 'against' : 'in favour'}</strong>.
                </small>
              </div>
            </div>

            <div className="debate-thread" style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '16px', marginBottom: '16px', maxHeight: '420px', paddingRight: '4px' }}>
              {botTurns.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--ink-muted)' }}>
                  <Bot size={36} style={{ margin: '0 auto 12px auto', opacity: 0.6 }} />
                  <strong style={{ display: 'block', fontSize: '15px', color: 'var(--ink)' }}>The floor is yours</strong>
                  <p style={{ maxWidth: '400px', margin: '6px auto 0 auto', fontSize: '13px' }}>
                    Deliver your opening argument below. State your thesis claim, cite concrete evidence, and anticipate counter-arguments.
                  </p>
                </div>
              ) : (
                botTurns.map((turn, idx) => (
                  <div
                    key={idx}
                    className={`debate-bubble ${turn.speaker === 'student' ? 'student-turn' : 'bot-turn'}`}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                      alignSelf: turn.speaker === 'student' ? 'flex-end' : 'flex-start',
                      maxWidth: '85%',
                      background: turn.speaker === 'student' ? 'var(--soft)' : 'var(--card-bg)',
                      border: '1px solid var(--line-strong)',
                      padding: '12px 14px',
                      borderRadius: '12px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700 }}>
                      {turn.speaker === 'student' ? (
                        <>
                          <User size={14} /> You ({botSide.toUpperCase()})
                        </>
                      ) : (
                        <>
                          <Bot size={14} /> Chief Examiner Sparring Bot
                        </>
                      )}
                    </div>
                    <div style={{ fontSize: '13px', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{turn.text}</div>

                    {turn.scores && (
                      <div className="turn-scorecard" style={{ marginTop: '6px', padding: '8px', background: 'var(--card-bg)', border: '1px solid var(--line)', borderRadius: '8px', fontSize: '12px' }}>
                        <div style={{ display: 'flex', gap: '12px', fontWeight: 600, marginBottom: '4px' }}>
                          <span>Claim: {turn.scores.claim}/10</span>
                          <span>Evidence: {turn.scores.evidence}/10</span>
                          <span>Rebuttal: {turn.scores.rebuttal}/10</span>
                        </div>
                        {turn.critique && (
                          <div style={{ color: 'var(--ink-muted)', fontStyle: 'italic', fontSize: '11px' }}>
                            {turn.critique}
                          </div>
                        )}
                      </div>
                    )}

                    {turn.challengeQuestion && (
                      <div className="turn-challenge" style={{ marginTop: '6px', padding: '8px 10px', background: 'var(--soft)', borderLeft: '3px solid var(--primary)', borderRadius: '4px', fontSize: '12px' }}>
                        <strong>Challenge to answer:</strong> {turn.challengeQuestion}
                      </div>
                    )}

                    {turn.speaker === 'bot' && (
                      <div style={{ alignSelf: 'flex-start', marginTop: '4px' }}>
                        <SpeechButton text={`${turn.text}. Challenge: ${turn.challengeQuestion || ''}`} />
                      </div>
                    )}
                  </div>
                ))
              )}
              {botBusy && (
                <div style={{ alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 14px', background: 'var(--card-bg)', border: '1px solid var(--line)', borderRadius: '12px', fontSize: '13px' }}>
                  <span className="spinner" /> Chief Examiner Bot is analyzing your logic &amp; crafting counter-argument…
                </div>
              )}
            </div>

            {botNotice && <Notice tone="error">{botNotice}</Notice>}

            <form onSubmit={sendRebuttal} style={{ display: 'flex', gap: '8px', alignItems: 'flex-end' }}>
              <div style={{ flex: 1 }}>
                <textarea
                  rows={3}
                  value={botInput}
                  onChange={(e) => setBotInput(e.target.value)}
                  placeholder={
                    botTurns.length === 0
                      ? 'State your opening argument (claim, empirical evidence, and reasoning)…'
                      : 'Address the counter-argument and challenge question with evidence…'
                  }
                  disabled={botBusy}
                  style={{ width: '100%', resize: 'vertical' }}
                />
              </div>
              <Button type="submit" disabled={botBusy || botInput.trim().length < 20}>
                <Send size={15} /> Send
              </Button>
            </form>
          </section>
        </div>
      ) : (
        <div className="debate-grid">
          <section className="section-card debate-draft-card">
            <div className="section-heading">
              <div>
                <h2>Your opening case</h2>
                <p>Write what you would say or pull standout topic angles &amp; real statistics from Google Search.</p>
              </div>
              <MessageCircle size={20} />
            </div>
            <form onSubmit={coach}>
              <Field label="Motion">
                <input
                  value={motion}
                  onChange={(event) => setMotion(event.target.value)}
                  placeholder="This house would…"
                  maxLength={180}
                />
              </Field>
              <Field label="Your side">
                <select value={side} onChange={(event) => setSide(event.target.value)}>
                  <option value="for">For the motion</option>
                  <option value="against">Against the motion</option>
                </select>
              </Field>
              <div className="evidence-search-line">
                <label className="sr-only" htmlFor="debate-evidence">
                  Evidence topic
                </label>
                <input
                  id="debate-evidence"
                  value={sourceQuery}
                  onChange={(event) => setSourceQuery(event.target.value)}
                  placeholder="Topic to find evidence or standout stats for"
                />
                <Button type="button" variant="secondary" onClick={findEvidence} disabled={busy}>
                  <Search size={14} />
                  OpenAlex
                </Button>
                <Button type="button" variant="secondary" onClick={fetchStandoutArguments} disabled={standoutBusy}>
                  <Sparkles size={14} />
                  {standoutBusy ? 'Generating…' : 'Standout args + stats'}
                </Button>
              </div>
              {sources.length > 0 && (
                <div className="debate-sources">
                  {sources.map((source) => (
                    <a key={source.id} href={source.doi || source.id} target="_blank" rel="noreferrer">
                      <span>{source.display_name}</span>
                      <small>{source.publication_year || 'Year not listed'} · OpenAlex record</small>
                    </a>
                  ))}
                </div>
              )}
              <Field
                label="Your argument"
                hint="Include a claim, why it matters, evidence if you have it, and what the other side might say."
              >
                <textarea
                  rows={7}
                  value={argument}
                  onChange={(event) => setArgument(event.target.value)}
                  placeholder="My main claim is… This matters because… A source that supports it is… The strongest response from the other side might be…"
                  maxLength={5000}
                />
              </Field>
              <Button type="submit" disabled={busy}>
                <Sparkles size={15} />
                {busy ? 'Thinking…' : 'Stress-test with Gemini'}
              </Button>
            </form>
          </section>

          <section className="section-card debate-feedback-card">
            <div className="eyebrow">COACHING, NOT A SCORE</div>
            {standoutBrief && (
              <div className="standout-card">
                <div className="eyebrow">STANDOUT ANGLES &amp; REAL GOOGLE SEARCH STATS</div>
                <div className="standout-body">{standoutBrief.text}</div>
                {standoutBrief.sources.length > 0 && (
                  <div className="web-sources-list">
                    <small>Cited Web Sources</small>
                    {standoutBrief.sources.map((src, idx) => (
                      <a key={idx} href={src.uri} target="_blank" rel="noreferrer">
                        <ExternalLink size={12} />
                        <span>{src.title}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}
            {feedback ? (
              <>
                <h2>{feedback.summary || 'Your next round'}</h2>
                <div className="debate-feedback-grid">
                  {[
                    ['Claim', feedback.claim],
                    ['Evidence', feedback.evidence],
                    ['Opposing case', feedback.counterargument],
                    ['Reply', feedback.rebuttal],
                    ['Next move', feedback.next_step],
                  ]
                    .filter((item) => item[1])
                    .map(([title, text]) => (
                      <article key={title}>
                        <strong>{title}</strong>
                        <p>{text}</p>
                      </article>
                    ))}
                </div>
                {feedback.questions?.length > 0 && (
                  <div className="debate-question-list">
                    <strong>Questions to prepare for</strong>
                    <ol>
                      {feedback.questions.map((question: string, index: number) => (
                        <li key={index}>{question}</li>
                      ))}
                    </ol>
                  </div>
                )}
              </>
            ) : (
              <div className="debate-feedback-empty">
                <Brain size={28} />
                <strong>Leave with one sharper idea.</strong>
                <span>
                  The coach checks the claim, evidence, opposing argument, and your reply. Your argument stays a draft
                  until you choose to use it.
                </span>
              </div>
            )}
            {notice && <Notice>{notice}</Notice>}
            <div className="debate-data-note">
              <strong>Why these checks?</strong>
              <span>
                Argument quality is grounded in published research on claims, evidence relevance, stance, and rebuttals.
              </span>
              <a href="https://research.ibm.com/labs/israel/project-debater-datasets" target="_blank" rel="noreferrer">
                IBM Project Debater dataset overview <ArrowUpRight size={13} />
              </a>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function DiagramStudio() {
  const [prompt, setPrompt] = useState('');
  const [subject, setSubject] = useState('');
  const [style, setStyle] = useState('Concept Flowchart');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [result, setResult] = useState<{ dataUrl: string; title: string; caption: string } | null>(null);

  const createDiagram = async (event: React.FormEvent) => {
    event.preventDefault();
    if (prompt.trim().length < 5) {
      setNotice('Describe what the concept diagram should illustrate.');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      const generated = await generateStudyDiagram({
        prompt: prompt.trim(),
        subject: subject.trim(),
        style,
      });
      setResult(generated);
    } catch (error) {
      setNotice(messageOf(error) || 'Could not generate diagram right now.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="diagram-studio-grid">
      <section className="section-card diagram-studio-card">
        <div className="resource-search-intro">
          <div className="paper-mark">
            <Image size={18} />
          </div>
          <div>
            <h2>Concept Visuals &amp; SVG Diagram Studio</h2>
            <p>
              Generate crisp labeled diagrams, scientific models, and process flowcharts with free-tier Gemini SVG
              synthesis.
            </p>
          </div>
        </div>
        <form className="diagram-studio-form" onSubmit={createDiagram}>
          <div className="form-grid">
            <Field label="Subject (optional)">
              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g. Biology, Economics, Physics"
                maxLength={80}
              />
            </Field>
            <Field label="Diagram style">
              <select value={style} onChange={(e) => setStyle(e.target.value)}>
                <option value="Concept Flowchart">Concept Flowchart</option>
                <option value="Cycle / Process Diagram">Cycle / Process Diagram</option>
                <option value="Compare & Contrast Matrix">Compare &amp; Contrast Matrix</option>
                <option value="Labeled Scientific Sketch">Labeled Scientific Sketch</option>
              </select>
            </Field>
          </div>
          <Field label="What should the diagram explain?">
            <textarea
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="e.g. Positive vs negative externalities of carbon pricing with deadweight loss triangle and equilibrium shift"
              maxLength={800}
            />
          </Field>
          <div className="ai-key-actions" style={{ marginTop: 0 }}>
            <Button type="submit" disabled={busy || prompt.trim().length < 5}>
              <Sparkles size={15} /> {busy ? 'Synthesizing SVG…' : 'Generate Concept Diagram'}
            </Button>
          </div>
          {notice && <Notice onClose={() => setNotice('')}>{notice}</Notice>}
        </form>
      </section>

      <section className="section-card diagram-studio-preview">
        {result ? (
          <div className="diagram-result-box">
            <div className="section-heading">
              <div>
                <div className="eyebrow">SYNTHESIZED VECTOR DIAGRAM</div>
                <h3>{result.title}</h3>
                {result.caption && <p>{result.caption}</p>}
              </div>
              <a
                className="button secondary"
                href={result.dataUrl}
                download={(result.title || 'concept-diagram').replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '.svg'}
              >
                <Download size={14} /> Download .svg
              </a>
            </div>
            <div className="diagram-svg-frame">
              <img src={result.dataUrl} alt={result.title || 'Generated concept diagram'} referrerPolicy="no-referrer" />
            </div>
          </div>
        ) : (
          <Empty
            title="Your visual model appears here"
            text="Describe any topic or system above and click Generate Concept Diagram to synthesize a crisp vector visual."
          />
        )}
      </section>
    </div>
  );
}

const STARTER_ARENA_DECK: Array<{ subject: string; prompt: string; answer: string }> = [
  { subject: 'Calculus', prompt: 'Power rule derivative $\\frac{d}{dx}(x^n)$', answer: '$n\\,x^{n-1}$' },
  { subject: 'Physics', prompt: 'Kinetic energy formula with mass $m$ and speed $v$', answer: '$E_k = \\frac{1}{2}mv^2$' },
  { subject: 'Economics', prompt: 'Condition where marginal cost meets marginal revenue', answer: 'Profit-maximizing output ($MC = MR$)' },
  { subject: 'Chemistry', prompt: 'Ideal gas equation linking pressure, volume, moles, and temp', answer: '$PV = nRT$' },
  { subject: 'Biology', prompt: 'Cellular organelle converting glucose into ATP', answer: 'Mitochondrion' },
  { subject: 'Algebra', prompt: 'Quadratic formula solving $ax^2 + bx + c = 0$', answer: '$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$' },
  { subject: 'Proof & Logic', prompt: 'Statement equivalent to $P \\implies Q$', answer: 'Contrapositive: $\\neg Q \\implies \\neg P$' },
  { subject: 'Statistics', prompt: 'Standard error of sample mean ($n$ observations)', answer: '$\\sigma / \\sqrt{n}$' },
];

function ConceptChallengeArena({
  profile,
  workspace,
}: {
  profile: { id: string };
  workspace: WorkspaceClient;
}) {
  const [phase, setPhase] = useState<'title' | 'playing' | 'over'>('title');
  const [deck, setDeck] = useState(STARTER_ARENA_DECK);
  const [roundIdx, setRoundIdx] = useState(0);
  const [options, setOptions] = useState<string[]>([]);
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [bestScore, setBestScore] = useState<number>(() =>
    Number(readLocalJson<number>(`papertrail:arena_best:${profile.id}`) || 0),
  );
  const [timeLeft, setTimeLeft] = useState(60);
  const [muted, setMuted] = useState(false);
  const [feedbackTile, setFeedbackTile] = useState<{ chosen: string; correct: boolean } | null>(null);
  const [answeredCount, setAnsweredCount] = useState(0);
  const [correctCount, setCorrectCount] = useState(0);

  const playChime = useCallback(
    (good: boolean) => {
      if (muted) return;
      try {
        const Ctx = window.AudioContext || (window as any).webkitAudioContext;
        if (!Ctx) return;
        const ctx = new Ctx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = good ? 'triangle' : 'sawtooth';
        osc.frequency.setValueAtTime(good ? 659.25 : 220, ctx.currentTime);
        if (good) osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.14);
        gain.gain.setValueAtTime(0.06, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.2);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.22);
      } catch {}
    },
    [muted],
  );

  const buildRoundOptions = useCallback(
    (items: typeof STARTER_ARENA_DECK, idx: number) => {
      const target = items[idx % items.length];
      const pool = items
        .filter((it) => it.answer !== target.answer)
        .sort(() => Math.random() - 0.5)
        .slice(0, 3)
        .map((it) => it.answer);
      return [target.answer, ...pool].sort(() => Math.random() - 0.5);
    },
    [],
  );

  const startNewGame = async () => {
    let activeDeck = [...STARTER_ARENA_DECK];
    try {
      const userCards = await workspace.listStudyCards();
      const usable = (userCards || [])
        .filter((c: any) => c.front && c.back)
        .slice(0, 12)
        .map((c: any) => ({
          subject: c.subject || 'My Deck',
          prompt: String(c.front),
          answer: String(c.back),
        }));
      if (usable.length >= 4) {
        activeDeck = [...usable, ...STARTER_ARENA_DECK].slice(0, 12);
      }
    } catch {}
    const shuffled = [...activeDeck].sort(() => Math.random() - 0.5);
    setDeck(shuffled);
    setRoundIdx(0);
    setOptions(buildRoundOptions(shuffled, 0));
    setScore(0);
    setStreak(0);
    setAnsweredCount(0);
    setCorrectCount(0);
    setTimeLeft(60);
    setFeedbackTile(null);
    setPhase('playing');
  };

  useEffect(() => {
    if (phase !== 'playing') return;
    const timer = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          setPhase('over');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    if (score > bestScore) {
      setBestScore(score);
      writeLocalJson(`papertrail:arena_best:${profile.id}`, score);
    }
  }, [score, bestScore, profile.id]);

  const currentCard = deck[roundIdx % deck.length];

  const handlePickOption = (choice: string) => {
    if (phase !== 'playing' || feedbackTile) return;
    const isCorrect = choice === currentCard.answer;
    setFeedbackTile({ chosen: choice, correct: isCorrect });
    setAnsweredCount((c) => c + 1);
    playChime(isCorrect);

    if (isCorrect) {
      const nextStreak = streak + 1;
      setStreak(nextStreak);
      setCorrectCount((c) => c + 1);
      setScore((s) => s + 10 * Math.min(4, nextStreak));
    } else {
      setStreak(0);
    }

    setTimeout(() => {
      const nextIdx = roundIdx + 1;
      setRoundIdx(nextIdx);
      setOptions(buildRoundOptions(deck, nextIdx));
      setFeedbackTile(null);
    }, 520);
  };

  return (
    <section className="section-card concept-arena-card">
      <div className="section-heading">
        <div>
          <div className="eyebrow">60-SECOND ACTIVE RECALL CHALLENGE</div>
          <h2>Concept Challenge Arena</h2>
          <p>Match definitions, formulas, and proofs against the clock using your flashcards + STEM deck.</p>
        </div>
        <div className="concept-arena-hud">
          <span className="hud-pill">Best: {bestScore} pts</span>
          <button
            type="button"
            className="icon-button"
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? 'Unmute game chimes' : 'Mute game chimes'}
          >
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
        </div>
      </div>

      {phase === 'title' && (
        <div className="concept-arena-title-screen">
          <Award size={38} />
          <h3>Ready for a 60-Second Sprint?</h3>
          <p>
            Consecutive matches build up to a <strong>4× streak multiplier</strong>. Uses your personal saved flashcards
            whenever you have 4+ cards, blended with core formulas &amp; proofs.
          </p>
          <Button type="button" onClick={startNewGame}>
            <Gamepad2 size={16} /> Start 60s Challenge
          </Button>
        </div>
      )}

      {phase === 'playing' && currentCard && (
        <div className="concept-arena-stage">
          <div className="arena-stats-strip">
            <div>
              <small>SCORE</small>
              <strong>{score}</strong>
            </div>
            <div>
              <small>STREAK</small>
              <strong>{streak}×</strong>
            </div>
            <div className={timeLeft <= 10 ? 'arena-timer-urgent' : ''}>
              <small>TIME LEFT</small>
              <strong>{timeLeft}s</strong>
            </div>
          </div>

          <div className="arena-prompt-card">
            <span className="eyebrow">{currentCard.subject}</span>
            <h3>
              <MathText text={currentCard.prompt} />
            </h3>
            <SpeechButton text={currentCard.prompt} />
          </div>

          <div className="concept-game-grid" role="group" aria-label="Answer choices">
            {options.map((opt, idx) => {
              const isChosen = feedbackTile?.chosen === opt;
              const isRight = feedbackTile && opt === currentCard.answer;
              return (
                <button
                  key={`${roundIdx}-${idx}`}
                  type="button"
                  className={
                    'concept-tile-btn ' +
                    (isChosen && feedbackTile?.correct ? 'tile-correct ' : '') +
                    (isChosen && !feedbackTile?.correct ? 'tile-wrong ' : '') +
                    (!isChosen && isRight ? 'tile-correct' : '')
                  }
                  onClick={() => handlePickOption(opt)}
                >
                  <span className="tile-index">{idx + 1}</span>
                  <span className="tile-copy">
                    <MathText text={opt} />
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {phase === 'over' && (
        <div className="concept-arena-over-screen">
          <CheckCircle2 size={36} />
          <div className="eyebrow">TIME&apos;S UP · ROUND COMPLETE</div>
          <h3>You scored {score} points!</h3>
          <p>
            Accuracy: <strong>{answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : 0}%</strong> ({correctCount} of{' '}
            {answeredCount} matched) · Best recorded: <strong>{bestScore} pts</strong>
          </p>
          <div className="concept-over-actions">
            <Button type="button" onClick={startNewGame}>
              <RotateCcw size={15} /> Play Again
            </Button>
            <Button type="button" variant="secondary" onClick={() => setPhase('title')}>
              Back to Title
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
