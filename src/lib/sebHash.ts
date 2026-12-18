import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { normalizeUrlWithoutFragment, parseSebConfigXml, serializeSebPlistForConfigKey } from './sebUtils.ts';

export function computeSebRequestHash(fullUrl: string, browserExamKey: string): string {
  const url = normalizeUrlWithoutFragment(fullUrl);
  const key = String(browserExamKey || '').trim();
  return crypto.createHash('sha256').update(url + key, 'utf8').digest('hex').toLowerCase();
}

export function hashSebQuitPassword(password: string): string {
  const clean = String(password || '');
  if (!clean) return '';
  return crypto.createHash('sha256').update(clean, 'utf8').digest('hex').toLowerCase();
}

export function computeSebConfigKeyHash(xml: string): string {
  const canonicalJson = serializeSebPlistForConfigKey(xml);
  if (!canonicalJson) return '';
  return crypto.createHash('sha256').update(canonicalJson, 'utf8').digest('hex').toLowerCase();
}

export function verifySebRequestHash(
  candidateUrls: string[],
  incomingHeader: string,
  browserExamKey: string,
): boolean {
  const key = String(browserExamKey || '').trim();
  const normalizedIncoming = String(incomingHeader || '').trim().toLowerCase();
  if (!key || !/^[a-f0-9]{64}$/.test(normalizedIncoming)) {
    return false;
  }

  const incomingBuf = Buffer.from(normalizedIncoming, 'hex');
  for (const rawUrl of candidateUrls) {
    if (!rawUrl) continue;
    const expectedHex = computeSebRequestHash(rawUrl, key);
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (expectedBuf.length === incomingBuf.length && crypto.timingSafeEqual(expectedBuf, incomingBuf)) {
      return true;
    }
  }
  return false;
}

function tryGunzipBuffer(buf: Buffer): Buffer {
  if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    return zlib.gunzipSync(buf);
  }
  return buf;
}

function decryptRnCryptorPayload(payload: Buffer, passwordVariants: string[]): Buffer | null {
  // RNCryptor v2/v3 format: [version:1][options:1][encSalt:8][hmacSalt:8][iv:16][ciphertext...][hmac:32]
  if (payload.length < 66) return null;
  const version = payload[0];
  if (version !== 2 && version !== 3) return null;
  const encSalt = payload.subarray(2, 10);
  const hmacSalt = payload.subarray(10, 18);
  const iv = payload.subarray(18, 34);
  const ciphertext = payload.subarray(34, payload.length - 32);
  const mac = payload.subarray(payload.length - 32);
  const macInput = payload.subarray(0, payload.length - 32);

  for (const pwd of passwordVariants) {
    const pwdBuf = Buffer.from(pwd, 'utf8');
    const encKey = crypto.pbkdf2Sync(pwdBuf, encSalt, 10000, 32, 'sha1');
    const hmacKey = crypto.pbkdf2Sync(pwdBuf, hmacSalt, 10000, 32, 'sha1');
    const expectedMac = crypto.createHmac('sha256', hmacKey).update(macInput).digest();
    if (!crypto.timingSafeEqual(expectedMac, mac)) {
      continue;
    }
    const decipher = crypto.createDecipheriv('aes-256-cbc', encKey, iv);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return tryGunzipBuffer(decrypted);
  }
  return null;
}

/**
 * Encrypt a .seb config XML into SEB's password-protected format:
 * a `pswd` header followed by an RNCryptor v3 payload (PBKDF2-SHA1 keys,
 * AES-256-CBC, HMAC-SHA256). The plist is gzipped first, matching the
 * SEB Config Tool. Safe Exam Browser prompts for this password on open.
 */
export function encryptSebConfigXml(xml: string, password: string): Buffer {
  const clean = String(password || '');
  if (!clean) throw new Error('A password is required to encrypt a .seb config.');
  if (!xml || !String(xml).includes('<plist')) {
    throw new Error('Refusing to encrypt an invalid .seb plist.');
  }
  const plaintext = zlib.gzipSync(Buffer.from(String(xml), 'utf8'));
  const version = 3;
  const options = 1;
  const encSalt = crypto.randomBytes(8);
  const hmacSalt = crypto.randomBytes(8);
  const iv = crypto.randomBytes(16);
  const pwdBuf = Buffer.from(clean, 'utf8');
  const encKey = crypto.pbkdf2Sync(pwdBuf, encSalt, 10000, 32, 'sha1');
  const hmacKey = crypto.pbkdf2Sync(pwdBuf, hmacSalt, 10000, 32, 'sha1');
  const cipher = crypto.createCipheriv('aes-256-cbc', encKey, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const header = Buffer.from([version, options]);
  const macInput = Buffer.concat([header, encSalt, hmacSalt, iv, ciphertext]);
  const mac = crypto.createHmac('sha256', hmacKey).update(macInput).digest();
  return Buffer.concat([Buffer.from('pswd', 'ascii'), macInput, mac]);
}

export interface InspectedSebFileResult {
  ok: boolean;
  isEncrypted: boolean;
  needsPassword: boolean;
  startUrl: string;
  configKeyHash: string;
  allowVirtualMachine: boolean | null;
  allowQuit: boolean | null;
  allowScreenSharing: boolean | null;
  enableUrlFilter: boolean | null;
  browserViewMode: number | null;
  summary: string;
  error?: string;
}

export function decodeSebFileBuffer(rawBuffer: Buffer, password?: string): InspectedSebFileResult {
  if (!rawBuffer || rawBuffer.length === 0) {
    return {
      ok: false,
      isEncrypted: false,
      needsPassword: false,
      startUrl: '',
      configKeyHash: '',
      allowVirtualMachine: null,
      allowQuit: null,
      allowScreenSharing: null,
      enableUrlFilter: null,
      browserViewMode: null,
      summary: 'Empty .seb file.',
      error: 'Empty .seb file.',
    };
  }

  let working = tryGunzipBuffer(rawBuffer);
  const header4 = working.subarray(0, 4).toString('ascii');

  if (header4 === 'plnd') {
    working = tryGunzipBuffer(working.subarray(4));
  } else if (header4 === 'pswd' || header4 === 'pwcc') {
    const cleanPass = String(password || '');
    if (!cleanPass) {
      return {
        ok: false,
        isEncrypted: true,
        needsPassword: true,
        startUrl: '',
        configKeyHash: '',
        allowVirtualMachine: null,
        allowQuit: null,
        allowScreenSharing: null,
        enableUrlFilter: null,
        browserViewMode: null,
        summary:
          'Password-encrypted .seb file detected. Enter your SEB Settings password to decrypt and extract ConfigKeyHash & startURL.',
      };
    }
    const variants = [
      cleanPass,
      crypto.createHash('sha256').update(cleanPass, 'utf8').digest('hex').toLowerCase(),
    ];
    const decrypted = decryptRnCryptorPayload(working.subarray(4), variants);
    if (!decrypted) {
      return {
        ok: false,
        isEncrypted: true,
        needsPassword: true,
        startUrl: '',
        configKeyHash: '',
        allowVirtualMachine: null,
        allowQuit: null,
        allowScreenSharing: null,
        enableUrlFilter: null,
        browserViewMode: null,
        summary: 'Incorrect SEB Settings password for this encrypted .seb file.',
        error: 'Incorrect SEB Settings password for this encrypted .seb file.',
      };
    }
    working = decrypted;
  }

  const xmlText = working.toString('utf8');
  const looksLikeXml = xmlText.includes('<plist') || xmlText.includes('<dict>') || xmlText.trimStart().startsWith('<?xml');
  if (!looksLikeXml) {
    return {
      ok: false,
      isEncrypted: true,
      needsPassword: true,
      startUrl: '',
      configKeyHash: '',
      allowVirtualMachine: null,
      allowQuit: null,
      allowScreenSharing: null,
      enableUrlFilter: null,
      browserViewMode: null,
      summary:
        'Binary or certificate-encrypted .seb file detected. Enter its Settings password or paste your 64-char Browser Exam Key directly.',
    };
  }

  const configKeyHash = computeSebConfigKeyHash(xmlText);
  const parsed = parseSebConfigXml(xmlText, configKeyHash);
  return {
    ok: true,
    isEncrypted: parsed.isEncrypted,
    needsPassword: false,
    startUrl: parsed.startUrl,
    configKeyHash,
    allowVirtualMachine: parsed.allowVirtualMachine,
    allowQuit: parsed.allowQuit,
    allowScreenSharing: parsed.allowScreenSharing,
    enableUrlFilter: parsed.enableUrlFilter,
    browserViewMode: parsed.browserViewMode,
    summary: parsed.summary,
  };
}
