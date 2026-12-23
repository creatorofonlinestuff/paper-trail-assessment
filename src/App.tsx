import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { AlertTriangle, ArrowRight, BookOpen, X } from 'lucide-react';
import { auth } from './lib/firebase';
import {
  InMemoryCloudSession,
  SessionMode,
  consumeSebHandoff,
  createWorkspaceClient,
  getInMemoryAuthSession,
  setInMemoryAuthSession,
  signOutActiveSession,
  subscribeInMemoryAuth,
} from './lib/cloudClient';
import { isRunningInSeb } from './lib/sebUtils';
import { demoMode, sb } from './lib/supabaseClient';
import {
  DISPLAY_DEFAULTS,
  displayPreferencesKey,
  normalizePalette,
  readLocalJson,
  saveDisplayPreferences,
  withTimeout,
} from './lib/storageUtils';
import { applyCustomPaletteToDom } from './lib/customPaletteEngine';
import {
  clearPersistedActiveTheme,
  persistActiveThemeLocally,
  readPersistedActiveTheme,
  type PersistedCustomTheme,
} from './lib/themePersistenceEngine';
import {
  classifyWorkspaceError,
  parseUrlAssessmentCode,
} from './lib/paperUtils';
import { clearExamStorage, readPreferredView, writePreferredView } from './utils/resetSession';
import { readWorkspaceSnapshot, saveWorkspaceSnapshot } from './lib/storage/workspaceSnapshot';
import type { QueuedChatbotPrompt } from './components/AIChatbot';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PapertrailLogo, WorkspaceLoadingScreen } from './components/PapertrailBrand';
import { Button } from './components/ui/Button';
import {
  type ShortcutActionId,
  type ShortcutConfigMap,
  isEditableTarget,
  loadShortcutConfig,
  matchShortcutAction,
  saveShortcutConfig,
} from './lib/shortcutManager';

// Portal-level code splitting: the sign-in screen no longer downloads the
// entire teacher and student workspaces before it can paint.
const TeacherPortal = lazy(() =>
  import('./components/TeacherPortal').then((module) => ({ default: module.TeacherPortal })),
);
const StudentPortal = lazy(() =>
  import('./components/StudentPortal').then((module) => ({ default: module.StudentPortal })),
);
// The development preview pulls in dozens of heavy studios; it must never sit
// in the production entry chunk.
const NextTierPreview = lazy(() =>
  import('./components/NextTierPreview').then((module) => ({ default: module.NextTierPreview })),
);
const AIChatbot = lazy(() =>
  import('./components/AIChatbot').then((module) => ({ default: module.AIChatbot })),
);
const ShortcutsHelpModal = lazy(() =>
  import('./components/ShortcutsHelpModal').then((module) => ({ default: module.ShortcutsHelpModal })),
);
const AuthPage = lazy(() =>
  import('./components/AuthView').then((module) => ({ default: module.AuthPage })),
);
const PasswordRecovery = lazy(() =>
  import('./components/AuthView').then((module) => ({ default: module.PasswordRecovery })),
);
const TeacherClaimScreen = lazy(() =>
  import('./components/AuthView').then((module) => ({ default: module.TeacherClaimScreen })),
);
const SebCodeGate = lazy(() =>
  import('./components/SebKioskView').then((module) => ({ default: module.SebCodeGate })),
);
const SebKioskBar = lazy(() =>
  import('./components/SebKioskView').then((module) => ({ default: module.SebKioskBar })),
);
const SebQuitDialog = lazy(() =>
  import('./components/SebKioskView').then((module) => ({ default: module.SebQuitDialog })),
);

export default function App() {
  const [firebaseReady, setFirebaseReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<any>(null);
  const [memorySession, setMemorySession] = useState<InMemoryCloudSession | null>(() => getInMemoryAuthSession());
  const [sbReady, setSbReady] = useState(false);
  const [sbSession, setSbSession] = useState<any>(null);

  const [profile, setProfile] = useState<any>(null);
  const [teacherExists, setTeacherExists] = useState<boolean | null>(null);
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const [practiceMode, setPracticeMode] = useState(false);
  const [practiceAssessment, setPracticeAssessment] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [profileIssue, setProfileIssue] = useState('');
  const [profileRetry, setProfileRetry] = useState(0);

  const [chatbotOpen, setChatbotOpen] = useState(false);
  const [chatbotDraft, setChatbotDraft] = useState<{ nonce: number; questions: any[] } | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [shortcutConfig, setShortcutConfig] = useState<ShortcutConfigMap>(() => loadShortcutConfig());
  const [palette, setPalette] = useState<string>(DISPLAY_DEFAULTS.palette);
  const [quotaBanner, setQuotaBanner] = useState(false);
  const [readingRulerOn, setReadingRulerOn] = useState(false);
  const [rulerY, setRulerY] = useState<number>(240);

  const updateShortcutConfig = (next: ShortcutConfigMap) => {
    setShortcutConfig(next);
    saveShortcutConfig(next);
  };

  useEffect(() => {
    const onOpenShortcutsEvent = () => setShortcutsOpen(true);
    window.addEventListener('papertrail:open-shortcuts', onOpenShortcutsEvent);
    return () => window.removeEventListener('papertrail:open-shortcuts', onOpenShortcutsEvent);
  }, []);

  useEffect(() => {
    const runGlobalAction = (action: ShortcutActionId) => {
      if (action === 'open_shortcuts') {
        setShortcutsOpen((prev) => !prev);
      } else if (action === 'open_chatbot') {
        setChatbotOpen((prev) => !prev);
      } else if (action === 'open_palette') {
        window.dispatchEvent(new CustomEvent('papertrail:open-palette-studio'));
      } else if (action === 'switch_view') {
        if (profile?.role === 'teacher') {
          setPracticeMode((prev) => {
            const next = !prev;
            writePreferredView(next ? 'student' : 'teacher');
            return next;
          });
        }
      } else if (action === 'toggle_sidebar') {
        window.dispatchEvent(new CustomEvent('papertrail:toggle-sidebar'));
      } else if (action === 'toggle_theme') {
        const currentDark = /night|midnight|obsidian|charcoal|dark/i.test(palette);
        const nextPalette = currentDark ? 'espresso-gold' : 'midnight-ink';
        setPalette(nextPalette);
        try {
          document.documentElement.setAttribute('data-palette', nextPalette);
        } catch {}
      }
    };

    const onCustomShortcut = (evt: Event) => {
      const action = (evt as CustomEvent<{ action?: ShortcutActionId }>)?.detail?.action;
      if (action) runGlobalAction(action);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isRunningInSeb()) return;
      if (e.key === 'Escape') {
        if (shortcutsOpen) {
          setShortcutsOpen(false);
          return;
        }
        if (chatbotOpen) {
          setChatbotOpen(false);
          return;
        }
        return;
      }
      if (isEditableTarget(e.target)) return;
      const action = matchShortcutAction(shortcutConfig, e);
      if (!action) return;
      e.preventDefault();
      if (
        action === 'open_shortcuts' ||
        action === 'open_chatbot' ||
        action === 'open_palette' ||
        action === 'switch_view' ||
        action === 'toggle_sidebar' ||
        action === 'toggle_theme'
      ) {
        runGlobalAction(action);
      } else {
        window.dispatchEvent(new CustomEvent('papertrail:shortcut', { detail: { action } }));
      }
    };

    window.addEventListener('papertrail:shortcut', onCustomShortcut);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('papertrail:shortcut', onCustomShortcut);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [shortcutConfig, shortcutsOpen, chatbotOpen, profile?.role, palette]);
  const urlJoinCode = useMemo(
    () => (typeof window !== 'undefined' ? parseUrlAssessmentCode(window.location.search) : ''),
    [],
  );
  const sebMode = useMemo(() => isRunningInSeb(), []);
  const [sebQuitOpen, setSebQuitOpen] = useState(false);
  const [sebAutoStart, setSebAutoStart] = useState(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return params.get('autostart') === '1' || params.has('seb_ticket');
  });
  const [chatbotQueuedPrompt, setChatbotQueuedPrompt] = useState<QueuedChatbotPrompt | null>(null);

  useEffect(() => {
    const syncPrefs = (ev?: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      if (detail && typeof detail.readingRuler === 'boolean') {
        setReadingRulerOn(detail.readingRuler);
      } else {
        setReadingRulerOn(document.documentElement.dataset.appReadingRuler === 'on');
      }
    };
    syncPrefs();
    window.addEventListener('papertrail:display-prefs', syncPrefs);
    return () => window.removeEventListener('papertrail:display-prefs', syncPrefs);
  }, []);

  useEffect(() => {
    if (!readingRulerOn) return;
    const onMove = (e: PointerEvent) => {
      setRulerY(Math.max(24, Math.min(window.innerHeight - 24, e.clientY)));
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, [readingRulerOn]);

  useEffect(() => {
    const onQuota = () => setQuotaBanner(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  useEffect(() => {
    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const sebTicket = params?.get('seb_ticket') || '';
    const sebToken = params?.get('seb_token') || '';
    const cleanUrlParams = () => {
      try {
        const cleaned = new URL(window.location.href);
        cleaned.searchParams.delete('seb_ticket');
        cleaned.searchParams.delete('seb_token');
        cleaned.searchParams.delete('autostart');
        window.history.replaceState({}, '', cleaned.toString());
      } catch {}
    };

    if (sebTicket) {
      fetch(`/api/seb/redeem-ticket/${encodeURIComponent(sebTicket)}`)
        .then(async (resp) => {
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || !data?.token) {
            throw new Error(data?.error || 'Could not redeem SEB launch ticket.');
          }
          setInMemoryAuthSession({
            mode: 'guest',
            token: data.token,
            userId: data.profile.id,
            profile: data.profile,
            teacherExists: Boolean(data.teacherExists),
            guestCode: data.code,
            guestPreview: data.preview,
          });
          if (data.autoStart) setSebAutoStart(true);
          cleanUrlParams();
        })
        .catch(() => {
          if (sebToken) {
            consumeSebHandoff(sebToken, urlJoinCode)
              .then(cleanUrlParams)
              .catch(() => {});
          }
        });
      return;
    }

    if (sebToken) {
      consumeSebHandoff(sebToken, urlJoinCode)
        .then(cleanUrlParams)
        .catch(() => {});
    }
  }, [urlJoinCode]);

  useEffect(() => {
    console.info('[AuthInit] Subscribing to Firebase, memory, and Supabase auth listeners.');
    const safetyTimer = setTimeout(() => {
      setFirebaseReady((prev) => {
        if (!prev) console.warn('[AuthInit] Firebase auth readiness fallback triggered after 6s.');
        return true;
      });
      setSbReady((prev) => {
        if (!prev) console.warn('[AuthInit] Local/Supabase auth readiness fallback triggered after 6s.');
        return true;
      });
    }, 6000);

    const unsubFirebase = onAuthStateChanged(
      auth,
      (user) => {
        console.info('[AuthInit] Firebase onAuthStateChanged:', user ? `uid=${user.uid}` : 'signed_out');
        setFirebaseUser(user || null);
        setFirebaseReady(true);
      },
      (err) => {
        console.error('[AuthInit] Firebase onAuthStateChanged error:', err);
        setFirebaseUser(null);
        setFirebaseReady(true);
      },
    );
    const unsubMemory = subscribeInMemoryAuth((session) => {
      console.info('[AuthInit] Memory session changed:', session ? `${session.mode}:${session.userId}` : 'none');
      setMemorySession(session);
    });
    sb.auth
      .getSession()
      .then(({ data }: any) => {
        console.info('[AuthInit] sb.auth.getSession resolved:', data?.session?.user?.id || 'none');
        setSbSession(data?.session || null);
        setSbReady(true);
      })
      .catch((err: unknown) => {
        console.error('[AuthInit] sb.auth.getSession failed:', err);
        setSbSession(null);
        setSbReady(true);
      });
    const { data: listener } = sb.auth.onAuthStateChange((event: string, nextSession: any) => {
      console.info('[AuthInit] sb.auth.onAuthStateChange:', event, nextSession?.user?.id || 'none');
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true);
      setSbSession(nextSession || null);
      setSbReady(true);
    });
    return () => {
      clearTimeout(safetyTimer);
      unsubFirebase();
      unsubMemory();
      listener.subscription.unsubscribe();
    };
  }, []);

  const activeSession: { mode: SessionMode; userId: string } | null = useMemo(() => {
    if (firebaseUser?.uid) {
      return { mode: 'cloud', userId: firebaseUser.uid };
    }
    if (memorySession?.userId) {
      return { mode: memorySession.mode, userId: memorySession.userId };
    }
    if (sbSession?.user?.id) {
      return { mode: demoMode ? 'demo' : 'supabase', userId: sbSession.user.id };
    }
    return null;
  }, [firebaseUser?.uid, memorySession?.mode, memorySession?.userId, sbSession?.user?.id]);

  const workspace = useMemo(
    () => (activeSession ? createWorkspaceClient(activeSession.mode, activeSession.userId) : null),
    [activeSession],
  );

  useEffect(() => {
    if (!firebaseReady || !sbReady) return;
    let alive = true;
    if (!workspace || !activeSession) {
      console.info('[AuthInit] No active session; showing AuthPage.');
      setProfile(null);
      setProfileIssue('');
      setTeacherExists(null);
      setPracticeMode(false);
      setPracticeAssessment(null);
      setLoading(false);
      return () => {
        alive = false;
      };
    }

    setLoading(true);
    setProfileIssue('');
    const linkPortal = new URLSearchParams(window.location.search).get('portal');
    const preferredViewOverride = linkPortal === 'student' || linkPortal === 'teacher' ? linkPortal : null;
    console.info('[AuthInit] Fetching workspace.getMe() for', activeSession);

    (async () => {
      try {
        const res = await withTimeout(
          workspace.getMe(),
          10000,
          'Workspace profile request timed out. Please retry or clear stale exam cache.',
        );
        if (!alive) return;
        console.info('[AuthInit] workspace.getMe() succeeded:', {
          id: res.profile?.id,
          role: res.profile?.role,
          active_view: res.profile?.active_view,
          teacherExists: res.teacherExists,
        });
        setProfile(res.profile);
        setTeacherExists(res.teacherExists);
        saveWorkspaceSnapshot(activeSession.mode, activeSession.userId, {
          profile: res.profile,
          teacherExists: res.teacherExists,
        });

        const isGuest = activeSession.mode === 'guest' || String(res.profile?.id || '').startsWith('guest_');
        const preferredView = preferredViewOverride ?? readPreferredView();
        const shouldOpenStudent =
          isGuest ||
          preferredView === 'student' ||
          (!preferredView &&
            (res.profile?.active_view === 'student' ||
              res.profile?.role === 'student'));

        console.info('[AuthInit] Initial portal resolution:', { preferredView, shouldOpenStudent, isGuest });
        setPracticeMode(Boolean(shouldOpenStudent));
        setProfileIssue('');
      } catch (error: any) {
        if (!alive) return;
        console.error('[AuthInit] workspace.getMe() failed:', error);
        const classified = classifyWorkspaceError(error);
        const snapshot = classified.retryable
          ? readWorkspaceSnapshot(activeSession.mode, activeSession.userId)
          : null;
        if (snapshot) {
          console.info('[AuthInit] Restored the last-known-good workspace snapshot.');
          setProfile(snapshot.profile);
          setTeacherExists(snapshot.teacherExists);
          const preferredView = preferredViewOverride ?? readPreferredView();
          const shouldOpenStudent =
            activeSession.mode === 'guest' ||
            String(snapshot.profile?.id || '').startsWith('guest_') ||
            preferredView === 'student' ||
            (!preferredView &&
              (snapshot.profile?.active_view === 'student' || snapshot.profile?.role === 'student'));
          setPracticeMode(Boolean(shouldOpenStudent));
          setProfileIssue('');
        } else {
          setProfile(null);
          setProfileIssue(classified.userMessage);
        }
      } finally {
        if (alive) {
          console.info('[AuthInit] Setting loading = false.');
          setLoading(false);
        }
      }
    })();

    return () => {
      alive = false;
    };
  }, [firebaseReady, sbReady, workspace, activeSession, profileRetry]);

  useEffect(() => {
    if (!profile?.id) {
      document.documentElement.setAttribute('data-app-palette', DISPLAY_DEFAULTS.palette);
      return;
    }
    const local = readLocalJson<any>(displayPreferencesKey(profile.id)) || {};
    const resolvedPalette = normalizePalette(local.palette || profile.palette);
    const localCustom = readPersistedActiveTheme(profile.id);
    const resolvedCustom = localCustom || ((profile as any).custom_theme as PersistedCustomTheme | null) || null;
    if (resolvedCustom) {
      applyCustomPaletteToDom(resolvedCustom);
      persistActiveThemeLocally(resolvedCustom, profile.id);
    }
    const merged = {
      ...DISPLAY_DEFAULTS,
      ...local,
      palette: resolvedPalette,
      customPaletteId: resolvedCustom ? resolvedCustom.id : null,
    };
    saveDisplayPreferences(profile.id, merged);
    setPalette(resolvedPalette);
  }, [profile?.id, profile?.palette]);

  useEffect(() => {
    const onCustomThemeChange = (evt: Event) => {
      const theme = (evt as CustomEvent<{ theme?: PersistedCustomTheme | null }>).detail?.theme ?? null;
      if (theme) {
        applyCustomPaletteToDom(theme);
        persistActiveThemeLocally(theme, profile?.id);
        if (profile?.id && workspace) {
          workspace.updateProfile({ palette, custom_theme: theme }).catch(() => {});
        }
      } else {
        applyCustomPaletteToDom(null);
        clearPersistedActiveTheme(profile?.id);
        if (profile?.id && workspace) {
          workspace.updateProfile({ palette, custom_theme: null }).catch(() => {});
        }
      }
    };
    window.addEventListener('papertrail:custom-theme-change', onCustomThemeChange);
    return () => window.removeEventListener('papertrail:custom-theme-change', onCustomThemeChange);
  }, [profile?.id, workspace, palette]);

  const handleChangePalette = (nextId: string) => {
    const normalized = normalizePalette(nextId);
    setPalette(normalized);
    if (profile?.id) {
      const local = readLocalJson<any>(displayPreferencesKey(profile.id)) || {};
      clearPersistedActiveTheme(profile.id);
      saveDisplayPreferences(profile.id, {
        ...DISPLAY_DEFAULTS,
        ...local,
        palette: normalized,
        customPaletteId: null,
      });
      workspace?.updateProfile({ palette: normalized, custom_theme: null }).catch(() => {});
    } else {
      document.documentElement.setAttribute('data-app-palette', normalized);
    }
  };

  const handleSignOut = async () => {
    writePreferredView(null);
    if (!activeSession) return;
    await signOutActiveSession(activeSession.mode);
  };

  const previewNextTier =
    import.meta.env.DEV &&
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('preview') === 'next-tier';
  if (previewNextTier) {
    return (
      <Suspense fallback={<WorkspaceLoadingScreen message="Loading the preview workspace" />}>
        <NextTierPreview />
      </Suspense>
    );
  }

  if (loading || !firebaseReady || !sbReady) {
    return (
      <WorkspaceLoadingScreen
        message={sebMode ? 'Initializing Safe Exam Browser terminal' : 'Preparing your workspace'}
        detail={
          sebMode
            ? 'Verifying locked assessment environment and disabling study tools…'
            : 'Syncing assessments, typography preferences, and academic records…'
        }
      />
    );
  }

  if (passwordRecovery) {
    return (
      <Suspense fallback={<WorkspaceLoadingScreen message="Loading account recovery" />}>
        <PasswordRecovery
          onComplete={async () => {
            setPasswordRecovery(false);
            await sb.auth.signOut();
          }}
        />
      </Suspense>
    );
  }

  const handleSebCodeLaunch = async (payload: { studentCode: string; testCode: string; displayName?: string }) => {
    const resp = await fetch('/api/seb/code-checkin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data?.token) {
      throw new Error(data?.error || 'Could not verify Student Code and Test Code.');
    }
    setInMemoryAuthSession({
      mode: 'guest',
      token: data.token,
      userId: data.profile.id,
      profile: data.profile,
      teacherExists: Boolean(data.teacherExists),
      guestCode: data.code,
      guestPreview: data.preview,
    });
  };

  if (!activeSession || !workspace) {
    if (sebMode) {
      return (
        <Suspense fallback={<WorkspaceLoadingScreen message="Loading secure exam browser" />}>
          <SebCodeGate
            initialTestCode={urlJoinCode}
            onLaunchWithCodes={handleSebCodeLaunch}
            onRequestQuit={() => setSebQuitOpen(true)}
          />
          <SebQuitDialog
            open={sebQuitOpen}
            assessmentCode={urlJoinCode}
            onClose={() => setSebQuitOpen(false)}
          />
        </Suspense>
      );
    }
    return (
      <Suspense fallback={<WorkspaceLoadingScreen message="Loading sign in" />}>
        <AuthPage demoMode={demoMode} initialCode={urlJoinCode} />
      </Suspense>
    );
  }

  if (!profile) {
    return (
      <main className="profile-recovery-screen">
        <div className="brand">
          <div className="brand-icon">
            <PapertrailLogo size={20} />
          </div>
          <span>papertrail</span>
        </div>
        <section className="profile-recovery-card">
          <div className="eyebrow">ACCOUNT SETUP</div>
          <h1>We couldn’t open your workspace.</h1>
          <p>{profileIssue || 'Your account details did not load.'}</p>
          <div className="profile-recovery-actions">
            <Button onClick={() => setProfileRetry((value) => value + 1)}>
              <ArrowRight size={15} /> Retry
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                clearExamStorage();
                try {
                  localStorage.clear();
                  sessionStorage.clear();
                } catch {}
                window.location.href = window.location.origin;
              }}
            >
              Clear cache &amp; reset
            </Button>
            <Button variant="secondary" onClick={handleSignOut}>
              Sign out
            </Button>
          </div>
        </section>
      </main>
    );
  }

  if (profile.role === 'student' && teacherExists === false && activeSession.mode !== 'guest') {
    return (
      <Suspense fallback={<WorkspaceLoadingScreen message="Loading teacher claim" />}>
        <TeacherClaimScreen
          profile={profile}
          workspace={workspace}
          demoMode={activeSession.mode === 'demo'}
          onClaim={() => setProfile({ ...profile, role: 'teacher' })}
        />
      </Suspense>
    );
  }

  const canUseDualWorkspace = profile.role === 'teacher' && !sebMode;
  const effectiveRole: 'teacher' | 'student' =
    sebMode ? 'student' : canUseDualWorkspace && !practiceMode ? 'teacher' : 'student';

  const switchToTeacherView = () => {
    setPracticeAssessment(null);
    setPracticeMode(false);
    writePreferredView('teacher');
    if (canUseDualWorkspace && activeSession.mode === 'cloud') {
      workspace.updateProfile({ active_view: 'teacher' }).catch(() => {});
    }
  };

  return (
    <>
      {quotaBanner && (
        <div className="gmp-quota-banner" role="alert">
          <div className="gmp-quota-copy">
            <AlertTriangle size={16} />
            <span>
              Interactive Google Maps display reached its demo quota limit or failed to authorize. Gemini geographic
              grounding remains available below.
            </span>
          </div>
          <button type="button" className="icon-button" aria-label="Dismiss map quota notice" onClick={() => setQuotaBanner(false)}>
            <X size={16} />
          </button>
        </div>
      )}

      {readingRulerOn && (
        <div
          className="reading-ruler-band"
          style={{ top: `${rulerY - 26}px` }}
          aria-hidden="true"
        />
      )}

      {sebMode && (
        <Suspense fallback={null}>
          <SebKioskBar
            studentName={profile.display_name}
            studentCode={profile.student_code || profile.studentCode}
            assessmentCode={memorySession?.guestCode || urlJoinCode}
            onRequestQuit={() => setSebQuitOpen(true)}
          />
        </Suspense>
      )}

      <div className={sebMode ? 'seb-kiosk-shell-wrap' : undefined}>
        {effectiveRole === 'teacher' ? (
          <ErrorBoundary scope="teacher-portal">
            <Suspense fallback={<WorkspaceLoadingScreen message="Loading your teaching studio" />}>
              <TeacherPortal
                profile={profile}
                workspace={workspace}
                demoMode={activeSession.mode === 'demo'}
                onSignOut={handleSignOut}
                onPractice={(assessment) => {
                  setPracticeAssessment(assessment || null);
                  setPracticeMode(true);
                  writePreferredView('student');
                  if (canUseDualWorkspace && activeSession.mode === 'cloud') {
                    workspace.updateProfile({ active_view: 'student' }).catch(() => {});
                  }
                }}
                onOpenChatbot={() => setChatbotOpen(true)}
                chatbotDraft={chatbotDraft}
                palette={palette}
                onChangePalette={handleChangePalette}
              />
            </Suspense>
          </ErrorBoundary>
        ) : (
          <ErrorBoundary
            scope="student-portal"
            onSwitchTeacher={canUseDualWorkspace ? switchToTeacherView : undefined}
          >
            <Suspense fallback={<WorkspaceLoadingScreen message="Loading your student portal" />}>
              <StudentPortal
                profile={profile}
              workspace={workspace}
              demoMode={activeSession.mode === 'demo'}
              teacherMode={canUseDualWorkspace}
              sebKioskMode={sebMode}
              autoStartSeb={sebMode && sebAutoStart}
              onRequestSebQuit={sebMode ? () => setSebQuitOpen(true) : undefined}
              initialAssessment={
                memorySession?.guestCode
                  ? { ...(memorySession.guestPreview || {}), code: memorySession.guestCode }
                  : urlJoinCode
                    ? { code: urlJoinCode }
                    : canUseDualWorkspace
                      ? practiceAssessment
                      : null
              }
              onReturnTeacher={switchToTeacherView}
              onSignOut={handleSignOut}
              onOpenChatbot={sebMode ? undefined : () => setChatbotOpen(true)}
              onRequestTutorHint={
                sebMode
                  ? undefined
                  : (hint) => {
                      setChatbotQueuedPrompt({
                        nonce: Date.now(),
                        prompt: hint.prompt,
                        mode: 'study_tips',
                        contextOverride: hint.contextOverride,
                        studentContext: hint.studentContext,
                      });
                      setChatbotOpen(true);
                    }
              }
              palette={palette}
              onChangePalette={handleChangePalette}
              onQuotaExceeded={() => setQuotaBanner(true)}
            />
            </Suspense>
          </ErrorBoundary>
        )}
      </div>

      {!sebMode && (
        <Suspense fallback={null}>
          <AIChatbot
            open={chatbotOpen}
            onClose={() => setChatbotOpen(false)}
            workspace={workspace}
            role={effectiveRole}
            workspaceContext={`User: ${profile.display_name} (${effectiveRole})`}
            queuedPrompt={chatbotQueuedPrompt}
            onConsumeQueuedPrompt={() => setChatbotQueuedPrompt(null)}
            onInsertDraftQuestions={
              canUseDualWorkspace
                ? (draftQuestions) => {
                    setPracticeMode(false);
                    setChatbotDraft({ nonce: Date.now(), questions: draftQuestions });
                  }
                : undefined
            }
          />
        </Suspense>
      )}

      {!sebMode && (
        <Suspense fallback={null}>
          <ShortcutsHelpModal
            open={shortcutsOpen}
            onClose={() => setShortcutsOpen(false)}
            config={shortcutConfig}
            onChangeConfig={updateShortcutConfig}
            onTriggerAction={(action) => {
              window.dispatchEvent(new CustomEvent('papertrail:shortcut', { detail: { action } }));
            }}
          />
        </Suspense>
      )}

      {sebMode && (
        <Suspense fallback={null}>
          <SebQuitDialog
            open={sebQuitOpen}
            assessmentCode={memorySession?.guestCode || urlJoinCode}
            onClose={() => setSebQuitOpen(false)}
          />
        </Suspense>
      )}
    </>
  );
}
