import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BookMarked,
  Brain,
  CheckCircle2,
  ExternalLink,
  Headphones,
  MapPin,
  MessageCircle,
  Mic,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { WorkspaceClient } from '../lib/cloudClient';
import { invokeLearningAI } from '../lib/geminiClient';
import { cleanSearchSnippet } from '../lib/paperUtils';
import { extractStudyFileText, localCardsKey, messageOf, readLocalJson, writeLocalJson } from '../lib/storageUtils';
import { FieldworkMap } from './FieldworkMap';
import { LiveVoiceCoach } from './LiveVoiceCoach';
import { Button, Empty, Field, Notice, SpeechButton } from './UI';

export function StudyLibrary({
  profile,
  workspace,
  onQuotaExceeded,
}: {
  profile: { id: string };
  workspace: WorkspaceClient;
  onQuotaExceeded?: () => void;
}) {
  const [section, setSection] = useState<'sources' | 'cards' | 'debate' | 'map' | 'voice'>('sources');
  const sections: Array<['sources' | 'cards' | 'debate' | 'map' | 'voice', string, React.ComponentType<{ size?: number }>]> = [
    ['sources', 'Find evidence', Search],
    ['cards', 'Flashcards', BookMarked],
    ['debate', 'Debate lab', MessageCircle],
    ['map', 'Fieldwork map', MapPin],
    ['voice', 'Voice coach', Mic],
  ];

  return (
    <div className="page-stack study-lab-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">YOUR OWN STUDY DESK</div>
          <h1>Study lab</h1>
          <p>Find sources, practise flashcards, stress-test arguments, explore fieldwork maps, or talk with an oral tutor.</p>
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
      <div hidden={section !== 'map'}>
        <FieldworkMap onQuotaExceeded={onQuotaExceeded} />
      </div>
      <div hidden={section !== 'voice'}>
        <LiveVoiceCoach />
      </div>
    </div>
  );
}

function AcademicSources({ workspace }: { workspace: WorkspaceClient }) {
  const [query, setQuery] = useState('');
  const [articles, setArticles] = useState<any[]>([]);
  const [papers, setPapers] = useState<any[]>([]);
  const [synthesis, setSynthesis] = useState<any>(null);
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
            <p>Search open research metadata and encyclopedia overviews side by side.</p>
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
        </form>
        {notice && <Notice tone={notice.startsWith('No matches') ? 'info' : 'error'}>{notice}</Notice>}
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
  const [motion, setMotion] = useState('');
  const [side, setSide] = useState('for');
  const [argument, setArgument] = useState('');
  const [sourceQuery, setSourceQuery] = useState('');
  const [sources, setSources] = useState<any[]>([]);
  const [feedback, setFeedback] = useState<any>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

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
          <h2>Build the argument. Stress-test it.</h2>
          <p>
            Practise one side, find research to check your evidence, then get Gemini feedback on logic and the opposing
            case.
          </p>
        </div>
      </section>
      <div className="debate-grid">
        <section className="section-card debate-draft-card">
          <div className="section-heading">
            <div>
              <h2>Your opening case</h2>
              <p>Write what you would say. The coach asks questions; it does not write a full speech for you.</p>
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
                placeholder="Topic to find evidence for"
              />
              <Button type="button" variant="secondary" onClick={findEvidence} disabled={busy}>
                <Search size={14} />
                Find evidence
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
    </div>
  );
}
