import type {
  CustomLockdownPolicy,
  LockdownContext,
  LockdownDecision,
  LockdownMode,
  LockdownStrategy,
} from './types.ts';

const TOKEN_PREFIX = 'ptd1';
const DEFAULT_TOKEN_MAX_AGE_SECONDS = 120;

function base64UrlToBytes(text: string): Uint8Array {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function toBytes(value: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(value.byteLength);
  copy.set(value);
  return copy as Uint8Array<ArrayBuffer>;
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

export interface DeviceHandshakePayload {
  app: string;
  deviceId: string;
  iat: number;
  [key: string]: unknown;
}

/** Verifies a `ptd1.<payload>.<signature>` device handshake token. */
export async function verifyDeviceHandshake(
  token: string,
  secret: string,
  options: { now?: number; maxAgeSeconds?: number } = {},
): Promise<{ ok: boolean; payload: DeviceHandshakePayload | null; reason: string }> {
  const parts = String(token || '').trim().split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) {
    return { ok: false, payload: null, reason: 'Malformed device handshake token.' };
  }
  if (!secret) {
    return { ok: false, payload: null, reason: 'Custom lockdown secret is not configured.' };
  }
  const [, payloadText, signatureText] = parts;
  let payload: DeviceHandshakePayload;
  try {
    payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(payloadText)));
  } catch {
    return { ok: false, payload: null, reason: 'Device handshake payload is not valid JSON.' };
  }
  if (!payload || typeof payload.app !== 'string' || typeof payload.iat !== 'number') {
    return { ok: false, payload: null, reason: 'Device handshake payload is incomplete.' };
  }
  const key = await hmacKey(secret);
  const valid = await crypto.subtle.verify(
    'HMAC',
    key,
    toBytes(base64UrlToBytes(signatureText)),
    toBytes(new TextEncoder().encode(`${TOKEN_PREFIX}.${payloadText}`)),
  );
  if (!valid) return { ok: false, payload: null, reason: 'Device handshake signature is invalid.' };

  const now = options.now ?? Date.now();
  const maxAgeMs = Math.max(5, options.maxAgeSeconds ?? DEFAULT_TOKEN_MAX_AGE_SECONDS) * 1000;
  if (payload.iat * 1000 + maxAgeMs < now) {
    return { ok: false, payload, reason: 'Device handshake token has expired.' };
  }
  if (payload.iat * 1000 - now > 60_000) {
    return { ok: false, payload, reason: 'Device handshake token is from the future.' };
  }
  return { ok: true, payload, reason: 'Device handshake verified.' };
}

/** Test/authoring helper - the same token format the custom kiosk app signs. */
export async function createDeviceHandshake(
  payload: Omit<DeviceHandshakePayload, 'iat'> & { iat?: number },
  secret: string,
): Promise<string> {
  const full: DeviceHandshakePayload = {
    ...payload,
    app: String(payload.app),
    deviceId: String(payload.deviceId),
    iat: payload.iat ?? Math.floor(Date.now() / 1000),
  };
  const payloadText = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(full)));
  const key = await hmacKey(secret);
  const signature = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${TOKEN_PREFIX}.${payloadText}`)),
  );
  return `${TOKEN_PREFIX}.${payloadText}.${bytesToBase64Url(signature)}`;
}

export class NormalLockdownStrategy implements LockdownStrategy {
  readonly mode: LockdownMode = 'normal';

  async evaluate(context: LockdownContext): Promise<LockdownDecision> {
    const focusLosses = Number(context.telemetry?.focusLosses || 0);
    return {
      mode: this.mode,
      allowed: true,
      reason: 'Standard browser delivery with anti-cheat telemetry.',
      requiresFullscreen: false,
      trackFocus: true,
      trackVisibility: true,
      badge: {
        label: focusLosses > 0 ? `Browser mode · ${focusLosses} focus loss${focusLosses === 1 ? '' : 'es'}` : 'Browser mode',
        tone: focusLosses > 0 ? 'warning' : 'neutral',
      },
    };
  }
}

export class SebLockdownStrategy implements LockdownStrategy {
  readonly mode: LockdownMode = 'seb';

  async evaluate(context: LockdownContext): Promise<LockdownDecision> {
    const verified = context.sebVerified === true || context.clientKind === 'seb';
    return {
      mode: this.mode,
      allowed: verified,
      reason: verified
        ? 'Safe Exam Browser session verified.'
        : 'Open this paper in Safe Exam Browser - the SEB session is not verified.',
      requiresFullscreen: true,
      trackFocus: true,
      trackVisibility: true,
      badge: verified
        ? { label: 'SEB verified', tone: 'success' }
        : { label: 'SEB required', tone: 'warning' },
    };
  }
}

export class CustomLockdownStrategy implements LockdownStrategy {
  readonly mode: LockdownMode = 'custom';
  private readonly policy: CustomLockdownPolicy;

  constructor(policy: CustomLockdownPolicy = {}) {
    this.policy = policy;
  }

  async evaluate(context: LockdownContext): Promise<LockdownDecision> {
    const base = {
      mode: this.mode,
      requiresFullscreen: true,
      trackFocus: true,
      trackVisibility: true,
    };
    const userAgent = String(context.userAgent || '');
    const allowedPrefixes = (this.policy.allowedUserAgentPrefixes || []).filter(Boolean);
    const signatureOk =
      allowedPrefixes.length === 0 || allowedPrefixes.some((prefix) => userAgent.startsWith(prefix));
    if (!signatureOk) {
      return {
        ...base,
        allowed: false,
        reason: 'This device does not match the approved lockdown app signature.',
        badge: { label: 'Unverified kiosk app', tone: 'danger' },
      };
    }

    const verification = await verifyDeviceHandshake(context.deviceToken || '', this.policy.hmacSecret || '', {
      now: context.now,
      maxAgeSeconds: this.policy.tokenMaxAgeSeconds,
    });
    if (!verification.ok) {
      return {
        ...base,
        allowed: false,
        reason: verification.reason,
        badge: { label: 'Kiosk handshake failed', tone: 'danger' },
      };
    }

    const allowedApps = (this.policy.allowedApps || []).filter(Boolean);
    if (allowedApps.length > 0 && !allowedApps.includes(String(verification.payload?.app || ''))) {
      return {
        ...base,
        allowed: false,
        reason: `App "${verification.payload?.app}" is not allowed for this exam.`,
        badge: { label: 'App not allowed', tone: 'danger' },
      };
    }

    return {
      ...base,
      allowed: true,
      reason: 'Custom lockdown app verified by signature and signed handshake.',
      badge: { label: `Custom kiosk · ${verification.payload?.app || 'verified'}`, tone: 'success' },
    };
  }
}
