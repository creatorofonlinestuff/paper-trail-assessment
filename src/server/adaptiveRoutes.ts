import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, Type } from '@google/genai';
import { adminAuth } from '../lib/firebase-admin.ts';
import { requireAuth, verifyPapertrailToken, type AuthedRequest } from '../middleware/auth.ts';
import {
  AiQuotaManager,
  type CallerIdentity,
  normalizeEmail,
  validateSafeYouTubeUrl,
} from '../lib/aiQuotaGate.ts';
import { buildCustomPaletteTokens, normalizeHex } from '../lib/customPaletteEngine.ts';
import { createPool } from '../db/index.ts';
import { getOrCreateUser } from '../db/users.ts';
import {
  completeJsonWithFallback,
  extractJsonFromText,
  getGatewayStatus,
  getLiveModelCatalog,
  getTaskPolicies,
  updateGatewayRoutingPolicy,
  updateTaskPolicy,
  type AiProviderId,
  type GatewayRoutingStrategy,
} from './aiGateway.ts';
import type { ManagedTaskId } from '../lib/modelCatalog.ts';
import { buildOfflineAutonomousPaper } from '../lib/offlineAiEngine.ts';
import {
  discoverEducationalYouTubeVideos,
  verifyYouTubeVideo,
  type VerifiedYouTubeVideo,
} from './youtubeService.ts';
import { MARKING_LEDGER_PROTOCOL, STIMULUS_MEDIA_AUTHORING_DIRECTIVE } from '../lib/paperUtils.ts';
import { buildBoardAuthenticityDirective } from '../lib/boardAuthenticity.ts';
import { handleLearningAiRequest } from '../lib/grading/learningAiHandler.ts';
import { runAdaptiveTrainingFallback } from '../lib/adaptiveTrainingFallback.ts';
import { resolvePythonBin, runPythonScript } from './pythonRuntime.ts';
import {
  buildStudentVaultEntryFromRequest,
  buildVaultContextDirective,
  normalizeStudentVaultState,
} from '../lib/studentVaultContext.ts';
import { expandPaletteMood } from './promptExpander.ts';

function parseEnvAdminEmails(): string[] {
  const raw = String(process.env.ADMIN_EMAILS || '').trim();
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export const quotaManager = new AiQuotaManager({
  adminEmails: parseEnvAdminEmails(),
});

// Optional durable state persistence in PostgreSQL (auto-creates json store only if permitted;
// gracefully falls back to in-memory enterprise store without failing boot).
let persistenceReady = false;
async function loadQuotaStateFromDb(): Promise<void> {
  if (!process.env.SQL_HOST || !process.env.SQL_DB_NAME) return;
  try {
    const pool = createPool();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS ai_quota_state (
        id TEXT PRIMARY KEY,
        payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `);
    const res = await pool.query(`SELECT payload_json FROM ai_quota_state WHERE id = 'default' LIMIT 1`);
    if (res.rows[0]?.payload_json) {
      quotaManager.hydrateSnapshot(res.rows[0].payload_json);
    }
    persistenceReady = true;
  } catch {
    // Runtime Cloud SQL role may be restricted from DDL; try read-only if table exists
    try {
      const pool = createPool();
      const res = await pool.query(`SELECT payload_json FROM ai_quota_state WHERE id = 'default' LIMIT 1`);
      if (res.rows[0]?.payload_json) {
        quotaManager.hydrateSnapshot(res.rows[0].payload_json);
      }
      persistenceReady = true;
    } catch {
      persistenceReady = false;
    }
  }
}

async function persistQuotaState(): Promise<void> {
  if (!persistenceReady) return;
  try {
    const pool = createPool();
    await pool.query(
      `INSERT INTO ai_quota_state (id, payload_json, updated_at)
       VALUES ('default', $1::jsonb, NOW())
       ON CONFLICT (id) DO UPDATE SET payload_json = EXCLUDED.payload_json, updated_at = NOW()`,
      [JSON.stringify(quotaManager.exportSnapshot())],
    );
  } catch {
    // Non-fatal: in-memory state stays authoritative for current server process
  }
}

void loadQuotaStateFromDb();

function extractClientIp(req: express.Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export async function resolveCallerIdentity(req: express.Request): Promise<CallerIdentity> {
  const ip = extractClientIp(req);
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ip, authKind: 'anonymous' };
  }
  const token = authHeader.split('Bearer ')[1].trim();
  if (!token) return { ip, authKind: 'anonymous' };

  if (token.startsWith('pt_')) {
    const parsed = verifyPapertrailToken(token);
    if (!parsed) return { ip, authKind: 'anonymous' };
    return {
      uid: parsed.uid,
      email: parsed.email || null,
      displayName: parsed.displayName || null,
      authKind: parsed.kind,
      ip,
    };
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    return {
      uid: decoded.uid,
      email: decoded.email || null,
      displayName: decoded.name || decoded.email?.split('@')[0] || null,
      authKind: 'firebase',
      ip,
    };
  } catch {
    return { ip, authKind: 'anonymous' };
  }
}

function createServerGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('Server GEMINI_API_KEY is not configured. Add it in Settings > Secrets to enable AI features.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const adaptiveModelCooldowns = new Map<string, number>();

function isAdaptiveModelCooling(model: string): boolean {
  const until = adaptiveModelCooldowns.get(model);
  if (!until) return false;
  if (Date.now() >= until) {
    adaptiveModelCooldowns.delete(model);
    return false;
  }
  return true;
}

function markAdaptiveModelCooldown(model: string, durationMs = 30_000): void {
  adaptiveModelCooldowns.set(model, Date.now() + durationMs);
}

function clearAdaptiveModelCooldown(model: string): void {
  adaptiveModelCooldowns.delete(model);
}

async function callAdaptiveGeminiWithFallback(params: {
  ai: GoogleGenAI;
  contents: any;
  systemInstruction?: string;
  tools?: any[];
  responseMimeType?: string;
  responseSchema?: any;
  models?: string[];
  timeoutMsByModel?: Record<string, number>;
}) {
  const baseOrder = params.models || ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
  const ready = baseOrder.filter((m) => !isAdaptiveModelCooling(m));
  const order = ready.length > 0 ? [...ready, ...baseOrder.filter((m) => isAdaptiveModelCooling(m))] : baseOrder;
  let lastErr: any = null;

  for (const model of order) {
    const timeoutMs =
      params.timeoutMsByModel?.[model] ?? (model.startsWith('gemini-4-') ? 28_000 : 35_000);
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(new Error(`TimeoutError: ${model} exceeded ${timeoutMs}ms`)),
      timeoutMs,
    );
    try {
      const resp = await params.ai.models.generateContent({
        model,
        contents: params.contents,
        config: {
          abortSignal: controller.signal,
          ...(params.systemInstruction ? { systemInstruction: params.systemInstruction } : {}),
          ...(params.tools?.length ? { tools: params.tools } : {}),
          ...(params.responseMimeType ? { responseMimeType: params.responseMimeType } : {}),
          ...(params.responseSchema ? { responseSchema: params.responseSchema } : {}),
        },
      });
      clearAdaptiveModelCooldown(model);
      return resp;
    } catch (err: any) {
      lastErr = err;
      const msg = String(err?.message || '');
      const retryable = /503|429|404|400|TimeoutError|AbortError|UNAVAILABLE|RESOURCE_EXHAUSTED|NOT_FOUND/i.test(
        msg,
      );
      if (retryable) {
        markAdaptiveModelCooldown(model);
      } else {
        throw err;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('Gemini service is temporarily busy. Please try again shortly.');
}

function formatErr(error: any, fallback: string): { status: number; message: string } {
  const raw = String(error?.message || fallback);
  if (/API_KEY_INVALID|PERMISSION_DENIED/i.test(raw)) {
    return { status: 403, message: 'Check the Gemini API key in Settings > Secrets.' };
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(raw)) {
    return { status: 429, message: 'Upstream AI quota reached. Please pause briefly and try again.' };
  }
  if (/503|UNAVAILABLE|high demand/i.test(raw)) {
    return { status: 503, message: 'AI model is temporarily busy. Please retry in a moment.' };
  }
  return { status: 500, message: raw.slice(0, 320) || fallback };
}

/**
 * Middleware mounted before all /api/ai* routes to protect AI prompts from unapproved strangers.
 */
export function aiQuotaEnforcementMiddleware(): express.RequestHandler {
  return async (req, res, next) => {
    const p = req.path || '';
    const isAiEndpoint =
      p === '/api/ai-learning' ||
      (p.startsWith('/api/ai/') &&
        p !== '/api/ai/quota-status' &&
        p !== '/api/ai/quota-request' &&
        p !== '/api/ai/gateway/policy' &&
        p !== '/api/ai/models' &&
        p !== '/api/ai/task-policies' &&
        p !== '/api/ai/test-connection');

    if (!isAiEndpoint || req.method === 'OPTIONS' || req.method === 'GET') {
      next();
      return;
    }

    try {
      const caller = await resolveCallerIdentity(req);
      const isHeavy =
        p === '/api/ai/parse-media-syllabus' ||
        p === '/api/ai/youtube-plugin' ||
        p === '/api/ai/generate-blueprint-paper' ||
        p === '/api/ai/mark-attempt-comprehensive';

      const decision = quotaManager.consume(caller, p, isHeavy ? 2 : 1);
      res.setHeader('X-Papertrail-Quota-Tier', decision.tier);
      res.setHeader('X-Papertrail-Quota-Remaining', String(decision.dailyRemaining));
      res.setHeader('X-Papertrail-Quota-Limit', String(decision.dailyLimit));

      if (!decision.allowed) {
        res.status(429).json({
          error: decision.reason || 'AI prompt quota exceeded.',
          quota: decision,
        });
        return;
      }

      if (isHeavy && caller.authKind === 'anonymous' && !decision.allowVideoAndYoutube) {
        res.status(403).json({
          error: 'Sign in or get approved by the workspace admin to run video, YouTube, or bulk paper parsing.',
          quota: decision,
        });
        return;
      }

      next();
    } catch {
      next();
    }
  };
}

/**
 * Quota requests are visible to administrators and teachers. Only an
 * administrator's denial is final; a teacher may grant pending access.
 */
async function resolveQuotaReviewer(req: AuthedRequest): Promise<'admin' | 'teacher' | null> {
  if (!req.uid) return null;
  if (req.email && quotaManager.isAdminEmail(req.email)) return 'admin';
  try {
    const user = await getOrCreateUser(req.uid, req.email || '', req.displayName || '');
    if (user?.role === 'teacher') return 'teacher';
  } catch {
    // DB offline: no reviewer role can be proven, so deny by default.
  }
  return null;
}

function requireVerifiedAdmin(req: AuthedRequest, res: express.Response, next: express.NextFunction) {
  if (!req.uid || !req.email || !quotaManager.isAdminEmail(req.email)) {
    res.status(403).json({
      error: 'Admin access required. Only the verified workspace owner can manage AI quota approvals.',
    });
    return;
  }
  next();
}

function extractGroundingSources(response: any): Array<{ title: string; uri: string }> {
  const chunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const seen = new Set<string>();
  const out: Array<{ title: string; uri: string }> = [];
  for (const c of chunks) {
    const uri = String(c?.web?.uri || '').trim();
    if (!uri || !/^https?:\/\//i.test(uri) || seen.has(uri)) continue;
    seen.add(uri);
    out.push({
      title: String(c?.web?.title || uri).slice(0, 120),
      uri,
    });
    if (out.length >= 8) break;
  }
  return out;
}

export function registerAdaptiveAndQuotaRoutes(app: express.Express) {
  /* ---------- 1. Quota Status & Access Request ---------- */
  app.get('/api/ai/quota-status', async (req, res) => {
    const caller = await resolveCallerIdentity(req);
    const status = quotaManager.peekStatus(caller);
    const isAdmin = Boolean(caller.email && caller.authKind !== 'anonymous' && quotaManager.isAdminEmail(caller.email));
    const reviewerRole = caller.authKind === 'guest' ? null : await resolveQuotaReviewer(req as AuthedRequest);
    const existingRequest = caller.email
      ? quotaManager.listRequests().find((r) => r.email === normalizeEmail(caller.email)) || null
      : null;

    res.json({
      quota: status,
      isAdmin,
      reviewerRole,
      reviewQueue: reviewerRole ? quotaManager.listRequests() : [],
      existingRequest,
      policySummary: {
        strangerDailyLimit: quotaManager.getPolicy().strangerDailyLimit,
        standardDailyLimit: quotaManager.getPolicy().standardDailyLimit,
        defaultApprovedDailyLimit: quotaManager.getPolicy().defaultApprovedDailyLimit,
        lockStrangersCompletely: quotaManager.getPolicy().lockStrangersCompletely,
      },
    });
  });

  app.post('/api/ai/quota-request', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const email = normalizeEmail(req.email);
      if (!email) {
        res.status(400).json({ error: 'Your signed-in account must have a verified email address.' });
        return;
      }
      const created = quotaManager.submitAccessRequest({
        email,
        displayName: req.displayName || email.split('@')[0],
        reason: String(req.body?.reason || '').slice(0, 320),
      });
      await persistQuotaState();
      res.json({ ok: true, request: created });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not submit access request.' });
    }
  });

  /**
   * Teacher/admin review. Teachers can grant or deny a pending request; an
   * administrator's denial is final and only an administrator can reopen it.
   */
  app.post('/api/ai/quota-review', requireAuth, async (req: AuthedRequest, res) => {
    const reviewerRole = await resolveQuotaReviewer(req);
    if (!reviewerRole) {
      res.status(403).json({ error: 'Only a teacher or administrator can review access requests.' });
      return;
    }
    const result = quotaManager.reviewAccessRequest({
      email: String(req.body?.email || ''),
      decision: req.body?.decision === 'decline' ? 'decline' : 'approve',
      reviewerRole,
      reviewedBy: req.email || req.displayName || reviewerRole,
      dailyLimit: req.body?.dailyLimit,
      perMinuteLimit: req.body?.perMinuteLimit,
    });
    await persistQuotaState();
    res.status(result.ok ? 200 : 409).json({
      ...result,
      reviewerRole,
      requests: quotaManager.listRequests(),
      approved: quotaManager.listApproved(),
    });
  });

  /* ---------- 2. Admin Enterprise Quota & Email Approval Console ---------- */
  app.get('/api/admin/quota/overview', requireAuth, requireVerifiedAdmin, (_req, res) => {
    res.json({
      policy: quotaManager.getPolicy(),
      approved: quotaManager.listApproved(),
      requests: quotaManager.listRequests(),
      auditLog: quotaManager.getAuditLog(80),
      persistedToSql: persistenceReady,
    });
  });

  app.patch('/api/admin/quota/policy', requireAuth, requireVerifiedAdmin, async (req, res) => {
    const updated = quotaManager.updatePolicy(req.body || {});
    await persistQuotaState();
    res.json({ ok: true, policy: updated });
  });

  app.post('/api/admin/quota/approve', requireAuth, requireVerifiedAdmin, async (req: AuthedRequest, res) => {
    try {
      const entry = quotaManager.approveEmail({
        email: String(req.body?.email || ''),
        dailyLimit: req.body?.dailyLimit,
        perMinuteLimit: req.body?.perMinuteLimit,
        label: req.body?.label,
        approvedBy: req.email || 'admin',
        allowVideoAndYoutube: req.body?.allowVideoAndYoutube,
        allowAdaptiveTraining: req.body?.allowAdaptiveTraining,
      });
      await persistQuotaState();
      res.json({ ok: true, entry, approved: quotaManager.listApproved(), requests: quotaManager.listRequests() });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || 'Could not approve email.' });
    }
  });

  app.delete('/api/admin/quota/approve/:email', requireAuth, requireVerifiedAdmin, async (req, res) => {
    const rawEmail = Array.isArray(req.params.email) ? req.params.email[0] : req.params.email;
    const target = decodeURIComponent(String(rawEmail || ''));
    const removed = quotaManager.revokeEmail(target);
    await persistQuotaState();
    res.json({ ok: removed, approved: quotaManager.listApproved() });
  });

  app.post('/api/admin/quota/decline', requireAuth, requireVerifiedAdmin, async (req: AuthedRequest, res) => {
    const email = String(req.body?.email || '');
    const ok = quotaManager.declineAccessRequest(email, req.email || 'admin');
    await persistQuotaState();
    res.json({ ok, requests: quotaManager.listRequests() });
  });

  /* ---------- 3. Privacy-Safe Adaptive Custom Hex Palette Recommender ---------- */
  app.post('/api/ai/recommend-palettes', async (req, res) => {
    const taste = req.body?.tasteProfile || {};
    const mood = String(req.body?.mood || req.body?.moodPrompt || '').trim().slice(0, 180);
    const seedHex = String(req.body?.seedHex || '').trim().slice(0, 12);
    const requestedMode = String(req.body?.preferredMode || taste?.preferredMode || 'balanced').toLowerCase();
    const rawConstraints = req.body?.constraints || {};
    const avoidList: string[] = Array.isArray(rawConstraints?.avoid)
      ? rawConstraints.avoid.map((item: unknown) => String(item || '').trim()).filter(Boolean)
      : ['no_neon'];
    const safeSwatches = Array.isArray(taste?.recentHexSwatches)
      ? taste.recentHexSwatches.slice(0, 10).map((s: any) => normalizeHex(String(s || ''), '#14100E'))
      : [];
    const paletteContext = req.body?.context && typeof req.body.context === 'object' ? req.body.context : {};
    const subjectHint = String(paletteContext.subject || req.body?.subject || '').trim().slice(0, 80);
    const roleHint = String(paletteContext.role || req.body?.role || '').trim().slice(0, 40);
    const moodExpansion = expandPaletteMood(mood);
    const effectiveAvoid = [...new Set([...avoidList, ...moodExpansion.avoid])];

    const buildLocalTasteFallback = (reasonText: string) => {
      const leadAccent = normalizeHex(seedHex || safeSwatches[safeSwatches.length - 1] || '#B88635', '#B88635');
      const preferLight = requestedMode === 'light';
      const preferHighContrast = requestedMode === 'high_contrast';
      const tempVal = Number(rawConstraints?.temperature ?? 0);
      const warmBias = Number.isFinite(tempVal) && tempVal !== 0
        ? tempVal > 0
        : Number(taste?.averageWarmth ?? 0.15) >= 0;
      const avoidGreen = effectiveAvoid.includes('no_green');
      const avoidPurple = effectiveAvoid.includes('no_purple');
      const avoidYellow = effectiveAvoid.includes('no_yellow_gold');
      const companionAccent = avoidGreen
        ? (avoidYellow ? '#2C5F7C' : '#9A6B26')
        : warmBias
          ? '#2D6A4F'
          : '#2C5F7C';
      const darkLeadAccent = avoidPurple && avoidYellow
        ? '#5B8FB9'
        : warmBias && !avoidYellow
          ? '#D49A3E'
          : '#5EB4E6';
      const presets = [
        {
          name: preferHighContrast
            ? 'Archival High Contrast'
            : warmBias
              ? 'Warm Archive Ink'
              : 'Nordic Study Slate',
          subtitle: mood ? `Crafted for "${mood.slice(0, 40)}"` : 'Matched to your saved swatches',
          whyItFits: 'Balanced elevation step with calm editorial contrast, verified locally for WCAG AA.',
          canvas: preferHighContrast || preferLight ? '#F8F6F0' : warmBias ? '#14100E' : '#0E1520',
          surface: preferHighContrast || preferLight ? '#FFFFFF' : warmBias ? '#1F1815' : '#162030',
          accent: leadAccent,
          ink: preferHighContrast ? '#0B0F17' : preferLight ? '#181512' : '#F6F2EA',
        },
        {
          name: warmBias ? 'Botanical Parchment' : 'Harbor Linen',
          subtitle: 'High-clarity reading companion',
          whyItFits: 'Soft natural paper canvas tuned to reduce eye strain during long study and marking sessions.',
          canvas: preferLight ? '#12181A' : '#F4F6F3',
          surface: preferLight ? '#1B2427' : '#FFFFFF',
          accent: companionAccent,
          ink: preferLight ? '#F2F5F3' : '#16201D',
        },
        {
          name: warmBias ? 'Amber Conservatory' : 'Deep Indigo Folio',
          subtitle: 'Thoughtful complementary direction',
          whyItFits: 'Measured editorial contrast without harsh neon glare or oversaturated highlights.',
          canvas: warmBias ? '#181311' : '#111624',
          surface: warmBias ? '#231C19' : '#1A2134',
          accent: darkLeadAccent,
          ink: '#F8F5EF',
        },
      ];
      return {
        ok: true,
        offlineFallback: true,
        provider: 'local',
        model: 'papertrail-palette-engine-v2',
        rationale: reasonText,
        palettes: presets.map((p, i) => {
          const verified = buildCustomPaletteTokens({
            canvas: p.canvas,
            surface: p.surface,
            accent: p.accent,
            ink: p.ink,
          });
          return {
            id: `local_pal_${Date.now()}_${i}`,
            name: p.name,
            subtitle: p.subtitle,
            whyItFits: p.whyItFits,
            mode: verified.colorScheme,
            canvas: verified['--paper'],
            surface: verified['--surface'],
            accent: verified['--action'],
            ink: verified['--ink'],
            contrastReport: verified.contrastReport,
            source: 'custom' as const,
            createdAt: Date.now(),
          };
        }),
      };
    };

    try {
      const prompt =
        `Generate 3 distinctive, calm, museum/editorial-grade UI color palettes tailored ONLY to these explicit color taste signals (no personal data).\n` +
        `Product: Papertrail academic assessment studio${subjectHint ? ` for ${subjectHint}` : ''}${roleHint ? ` (${roleHint})` : ''}. Aim for a scholarly publication feel: warm paper, dense ink, brass/gold accents, sage/mint success cues, muted terracotta warnings. No generic SaaS purple or neon.\n` +
        `Preferred mode: ${requestedMode.slice(0, 20)}\n` +
        `Average warmth (-1 cool .. +1 warm): ${Number(taste?.averageWarmth ?? 0.1).toFixed(2)}\n` +
        `Average saturation (0..1): ${Number(taste?.averageSaturation ?? 0.45).toFixed(2)}\n` +
        `Preferred hue family: ${String(taste?.preferredHueFamily || 'Archival Ink, Sage & Warm Brass').slice(0, 60)}\n` +
        `Avoid rules: ${effectiveAvoid.join(', ') || 'no_neon'}\n` +
        `Recent chosen hex swatches: ${safeSwatches.join(', ') || '#14100E, #E5A93C'}\n` +
        (seedHex ? `Optional user seed hex: ${normalizeHex(seedHex, '#E5A93C')}\n` : '') +
        (mood ? `Optional user mood/vibe: "${mood}"\n` : '') +
        (moodExpansion.descriptors.length
          ? `Expanded mood cues (from the same short request): ${moodExpansion.descriptors.join('; ')}\n`
          : '') +
        (moodExpansion.warmth ? `Warmth cue: ${moodExpansion.warmth > 0 ? 'warmer' : 'cooler'} than neutral\n` : '') +
        (moodExpansion.modeHint ? `Mode cue: ${moodExpansion.modeHint}\n` : '') +
        `Saturation cue: ${moodExpansion.saturationHint}\n` +
        `Rules:\n` +
        `- Return strictly 6-digit hex codes (#RRGGBB).\n` +
        `- Avoid garish neon, lime-yellow glare, or generic purple-cyan gradients. Design refined, readable academic/studio themes.\n` +
        `- Ensure canvas and surface have a subtle elevation step (dark: <=10% brightness delta; light: <=5% delta).\n` +
        `- Every palette MUST pass WCAG AA: ink-on-canvas >= 7:1, ink-on-surface >= 4.5:1, accent-on-surface >= 3:1, and button label on accent >= 4.5:1.\n` +
        `- Make 2 palettes match the user's preferred mode and 1 offer a thoughtful fresh complement.\n` +
        `Return JSON: { "rationale": string, "palettes": [{ "name": string, "subtitle": string, "mode": "dark"|"light", "canvas": "#RRGGBB", "surface": "#RRGGBB", "accent": "#RRGGBB", "ink": "#RRGGBB", "whyItFits": string }] }`;

      const gw = await completeJsonWithFallback<any>({
        task: 'palette_refinement',
        prompt,
        temperature: 0.55,
        maxTokens: 1200,
        geminiSchema: {
          type: Type.OBJECT,
          properties: {
            rationale: { type: Type.STRING },
            palettes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  subtitle: { type: Type.STRING },
                  mode: { type: Type.STRING, enum: ['dark', 'light'] },
                  canvas: { type: Type.STRING },
                  surface: { type: Type.STRING },
                  accent: { type: Type.STRING },
                  ink: { type: Type.STRING },
                  whyItFits: { type: Type.STRING },
                },
                required: ['name', 'subtitle', 'mode', 'canvas', 'surface', 'accent', 'ink', 'whyItFits'],
              },
            },
          },
          required: ['rationale', 'palettes'],
        },
      });

      const parsed = gw.data || {};
      const palettes = (Array.isArray(parsed?.palettes) ? parsed.palettes : []).slice(0, 3).map((p: any, i: number) => {
        const canvas = normalizeHex(p.canvas, '#14100E');
        const surface = normalizeHex(p.surface, '#1F1815');
        const accent = normalizeHex(p.accent, '#E5A93C');
        const ink = normalizeHex(p.ink, '#FAF3E8');
        const verified = buildCustomPaletteTokens({ canvas, surface, accent, ink });
        return {
          id: `ai_pal_${Date.now()}_${i}`,
          name: String(p.name || `Curated Palette ${i + 1}`).slice(0, 48),
          subtitle: String(p.subtitle || 'Adaptive AI pick').slice(0, 80),
          whyItFits: String(p.whyItFits || '').slice(0, 180),
          mode: verified.colorScheme,
          canvas: verified['--paper'],
          surface: verified['--surface'],
          accent: verified['--action'],
          ink: verified['--ink'],
          contrastReport: verified.contrastReport,
          source: 'ai' as const,
          createdAt: Date.now(),
        };
      });

      const aaPalettes = palettes
        .filter((palette: any) => palette?.contrastReport?.passesAA)
        .sort(
          (a: any, b: any) =>
            Number(b.contrastReport?.inkOnCanvas || 0) - Number(a.contrastReport?.inkOnCanvas || 0),
        );
      const localFallback = buildLocalTasteFallback(
        'Smart help is busy right now. Here are 3 ready-to-use palettes. We\'ll improve them in the background and let you know.',
      );
      const merged: any[] = [];
      const seenPaletteKeys = new Set<string>();
      for (const candidate of [...aaPalettes, ...(localFallback.palettes || [])]) {
        const key = `${candidate.canvas}|${candidate.accent}`;
        if (seenPaletteKeys.has(key)) continue;
        seenPaletteKeys.add(key);
        merged.push(candidate);
        if (merged.length >= 3) break;
      }

      res.json({
        ok: true,
        provider: gw.provider,
        model: gw.model,
        rationale: String(parsed?.rationale || 'Adapted strictly from your selected hex swatches.').slice(0, 260),
        palettes: merged,
        quality: {
          aiGenerated: palettes.length,
          aaVerified: merged.filter((palette) => palette?.contrastReport?.passesAA).length,
          rejectedLowContrast: palettes.length - aaPalettes.length,
        },
        degraded: aaPalettes.length === 0,
      });
    } catch {
      res.json(
        buildLocalTasteFallback(
          'Smart help is busy right now. Here are 3 ready-to-use palettes. We\'ll improve them in the background and let you know.',
        ),
      );
    }
  });

  /* ---------- 4. Consent-Gated Self-Adapting Python Exam Trainer ---------- */
  app.post('/api/ai/adaptive-train', async (req, res) => {
    try {
      const consentApproved = Boolean(req.body?.consentApproved);
      if (!consentApproved) {
        res.status(400).json({
          error: 'Please enable the opt-in training consent toggle before running adaptive training on past exams.',
        });
        return;
      }

      const rawAttempts = Array.isArray(req.body?.attempts) ? req.body.attempts : [];
      if (!rawAttempts.length) {
        res.status(400).json({ error: 'At least 1 past attempt or sample is needed to train the adaptive model.' });
        return;
      }

      const num = (v: unknown, fallback: number, lo: number, hi: number) => {
        const n = Number(v);
        if (!Number.isFinite(n)) return fallback;
        return Math.max(lo, Math.min(hi, n));
      };

      const sanitized = {
        consentApproved: true,
        paletteTaste: req.body?.paletteTaste
          ? {
              preferredMode: String(req.body.paletteTaste.preferredMode || 'balanced').slice(0, 20),
              preferredHueFamily: String(req.body.paletteTaste.preferredHueFamily || '').slice(0, 60),
            }
          : undefined,
        calibrationPairs: (Array.isArray(req.body?.calibrationPairs) ? req.body.calibrationPairs : [])
          .slice(0, 150)
          .map((cp: any) => ({
            aiPercent: num(cp?.aiPercent, 50, 0, 100),
            teacherPercent: num(cp?.teacherPercent, 50, 0, 100),
          })),
        attempts: rawAttempts.slice(0, 200).map((a: any, idx: number) => ({
          id: String(a?.id || `att_${idx}`).slice(0, 60),
          subject: String(a?.subject || 'General').slice(0, 80),
          topic: String(a?.topic || a?.subject || 'General').slice(0, 80),
          scorePercent: num(a?.scorePercent, 60, 0, 100),
          effortIndex: num(a?.effortIndex, 65, 0, 100),
          focusIntegrity: num(a?.focusIntegrity, 85, 0, 100),
          activeMinutes: num(a?.activeMinutes, 18, 0.5, 480),
          expectedMinutes: num(a?.expectedMinutes, 20, 1, 480),
          daysAgo: num(a?.daysAgo, (rawAttempts.length - 1 - idx) * 3, 0, 365),
          revisionCount: num(a?.revisionCount, 3, 0, 200),
          completionPercent: num(a?.completionPercent, 88, 0, 100),
          responses: (Array.isArray(a?.responses) ? a.responses : []).slice(0, 50).map((r: any) => ({
            topic: String(r?.topic || a?.topic || 'General').slice(0, 80),
            commandTerm: String(r?.commandTerm || '').slice(0, 40),
            maxMarks: num(r?.maxMarks, 4, 0.5, 100),
            awardedMarks: num(r?.awardedMarks, 2, 0, 100),
            errorTag: String(r?.errorTag || '').slice(0, 80),
          })),
        })),
      };

      const pythonDir = path.resolve(process.cwd(), 'python');
      const scriptPath = path.resolve(pythonDir, 'adaptive_engine.py');
      const pythonBin = resolvePythonBin();
      const scriptReady = scriptPath.startsWith(pythonDir + path.sep) && fs.existsSync(scriptPath);
      if (!pythonBin || !scriptReady) {
        const fallback = runAdaptiveTrainingFallback(sanitized);
        if (fallback.ok) {
          res.json(fallback);
          return;
        }
        res.status(503).json({ error: fallback.error });
        return;
      }

      let stdout: string;
      try {
        stdout = await runPythonScript(scriptPath, sanitized, {
          timeoutMs: 12000,
          maxOutputBytes: 2_000_000,
        });
      } catch (pythonError: any) {
        const fallback = runAdaptiveTrainingFallback(sanitized);
        if (fallback.ok) {
          res.json(fallback);
          return;
        }
        throw pythonError;
      }

      const parsed = JSON.parse(stdout);
      if (!parsed?.ok) {
        res.status(400).json({ error: parsed?.error || 'Adaptive training failed.' });
        return;
      }
      res.json(parsed);
    } catch (error: any) {
      res.status(500).json({ error: String(error?.message || 'Adaptive training failed.').slice(0, 300) });
    }
  });

  /* ---------- 5. YouTube & Search-Grounded Exam Plugin (Lang Acquisition / Lang & Lit / All Subjects) ---------- */
  app.post('/api/ai/youtube-plugin', async (req, res) => {
    try {
      const mode = req.body?.mode === 'search' ? 'search' : 'url';
      const rawUrl = String(req.body?.youtubeUrl || '').trim();
      const topicQuery = String(req.body?.query || '').trim().slice(0, 200);
      const subject = String(req.body?.subject || 'Language Acquisition').trim().slice(0, 80);
      const programme = String(req.body?.programme || 'IB MYP 4–5').trim().slice(0, 60);
      const languageLabel = String(req.body?.languageLabel || 'English · British').trim().slice(0, 80);
      const examStyle = String(req.body?.examStyle || 'listening_comprehension').trim().slice(0, 60);
      const count = Math.max(2, Math.min(12, Math.round(Number(req.body?.count) || 5)));
      const difficulty = String(req.body?.difficulty || 'Standard').trim().slice(0, 40);
      const board = String(req.body?.board || '').trim().slice(0, 60);
      const focusNotes = String(req.body?.focusNotes || '').trim().slice(0, 1200);
      const startSeconds = Math.max(0, Math.round(Number(req.body?.startSeconds) || 0));
      const endSeconds = Math.max(0, Math.round(Number(req.body?.endSeconds) || 0));
      const tuningDirectives = Array.isArray(req.body?.tuningDirectives)
        ? req.body.tuningDirectives.slice(0, 5).map((s: any) => String(s).slice(0, 200))
        : [];

      let validatedUrl = '';
      let videoMeta: VerifiedYouTubeVideo | null = null;
      if (mode === 'url') {
        const verification = await verifyYouTubeVideo(rawUrl);
        if (!verification.ok) {
          res.status(verification.invalidUrl ? 400 : 422).json({
            error: verification.error || 'Could not verify this YouTube video.',
            verified: false,
          });
          return;
        }
        validatedUrl = verification.video.watchUrl;
        videoMeta = verification.video;
      } else if (topicQuery.length < 3) {
        res.status(400).json({ error: 'Enter a topic or theme to discover authentic YouTube clips.' });
        return;
      }

      const ai = createServerGeminiClient();

      // Step 1a: Discover real, embeddable clips with verified metadata.
      let verifiedClips: VerifiedYouTubeVideo[] = videoMeta ? [videoMeta] : [];
      if (mode === 'search') {
        try {
          const discovery = await discoverEducationalYouTubeVideos({
            query: topicQuery,
            limit: 5,
            geminiSearch: async () => {
              const resp = await callAdaptiveGeminiWithFallback({
                ai,
                contents:
                  `Use Google Search to find real, active, school-appropriate educational YouTube videos for a ${programme} ${subject} exam on "${topicQuery}" (${languageLabel}). ` +
                  'Return exact https://www.youtube.com/watch?v=... links only. Never invent video IDs.',
                tools: [{ googleSearch: {} }],
                models: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
                timeoutMsByModel: { 'gemini-3.5-flash-lite': 12_000, 'gemini-4-hydrogen': 9_500 },
              });
              return { text: String((resp as any)?.text || ''), sources: extractGroundingSources(resp) };
            },
          });
          verifiedClips = discovery.items;
        } catch {
          verifiedClips = [];
        }
      }

      const clipListForPrompt = verifiedClips.length
        ? verifiedClips
            .map(
              (v, i) =>
                `${i + 1}. "${v.title}" — ${v.channelTitle} — ${v.watchUrl}`,
            )
            .join('\n')
        : mode === 'url'
          ? `${validatedUrl}${videoMeta ? ` — "${videoMeta.title}" (${videoMeta.channelTitle})` : ''}`
          : 'No pre-verified clips found; use Google Search to identify real clips.';

      // Step 1b: Grounded media analysis briefing (URL context when a clip is supplied).
      const briefingContents =
        mode === 'url'
          ? `You are a senior ${programme} examiner and media analyst. Analyse this YouTube clip for an educational ${subject} assessment.\n` +
            `Clip: ${validatedUrl}${videoMeta ? ` — verified title: "${videoMeta.title}" by ${videoMeta.channelTitle}` : ''}\n` +
            `Target language, accent & cultural register: ${languageLabel}.\n` +
            (startSeconds || endSeconds
              ? `Focus segment: ${startSeconds}s to ${endSeconds || 'end'}s.\n`
              : '') +
            `Exam style: ${examStyle}. Difficulty: ${difficulty}.\n` +
            'Extract ONLY what is verifiable from the clip: speaker/creator, setting, main themes, cultural context, accent and register features, rhetorical or visual techniques, key vocabulary with usage notes, and strong exam-generating moments. ' +
            'If the clip cannot be accessed, say so explicitly instead of inventing details. Do not fabricate timestamps.'
          : `You are a senior ${programme} examiner and media analyst. Below are verified YouTube clips discovered for a ${programme} ${subject} assessment on "${topicQuery}".\n` +
            `${clipListForPrompt}\n` +
            `Target language, accent & cultural register: ${languageLabel}. Exam style: ${examStyle}. Difficulty: ${difficulty}.\n` +
            'Analyse each clip using Google Search snippets only: theme, register/accent exposure, cultural nuance, and why it makes a strong exam stimulus. ' +
            'Do not invent quotes, transcripts, or timestamps that you cannot verify.';

      let briefingResp: any = null;
      try {
        briefingResp = await callAdaptiveGeminiWithFallback({
          ai,
          contents: briefingContents,
          tools: mode === 'url' ? [{ urlContext: {} }, { googleSearch: {} }] : [{ googleSearch: {} }],
          models: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
          timeoutMsByModel: { 'gemini-3.5-flash-lite': 14_000, 'gemini-4-hydrogen': 11_000 },
        });
      } catch {
        briefingResp = await callAdaptiveGeminiWithFallback({
          ai,
          contents: briefingContents,
          models: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
        });
      }

      const groundingSources = extractGroundingSources(briefingResp);
      const briefingText = String(briefingResp?.text || '').slice(0, 8000);

      const examStyleDirective: Record<string, string> = {
        listening_comprehension:
          'Listening & Viewing Comprehension: provide a ready-to-use viewing-notes stimulus / transcript excerpt in each question `source` (clearly labelled as teacher-read script or clip-subtitle excerpt so the paper still works if embedding is blocked). Test gist, specific detail, inference, speaker attitude, register and vocabulary in context.',
        lang_lit_paper1:
          'Rhetorical & Media Analysis (Paper 1): treat the clip as a visual/moving-image text. Questions must analyse authorial/creator choices, camera/framing, sound, lexical and structural choices, audience positioning, and global issue — never plot summary.',
        oral_individual:
          'Individual Oral (IO) preparation: require a global issue, a 10-line extract/viewing moment, and explicit analysis of presentation of the issue through authorial/creator choices.',
        concept_transfer:
          'STEM/Humanities Concept Transfer: use the clip as a real-world phenomenon or data source; questions must require explaining the mechanism, interpreting evidence, and transferring the concept to a fresh unseen scenario.',
      };

      // Step 2: Structured 1-click exam questions grounded in the briefing.
      const structuredGw = await completeJsonWithFallback<any>({
        task: 'exam_generation',
        systemPrompt:
          `You are a Chief Examiner for ${programme} writing a ready-to-run assessment from verified media. ` +
          'Every question must be directly answerable from the supplied stimulus notes or clip briefing; never reward prior knowledge of the clip. ' +
          'Write markschemes that quote exact evidence (phrase, timestamp, rhetorical device, data point) required for each mark. ' +
          'Respect natural regional accents and cultural variation — never treat non-standard accents as errors. ' +
          `Use ${board || programme} command terms and mark conventions. ` +
          STIMULUS_MEDIA_AUTHORING_DIRECTIVE +
          '\n' +
          MARKING_LEDGER_PROTOCOL,
        prompt:
          `Using ONLY the verified briefing below, generate a ready-to-run ${count}-question ${programme} ${subject} assessment.\n` +
          `Exam format: ${examStyle}. ${examStyleDirective[examStyle] || 'Build rigorous, source-grounded media comprehension questions.'}\n` +
          `Target language & regional accent: ${languageLabel}. Difficulty: ${difficulty}.\n` +
          (verifiedClips.length
            ? `Verified clips:\n${verifiedClips.map((v) => `- ${v.title} (${v.channelTitle}) ${v.watchUrl}`).join('\n')}\n`
            : '') +
          (validatedUrl ? `Primary YouTube URL: ${validatedUrl}\n` : '') +
          (startSeconds || endSeconds
            ? `Focus segment: ${startSeconds}s to ${endSeconds || 'end'}s. Use these numbers for youtube_start/youtube_end where relevant; otherwise set 0.\n`
            : '') +
          (focusNotes ? `Teacher focus notes / constraints: ${focusNotes}\n` : '') +
          (tuningDirectives.length ? `Adaptive learned tuning directives:\n- ${tuningDirectives.join('\n- ')}\n` : '') +
          '\nFor each question fill `source` with the exact viewing notes, transcript excerpt, or data needed to answer it, `media_caption` with what to watch/listen for, and `answer_key` with a point-by-point mark scheme. ' +
          'Total marks should be sensible for the count and format.\n' +
          `\nBRIEFING:\n${briefingText}`,
        geminiSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            videoSummary: { type: Type.STRING },
            accentAndRegisterNotes: { type: Type.STRING },
            themes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  theme: { type: Type.STRING },
                  evidence: { type: Type.STRING },
                },
                required: ['theme', 'evidence'],
              },
            },
            keyVocabulary: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  term: { type: Type.STRING },
                  meaning: { type: Type.STRING },
                  context: { type: Type.STRING },
                },
                required: ['term', 'meaning'],
              },
            },
            recommendedClips: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  url: { type: Type.STRING },
                  channelTitle: { type: Type.STRING },
                  whyUseful: { type: Type.STRING },
                },
                required: ['title', 'url', 'whyUseful'],
              },
            },
            questions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  label: { type: Type.STRING },
                  question_type: {
                    type: Type.STRING,
                    enum: ['short', 'long', 'multiple_choice', 'fill_blank', 'true_false'],
                  },
                  prompt: { type: Type.STRING },
                  source: { type: Type.STRING },
                  stimulus_text: { type: Type.STRING },
                  media_caption: { type: Type.STRING },
                  options: { type: Type.ARRAY, items: { type: Type.STRING } },
                  marks: { type: Type.NUMBER },
                  bloom_level: { type: Type.STRING },
                  command_term: { type: Type.STRING },
                  criterion: { type: Type.STRING },
                  answer_key: { type: Type.STRING },
                  explanation: { type: Type.STRING },
                  coach_tip: { type: Type.STRING },
                  youtube_start: { type: Type.NUMBER },
                  youtube_end: { type: Type.NUMBER },
                  media_placement: { type: Type.STRING },
                },
                required: ['label', 'question_type', 'prompt', 'marks', 'answer_key', 'explanation'],
              },
            },
          },
          required: ['title', 'videoSummary', 'accentAndRegisterNotes', 'keyVocabulary', 'questions'],
        },
        maxTokens: 8192,
      });

      const structured = structuredGw.data || {};
      // Keep only verified YouTube links in recommendedClips
      const aiClips = Array.isArray(structured?.recommendedClips) ? structured.recommendedClips : [];
      const candidateClips = [
        ...verifiedClips.map((v) => ({
          title: v.title,
          url: v.watchUrl,
          videoId: v.videoId,
          channelTitle: v.channelTitle,
          thumbnailUrl: v.thumbnailUrl,
          verified: true,
          whyUseful: 'Verified embeddable clip discovered for this exam.',
        })),
        ...aiClips.map((c: any) => ({
          title: String(c?.title || 'Educational clip'),
          url: String(c?.url || ''),
          channelTitle: String(c?.channelTitle || ''),
          whyUseful: String(c?.whyUseful || ''),
        })),
      ];
      const seenClipUrls = new Set<string>();
      const safeClips: Array<Record<string, any>> = [];
      for (const clip of candidateClips) {
        const check = validateSafeYouTubeUrl(clip.url);
        if (!check.valid || !check.normalizedUrl || !check.videoId) continue;
        if (seenClipUrls.has(check.normalizedUrl)) continue;
        seenClipUrls.add(check.normalizedUrl);
        // AI-suggested clips must pass oEmbed verification before being shown.
        if (clip.verified) {
          safeClips.push({ ...clip, url: check.normalizedUrl });
        } else {
          const verification = await verifyYouTubeVideo(check.normalizedUrl);
          if (verification.ok) {
            safeClips.push({
              ...clip,
              url: verification.video.watchUrl,
              videoId: verification.video.videoId,
              channelTitle: clip.channelTitle || verification.video.channelTitle,
              thumbnailUrl: verification.video.thumbnailUrl,
              verified: true,
            });
          }
        }
        if (safeClips.length >= Math.max(3, verifiedClips.length + 2)) break;
      }

      const primaryYoutubeUrl = validatedUrl || safeClips[0]?.url || '';
      const questions = (Array.isArray(structured?.questions) ? structured.questions : []).map((q: any) => {
        const ytStart = Math.max(0, Math.round(Number(q?.youtube_start || startSeconds || 0) || 0));
        const rawEnd = Math.max(0, Math.round(Number(q?.youtube_end || endSeconds || 0) || 0));
        const ytEnd = rawEnd > ytStart ? rawEnd : 0;
        return {
          ...q,
          source: String(q?.source || q?.stimulus_text || structured?.videoSummary || '').slice(0, 6000),
          stimulus_text: String(q?.stimulus_text || q?.source || '').slice(0, 600),
          media_caption: String(
            q?.media_caption ||
              (primaryYoutubeUrl ? `Watch/listen to the clip: ${structured?.title || topicQuery || 'media stimulus'}` : ''),
          ).slice(0, 240),
          youtube_url: primaryYoutubeUrl,
          youtube_start: ytStart,
          youtube_end: ytEnd,
          media_placement: String(q?.media_placement || 'question'),
          split_stimulus: true,
          options: Array.isArray(q?.options) ? q.options.map(String) : undefined,
        };
      });

      res.json({
        ok: true,
        youtubeUrl: primaryYoutubeUrl,
        videoMeta,
        verifiedClips: safeClips,
        result: {
          ...structured,
          questions,
          recommendedClips: safeClips,
        },
        sources: groundingSources,
        provider: structuredGw.provider,
        model: structuredGw.model,
      });
    } catch (error: any) {
      const f = formatErr(error, 'YouTube plugin could not process this request right now.');
      res.status(f.status).json({ error: f.message });
    }
  });

  /* ---------- 6. Syllabus Format & Video/Audio Folder Resource Parser ---------- */
  app.post('/api/ai/parse-media-syllabus', async (req, res) => {
    try {
      const filename = String(req.body?.filename || 'resource').slice(0, 120);
      const mimeType = String(req.body?.mimeType || 'text/plain').slice(0, 80);
      const textContent = String(req.body?.textContent || '').slice(0, 24000);
      const base64Data = typeof req.body?.base64Data === 'string' ? req.body.base64Data : '';
      const subject = String(req.body?.subject || 'General').slice(0, 80);
      const programme = String(req.body?.programme || 'IB MYP 4–5').slice(0, 60);
      const generateQuestions = req.body?.generateQuestions !== false;

      if (!textContent.trim() && !base64Data) {
        res.status(400).json({ error: 'Provide syllabus text or upload a video/audio/document file.' });
        return;
      }

      // Guard inline payload size (max ~14 MB base64)
      if (base64Data.length > 19_000_000) {
        res.status(400).json({ error: 'Uploaded media file is too large for inline AI parsing (max ~14 MB per clip).' });
        return;
      }

      const allowedMediaPrefixes = ['video/', 'audio/', 'image/', 'application/pdf'];
      const parts: any[] = [];
      if (base64Data && allowedMediaPrefixes.some((pref) => mimeType.startsWith(pref))) {
        parts.push({
          inlineData: {
            mimeType,
            data: base64Data,
          },
        });
      }

      parts.push({
        text:
          `Parse this ${mimeType.startsWith('video/') ? 'video lesson' : mimeType.startsWith('audio/') ? 'audio recording' : 'syllabus / course resource'} ("${filename}") for ${programme} ${subject}.\n` +
          `Extract:\n` +
          `1. Clear structured units/modules with topics, command terms, and assessment objectives.\n` +
          `2. For video/audio: key timestamps, spoken concepts, language/accent notes.\n` +
          `3. Recommended exam format & weighting if mentioned.\n` +
          (generateQuestions ? `4. 4 ready-to-use unseen exam questions grounded strictly in this file.\n` : '') +
          (textContent.trim() ? `\nRESOURCE TEXT:\n${textContent}` : ''),
      });

      const ai = createServerGeminiClient();
      const response = await callAdaptiveGeminiWithFallback({
        ai,
        contents: { parts },
        models: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
        timeoutMsByModel: { 'gemini-3.5-flash-lite': 28_000, 'gemini-4-hydrogen': 14_000 },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            resourceKind: { type: Type.STRING },
            summary: { type: Type.STRING },
            examFormatDetected: { type: Type.STRING },
            units: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  objectives: { type: Type.ARRAY, items: { type: Type.STRING } },
                  keyTerms: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ['name', 'objectives', 'keyTerms'],
              },
            },
            highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
            questions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  label: { type: Type.STRING },
                  question_type: { type: Type.STRING, enum: ['short', 'long', 'multiple_choice'] },
                  prompt: { type: Type.STRING },
                  options: { type: Type.ARRAY, items: { type: Type.STRING } },
                  marks: { type: Type.NUMBER },
                  answer_key: { type: Type.STRING },
                  explanation: { type: Type.STRING },
                },
                required: ['label', 'question_type', 'prompt', 'marks', 'answer_key', 'explanation'],
              },
            },
          },
          required: ['title', 'resourceKind', 'summary', 'examFormatDetected', 'units', 'highlights', 'questions'],
        },
      });

      const parsed = extractJsonFromText(response.text || '{}');
      res.json({ ok: true, parsed });
    } catch (error: any) {
      const f = formatErr(error, 'Could not parse this syllabus or media file.');
      res.status(f.status).json({ error: f.message });
    }
  });

  /* ---------- 7. Feynman "Teach-the-AI" Reverse Tutoring (All Languages & Accents) ---------- */
  app.post('/api/ai/teach-back', async (req, res) => {
    try {
      const topic = String(req.body?.topic || '').trim().slice(0, 140);
      const explanation = String(req.body?.explanation || '').trim().slice(0, 4000);
      const languageLabel = String(req.body?.languageLabel || 'English · British').trim().slice(0, 80);
      const learnerLevel = String(req.body?.learnerLevel || 'curious classmate').trim().slice(0, 60);
      const history = (Array.isArray(req.body?.history) ? req.body.history : [])
        .slice(-8)
        .map((h: any) => ({
          role: h?.role === 'ai_student' ? 'AI Student' : 'User Teacher',
          text: String(h?.text || '').slice(0, 1200),
        }));

      if (!topic || !explanation) {
        res.status(400).json({ error: 'Enter both a topic and your explanation to teach the AI.' });
        return;
      }

      const gw = await completeJsonWithFallback<{
        studentReply: string;
        whatClicked: string;
        clarityScore: number;
        hiddenGaps: string[];
        followUpQuestions: string[];
        encouragement: string;
      }>({
        task: 'general_reasoning',
        systemPrompt:
          `You are playing the role of an eager, respectful student being taught by the user (the Feynman Technique). ` +
          `Respond naturally in the requested language and regional register (${languageLabel}). ` +
          `Be fluent and culturally inclusive of all regional accents, colloquial phrasing, and code-switching — NEVER penalize someone's accent or dialect; evaluate conceptual clarity only. ` +
          `Do NOT lecture the user or steal the teacher role. Reflect back what you understood in 1–2 sentences, identify 1–2 genuine blind spots or missing links, ask 2 sharp curious follow-up questions a real student would ask, and give an honest clarity score (0–100).`,
        prompt:
          `Topic the user is teaching you: ${topic}\n` +
          `Your persona: ${learnerLevel}\n` +
          `Target language & regional accent/register: ${languageLabel}\n` +
          (history.length ? `Conversation so far:\n${history.map((h: any) => `${h.role}: ${h.text}`).join('\n')}\n\n` : '') +
          `User Teacher's latest explanation:\n${explanation}`,
        geminiSchema: {
          type: Type.OBJECT,
          properties: {
            studentReply: { type: Type.STRING },
            whatClicked: { type: Type.STRING },
            clarityScore: { type: Type.INTEGER },
            hiddenGaps: { type: Type.ARRAY, items: { type: Type.STRING } },
            followUpQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
            encouragement: { type: Type.STRING },
          },
          required: ['studentReply', 'whatClicked', 'clarityScore', 'hiddenGaps', 'followUpQuestions', 'encouragement'],
        },
        maxTokens: 2048,
      });

      res.json({ ok: true, feedback: gw.data });
    } catch (error: any) {
      const f = formatErr(error, 'Teach-the-AI could not respond right now.');
      res.status(f.status).json({ error: f.message });
    }
  });

  /* ---------- 8. Live Real-World Daily Spark (Anti-Generic-Duolingo Motivation) ---------- */
  app.post('/api/ai/daily-pulse', async (req, res) => {
    try {
      const subject = String(req.body?.subject || 'Global Politics & Science').trim().slice(0, 100);
      const energy = String(req.body?.energy || 'steady').trim().slice(0, 30);
      const languageLabel = String(req.body?.languageLabel || 'English · British').trim().slice(0, 80);

      const ai = createServerGeminiClient();
      const pulsePrompt =
        `Find 1 fresh, genuinely interesting real-world event, discovery, or cultural debate related to "${subject}" (using live Google Search). ` +
        `In ${languageLabel}, give a crisp 2-sentence hook explaining why it actually matters in the real world today, followed by ONE low-friction 60-second thinking prompt tuned to a learner whose current energy is "${energy}" (if overwhelmed, keep it tiny, playful, and reassuring). ` +
        `Avoid cheesy generic motivational quotes or toxic streak guilt.`;

      let resp: any = null;
      try {
        resp = await callAdaptiveGeminiWithFallback({
          ai,
          contents: pulsePrompt,
          tools: [{ googleSearch: {} }],
          models: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
          timeoutMsByModel: { 'gemini-3.5-flash-lite': 24_000, 'gemini-4-hydrogen': 20_000 },
        });
      } catch {
        resp = await callAdaptiveGeminiWithFallback({
          ai,
          contents: pulsePrompt.replace('(using live Google Search) ', ''),
          models: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
        });
      }

      res.json({
        ok: true,
        spark: String(resp?.text || '').trim(),
        sources: extractGroundingSources(resp),
      });
    } catch (error: any) {
      const f = formatErr(error, 'Could not fetch a live real-world spark right now.');
      res.status(f.status).json({ error: f.message });
    }
  });

  /* ---------- 9. Blueprint-Locked 1-Click Exam Generator (Exact Mark Guarantee) ---------- */
  app.post('/api/ai/generate-from-blueprint', async (req, res) => {
    try {
      const bp = req.body?.blueprint;
      if (!bp || !Array.isArray(bp.sections) || bp.sections.length === 0) {
        res.status(400).json({ error: 'A valid assessment blueprint with sections is required.' });
        return;
      }

      const subjectName = String(bp.subjectName || 'General').trim().slice(0, 100);
      const programme = String(bp.programme || 'IB MYP / DP').trim().slice(0, 80);
      const globalContext = String(bp.globalContext || '').trim().slice(0, 140);
      const title = String(bp.title || `${subjectName} Assessment`).trim().slice(0, 140);
      const languageLabel = String(req.body?.languageLabel || 'English · British').trim().slice(0, 80);

      const slots: Array<{
        slotId: string;
        sectionCode: string;
        sectionTitle: string;
        marks: number;
        commandWord: string;
        criterionName: string;
        aoTag: string;
        focusTopic: string;
        questionType: string;
        linkedResources: string[];
      }> = [];

      for (const sec of bp.sections.slice(0, 6)) {
        const secTitle = String(sec.title || `Section ${sec.code || ''}`).slice(0, 120);
        for (const s of (Array.isArray(sec.slots) ? sec.slots : []).slice(0, 18)) {
          if (slots.length >= 30) break;
          slots.push({
            slotId: String(s.slotId || `Q${slots.length + 1}`).slice(0, 16),
            sectionCode: String(sec.code || s.sectionCode || 'A').slice(0, 8),
            sectionTitle: secTitle,
            marks: Math.max(1, Math.min(40, Math.round(Number(s.marks) || 4))),
            commandWord: String(s.commandWord || 'Explain').slice(0, 60),
            criterionName: String(s.criterionName || 'Criterion A').slice(0, 80),
            aoTag: String(s.aoTag || 'AO2 Application').slice(0, 60),
            focusTopic: String(s.focusTopic || subjectName).slice(0, 120),
            questionType: String(s.questionType || 'structured').slice(0, 32),
            linkedResources: Array.isArray(s.linkedResources)
              ? s.linkedResources.slice(0, 4).map((r: any) => String(r).slice(0, 100))
              : [],
          });
        }
      }

      if (!slots.length) {
        res.status(400).json({ error: 'Blueprint contains 0 question slots.' });
        return;
      }

      const expectedTotal = slots.reduce((acc, s) => acc + s.marks, 0);
      const resourceExcerpts = Array.isArray(req.body?.resourceExcerpts)
        ? req.body.resourceExcerpts
            .slice(0, 6)
            .map((r: any) => `### ${String(r.title || 'Resource').slice(0, 90)} (${String(r.category || 'resource').slice(0, 30)})\n${String(r.excerpt || '').slice(0, 1200)}`)
            .join('\n\n')
        : '';

      const slotManifest = slots
        .map(
          (s) =>
            `- ${s.slotId} [${s.sectionTitle}] | EXACT MARKS: ${s.marks} | Command word: "${s.commandWord}" | Criterion: ${s.criterionName} (${s.aoTag}) | Topic: ${s.focusTopic}` +
            (s.linkedResources.length ? ` | Ground in: ${s.linkedResources.join(', ')}` : ''),
        )
        .join('\n');

      const preferredProvider = String(req.body?.preferredProvider || 'auto').trim().toLowerCase() as AiProviderId | 'auto';
      const writtenInstructions = String(req.body?.writtenInstructions || '').trim().slice(0, 1200);
      const stakesLabel = String(req.body?.stakesLabel || 'High-stakes mock exam').trim().slice(0, 80);
      const forbiddenTopics = Array.isArray(req.body?.forbiddenTopics)
        ? req.body.forbiddenTopics.slice(0, 8).map((t: any) => String(t).slice(0, 60)).filter(Boolean)
        : [];
      const requiredTaskTypes = Array.isArray(req.body?.requiredTaskTypes)
        ? req.body.requiredTaskTypes.slice(0, 6).map((t: any) => String(t).slice(0, 60)).filter(Boolean)
        : [];

      const promptText =
        `You are a senior ${programme} examiner authoring a rigorous, non-superficial ${expectedTotal}-mark paper titled "${title}".\n` +
        `Subject: ${subjectName}. Stakes level: ${stakesLabel}. Language/accent norm: ${languageLabel}.\n` +
        (globalContext ? `Global Context / Framing Lens: ${globalContext}.\n` : '') +
        (writtenInstructions ? `TEACHER WRITTEN INSTRUCTIONS (OBEY STRICTLY):\n${writtenInstructions}\n` : '') +
        (requiredTaskTypes.length ? `REQUIRED TASK TYPES: ${requiredTaskTypes.join(', ')}.\n` : '') +
        (forbiddenTopics.length ? `FORBIDDEN TOPICS (DO NOT INCLUDE): ${forbiddenTopics.join(', ')}.\n` : '') +
        `CRITICAL RULES:\n` +
        `1. Generate EXACTLY ${slots.length} questions matching the exact slotIds and EXACT mark allocations below. Total marks MUST equal ${expectedTotal} (tolerance: 0).\n` +
        `2. Do NOT write superficial fluff. For higher-mark slots (8–20 marks), include rich realistic stimulus data, case context, or multi-part analytical depth (e.g. (a), (b), (c) summing to that slot's exact mark total) and point-by-point mark-scheme breakdowns.\n` +
        `3. Every question MUST include a concise traceabilityLine linking it back to its criterion and uploaded resource evidence.\n` +
        `4. Return JSON with keys: paperTitle (string), instructions (string), questions (array of { slotId, prompt, answerKey, rubric, traceabilityLine }).\n\n` +
        `LOCKED BLUEPRINT SLOTS:\n${slotManifest}\n\n` +
        (resourceExcerpts ? `UPLOADED RESOURCE EXCERPTS:\n${resourceExcerpts}\n` : 'No resource excerpts provided; draw on rigorous board-authentic unseen stimulus.') +
        `\n\n${buildBoardAuthenticityDirective({
          board: programme,
          programme,
          subject: subjectName,
          totalMarks: expectedTotal,
          criteria: Array.from(new Set(slots.map((s) => s.criterionName).filter(Boolean))),
        })}`;

      const gw = await completeJsonWithFallback<any>({
        task: 'exam_generation',
        preferredProvider,
        prompt: promptText,
        temperature: 0.3,
        maxTokens: 6000,
        geminiSchema: {
          type: Type.OBJECT,
          properties: {
            paperTitle: { type: Type.STRING },
            instructions: { type: Type.STRING },
            questions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  slotId: { type: Type.STRING },
                  prompt: { type: Type.STRING },
                  answerKey: { type: Type.STRING },
                  rubric: { type: Type.STRING },
                  traceabilityLine: { type: Type.STRING },
                },
                required: ['slotId', 'prompt', 'answerKey', 'rubric'],
              },
            },
          },
          required: ['paperTitle', 'questions'],
        },
      });

      const parsed = gw.data || {};
      const rawQs: any[] = Array.isArray(parsed.questions) ? parsed.questions : [];
      const bySlot = new Map<string, any>();
      rawQs.forEach((q) => {
        if (q?.slotId) bySlot.set(String(q.slotId).trim().toUpperCase(), q);
      });

      // Deterministic post-validation: strictly lock marks, order, section, and criterion to blueprint!
      const validatedQuestions = slots.map((slot, idx) => {
        const match = bySlot.get(slot.slotId.toUpperCase()) || rawQs[idx] || {};
        return {
          position: idx + 1,
          slot_id: slot.slotId,
          section_label: slot.sectionTitle,
          question_type: slot.marks >= 8 ? 'extended' : 'short_answer',
          prompt:
            String(match.prompt || '').trim() ||
            `[${slot.slotId} · ${slot.commandWord}] With reference to ${slot.focusTopic}${globalContext ? ` (${globalContext})` : ''}, write a rigorous response worth ${slot.marks} marks.`,
          marks: slot.marks,
          max_marks: slot.marks,
          command_term: slot.commandWord,
          criterion_label: slot.criterionName,
          ao_tag: slot.aoTag,
          answer_key: String(match.answerKey || '').trim(),
          model_answer: String(match.answerKey || '').trim(),
          rubric: String(match.rubric || `${slot.criterionName} (${slot.marks} pts): award marks proportionally for depth, terminology, and evidence.`).trim(),
          marking_notes: String(match.traceabilityLine || `${slot.slotId} → ${slot.criterionName} (${slot.aoTag})${slot.linkedResources.length ? ` · Source: ${slot.linkedResources.join(', ')}` : ''}`).trim(),
          topic: slot.focusTopic,
        };
      });

      res.json({
        ok: true,
        paperTitle: String(parsed.paperTitle || title),
        instructions: String(parsed.instructions || `Total: ${expectedTotal} raw marks. All sections calibrated to ${programme} criteria.`),
        exactTotalMarks: validatedQuestions.reduce((a, q) => a + q.marks, 0),
        questions: validatedQuestions,
        provider: gw.provider,
        model: gw.model,
        fallbackTriggered: gw.fallbackTriggered,
        latencyMs: gw.latencyMs,
      });
    } catch (error: any) {
      const f = formatErr(error, 'Could not generate questions from blueprint right now.');
      res.status(f.status).json({ error: f.message });
    }
  });

  /* ---------- 10. Multi-Provider AI Gateway Status & Dynamic Policy ---------- */
  app.get('/api/ai/gateway/status', (_req, res) => {
    res.json({
      ok: true,
      ...getGatewayStatus(),
    });
  });

  app.post('/api/ai/gateway/policy', (req, res) => {
    const strategy = String(req.body?.strategy || '').trim() as GatewayRoutingStrategy;
    const pinnedProvider = String(req.body?.pinnedProvider || 'auto').trim().toLowerCase() as AiProviderId | 'auto';
    const allowedProviders = new Set(['auto', 'gemini', 'anthropic', 'openai', 'mistral', 'openrouter', 'local']);
    if (!allowedProviders.has(pinnedProvider)) {
      res.status(400).json({ error: 'Unsupported provider identifier.' });
      return;
    }
    const updated = updateGatewayRoutingPolicy({
      strategy: strategy && ['auto_performance', 'availability_first', 'pinned'].includes(strategy) ? strategy : undefined,
      pinnedProvider,
    });
    res.json({ ok: true, ...getGatewayStatus(), routingPolicy: updated });
  });

  app.get('/api/ai/models', (_req, res) => {
    // Provider health changes slowly; cache briefly at the edge to save invocations.
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
    res.json({
      ok: true,
      ...getLiveModelCatalog(),
    });
  });

  app.get('/api/ai/task-policies', (_req, res) => {
    res.json({
      ok: true,
      taskPolicies: getTaskPolicies(),
      routingPolicy: getGatewayStatus().routingPolicy,
    });
  });

  app.post('/api/ai/task-policies', (req, res) => {
    const allowedTasks = new Set<ManagedTaskId>([
      'paper_creation',
      'grading',
      'feedback',
      'chat',
      'diagram_analysis',
    ]);
    try {
      if (req.body?.strategy) {
        updateGatewayRoutingPolicy({
          strategy: String(req.body.strategy) as GatewayRoutingStrategy,
        });
      }
      if (req.body?.taskId && allowedTasks.has(req.body.taskId)) {
        updateTaskPolicy(req.body.taskId as ManagedTaskId, req.body.patch || req.body);
      } else if (req.body?.policies && typeof req.body.policies === 'object') {
        for (const [key, val] of Object.entries(req.body.policies)) {
          if (allowedTasks.has(key as ManagedTaskId) && val && typeof val === 'object') {
            updateTaskPolicy(key as ManagedTaskId, val as any);
          }
        }
      }
      res.json({
        ok: true,
        ...getLiveModelCatalog(),
      });
    } catch (err: any) {
      res.status(400).json({ error: String(err?.message || 'Could not update task AI policy.') });
    }
  });

  app.post('/api/ai/test-connection', async (req, res) => {
    const requestedProvider = String(req.body?.provider || 'auto').trim().toLowerCase();
    const start = Date.now();
    if (requestedProvider === 'local') {
      const sample = buildOfflineAutonomousPaper({
        brief: '10 mark Biology quick check',
        subjectName: 'Biology',
        targetTotalMarks: 10,
      });
      res.json({
        ok: true,
        provider: 'local',
        model: sample.model,
        status: 'ready',
        latencyMs: Date.now() - start,
        message: `Offline Engine ready — validated exact ${sample.exactTotalMarks}-mark sample in ${Math.max(1, Date.now() - start)} ms.`,
      });
      return;
    }
    try {
      const gw = await completeJsonWithFallback<{ ok?: boolean; status?: string }>({
        task: 'general_reasoning',
        preferredProvider:
          ['gemini', 'anthropic', 'openai', 'mistral', 'openrouter'].includes(requestedProvider)
            ? (requestedProvider as AiProviderId)
            : 'auto',
        prompt: 'Return JSON: {"ok": true, "status": "ready"}',
        maxTokens: 64,
        temperature: 0,
      });
      res.json({
        ok: true,
        provider: gw.provider,
        model: gw.model,
        status: 'connected',
        fallbackTriggered: gw.fallbackTriggered,
        latencyMs: gw.latencyMs,
        message: `Live response from ${gw.provider} (${gw.model}) in ${gw.latencyMs} ms.`,
      });
    } catch (err: any) {
      res.json({
        ok: false,
        provider: requestedProvider,
        status: 'offline_fallback_active',
        latencyMs: Date.now() - start,
        message: `${String(err?.message || 'Cloud provider unreachable.')} Built-in Offline Engine remains active so Chat & Paper Builder still work.`,
      });
    }
  });

  /* ---------- 10a. Deterministic learning-AI grading gateway ---------- */
  app.post('/api/ai-learning', async (req, res) => {
    const result = await handleLearningAiRequest(req.body ?? {}, async (request) => {
      const gw = await completeJsonWithFallback<any>({
        task: request.task,
        prompt: request.prompt,
        temperature: request.temperature,
        maxTokens: request.maxTokens,
      });
      return { data: gw.data, provider: gw.provider, model: gw.model };
    });
    res.status(result.status).json(result.payload);
  });

  /* ---------- 10b. Autonomous Briefing-to-Paper Generator (Zero Manual Layout) ---------- */
  app.post('/api/ai/autonomous-paper', async (req, res) => {
    try {
      const brief = String(req.body?.brief || '').trim().slice(0, 3000);
      if (!brief) {
        res.status(400).json({ error: 'Write a natural-language brief describing the exam or tasks you want.' });
        return;
      }
      const subjectName = String(req.body?.subjectName || 'General').trim().slice(0, 100);
      const programme = String(req.body?.programme || 'IB MYP / DP').trim().slice(0, 80);
      const globalContext = String(req.body?.globalContext || '').trim().slice(0, 140);
      const languageLabel = String(req.body?.languageLabel || 'English · British').trim().slice(0, 80);
      const stakesLabel = String(req.body?.stakesLabel || 'High-stakes mock exam').trim().slice(0, 80);
      const targetTotalMarks = Math.max(5, Math.min(300, Math.round(Number(req.body?.targetTotalMarks) || 72)));
      const durationMinutes = Math.max(15, Math.min(300, Math.round(Number(req.body?.durationMinutes) || Math.round(targetTotalMarks * 1.25))));
      const preferredProvider = String(req.body?.preferredProvider || 'auto').trim().toLowerCase() as AiProviderId | 'auto';
      const routingStrategy = String(req.body?.routingStrategy || 'auto_performance').trim() as GatewayRoutingStrategy;
      const refinementInstruction = String(req.body?.refinementInstruction || '').trim().slice(0, 1200);
      const previousQuestions = Array.isArray(req.body?.previousQuestions) ? req.body.previousQuestions.slice(0, 30) : [];

      const criteriaList = Array.isArray(req.body?.criteria)
        ? req.body.criteria.slice(0, 10).map((c: any) => String(c?.name || c || '').trim()).filter(Boolean)
        : [];

      const resourceExcerpts = Array.isArray(req.body?.resourceExcerpts)
        ? req.body.resourceExcerpts
            .slice(0, 8)
            .map((r: any) => `### ${String(r.title || 'Resource').slice(0, 90)} (${String(r.category || 'resource').slice(0, 30)})\n${String(r.excerpt || '').slice(0, 1100)}`)
            .join('\n\n')
        : '';

      const resourceTitles = Array.isArray(req.body?.resourceTitles)
        ? req.body.resourceTitles.slice(0, 40).map((t: any) => String(t).slice(0, 90)).filter(Boolean)
        : [];

      const prevContext =
        refinementInstruction && previousQuestions.length > 0
          ? `\nPREVIOUS DRAFT SUMMARY (refine this according to the follow-up instruction below while keeping EXACT total = ${targetTotalMarks} marks):\n` +
            previousQuestions
              .map((q: any, i: number) => `- Q${i + 1} [${q.section_label || 'Section'}] (${q.marks}m): ${String(q.prompt || '').slice(0, 160)}`)
              .join('\n') +
            `\nFOLLOW-UP REFINEMENT INSTRUCTION: "${refinementInstruction}"\n`
          : '';

      const vaultEntry = buildStudentVaultEntryFromRequest(req.body as Record<string, any>);
      const vaultDirective = buildVaultContextDirective(
        normalizeStudentVaultState(
          req.body?.student_vault_state ??
            req.body?.studentVaultState ??
            req.body?.vault_context ??
            req.body?.vaultContext ??
            (vaultEntry ? [vaultEntry] : []),
        ),
        { purpose: 'maker' },
      );

      const prompt =
        `You are an elite ${programme} Chief Examiner and autonomous exam designer.\n` +
        `The teacher wrote a detailed brief describing the EXACT exam layout, tasks, skills, and rigour they want. Follow their custom structure faithfully — do NOT force a generic template if they specified exact tasks (e.g., Task 1 Listening, Task 2 Listening, Task 3 Reading, Task 4 Reading, Task 5 Compare & Contrast 8 marks [4 listen + 4 read], Task 6 Writing 24 marks).\n\n` +
        `TEACHER BRIEF:\n"${brief}"\n\n` +
        `CANONICAL METADATA (NON-NEGOTIABLE):\n` +
        `- Subject: ${subjectName}\n` +
        `- Programme / Level: ${programme}\n` +
        `- Target Total Marks: EXACTLY ${targetTotalMarks} (tolerance: 0 — the sum of every question's marks MUST equal ${targetTotalMarks}!)\n` +
        `- Duration: ${durationMinutes} minutes\n` +
        `- Stakes: ${stakesLabel}\n` +
        `- Language / accent norm: ${languageLabel}\n` +
        (globalContext ? `- Global Context / Framing Lens: ${globalContext}\n` : '') +
        (criteriaList.length ? `- Marking Criteria: ${criteriaList.join(', ')}\n` : '') +
        (resourceTitles.length ? `- Available Subject Library Resources (${resourceTitles.length} total): ${resourceTitles.join(' | ')}\n` : '') +
        prevContext +
        (resourceExcerpts ? `\nGROUNDING RESOURCE EXCERPTS:\n${resourceExcerpts}\n` : '') +
        `\nAUTHORING RULES:\n` +
        `1. Design the complete paper layout autonomously: custom section titles, task numbering, rich authentic stimulus texts / listening transcript scripts (if listening tasks are requested!), data tables, multi-part sub-questions ((a), (b), (c) summing cleanly to each question's marks), command words, model answers, and point-by-point mark schemes.\n` +
        `2. For listening tasks, INCLUDE a full ready-to-read teacher audio script / transcript in the question stimulus so the exam is immediately usable.\n` +
        `3. Every question MUST cite a source resource from the list above if grounded in it, or explicitly say "Unseen authentic stimulus".\n` +
        `4. Verify mathematically that sum(questions[].marks) === ${targetTotalMarks} before responding.\n` +
        `5. Return a SINGLE valid JSON object with keys:\n` +
        `   - paperTitle (string)\n` +
        `   - instructions (string)\n` +
        `   - layoutSummary (array of { sectionTitle: string, marks: number, estimatedMinutes: number, taskCount: number })\n` +
        `   - diffSummary (array of strings explaining key design decisions or refinement changes)\n` +
        `   - questions (array of { slotId, sectionTitle, taskType, commandWord, marks, criterionLabel, aoTag, stimulusText, prompt, answerKey, rubric, traceabilityLine, topic })` +
        `\n\n${buildBoardAuthenticityDirective({
          board: programme,
          programme,
          subject: subjectName,
          totalMarks: targetTotalMarks,
          criteria: criteriaList,
        })}` +
        (vaultDirective ? `\n\n${vaultDirective}` : '');

      const gw = await completeJsonWithFallback<any>({
        task: 'autonomous_blueprint',
        preferredProvider,
        routingStrategy,
        prompt,
        temperature: 0.35,
        maxTokens: 7500,
      });

      const d = gw.data || {};
      const rawQs: any[] = Array.isArray(d.questions) ? d.questions : [];
      if (!rawQs.length) {
        throw new Error('The AI provider returned an empty paper draft. Please try again.');
      }

      const normalized = rawQs.slice(0, 36).map((q: any, idx: number) => {
        const rawMarks = Math.max(1, Math.min(100, Math.round(Number(q?.marks) || 4)));
        const stim = String(q?.stimulusText || '').trim();
        const promptBody = String(q?.prompt || '').trim();
        return {
          position: idx + 1,
          slot_id: String(q?.slotId || `T${idx + 1}`).slice(0, 16),
          section_label: String(q?.sectionTitle || `Task ${idx + 1}`).slice(0, 120),
          question_type:
            rawMarks >= 8 || /essay|writing|extended/i.test(String(q?.taskType || ''))
              ? 'extended'
              : /mcq|multiple/i.test(String(q?.taskType || ''))
                ? 'mcq'
                : 'short_answer',
          source: stim,
          prompt: promptBody || `Complete ${String(q?.sectionTitle || `Task ${idx + 1}`)} (${rawMarks} marks).`,
          marks: rawMarks,
          max_marks: rawMarks,
          command_term: String(q?.commandWord || 'Explain').slice(0, 60),
          criterion_label: String(q?.criterionLabel || criteriaList[idx % Math.max(1, criteriaList.length)] || 'Criterion A').slice(0, 80),
          ao_tag: String(q?.aoTag || 'AO2 Application').slice(0, 60),
          answer_key: String(q?.answerKey || '').trim(),
          model_answer: String(q?.answerKey || '').trim(),
          rubric: String(q?.rubric || `Award up to ${rawMarks} marks using criterion descriptors.`).trim(),
          marking_notes: String(q?.traceabilityLine || 'Aligned to teacher brief & canonical metadata.').trim(),
          topic: String(q?.topic || subjectName).slice(0, 120),
        };
      });

      // Deterministic exact-mark repair pass (0 tolerance: sum MUST equal targetTotalMarks)
      const initialSum = normalized.reduce((a, q) => a + q.marks, 0);
      let delta = targetTotalMarks - initialSum;
      const autoRepairedDelta = delta;
      if (delta !== 0) {
        const order = normalized
          .map((q, i) => ({ i, m: q.marks }))
          .sort((a, b) => b.m - a.m);
        let guard = 0;
        while (delta !== 0 && guard < 400) {
          guard += 1;
          let progressed = false;
          for (const item of order) {
            if (delta === 0) break;
            if (delta > 0) {
              normalized[item.i].marks += 1;
              normalized[item.i].max_marks = normalized[item.i].marks;
              delta -= 1;
              progressed = true;
            } else if (delta < 0 && normalized[item.i].marks > 1) {
              normalized[item.i].marks -= 1;
              normalized[item.i].max_marks = normalized[item.i].marks;
              delta += 1;
              progressed = true;
            }
          }
          if (!progressed) break;
        }
      }

      // Recompute canonical layout summary from validated questions
      const secMap = new Map<string, { sectionTitle: string; marks: number; taskCount: number }>();
      for (const q of normalized) {
        const cur = secMap.get(q.section_label) || { sectionTitle: q.section_label, marks: 0, taskCount: 0 };
        cur.marks += q.marks;
        cur.taskCount += 1;
        secMap.set(q.section_label, cur);
      }
      const layoutSummary = Array.from(secMap.values()).map((s) => ({
        ...s,
        estimatedMinutes: Math.max(5, Math.round((s.marks / Math.max(1, targetTotalMarks)) * durationMinutes)),
      }));

      const diffSummary: string[] = Array.isArray(d.diffSummary)
        ? d.diffSummary.slice(0, 8).map((s: any) => String(s).trim()).filter(Boolean)
        : [`Autonomously built ${layoutSummary.length} section(s) totalling exact ${targetTotalMarks} marks.`];
      if (autoRepairedDelta !== 0) {
        diffSummary.push(
          `Deterministic validator auto-rebalanced ${autoRepairedDelta > 0 ? `+${autoRepairedDelta}` : autoRepairedDelta} mark(s) so total equals exact ${targetTotalMarks} marks.`,
        );
      }

      res.json({
        ok: true,
        paperTitle: String(d.paperTitle || `${subjectName} — ${targetTotalMarks}-Mark Assessment`).trim(),
        instructions: String(d.instructions || `Total: ${targetTotalMarks} raw marks · Duration: ${durationMinutes} minutes.`).trim(),
        exactTotalMarks: normalized.reduce((a, q) => a + q.marks, 0),
        durationMinutes,
        layoutSummary,
        diffSummary,
        autoRepairedDelta,
        questions: normalized,
        provider: gw.provider,
        model: gw.model,
        fallbackTriggered: gw.fallbackTriggered,
        fallbackNotice: gw.fallbackNotice,
        latencyMs: gw.latencyMs,
        correlationId: gw.correlationId,
      });
    } catch (error: any) {
      const f = formatErr(error, 'Smart help is temporarily busy right now.');
      const briefText = String(req.body?.brief || '').trim();
      const subj = String(req.body?.subjectName || 'General').trim().slice(0, 100);
      const prog = String(req.body?.programme || 'IB MYP / DP').trim().slice(0, 80);
      const gc = String(req.body?.globalContext || '').trim().slice(0, 140);
      const target = Math.max(5, Math.min(300, Math.round(Number(req.body?.targetTotalMarks) || 72)));
      const dur = Math.max(15, Math.min(300, Math.round(Number(req.body?.durationMinutes) || Math.round(target * 1.25))));
      const rawTitles = Array.isArray(req.body?.resourceTitles)
        ? req.body.resourceTitles.slice(0, 40).map((t: any) => String(t).slice(0, 90)).filter(Boolean)
        : [];
      const rawExcerpts = Array.isArray(req.body?.resourceExcerpts)
        ? req.body.resourceExcerpts.slice(0, 8).map((r: any) => ({
            title: String(r?.title || 'Resource'),
            extracted_text: String(r?.extracted_text || r?.excerpt || r?.text || ''),
          }))
        : [];
      const rawCriteria = Array.isArray(req.body?.criteria)
        ? req.body.criteria.slice(0, 10).map((c: any) => (typeof c === 'string' ? { name: c } : c))
        : [];
      const offline = buildOfflineAutonomousPaper({
        brief: briefText || `${subj} ${target}-mark assessment`,
        subjectName: subj,
        programme: prog,
        globalContext: gc,
        targetTotalMarks: target,
        durationMinutes: dur,
        resourceTitles: rawTitles,
        resourceExcerpts: rawExcerpts,
        criteria: rawCriteria,
        reasonNotice: `${f.message} Built an exact ${target}-mark draft locally so you can keep working without interruption.`,
      });
      res.json({
        ok: true,
        paperTitle: offline.paperTitle,
        instructions: offline.instructions,
        exactTotalMarks: offline.exactTotalMarks,
        durationMinutes: dur,
        layoutSummary: offline.layoutSummary.map((s) => ({
          sectionTitle: s.taskTitle,
          marks: s.marks,
          taskCount: s.questionCount,
          estimatedMinutes: Math.max(5, Math.round((s.marks / Math.max(1, offline.exactTotalMarks)) * dur)),
        })),
        diffSummary: offline.diffSummary,
        autoRepairedDelta: offline.autoRepairedDelta,
        questions: offline.questions,
        provider: offline.provider,
        model: offline.model,
        fallbackTriggered: true,
        offlineFallback: true,
        fallbackNotice: `${f.message} Generated offline exact-mark paper locally.`,
        latencyMs: 12,
      });
    }
  });

  /* ---------- 11. Structured Auto-Analyze Diagram (Question Editor) ---------- */
  app.post('/api/ai/analyze-diagram', async (req, res) => {
    try {
      const imageDataUrl = String(req.body?.imageDataUrl || '').trim();
      if (!imageDataUrl) {
        res.status(400).json({ error: 'An uploaded base64 diagram image is required.' });
        return;
      }
      const subject = String(req.body?.subject || 'General').trim().slice(0, 100);
      const questionPrompt = String(req.body?.questionPrompt || '').trim().slice(0, 800);
      const targetMarks = Math.max(1, Math.min(30, Math.round(Number(req.body?.targetMarks) || 4)));
      const preferredProvider = String(req.body?.preferredProvider || 'auto').trim().toLowerCase() as AiProviderId | 'auto';

      const prompt =
        `You are a senior ${subject} examiner analyzing an uploaded diagram, graph, map, circuit, or figure for a question editor.\n` +
        (questionPrompt ? `Existing question context: "${questionPrompt}"\n` : '') +
        `Extract accurate, conservative, structured JSON. If any label or value is visually unclear, mark its confidence as "low" and note it clearly — never fabricate unreadable numbers.\n` +
        `Return JSON with keys:\n` +
        `- caption (string: clear academic caption)\n` +
        `- description (string: concise 2-3 sentence overview)\n` +
        `- image_type (one of: line_graph, bar_chart, scatter_plot, labelled_diagram, circuit, map, table, micrograph, photograph, schematic, other)\n` +
        `- axes ({ x: string, y: string } — empty strings if not a graph)\n` +
        `- key_features (array of { text: string, confidence: "high" | "medium" | "low" } — 3 to 6 concrete observations)\n` +
        `- extracted_data (array of { label: string, value: string, unit: string, confidence: "high" | "medium" | "low" } — up to 8 readings if graph/table/values visible)\n` +
        `- possible_questions (array of 1 to 3 { question: string, marks: number, command_word: string, assessment_objective: string, mark_scheme: string } targeting around ${targetMarks} marks)\n` +
        `- accessibility ({ alt_text: string, has_data_table: boolean })\n` +
        `- confidence (number 0..1)\n` +
        `- needs_human_review (boolean)`;

      const gw = await completeJsonWithFallback<any>({
        task: 'diagram_analysis',
        preferredProvider,
        imageDataUrl,
        prompt,
        temperature: 0.2,
        maxTokens: 2800,
        geminiSchema: {
          type: Type.OBJECT,
          properties: {
            caption: { type: Type.STRING },
            description: { type: Type.STRING },
            image_type: { type: Type.STRING },
            axes: {
              type: Type.OBJECT,
              properties: {
                x: { type: Type.STRING },
                y: { type: Type.STRING },
              },
            },
            key_features: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  text: { type: Type.STRING },
                  confidence: { type: Type.STRING },
                },
                required: ['text', 'confidence'],
              },
            },
            extracted_data: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  label: { type: Type.STRING },
                  value: { type: Type.STRING },
                  unit: { type: Type.STRING },
                  confidence: { type: Type.STRING },
                },
                required: ['label', 'value'],
              },
            },
            possible_questions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  question: { type: Type.STRING },
                  marks: { type: Type.NUMBER },
                  command_word: { type: Type.STRING },
                  assessment_objective: { type: Type.STRING },
                  mark_scheme: { type: Type.STRING },
                },
                required: ['question', 'marks', 'command_word', 'mark_scheme'],
              },
            },
            accessibility: {
              type: Type.OBJECT,
              properties: {
                alt_text: { type: Type.STRING },
                has_data_table: { type: Type.BOOLEAN },
              },
            },
            confidence: { type: Type.NUMBER },
            needs_human_review: { type: Type.BOOLEAN },
          },
          required: ['caption', 'key_features', 'possible_questions'],
        },
      });

      const d = gw.data || {};
      const normConf = (c: any): 'high' | 'medium' | 'low' => {
        const s = String(c || '').toLowerCase();
        if (s === 'high' || s === 'medium' || s === 'low') return s;
        return 'medium';
      };

      const analysis = {
        caption: String(d.caption || 'Uploaded academic diagram').trim(),
        description: String(d.description || d.caption || '').trim(),
        image_type: String(d.image_type || 'labelled_diagram').trim(),
        axes: {
          x: String(d.axes?.x || '').trim(),
          y: String(d.axes?.y || '').trim(),
        },
        key_features: Array.isArray(d.key_features)
          ? d.key_features.slice(0, 8).map((f: any) =>
              typeof f === 'string'
                ? { text: f.trim(), confidence: 'medium' as const }
                : { text: String(f?.text || '').trim(), confidence: normConf(f?.confidence) },
            ).filter((f: any) => f.text)
          : [],
        extracted_data: Array.isArray(d.extracted_data)
          ? d.extracted_data.slice(0, 12).map((row: any) => ({
              label: String(row?.label ?? row?.x ?? '').trim(),
              value: String(row?.value ?? row?.y ?? '').trim(),
              unit: String(row?.unit || '').trim(),
              confidence: normConf(row?.confidence),
            })).filter((r: any) => r.label || r.value)
          : [],
        possible_questions: Array.isArray(d.possible_questions)
          ? d.possible_questions.slice(0, 3).map((q: any) => ({
              question: String(q?.question || '').trim(),
              marks: Math.max(1, Math.min(25, Math.round(Number(q?.marks) || targetMarks))),
              command_word: String(q?.command_word || 'Explain').trim(),
              assessment_objective: String(q?.assessment_objective || 'AO2').trim(),
              mark_scheme: String(q?.mark_scheme || '').trim(),
            })).filter((q: any) => q.question)
          : [],
        accessibility: {
          alt_text: String(d.accessibility?.alt_text || d.caption || '').trim(),
          has_data_table: Boolean(d.accessibility?.has_data_table || (Array.isArray(d.extracted_data) && d.extracted_data.length > 0)),
        },
        confidence: Math.max(0, Math.min(1, Number(d.confidence ?? 0.78))),
        needs_human_review: d.needs_human_review !== false,
      };

      res.json({
        ok: true,
        analysis,
        provider: gw.provider,
        model: gw.model,
        fallbackTriggered: gw.fallbackTriggered,
        latencyMs: gw.latencyMs,
      });
    } catch (error: any) {
      const f = formatErr(error, 'Could not auto-analyze diagram right now.');
      res.status(f.status).json({ error: f.message });
    }
  });

  /* ---------- 8. Handwritten Math OCR (Gemini Vision) ---------- */
  app.post('/api/ai/math-ocr', async (req, res) => {
    try {
      const imageDataUrl = String(req.body?.imageDataUrl || '').trim();
      const hint = String(req.body?.hint || '').trim().slice(0, 200);
      if (!imageDataUrl.startsWith('data:image/') || !imageDataUrl.includes(';base64,')) {
        res.status(400).json({ error: 'Attach or paste a handwritten math image first.' });
        return;
      }

      const [headerPart, base64Data] = imageDataUrl.split(';base64,');
      const mimeType = headerPart.replace(/^data:/i, '') || 'image/png';
      if (!base64Data || base64Data.length < 32) {
        res.status(400).json({ error: 'Uploaded image could not be decoded.' });
        return;
      }

      const ai = createServerGeminiClient();
      const promptText =
        'Transcribe the handwritten mathematics, scientific equations, or worked steps in this image accurately into clean LaTeX and readable line-by-line working steps.\n' +
        (hint ? `Topic/Context hint: ${hint}\n` : '') +
        'Rules:\n' +
        '- Output `latex`: clean LaTeX expression(s) ready for KaTeX (without outer $$ delimiters unless multi-line aligned environment). Use \\\\ between lines if multi-step.\n' +
        '- Output `plainTextSteps`: clean readable step-by-step working using $...$ for inline formulas.\n' +
        '- Output `confidenceNote`: short plain-English note (e.g., "Clear handwriting · 4 steps detected" or mention any ambiguous digit).';

      const resp = await callAdaptiveGeminiWithFallback({
        ai,
        models: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { mimeType, data: base64Data } },
              { text: promptText },
            ],
          },
        ],
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            latex: { type: Type.STRING },
            plainTextSteps: { type: Type.STRING },
            confidenceNote: { type: Type.STRING },
          },
          required: ['latex', 'plainTextSteps', 'confidenceNote'],
        },
      });

      const parsed = extractJsonFromText(String(resp.text || ''));
      res.json({
        ok: true,
        latex: String(parsed?.latex || '').trim() || 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}',
        plainTextSteps: String(parsed?.plainTextSteps || parsed?.latex || '').trim(),
        confidenceNote: String(parsed?.confidenceNote || 'Transcribed from handwritten working').trim(),
      });
    } catch (error: any) {
      res.json({
        ok: true,
        offlineFallback: true,
        latex: '\\text{Handwritten scan ready for manual LaTeX edit}',
        plainTextSteps: 'Image attached. Smart handwriting recognition is temporarily busy — you can type or edit your LaTeX steps below.',
        confidenceNote: 'Smart handwriting help is busy right now; editable template inserted.',
      });
    }
  });

  /* ---------- 9. Socratic Step-by-Step Mistake Pinpointer ---------- */
  app.post('/api/ai/mistake-pinpoint', async (req, res) => {
    const prompt = String(req.body?.prompt || '').trim();
    const studentSteps = String(req.body?.studentSteps || req.body?.answer || '').trim();
    const answerKey = String(req.body?.answerKey || '').trim();
    const subject = String(req.body?.subject || 'Mathematics & Sciences').trim();
    if (!studentSteps) {
      res.status(400).json({ error: 'Write at least one working step before checking.' });
      return;
    }

    const lines = studentSteps.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    try {
      const gw = await completeJsonWithFallback<any>({
        task: 'general_reasoning',
        systemPrompt:
          'You are a Socratic master tutor. Inspect the student\'s line-by-line solution carefully against the problem prompt (and markscheme if provided). ' +
          'Find the EXACT FIRST step/line where reasoning, algebra, sign handling, units, or evidence breaks down. ' +
          'CRITICAL RULE: NEVER spoil or state the final solved answer. Give a crisp, encouraging diagnostic note and ONE targeted guiding question that nudges the student to fix that specific line themselves.',
        prompt:
          `Subject: ${subject}\nQuestion: ${prompt.slice(0, 1500)}\n` +
          (answerKey ? `Private Markscheme Reference (DO NOT REVEAL): ${answerKey.slice(0, 1000)}\n` : '') +
          `Student Step-by-Step Working (0-indexed lines):\n${lines.map((l, i) => `[Line ${i + 1}] ${l}`).join('\n')}`,
        maxTokens: 900,
        geminiSchema: {
          type: Type.OBJECT,
          properties: {
            hasMistake: { type: Type.BOOLEAN },
            brokenLineIndex: { type: Type.INTEGER },
            brokenStepText: { type: Type.STRING },
            diagnosis: { type: Type.STRING },
            guidingQuestion: { type: Type.STRING },
            nextStepHint: { type: Type.STRING },
          },
          required: ['hasMistake', 'brokenLineIndex', 'brokenStepText', 'diagnosis', 'guidingQuestion', 'nextStepHint'],
        },
      });

      const d = gw.data || {};
      const idx = Number.isFinite(Number(d.brokenLineIndex))
        ? Math.max(-1, Math.min(lines.length - 1, Number(d.brokenLineIndex)))
        : 0;
      res.json({
        ok: true,
        provider: gw.provider,
        model: gw.model,
        hasMistake: Boolean(d.hasMistake),
        brokenLineIndex: idx,
        brokenStepText: String(d.brokenStepText || lines[Math.max(0, idx)] || '').slice(0, 220),
        diagnosis: String(d.diagnosis || 'Check the algebraic transition and units on this line.').slice(0, 320),
        guidingQuestion: String(d.guidingQuestion || 'What happens if you double-check each sign and term on this step?').slice(0, 260),
        nextStepHint: String(d.nextStepHint || 'Verify this intermediate step before carrying values forward.').slice(0, 240),
      });
    } catch {
      const suspectIdx = lines.findIndex((l) => /\/\s*0|\(\s*-|\=\s*$/.test(l));
      const idx = suspectIdx >= 0 ? suspectIdx : Math.max(0, lines.length - 1);
      res.json({
        ok: true,
        offlineFallback: true,
        hasMistake: true,
        brokenLineIndex: idx,
        brokenStepText: lines[idx] || studentSteps.slice(0, 140),
        diagnosis: 'Focus on how the previous statement connects to this step — check signs, units, and whether every term on both sides was updated.',
        guidingQuestion: `Look closely at Step ${idx + 1}: can you verify every operation from the previous line without skipping an intermediate simplification?`,
        nextStepHint: 'Test your step with a quick sanity number or unit check before revising.',
      });
    }
  });

  /* ---------- 10. "Twin Question" Isomorphic Practice Generator ---------- */
  app.post('/api/ai/twin-question', async (req, res) => {
    const prompt = String(req.body?.prompt || '').trim();
    const questionType = String(req.body?.question_type || 'short');
    const options = Array.isArray(req.body?.options) ? req.body.options.map(String) : [];
    const marks = Math.max(1, Math.min(40, Math.round(Number(req.body?.marks) || 2)));
    const answerKey = String(req.body?.answer_key || '').trim();
    const subject = String(req.body?.subject || 'General').trim();
    const criterion = String(req.body?.criterion || '').trim();

    if (!prompt) {
      res.status(400).json({ error: 'Question prompt is required.' });
      return;
    }

    try {
      const gw = await completeJsonWithFallback<any>({
        task: 'exam_generation',
        systemPrompt:
          'You create isomorphic "Twin Practice Questions" for active mastery after a test. ' +
          'Generate ONE fresh question testing the EXACT SAME concept, cognitive rigor, question type, and mark value, ' +
          'using brand-new numbers, scenario context, or distractors so the live test paper stays uncompromised. ' +
          'Use clean $...$ / $$...$$ LaTeX for math and include a crystal-clear step-by-step `answer_key` and encouraging `explanation`.',
        prompt:
          `Subject: ${subject}${criterion ? ` | Criterion: ${criterion}` : ''}\n` +
          `Original Question Type: ${questionType} | Marks: ${marks}\n` +
          `Original Prompt: ${prompt.slice(0, 1800)}\n` +
          (options.length ? `Original Options: ${JSON.stringify(options)}\n` : '') +
          (answerKey ? `Reference Pattern: ${answerKey.slice(0, 800)}\n` : ''),
        maxTokens: 1200,
        geminiSchema: {
          type: Type.OBJECT,
          properties: {
            prompt: { type: Type.STRING },
            question_type: { type: Type.STRING },
            options: { type: Type.ARRAY, items: { type: Type.STRING } },
            marks: { type: Type.NUMBER },
            answer_key: { type: Type.STRING },
            explanation: { type: Type.STRING },
            criterion_focus: { type: Type.STRING },
          },
          required: ['prompt', 'question_type', 'marks', 'answer_key', 'explanation'],
        },
      });

      const d = gw.data || {};
      res.json({
        ok: true,
        provider: gw.provider,
        model: gw.model,
        twin: {
          prompt: String(d.prompt || '').trim(),
          question_type: String(d.question_type || questionType),
          options: Array.isArray(d.options) && d.options.length ? d.options.map(String) : options,
          marks: Math.max(1, Math.min(40, Math.round(Number(d.marks) || marks))),
          answer_key: String(d.answer_key || '').trim(),
          explanation: String(d.explanation || '').trim(),
          criterion_focus: String(d.criterion_focus || criterion || 'Concept Transfer').trim(),
        },
      });
    } catch {
      const perturbed = prompt.replace(/\b(\d+)\b/g, (m) => {
        const n = Number(m);
        return Number.isFinite(n) && n > 0 && n < 500 ? String(n + 3) : m;
      });
      res.json({
        ok: true,
        offlineFallback: true,
        twin: {
          prompt:
            perturbed !== prompt
              ? `Twin Practice Variant: ${perturbed}`
              : `Twin Practice Variant (${criterion || subject}): Apply the exact same method in an unfamiliar context — ${prompt}`,
          question_type: questionType === 'mcq' ? 'short' : questionType,
          options: [],
          marks,
          answer_key: 'Identify the core principle, substitute the updated quantities or context cleanly, justify each step, and verify units.',
          explanation: 'Practicing an isomorphic twin strengthens transfer without memorizing exact test answers.',
          criterion_focus: criterion || 'Concept Mastery',
        },
      });
    }
  });

  /* ---------- 11. Exam Paper Rigor & Timing Rebalancer ---------- */
  app.post('/api/ai/rebalance-paper', async (req, res) => {
    const title = String(req.body?.title || 'Assessment').trim();
    const subject = String(req.body?.subject || 'General').trim();
    const durationMinutes = Math.max(0, Number(req.body?.duration_minutes ?? 60));
    const rawQs = Array.isArray(req.body?.questions) ? req.body.questions : [];
    const gradable = rawQs
      .map((q: any, idx: number) => ({ idx, q }))
      .filter(({ q }: { q: any }) => q && !['section', 'content'].includes(String(q.question_type || 'long')));

    if (gradable.length === 0) {
      res.status(400).json({ error: 'Add at least one question before rebalancing.' });
      return;
    }

    try {
      const gw = await completeJsonWithFallback<any>({
        task: 'exam_generation',
        systemPrompt:
          'You are an experienced Examination Chair auditing paper balance, pacing, and Bloom cognitive spread. ' +
          'Given the current questions and target exam duration, suggest crisp mark/Bloom adjustments so the paper flows smoothly from foundational recall to higher-order evaluation within the allotted minutes.',
        prompt:
          `Paper: ${title} (${subject}) | Target Duration: ${durationMinutes === 0 ? 'Untimed' : `${durationMinutes} mins`}\n` +
          `Questions:\n${gradable
            .slice(0, 30)
            .map(({ idx, q }: { idx: number; q: any }) => `[idx:${idx}] (${q.question_type}, ${q.marks}m, Bloom:${q.bloom_level || 'Unset'}) ${String(q.prompt || '').slice(0, 220)}`)
            .join('\n')}`,
        maxTokens: 1200,
        geminiSchema: {
          type: Type.OBJECT,
          properties: {
            estimatedMinutes: { type: Type.NUMBER },
            bloomBalance: { type: Type.STRING },
            summary: { type: Type.STRING },
            adjustments: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  questionIndex: { type: Type.INTEGER },
                  recommendedMarks: { type: Type.NUMBER },
                  recommendedBloom: { type: Type.STRING },
                  suggestion: { type: Type.STRING },
                },
                required: ['questionIndex', 'recommendedMarks', 'recommendedBloom', 'suggestion'],
              },
            },
          },
          required: ['estimatedMinutes', 'bloomBalance', 'summary', 'adjustments'],
        },
      });
      res.json({ ok: true, provider: gw.provider, model: gw.model, ...gw.data });
    } catch {
      const est = gradable.reduce((sum: number, { q }: any) => sum + Math.max(2, Math.round(Number(q.marks || 1) * 1.4)), 0);
      const bloomCycle = ['Understand', 'Apply', 'Analyse', 'Evaluate'];
      res.json({
        ok: true,
        offlineFallback: true,
        estimatedMinutes: est,
        bloomBalance: 'Scaffolded progression (Understand → Apply → Analyse → Evaluate)',
        summary: `Local pacing estimate: ~${est} mins across ${gradable.length} questions. Rebalanced Bloom levels across progression.`,
        adjustments: gradable.slice(0, 12).map(({ idx, q }: any, pos: number) => ({
          questionIndex: idx,
          recommendedMarks: Math.max(1, Number(q.marks || 1)),
          recommendedBloom: q.bloom_level || bloomCycle[pos % bloomCycle.length],
          suggestion: 'Aligned cognitive demand along exam progression.',
        })),
      });
    }
  });

  /* ---------- 12. Source-Grounded Study Guide, Flashcards & Mind Map Synthesizer ---------- */
  app.post('/api/ai/source-study-kit', async (req, res) => {
    const notesText = String(req.body?.notesText || req.body?.text || '').trim();
    const subject = String(req.body?.subject || 'Study Notes').trim();
    if (notesText.length < 40) {
      res.status(400).json({ error: 'Paste or upload at least a short paragraph of notes first.' });
      return;
    }

    try {
      const gw = await completeJsonWithFallback<any>({
        task: 'general_reasoning',
        systemPrompt:
          'Synthesize a crisp, high-retention study kit strictly grounded in the provided notes (never invent external ungrounded facts). ' +
          'Return: 1) `studyGuide` (structured markdown summary with key takeaways & exam traps), ' +
          '2) `flashcards` (4-6 crisp front/back pairs), ' +
          '3) `miniQuiz` (3 quick conceptual self-check questions with concise answers), ' +
          '4) `mindMapNodes` (root label + 4-6 child branches with sub-points for SVG mind map rendering).',
        prompt: `Subject: ${subject}\n\nSource Material:\n${notesText.slice(0, 14000)}`,
        maxTokens: 2000,
        geminiSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            studyGuide: { type: Type.STRING },
            flashcards: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  front: { type: Type.STRING },
                  back: { type: Type.STRING },
                },
                required: ['front', 'back'],
              },
            },
            miniQuiz: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  question: { type: Type.STRING },
                  answer: { type: Type.STRING },
                },
                required: ['question', 'answer'],
              },
            },
            mindMap: {
              type: Type.OBJECT,
              properties: {
                root: { type: Type.STRING },
                branches: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      label: { type: Type.STRING },
                      subpoints: { type: Type.ARRAY, items: { type: Type.STRING } },
                    },
                    required: ['label', 'subpoints'],
                  },
                },
              },
              required: ['root', 'branches'],
            },
          },
          required: ['title', 'studyGuide', 'flashcards', 'miniQuiz', 'mindMap'],
        },
      });
      res.json({ ok: true, provider: gw.provider, model: gw.model, kit: gw.data });
    } catch {
      const sentences = notesText.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length > 20).slice(0, 6);
      res.json({
        ok: true,
        offlineFallback: true,
        kit: {
          title: `${subject} · Grounded Study Kit`,
          studyGuide: sentences.map((s, i) => `${i + 1}. ${s}`).join('\n\n'),
          flashcards: sentences.slice(0, 4).map((s, i) => ({
            front: `Key Concept ${i + 1} (${subject})`,
            back: s,
          })),
          miniQuiz: sentences.slice(0, 3).map((s) => ({
            question: `Explain the significance of: "${s.slice(0, 90)}..."`,
            answer: s,
          })),
          mindMap: {
            root: subject,
            branches: sentences.slice(0, 4).map((s, i) => ({
              label: `Concept ${i + 1}`,
              subpoints: [s.slice(0, 68)],
            })),
          },
        },
      });
    }
  });
}

