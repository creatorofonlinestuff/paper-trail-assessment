import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Brain,
  CheckCircle2,
  Compass,
  ExternalLink,
  FilePlus2,
  FolderUp,
  Globe,
  Languages,
  PlayCircle,
  Search,
  ShieldCheck,
  Sparkles,
  Upload,
  Video,
  Zap,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { getInMemoryAuthSession, WorkspaceClient } from '../lib/cloudClient';
import { BlueprintPaperStudio } from './BlueprintPaperStudio';
import { AdvancedAiToolkit } from './AdvancedAiToolkit';
import {
  INCLUSIVE_LANGUAGES_AND_ACCENTS,
  LearnerEnergyState,
  PROCTORING_TIERS,
  ProctoringTier,
  buildSdtMomentumRecommendation,
  evaluateSubmissionEffortGate,
} from '../lib/trustProctoring';
import { computePaletteTasteProfile, paletteTasteStorageKey, TasteSignalEvent } from '../lib/customPaletteEngine';
import { extractStudyFileText, readLocalJson, writeLocalJson } from '../lib/storageUtils';
import { runYouTubePlugin } from '../lib/geminiClient';
import { Button, Field, Notice, Toggle } from './UI';

async function getAuthHeaders(): Promise<Record<string, string>> {
  try {
    const mem = getInMemoryAuthSession();
    if (mem?.token) return { Authorization: `Bearer ${mem.token}` };
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken();
      if (token) return { Authorization: `Bearer ${token}` };
    }
  } catch {}
  return {};
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || '');
      const idx = s.indexOf(',');
      resolve(idx >= 0 ? s.slice(idx + 1) : s);
    };
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

const ONE_CLICK_RECIPES = [
  {
    id: 'lang-lit-yt',
    title: 'IB Lang & Lit · Media Clip Paper 1',
    detail: 'Analyse rhetoric, tone, audience & visual framing from an authentic speech.',
    subject: 'Language & Literature',
    query: 'TED-Ed rhetorical analysis persuasive speech documentary clip',
    examStyle: 'lang_lit_paper1',
    targetTab: 'youtube' as const,
    timeLabel: '1 click · 5 Qs',
  },
  {
    id: 'lang-acq-es',
    title: 'Spanish Acquisition · Regional Accent Listening',
    detail: 'Build listening comprehension celebrating Rioplatense & Mexican voices.',
    subject: 'Language Acquisition (Spanish)',
    query: 'entrevista jovenes sostenibilidad tecnologia espanol rioplatense',
    examStyle: 'listening_comprehension',
    languageCode: 'es-AR',
    targetTab: 'youtube' as const,
    timeLabel: '1 click · 5 Qs',
  },
  {
    id: 'lang-acq-fr',
    title: 'French Acquisition · Québécois Culture Video',
    detail: 'Authentic Francophone culture stimulus with vocabulary & oral prompts.',
    subject: 'Language Acquisition (French)',
    query: 'culture vie quotidienne jeunes quebec francais documentaire court',
    examStyle: 'listening_comprehension',
    languageCode: 'fr-CA',
    targetTab: 'youtube' as const,
    timeLabel: '1 click · 5 Qs',
  },
  {
    id: 'adaptive-recovery',
    title: 'Self-Adapting Weak-Spot Recovery Exam',
    detail: 'Let Python inspect your past tests, catch drift, and size your next paper.',
    subject: 'Adaptive Mastery',
    query: '',
    examStyle: 'adaptive',
    targetTab: 'python' as const,
    timeLabel: 'Python · Opt-in',
  },
];

const SAMPLE_TRAINING_ATTEMPTS = [
  {
    id: 'hist-1',
    subject: 'Mathematics',
    topic: 'Differential Calculus',
    scorePercent: 52,
    effortIndex: 74,
    focusIntegrity: 88,
    activeMinutes: 28,
    expectedMinutes: 30,
    daysAgo: 18,
    revisionCount: 6,
    completionPercent: 90,
    responses: [
      { topic: 'Chain Rule', commandTerm: 'Differentiate', maxMarks: 4, awardedMarks: 2, errorTag: 'Missing inner derivative factor' },
      { topic: 'Optimisation', commandTerm: 'Evaluate', maxMarks: 6, awardedMarks: 3, errorTag: 'Skipped second-derivative check' },
    ],
  },
  {
    id: 'hist-2',
    subject: 'Language & Literature',
    topic: 'Unseen Media Rhetoric',
    scorePercent: 78,
    effortIndex: 82,
    focusIntegrity: 94,
    activeMinutes: 34,
    expectedMinutes: 35,
    daysAgo: 11,
    revisionCount: 9,
    completionPercent: 100,
    responses: [
      { topic: 'Tone & Register', commandTerm: 'Analyse', maxMarks: 5, awardedMarks: 4 },
      { topic: 'Audience Effect', commandTerm: 'Evaluate', maxMarks: 5, awardedMarks: 4 },
    ],
  },
  {
    id: 'hist-3',
    subject: 'Physics',
    topic: 'Thermodynamics & Gas Laws',
    scorePercent: 44,
    effortIndex: 38,
    focusIntegrity: 68,
    activeMinutes: 6,
    expectedMinutes: 30,
    daysAgo: 6,
    revisionCount: 1,
    completionPercent: 50,
    responses: [
      { topic: 'Ideal Gas Law', commandTerm: 'Calculate', maxMarks: 4, awardedMarks: 1, errorTag: 'Forgot Kelvin conversion' },
      { topic: 'Entropy', commandTerm: 'Explain', maxMarks: 4, awardedMarks: 2, errorTag: 'No particle collision mechanism' },
    ],
  },
  {
    id: 'hist-4',
    subject: 'Mathematics',
    topic: 'Differential Calculus',
    scorePercent: 69,
    effortIndex: 79,
    focusIntegrity: 91,
    activeMinutes: 27,
    expectedMinutes: 30,
    daysAgo: 2,
    revisionCount: 7,
    completionPercent: 95,
    responses: [
      { topic: 'Chain Rule', commandTerm: 'Differentiate', maxMarks: 4, awardedMarks: 3 },
      { topic: 'Optimisation', commandTerm: 'Evaluate', maxMarks: 6, awardedMarks: 4, errorTag: 'Skipped boundary check' },
    ],
  },
];

const SAMPLE_CALIBRATION_PAIRS = [
  { aiPercent: 62, teacherPercent: 71 },
  { aiPercent: 74, teacherPercent: 82 },
  { aiPercent: 49, teacherPercent: 58 },
];

export function AdaptiveIntelligenceHub({
  userId,
  role = 'teacher',
  workspace,
  subjects = [],
  criteria = [],
  realAttempts = [],
  onInsertDraftQuestions,
  onSelectProctoringTier,
  initialSubTab = 'launch',
}: {
  userId: string;
  role?: 'teacher' | 'student';
  workspace?: WorkspaceClient;
  subjects?: any[];
  criteria?: any[];
  realAttempts?: any[];
  onInsertDraftQuestions?: (questions: any[], meta?: { title?: string; subject?: string; youtubeUrl?: string; proctoringTier?: ProctoringTier }) => void;
  onSelectProctoringTier?: (tier: ProctoringTier) => void;
  initialSubTab?: 'launch' | 'youtube' | 'media' | 'python' | 'toolkit';
}) {
  const [subTab, setSubTab] = useState<'launch' | 'youtube' | 'media' | 'python' | 'toolkit'>(initialSubTab);
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'info' | 'success' | 'error'>('info');

  // SDT Energy / Overwhelm Check-in & Live Daily Pulse
  const [energy, setEnergy] = useState<LearnerEnergyState>('steady');
  const [pulseSubject, setPulseSubject] = useState('Global Climate Policy & Economics');
  const [pulseBusy, setPulseBusy] = useState(false);
  const [pulseData, setPulseData] = useState<{ spark: string; sources: Array<{ title: string; uri: string }> } | null>(null);

  // Inclusive global language & regional accent
  const [langCode, setLangCode] = useState('en-GB');
  const selectedLang = useMemo(
    () => INCLUSIVE_LANGUAGES_AND_ACCENTS.find((l) => l.code === langCode) || INCLUSIVE_LANGUAGES_AND_ACCENTS[0],
    [langCode],
  );

  // YouTube Plugin state
  const [ytMode, setYtMode] = useState<'search' | 'url'>('search');
  const [ytUrl, setYtUrl] = useState('');
  const [ytQuery, setYtQuery] = useState('rhetorical devices persuasive documentary clip');
  const [ytSubject, setYtSubject] = useState('Language Acquisition');
  const [ytProgramme, setYtProgramme] = useState('IB MYP 4–5');
  const [ytStyle, setYtStyle] = useState('listening_comprehension');
  const [ytCount, setYtCount] = useState(5);
  const [ytBusy, setYtBusy] = useState(false);
  const [ytResult, setYtResult] = useState<any>(null);
  const [ytSources, setYtSources] = useState<Array<{ title: string; uri: string }>>([]);

  // Syllabus & Video Folder Parser state
  const [folderFiles, setFolderFiles] = useState<File[]>([]);
  const [selectedFileIndex, setSelectedFileIndex] = useState(0);
  const [syllabusPaste, setSyllabusPaste] = useState('');
  const [mediaSubject, setMediaSubject] = useState('Language & Literature');
  const [mediaBusy, setMediaBusy] = useState(false);
  const [mediaResult, setMediaResult] = useState<any>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const singleFileInputRef = useRef<HTMLInputElement | null>(null);

  // Opt-In Python Self-Adapting Trainer
  const consentKey = `papertrail:adaptive-consent:${userId}`;
  const [consentApproved, setConsentApproved] = useState<boolean>(() => Boolean(readLocalJson<boolean>(consentKey)));
  const [pyBusy, setPyBusy] = useState(false);
  const [pyReport, setPyReport] = useState<any>(() => readLocalJson<any>(`papertrail:adaptive-report:${userId}`));

  // Balanced Proctoring Middle Ground ("Guided Trust Mode")
  const [proctoringTier, setProctoringTier] = useState<ProctoringTier>(() => {
    const saved = readLocalJson<ProctoringTier>(`papertrail:proctor-tier:${userId}`);
    return saved && PROCTORING_TIERS[saved] ? saved : 'guided_trust';
  });
  const [gateSimResult, setGateSimResult] = useState<any>(null);

  const sdtRec = useMemo(() => {
    const avgScore = pyReport?.summary?.meanScorePercent;
    const avgEffort = pyReport?.summary?.meanEffortIndex;
    return buildSdtMomentumRecommendation(energy, avgScore, avgEffort);
  }, [energy, pyReport]);

  const handleToggleConsent = (next: boolean) => {
    setConsentApproved(next);
    writeLocalJson(consentKey, next);
    if (!next) {
      setNotice('Past-exam training consent revoked. Your attempts will not be sent to the adaptive trainer.');
      setNoticeTone('info');
    } else {
      setNotice('Consent approved. You can now run the self-adapting Python trainer anytime.');
      setNoticeTone('success');
    }
  };

  const handleChooseProctoringTier = (tier: ProctoringTier) => {
    setProctoringTier(tier);
    writeLocalJson(`papertrail:proctor-tier:${userId}`, tier);
    onSelectProctoringTier?.(tier);
    setGateSimResult(null);
  };

  const handleSimulateEffortGate = (scenario: 'rushed' | 'genuine') => {
    const sim = evaluateSubmissionEffortGate(
      scenario === 'rushed'
        ? {
            tier: proctoringTier,
            elapsedMinutes: 2.5,
            expectedMinutes: 30,
            questions: [
              { id: '1', label: '1', questionType: 'long', marks: 6, answerText: 'idk maybe heat' },
              { id: '2', label: '2', questionType: 'long', marks: 6, answerText: '' },
              { id: '3', label: '3', questionType: 'short', marks: 4, answerText: '' },
            ],
          }
        : {
            tier: proctoringTier,
            elapsedMinutes: 23,
            expectedMinutes: 30,
            questions: [
              {
                id: '1',
                label: '1',
                questionType: 'long',
                marks: 6,
                answerText:
                  'When temperature rises at constant volume, average kinetic energy of gas particles increases proportionally, so particles strike the container walls harder and more frequently; therefore pressure increases linearly with Kelvin temperature.',
              },
              {
                id: '2',
                label: '2',
                questionType: 'short',
                marks: 4,
                answerText: 'Converting 27 °C gives 300 K; applying P1/T1 = P2/T2 yields P2 = 120 kPa.',
              },
            ],
          },
    );
    setGateSimResult({ scenario, ...sim });
  };

  const handleFetchDailyPulse = async () => {
    setPulseBusy(true);
    setNotice('');
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/ai/daily-pulse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          subject: pulseSubject,
          energy,
          languageLabel: selectedLang.label,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data?.error || 'Could not fetch live real-world spark.');
      setPulseData({ spark: data.spark || '', sources: data.sources || [] });
    } catch (err: any) {
      setNotice(err?.message || 'Could not fetch live spark.');
      setNoticeTone('error');
    } finally {
      setPulseBusy(false);
    }
  };

  const handleRunYouTubePlugin = async (overrides?: {
    mode?: 'search' | 'url';
    query?: string;
    subject?: string;
    examStyle?: string;
    languageLabel?: string;
  }) => {
    setYtBusy(true);
    setNotice('');
    try {
      const mode = overrides?.mode ?? ytMode;
      const data = await runYouTubePlugin({
        mode,
        youtubeUrl: ytUrl.trim(),
        query: (overrides?.query ?? ytQuery).trim(),
        subject: overrides?.subject ?? ytSubject,
        programme: ytProgramme,
        languageLabel: overrides?.languageLabel ?? selectedLang.label,
        examStyle: overrides?.examStyle ?? ytStyle,
        count: ytCount,
        tuningDirectives: pyReport?.promptTuningDirectives || [],
      });
      setYtResult({
        ...data.result,
        youtubeUrl: data.youtubeUrl,
        videoMeta: data.videoMeta,
        verifiedClips: data.verifiedClips,
      });
      setYtSources(data.sources || []);
      const clipNote = data.verifiedClips?.length ? ` · ${data.verifiedClips.length} verified clip${data.verifiedClips.length === 1 ? '' : 's'}` : '';
      setNotice(`Generated ${(data.result?.questions || []).length} grounded questions${clipNote} in 1 click.`);
      setNoticeTone('success');
    } catch (err: any) {
      setNotice(err?.message || 'YouTube plugin failed.');
      setNoticeTone('error');
    } finally {
      setYtBusy(false);
    }
  };

  const handleLaunchRecipe = (recipe: (typeof ONE_CLICK_RECIPES)[number]) => {
    if (recipe.targetTab === 'python') {
      setSubTab('python');
      return;
    }
    setSubTab('youtube');
    setYtMode('search');
    setYtSubject(recipe.subject);
    setYtQuery(recipe.query);
    setYtStyle(recipe.examStyle);
    const chosenLang = recipe.languageCode
      ? INCLUSIVE_LANGUAGES_AND_ACCENTS.find((l) => l.code === recipe.languageCode) || selectedLang
      : selectedLang;
    if (recipe.languageCode) setLangCode(recipe.languageCode);
    void handleRunYouTubePlugin({
      mode: 'search',
      query: recipe.query,
      subject: recipe.subject,
      examStyle: recipe.examStyle,
      languageLabel: chosenLang.label,
    });
  };

  const handleFolderPicked = (filesList: FileList | null) => {
    if (!filesList || !filesList.length) return;
    const supported = Array.from(filesList).filter((f) =>
      /\.(pdf|docx|txt|md|csv|json|mp4|webm|mov|m4v|mp3|wav|m4a|ogg|png|jpg|jpeg|webp)$/i.test(f.name),
    );
    if (!supported.length) {
      setNotice('No supported syllabus documents or video/audio files were found in that folder.');
      setNoticeTone('error');
      return;
    }
    setFolderFiles(supported.slice(0, 60));
    setSelectedFileIndex(0);
    setNotice(`Loaded ${supported.length} resource file${supported.length === 1 ? '' : 's'} (ready for AI parsing).`);
    setNoticeTone('success');
  };

  const handleParseSelectedMediaOrSyllabus = async () => {
    const file = folderFiles[selectedFileIndex] || null;
    if (!file && syllabusPaste.trim().length < 25) {
      setNotice('Upload a syllabus/video folder file or paste at least a short syllabus outline.');
      setNoticeTone('error');
      return;
    }
    setMediaBusy(true);
    setNotice('');
    try {
      let textContent = syllabusPaste.trim();
      let base64Data = '';
      let mimeType = file?.type || 'text/plain';
      const filename = file?.name || 'pasted_syllabus.txt';

      if (file) {
        const lower = file.name.toLowerCase();
        if (/\.(mp4|webm|mov|m4v|mp3|wav|m4a|ogg|png|jpg|jpeg|webp)$/.test(lower)) {
          if (file.size > 14 * 1024 * 1024) {
            throw new Error('Video/audio clip exceeds 14 MB inline parse limit. Trim to a focused clip or use the YouTube plugin.');
          }
          base64Data = await readFileAsBase64(file);
          if (!mimeType) {
            mimeType = /\.(mp4|mov|m4v)$/.test(lower)
              ? 'video/mp4'
              : lower.endsWith('.webm')
                ? 'video/webm'
                : 'audio/mpeg';
          }
        } else if (lower.endsWith('.pdf') && file.size <= 10 * 1024 * 1024) {
          try {
            textContent = await extractStudyFileText(file);
          } catch {
            base64Data = await readFileAsBase64(file);
            mimeType = 'application/pdf';
          }
        } else {
          textContent = await extractStudyFileText(file);
        }
      }

      const headers = await getAuthHeaders();
      const resp = await fetch('/api/ai/parse-media-syllabus', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          filename,
          mimeType,
          textContent,
          base64Data,
          subject: mediaSubject,
          programme: ytProgramme,
          generateQuestions: true,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data?.error || 'Could not parse file.');
      setMediaResult(data.parsed);
      setNotice(`Parsed "${filename}" into ${(data.parsed?.units || []).length} structured units & exam questions.`);
      setNoticeTone('success');
    } catch (err: any) {
      setNotice(err?.message || 'Could not parse resource.');
      setNoticeTone('error');
    } finally {
      setMediaBusy(false);
    }
  };

  const handleRunPythonTrainer = async () => {
    if (!consentApproved) {
      setNotice('Please switch on the explicit opt-in consent toggle first.');
      setNoticeTone('error');
      return;
    }
    setPyBusy(true);
    setNotice('');
    try {
      const normalizedReal = (realAttempts || [])
        .filter((a) => a && typeof a.score_percent === 'number')
        .map((a, idx) => ({
          id: a.id || `real_${idx}`,
          subject: a.assessment?.subject_name || a.subject || 'General',
          topic: a.assessment?.topic || a.assessment?.title || 'Past Assessment',
          scorePercent: Number(a.score_percent ?? 60),
          effortIndex: Math.max(25, Math.min(100, 100 - Number(a.focus_loss_count || 0) * 8)),
          focusIntegrity: Math.max(20, 100 - Number(a.focus_loss_count || 0) * 10),
          activeMinutes: Number(a.assessment?.duration_minutes || 25) * 0.78,
          expectedMinutes: Number(a.assessment?.duration_minutes || 25),
          daysAgo: a.submitted_at
            ? Math.max(0, (Date.now() - new Date(a.submitted_at).getTime()) / (1000 * 60 * 60 * 24))
            : idx * 3,
          revisionCount: 4,
          completionPercent: 90,
        }));

      const payloadAttempts = normalizedReal.length >= 2 ? normalizedReal : SAMPLE_TRAINING_ATTEMPTS;
      const tasteEvents = readLocalJson<TasteSignalEvent[]>(paletteTasteStorageKey(userId)) || [];
      const tasteProfile = tasteEvents.length ? computePaletteTasteProfile(tasteEvents) : undefined;

      const headers = await getAuthHeaders();
      const resp = await fetch('/api/ai/adaptive-train', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          consentApproved: true,
          attempts: payloadAttempts,
          calibrationPairs: SAMPLE_CALIBRATION_PAIRS,
          paletteTaste: tasteProfile,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data?.error || 'Python adaptive training failed.');
      setPyReport(data);
      writeLocalJson(`papertrail:adaptive-report:${userId}`, data);
      if (data.summary?.inferredEnergyState) {
        setEnergy(data.summary.inferredEnergyState);
      }
      setNotice(
        `Python ${data.pythonVersion} trained on ${data.summary?.attemptsAnalyzed} attempts and ran a full self-audit.`,
      );
      setNoticeTone('success');
    } catch (err: any) {
      setNotice(err?.message || 'Python adaptive training failed.');
      setNoticeTone('error');
    } finally {
      setPyBusy(false);
    }
  };

  const folderCounts = useMemo(() => {
    let videos = 0;
    let audio = 0;
    let docs = 0;
    for (const f of folderFiles) {
      if (/\.(mp4|webm|mov|m4v)$/i.test(f.name)) videos += 1;
      else if (/\.(mp3|wav|m4a|ogg)$/i.test(f.name)) audio += 1;
      else docs += 1;
    }
    return { videos, audio, docs };
  }, [folderFiles]);

  return (
    <div className="page-stack adaptive-hub-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">ADAPTIVE AI &amp; MEDIA STUDIO</div>
          <h1>1-click exams, media parsing &amp; self-adapting engine</h1>
          <p>
            Zero-friction prompts, a real YouTube &amp; video/syllabus parser, balanced Guided Trust proctoring, and an
            opt-in Python engine that learns from your past exams and catches its own calibration drift.
          </p>
        </div>
        <div className="inclusive-lang-picker">
          <label className="sr-only" htmlFor="hub-lang-select">
            Language and regional accent
          </label>
          <Languages size={15} />
          <select
            id="hub-lang-select"
            value={langCode}
            onChange={(e) => setLangCode(e.target.value)}
            aria-label="Global language and regional accent"
          >
            {INCLUSIVE_LANGUAGES_AND_ACCENTS.map((opt) => (
              <option key={opt.code} value={opt.code}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {notice && (
        <Notice tone={noticeTone} onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}

      {/* Segmented sub-navigation */}
      <div className="study-lab-tabs" role="tablist" aria-label="Adaptive studio sections">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'launch'}
          className={subTab === 'launch' ? 'selected' : ''}
          onClick={() => setSubTab('launch')}
        >
          <Zap size={15} /> 1-Click Launch &amp; Momentum
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'youtube'}
          className={subTab === 'youtube' ? 'selected' : ''}
          onClick={() => setSubTab('youtube')}
        >
          <PlayCircle size={15} /> YouTube Plugin
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'media'}
          className={subTab === 'media' ? 'selected' : ''}
          onClick={() => setSubTab('media')}
        >
          <FolderUp size={15} /> Syllabus &amp; Video Folders
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'python'}
          className={subTab === 'python' ? 'selected' : ''}
          onClick={() => setSubTab('python')}
        >
          <Brain size={15} /> Python Trainer &amp; Trust Mode
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'toolkit'}
          className={subTab === 'toolkit' ? 'selected' : ''}
          onClick={() => setSubTab('toolkit')}
        >
          <Sparkles size={15} /> AI Power Toolkit
        </button>
      </div>

      {/* TAB 1: 1-Click Synced Blueprint Generator & SDT Motivation */}
      {subTab === 'launch' && (
        <div className="page-stack">
          <BlueprintPaperStudio
            workspace={workspace}
            subjects={subjects}
            criteria={criteria}
            languageLabel={selectedLang.label}
            onInsertDraftQuestions={onInsertDraftQuestions}
          />
          <section className="section-card">
            <div className="section-heading">
              <div>
                <div className="eyebrow">OPTIONAL SESSION PACING</div>
                <h2>Choose a session pace</h2>
                <p>
                  Pick how compact or rigorous you want the next practice set to be.
                </p>
              </div>
              <span className="row-metric">
                {sdtRec.suggestedMinutes} min · {sdtRec.suggestedQuestionCount} Qs
              </span>
            </div>

            <div className="energy-selector-grid" role="radiogroup" aria-label="Preferred session pace">
              {(
                [
                  ['overwhelmed', 'Short & guided', 'Break into 2–3 quick steps'],
                  ['stretched', 'Light review', 'Worked examples & clear hints'],
                  ['steady', 'Standard set', 'Balanced topic practice'],
                  ['in_flow', 'Stretch set', 'Unfamiliar higher-band items'],
                ] as const
              ).map(([id, title, sub]) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={energy === id}
                  className={'energy-option-btn ' + (energy === id ? 'selected' : '')}
                  onClick={() => setEnergy(id)}
                >
                  <strong>{title}</strong>
                  <small>{sub}</small>
                </button>
              ))}
            </div>

            <div className="sdt-recommendation-strip">
              <div>
                <strong>{sdtRec.headline}</strong>
                <p>{sdtRec.psychologyNote}</p>
              </div>
              <div className="sdt-rec-meta">
                <span>
                  {sdtRec.suggestedMinutes} min · {sdtRec.suggestedQuestionCount} Qs · {sdtRec.suggestedDifficulty}
                </span>
                <Button
                  type="button"
                  onClick={() => {
                    setYtCount(sdtRec.suggestedQuestionCount);
                    setSubTab(energy === 'overwhelmed' ? 'python' : 'youtube');
                  }}
                >
                  {sdtRec.primaryActionLabel} <ArrowRight size={14} />
                </Button>
              </div>
            </div>
          </section>

          {/* Built-in 1-click recipes */}
          <section className="section-card">
            <div className="section-heading">
              <div>
                <div className="eyebrow">ZERO-FRICTION RECIPES</div>
                <h2>Build an exam in one click</h2>
                <p>Skip manual prompt engineering — pick a curated workflow tuned to {selectedLang.label}.</p>
              </div>
            </div>
            <div className="recipe-card-grid">
              {ONE_CLICK_RECIPES.map((rec) => (
                <button
                  key={rec.id}
                  type="button"
                  className="recipe-card-btn"
                  onClick={() => handleLaunchRecipe(rec)}
                >
                  <div className="recipe-card-top">
                    <strong>{rec.title}</strong>
                    <span className="row-metric">{rec.timeLabel}</span>
                  </div>
                  <p>{rec.detail}</p>
                  <span className="recipe-card-go">
                    Launch workflow <ArrowRight size={13} />
                  </span>
                </button>
              ))}
            </div>
          </section>

          {/* Live Google Search-grounded Daily Real-World Spark */}
          <section className="section-card">
            <div className="section-heading">
              <div>
                <div className="eyebrow">FRESH DATA · GOOGLE SEARCH GROUNDED</div>
                <h2>Today&apos;s real-world spark</h2>
                <p>
                  Connect what you study to something actually happening right now — never stale textbook filler.
                </p>
              </div>
            </div>
            <div className="inline-form" style={{ marginTop: 12 }}>
              <input
                type="text"
                aria-label="Subject for real-world spark"
                value={pulseSubject}
                onChange={(e) => setPulseSubject(e.target.value)}
                placeholder="e.g. IB Biology CRISPR, Modern Spanish Cinema, Macroeconomics inflation…"
              />
              <Button type="button" onClick={() => void handleFetchDailyPulse()} disabled={pulseBusy}>
                <Globe size={14} /> {pulseBusy ? 'Searching…' : 'Get live spark'}
              </Button>
            </div>
            {pulseData && (
              <div className="pulse-result-box">
                <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{pulseData.spark}</p>
                {pulseData.sources.length > 0 && (
                  <div className="pulse-sources-line">
                    {pulseData.sources.map((s) => (
                      <a key={s.uri} href={s.uri} target="_blank" rel="noreferrer noopener">
                        {s.title} <ExternalLink size={11} />
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 5: Advanced AI Power Toolkit */}
      {subTab === 'toolkit' && (
        <AdvancedAiToolkit
          onInsertDraftQuestions={onInsertDraftQuestions}
          canUseTeacherTools={role !== 'student'}
        />
      )}

      {/* TAB 2: YouTube Plugin (Language Acquisition / Lang & Lit / All Subjects) */}
      {subTab === 'youtube' && (
        <section className="section-card">
          <div className="section-heading">
            <div>
              <div className="eyebrow">YOUTUBE &amp; SEARCH EXAM PLUGIN</div>
              <h2>Turn any YouTube clip into a grounded exam</h2>
              <p>
                Built for Language Acquisition, Language &amp; Literature, Humanities, and Science — with full respect
                for <strong>{selectedLang.accent}</strong> ({selectedLang.culturalNote}).
              </p>
            </div>
            <div className="segmented-inline">
              <button
                type="button"
                className={ytMode === 'search' ? 'active' : ''}
                onClick={() => setYtMode('search')}
              >
                <Search size={13} /> Discover clips
              </button>
              <button
                type="button"
                className={ytMode === 'url' ? 'active' : ''}
                onClick={() => setYtMode('url')}
              >
                <PlayCircle size={13} /> Paste URL
              </button>
            </div>
          </div>

          <div className="form-grid" style={{ marginTop: 14 }}>
            {ytMode === 'url' ? (
              <Field label="YouTube video link" hint="Verified youtube.com or youtu.be URL only.">
                <input
                  type="url"
                  value={ytUrl}
                  onChange={(e) => setYtUrl(e.target.value)}
                  placeholder="https://www.youtube.com/watch?v=..."
                />
              </Field>
            ) : (
              <Field label="Topic or cultural theme" hint="Uses live Google Search grounding to find real clips.">
                <input
                  type="text"
                  value={ytQuery}
                  onChange={(e) => setYtQuery(e.target.value)}
                  placeholder="e.g. climate activism speech, Mexican street food interview…"
                />
              </Field>
            )}
            <Field label="Subject">
              <input
                type="text"
                value={ytSubject}
                onChange={(e) => setYtSubject(e.target.value)}
                placeholder="Language Acquisition, Lang & Lit, Biology…"
              />
            </Field>
            <Field label="Exam format">
              <select value={ytStyle} onChange={(e) => setYtStyle(e.target.value)}>
                <option value="listening_comprehension">Listening &amp; Viewing Comprehension (Lang Acq)</option>
                <option value="lang_lit_paper1">Rhetorical &amp; Media Analysis (Lang &amp; Lit Paper 1)</option>
                <option value="oral_individual">Individual Oral (IO) Prep &amp; Global Issue</option>
                <option value="concept_transfer">STEM / Humanities Concept Transfer</option>
              </select>
            </Field>
            <Field label="Programme &amp; question count">
              <div style={{ display: 'flex', gap: 8 }}>
                <select value={ytProgramme} onChange={(e) => setYtProgramme(e.target.value)}>
                  <option value="IB MYP 4–5">IB MYP 4–5</option>
                  <option value="IB DP SL">IB DP SL</option>
                  <option value="IB DP HL">IB DP HL</option>
                  <option value="Cambridge IGCSE">Cambridge IGCSE</option>
                  <option value="CBSE Class 10–12">CBSE Class 10–12</option>
                </select>
                <input
                  type="number"
                  min={2}
                  max={12}
                  value={ytCount}
                  onChange={(e) => setYtCount(Math.max(2, Math.min(12, Number(e.target.value) || 5)))}
                  style={{ width: 82 }}
                  aria-label="Question count"
                />
              </div>
            </Field>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <Button type="button" onClick={() => void handleRunYouTubePlugin()} disabled={ytBusy}>
              <Sparkles size={15} /> {ytBusy ? 'Building grounded exam…' : 'Generate 1-click YouTube exam'}
            </Button>
            {pyReport?.promptTuningDirectives?.length > 0 && (
              <span className="row-metric">
                Auto-applying {pyReport.promptTuningDirectives.length} learned Python tuning weights
              </span>
            )}
          </div>

          {ytResult && (
            <div className="plugin-output-stack">
              <div className="divider" />
              <div className="section-heading">
                <div>
                  <h3>{ytResult.title}</h3>
                  <p>{ytResult.videoSummary}</p>
                </div>
                {onInsertDraftQuestions && (
                  <Button
                    type="button"
                    onClick={() =>
                      onInsertDraftQuestions(
                        (ytResult.questions || []).map((q: any) => ({
                          ...q,
                          youtube_url: q.youtube_url || ytResult.youtubeUrl || '',
                          source: q.source || ytResult.videoSummary || '',
                        })),
                        {
                          title: ytResult.title,
                          subject: ytSubject,
                          youtubeUrl: ytResult.youtubeUrl || '',
                          proctoringTier,
                        },
                      )
                    }
                  >
                    <FilePlus2 size={14} /> Open in Paper Builder
                  </Button>
                )}
              </div>

              {ytResult.videoMeta && (
                <div className="tip-strip">
                  <div className="tip-icon">
                    <CheckCircle2 size={16} />
                  </div>
                  <div>
                    <strong>Verified clip · {ytResult.videoMeta.title}</strong>
                    <span>
                      {ytResult.videoMeta.channelTitle} ·{' '}
                      <a href={ytResult.videoMeta.watchUrl} target="_blank" rel="noreferrer noopener">
                        Open on YouTube <ExternalLink size={11} />
                      </a>
                    </span>
                  </div>
                </div>
              )}

              {ytResult.accentAndRegisterNotes && (
                <div className="tip-strip">
                  <div className="tip-icon">
                    <Compass size={16} />
                  </div>
                  <div>
                    <strong>Accent &amp; cultural register notes ({selectedLang.label})</strong>
                    <span>{ytResult.accentAndRegisterNotes}</span>
                  </div>
                </div>
              )}

              {Array.isArray(ytResult.recommendedClips) && ytResult.recommendedClips.length > 0 && (
                <div className="plugin-clips-list">
                  <div className="eyebrow">DISCOVERED YOUTUBE CLIPS</div>
                  {ytResult.recommendedClips.map((c: any) => (
                    <div key={c.url} className="quota-list-row">
                      <div>
                        <strong>
                          {c.title}
                          {c.verified && <span className="yt-verified-pill">VERIFIED</span>}
                        </strong>
                        <small>
                          {c.channelTitle ? `${c.channelTitle} · ` : ''}
                          {c.whyUseful}
                        </small>
                      </div>
                      <a className="text-button" href={c.url} target="_blank" rel="noreferrer noopener">
                        Watch <ExternalLink size={12} />
                      </a>
                    </div>
                  ))}
                </div>
              )}

              {Array.isArray(ytResult.keyVocabulary) && ytResult.keyVocabulary.length > 0 && (
                <div>
                  <div className="eyebrow" style={{ marginBottom: 6 }}>
                    KEY VOCABULARY &amp; IDIOMS
                  </div>
                  <div className="vocab-clean-list">
                    {ytResult.keyVocabulary.map((v: any, idx: number) => (
                      <div key={idx} className="vocab-clean-row">
                        <strong>{v.term}</strong>
                        <span className="muted">{v.meaning}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="plugin-questions-preview">
                <div className="eyebrow" style={{ marginBottom: 8 }}>
                  GENERATED QUESTIONS ({(ytResult.questions || []).length})
                </div>
                {(ytResult.questions || []).map((q: any, idx: number) => (
                  <div key={idx} className="plugin-q-row">
                    <div className="plugin-q-head">
                      <strong>
                        Q{q.label || idx + 1} · {q.question_type}
                      </strong>
                      <span className="row-metric">
                        {q.marks} marks {q.bloom_level ? `· ${q.bloom_level}` : ''}
                      </span>
                    </div>
                    <p>{q.prompt}</p>
                    {q.source && (
                      <small className="muted" style={{ display: 'block', whiteSpace: 'pre-wrap' }}>
                        Stimulus: {String(q.source).slice(0, 240)}
                        {String(q.source).length > 240 ? '…' : ''}
                      </small>
                    )}
                    {Array.isArray(q.options) && q.options.length > 0 && (
                      <small className="muted" style={{ display: 'block' }}>
                        {q.options.map((opt: string, oi: number) => `${String.fromCharCode(65 + oi)}. ${opt}`).join('  ·  ')}
                      </small>
                    )}
                    {q.coach_tip && <small className="muted">Breakthrough tip: {q.coach_tip}</small>}
                  </div>
                ))}
              </div>

              {ytSources.length > 0 && (
                <div className="pulse-sources-line">
                  <span className="muted">Sources:</span>
                  {ytSources.map((s) => (
                    <a key={s.uri} href={s.uri} target="_blank" rel="noreferrer noopener">
                      {s.title} <ExternalLink size={11} />
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: Syllabus Format & Video/Audio Folder Parser */}
      {subTab === 'media' && (
        <section className="section-card">
          <div className="section-heading">
            <div>
              <div className="eyebrow">MULTIMODAL RESOURCE PARSER</div>
              <h2>Upload a syllabus or full video resource folder</h2>
              <p>
                Drop an entire folder containing lesson videos (MP4/WebM), audio clips (MP3/WAV), PDFs, DOCX, or
                syllabus tables. AI extracts units, objectives, timestamps, and exam questions.
              </p>
            </div>
          </div>

          <div className="folder-upload-actions">
            <input
              ref={folderInputRef}
              type="file"
              multiple
              webkitdirectory=""
              style={{ display: 'none' }}
              onChange={(e) => handleFolderPicked(e.target.files)}
            />
            <input
              ref={singleFileInputRef}
              type="file"
              multiple
              accept=".pdf,.docx,.txt,.md,.csv,.json,video/mp4,video/webm,audio/*"
              style={{ display: 'none' }}
              onChange={(e) => handleFolderPicked(e.target.files)}
            />
            <Button type="button" onClick={() => folderInputRef.current?.click()}>
              <FolderUp size={15} /> Upload resource folder
            </Button>
            <Button type="button" variant="secondary" onClick={() => singleFileInputRef.current?.click()}>
              <Upload size={15} /> Pick syllabus / video files
            </Button>
            {folderFiles.length > 0 && (
              <span className="row-metric">
                {folderCounts.docs} docs · {folderCounts.videos} videos · {folderCounts.audio} audio
              </span>
            )}
          </div>

          {folderFiles.length > 0 && (
            <div className="folder-file-list">
              {folderFiles.map((f, idx) => {
                const isVid = /\.(mp4|webm|mov|m4v)$/i.test(f.name);
                return (
                  <button
                    key={`${f.name}-${idx}`}
                    type="button"
                    className={'folder-file-item ' + (idx === selectedFileIndex ? 'selected' : '')}
                    onClick={() => setSelectedFileIndex(idx)}
                  >
                    {isVid ? <Video size={14} /> : <FilePlus2 size={14} />}
                    <span className="folder-file-name">
                      {(f as any).webkitRelativePath || f.name}
                    </span>
                    <small>{(f.size / (1024 * 1024)).toFixed(1)} MB</small>
                  </button>
                );
              })}
            </div>
          )}

          <div className="form-grid" style={{ marginTop: 14 }}>
            <Field label="Subject context">
              <input
                type="text"
                value={mediaSubject}
                onChange={(e) => setMediaSubject(e.target.value)}
                placeholder="e.g. IB Biology HL, Spanish B, World History"
              />
            </Field>
            <Field label="Or paste syllabus outline directly">
              <textarea
                rows={3}
                value={syllabusPaste}
                onChange={(e) => setSyllabusPaste(e.target.value)}
                placeholder="Paste unit names, assessment objectives, or weighting table…"
              />
            </Field>
          </div>

          <Button type="button" onClick={() => void handleParseSelectedMediaOrSyllabus()} disabled={mediaBusy}>
            <Sparkles size={15} />{' '}
            {mediaBusy
              ? 'Parsing with multimodal AI…'
              : folderFiles[selectedFileIndex]
                ? `Parse "${folderFiles[selectedFileIndex].name}"`
                : 'Parse pasted syllabus'}
          </Button>

          {mediaResult && (
            <div className="plugin-output-stack">
              <div className="divider" />
              <div className="section-heading">
                <div>
                  <h3>{mediaResult.title}</h3>
                  <p>
                    {mediaResult.resourceKind} · {mediaResult.examFormatDetected}
                  </p>
                </div>
                {onInsertDraftQuestions && (mediaResult.questions || []).length > 0 && (
                  <Button
                    type="button"
                    onClick={() =>
                      onInsertDraftQuestions(mediaResult.questions, {
                        title: mediaResult.title,
                        subject: mediaSubject,
                        proctoringTier,
                      })
                    }
                  >
                    <FilePlus2 size={14} /> Turn into exam paper
                  </Button>
                )}
              </div>
              <p>{mediaResult.summary}</p>
              {(mediaResult.units || []).length > 0 && (
                <div className="recipe-card-grid">
                  {mediaResult.units.map((u: any, idx: number) => (
                    <div key={idx} className="unit-extract-card">
                      <strong>{u.name}</strong>
                      <p className="muted" style={{ fontSize: 12, margin: '4px 0 6px' }}>
                        {(u.objectives || []).slice(0, 3).join(' · ')}
                      </p>
                      <small className="muted">Key terms: {(u.keyTerms || []).slice(0, 6).join(', ')}</small>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* TAB 4: Opt-In Python Self-Adapting Trainer + Balanced Proctoring Middle Ground */}
      {subTab === 'python' && (
        <div className="page-stack">
          <section className="section-card">
            <div className="section-heading">
              <div>
                <div className="eyebrow">SELF-ADAPTING PYTHON ENGINE · OPT-IN ONLY</div>
                <h2>Train AI on past tests &amp; audit its own errors</h2>
                <p>
                  Runs server-side Python ridge regression, Ebbinghaus memory-retention curves, and a self-audit that
                  catches grading drift, difficulty overshoot, and low-effort patterns.
                </p>
              </div>
              <Toggle
                label="Approve training on my past tests"
                checked={consentApproved}
                onChange={handleToggleConsent}
              />
            </div>

            <div className="taste-summary-bar" style={{ marginTop: 12 }}>
              <div className="taste-summary-copy">
                <ShieldCheck size={16} />
                <span>
                  Consent status: <strong>{consentApproved ? 'Approved (opt-in active)' : 'Off (paused)'}</strong> ·{' '}
                  {realAttempts.length >= 2
                    ? `${realAttempts.length} workspace attempts ready`
                    : 'Using 4 sample diagnostic attempts until you submit 2+ graded tests'}
                </span>
              </div>
              <Button
                type="button"
                onClick={() => void handleRunPythonTrainer()}
                disabled={!consentApproved || pyBusy}
              >
                <Activity size={15} /> {pyBusy ? 'Running Python…' : 'Run Python self-audit & train'}
              </Button>
            </div>

            {pyReport?.summary && (
              <div className="plugin-output-stack">
                <div className="stat-grid">
                  <div className="stat-card">
                    <div className="stat-top">Mean Mastery</div>
                    <strong>{pyReport.summary.meanScorePercent}%</strong>
                    <small>Trend {pyReport.summary.scoreTrendDelta >= 0 ? '+' : ''}{pyReport.summary.scoreTrendDelta}%</small>
                  </div>
                  <div className="stat-card">
                    <div className="stat-top">Effort Index</div>
                    <strong>{pyReport.summary.meanEffortIndex}%</strong>
                    <small>Focus {pyReport.summary.meanFocusIntegrity}%</small>
                  </div>
                  <div className="stat-card">
                    <div className="stat-top">Overwhelm Index</div>
                    <strong>{pyReport.summary.overwhelmIndex}/100</strong>
                    <small>State: {pyReport.summary.inferredEnergyState}</small>
                  </div>
                  <div className="stat-card">
                    <div className="stat-top">AI Grading Drift</div>
                    <strong>
                      {pyReport.summary.aiCalibrationBiasPct >= 0 ? '+' : ''}
                      {pyReport.summary.aiCalibrationBiasPct}%
                    </strong>
                    <small>Python {pyReport.pythonVersion}</small>
                  </div>
                </div>

                {/* Caught Self-Audit Issues */}
                <div>
                  <div className="eyebrow" style={{ marginBottom: 8 }}>
                    SELF-AUDIT · CAUGHT ERRORS &amp; AUTO-IMPROVEMENTS
                  </div>
                  <div className="audit-issue-list">
                    {(pyReport.selfAuditIssues || []).map((iss: any, i: number) => (
                      <div key={i} className="audit-issue-row">
                        {iss.severity === 'ok' ? (
                          <CheckCircle2 size={16} style={{ color: 'var(--green)', flexShrink: 0 }} />
                        ) : (
                          <AlertTriangle
                            size={16}
                            style={{
                              color: iss.severity === 'high' ? 'var(--danger)' : 'var(--warning)',
                              flexShrink: 0,
                            }}
                          />
                        )}
                        <div>
                          <strong>{iss.title}</strong>
                          <p className="muted" style={{ margin: '2px 0 4px', fontSize: 12 }}>
                            {iss.detail}
                          </p>
                          <small style={{ color: 'var(--action-strong)', fontWeight: 600 }}>
                            Auto-adjustment: {iss.autoFix}
                          </small>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Topic Retention Table */}
                {(pyReport.topicProfiles || []).length > 0 && (
                  <div>
                    <div className="eyebrow" style={{ marginBottom: 8 }}>
                      TOPIC MASTERY &amp; FORGETTING-CURVE RETENTION
                    </div>
                    <div className="quota-audit-scroll">
                      <table className="quota-audit-table">
                        <thead>
                          <tr>
                            <th>Topic</th>
                            <th>Raw Score</th>
                            <th>Retention</th>
                            <th>Effective</th>
                            <th>Priority</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pyReport.topicProfiles.map((t: any) => (
                            <tr key={t.topic}>
                              <td>
                                <strong>{t.topic}</strong>
                              </td>
                              <td style={{ fontVariantNumeric: 'tabular-nums' }}>{t.rawMastery}%</td>
                              <td style={{ fontVariantNumeric: 'tabular-nums' }}>{t.memoryRetentionPct}%</td>
                              <td style={{ fontVariantNumeric: 'tabular-nums' }}>{t.effectiveMastery}%</td>
                              <td
                                className={
                                  t.status === 'priority_drill'
                                    ? 'status-label time_up'
                                    : t.status === 'reinforce'
                                      ? 'status-label in_progress'
                                      : 'status-label open'
                                }
                              >
                                {t.status === 'priority_drill'
                                  ? 'Priority drill'
                                  : t.status === 'reinforce'
                                    ? 'Reinforce'
                                    : 'Mastered'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                <div className="tip-strip">
                  <div className="tip-icon">
                    <Brain size={16} />
                  </div>
                  <div>
                    <strong>Recommended next exam: {pyReport.recommendedExam?.title}</strong>
                    <span>
                      {pyReport.recommendedExam?.questionCount} questions ·{' '}
                      {pyReport.recommendedExam?.durationMinutes} min · difficulty{' '}
                      {pyReport.recommendedExam?.difficulty} · {pyReport.summary.motivationNote}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Balanced Proctoring Middle Ground ("Guided Trust Mode") */}
          <section className="section-card">
            <div className="section-heading">
              <div>
                <div className="eyebrow">BALANCED INTEGRITY &amp; EFFORT</div>
                <h2>Default proctoring middle ground</h2>
                <p>
                  Unproctored tests invite cheating; rigid locks invite students to hand in blank low-effort scripts.{' '}
                  <strong>Guided Trust</strong> bridges both with soft focus tracking, a Minimum Effort Gate, and a
                  1-sentence reasoning spot-check.
                </p>
              </div>
            </div>

            <div className="trust-tier-grid" role="radiogroup" aria-label="Proctoring mode">
              {(['open_practice', 'guided_trust', 'strict_proctored'] as ProctoringTier[]).map((tierId) => {
                const spec = PROCTORING_TIERS[tierId];
                const active = proctoringTier === tierId;
                return (
                  <button
                    key={tierId}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={'trust-tier-card ' + (active ? 'selected' : '')}
                    onClick={() => handleChooseProctoringTier(tierId)}
                  >
                    <div className="trust-tier-top">
                      <strong>{spec.label}</strong>
                      {tierId === 'guided_trust' && <span className="status-label open">Recommended</span>}
                    </div>
                    <p>{spec.summary}</p>
                    <small className="muted">
                      Min completion: {spec.minCompletionPercent}% ·{' '}
                      {spec.authenticitySpotCheck ? '1-Q reasoning check' : spec.focusLockEnabled ? 'Hard lock + SEB' : 'No locks'}
                    </small>
                  </button>
                );
              })}
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
              <Button type="button" variant="secondary" onClick={() => handleSimulateEffortGate('rushed')}>
                Test gate on rushed blank script
              </Button>
              <Button type="button" variant="secondary" onClick={() => handleSimulateEffortGate('genuine')}>
                Test gate on genuine effort script
              </Button>
            </div>

            {gateSimResult && (
              <div
                className={'notice ' + (gateSimResult.ready ? 'success' : 'warning')}
                style={{ marginTop: 12, marginBottom: 0, flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}
              >
                <strong>
                  {gateSimResult.effortVerdict} · {gateSimResult.completionPercent}% answered
                </strong>
                <span>{gateSimResult.coachingMessage}</span>
                {gateSimResult.spotCheckQuestion && (
                  <small>
                    Authenticity spot-check: {gateSimResult.spotCheckQuestion.promptReason}
                  </small>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
