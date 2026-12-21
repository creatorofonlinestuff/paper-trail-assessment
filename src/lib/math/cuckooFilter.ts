/**
 * Compact Cuckoo Filter for client-side "already seen" deduplication.
 *
 * - 4 entries per bucket, 12-bit fingerprints by default (16-bit optional).
 * - Partial-key cuckoo hashing: the alternate bucket is `i1 ^ hash(fingerprint)`,
 *   so a lookup only needs the item hash and the stored fingerprint.
 * - Bounded relocation (500 kicks by default); a failed insert reports `false`
 *   instead of looping forever, so the caller can rebuild with more capacity.
 * - Binary-serializable to base64url without any platform Buffer dependency.
 *
 * At 80% load with 12-bit fingerprints the false-positive rate is ~0.2% and
 * there are zero false negatives by construction.
 */

export const CUCKOO_BUCKET_SIZE = 4;
export const CUCKOO_MAX_KICKS = 500;
export const CUCKOO_DEFAULT_FINGERPRINT_BITS = 12;

const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const MAGIC = 0xcf;

export interface CuckooFilterOptions {
  fingerprintBits?: 12 | 16;
  maxKicks?: number;
  bucketCount?: number;
}

export interface CuckooFilterStats {
  count: number;
  bucketCount: number;
  slots: number;
  loadFactor: number;
  fingerprintBits: number;
  bytes: number;
}

function encodeBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index];
    const b = index + 1 < bytes.length ? bytes[index + 1] : 0;
    const c = index + 2 < bytes.length ? bytes[index + 2] : 0;
    out += BASE64URL_ALPHABET[a >> 2];
    out += BASE64URL_ALPHABET[((a & 3) << 4) | (b >> 4)];
    if (index + 1 < bytes.length) out += BASE64URL_ALPHABET[((b & 15) << 2) | (c >> 6)];
    if (index + 2 < bytes.length) out += BASE64URL_ALPHABET[c & 63];
  }
  return out;
}

function decodeBase64Url(text: string): Uint8Array {
  const clean = String(text || '').trim();
  const lookup = new Map<string, number>();
  for (let index = 0; index < BASE64URL_ALPHABET.length; index += 1) lookup.set(BASE64URL_ALPHABET[index], index);
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of clean) {
    const value = lookup.get(char);
    if (value === undefined) throw new Error('Invalid base64url character in cuckoo filter.');
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return Uint8Array.from(bytes);
}

function fnv1a64Big(text: string): bigint {
  let hash = 0xcbf29ce484222325n;
  const mask = (1n << 64n) - 1n;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = (hash * 0x100000001b3n) & mask;
  }
  return hash;
}

function fingerprintHash(fingerprint: number): bigint {
  return fnv1a64Big(`fp:${fingerprint}`);
}

function nextPowerOfTwo(value: number): number {
  let result = 1;
  while (result < value) result *= 2;
  return result;
}

export class CuckooFilter {
  private buckets: Uint16Array;
  private bucketCount: number;
  private readonly fingerprintBits: 12 | 16;
  private readonly fingerprintMask: number;
  private readonly maxKicks: number;
  private itemCount = 0;

  constructor(options: CuckooFilterOptions = {}) {
    this.fingerprintBits = options.fingerprintBits === 16 ? 16 : 12;
    this.fingerprintMask = (1 << this.fingerprintBits) - 1;
    this.maxKicks = Math.max(1, Math.round(options.maxKicks ?? CUCKOO_MAX_KICKS));
    this.bucketCount = nextPowerOfTwo(Math.max(1, Math.round(options.bucketCount ?? 1024)));
    this.buckets = new Uint16Array(this.bucketCount * CUCKOO_BUCKET_SIZE);
  }

  private hashPair(item: string): { index: bigint; fingerprint: number } {
    const hash = fnv1a64Big(String(item));
    const index = hash & BigInt(this.bucketCount - 1);
    let fingerprint = Number((hash >> 32n) & BigInt(this.fingerprintMask));
    if (fingerprint === 0) fingerprint = 1;
    return { index, fingerprint };
  }

  private alternate(index: bigint, fingerprint: number): bigint {
    const mask = BigInt(this.bucketCount - 1);
    const delta = fingerprintHash(fingerprint) & mask;
    return (index ^ delta) & mask;
  }

  private bucketHas(index: bigint, fingerprint: number): boolean {
    const start = Number(index) * CUCKOO_BUCKET_SIZE;
    for (let slot = 0; slot < CUCKOO_BUCKET_SIZE; slot += 1) {
      if (this.buckets[start + slot] === fingerprint) return true;
    }
    return false;
  }

  private bucketInsert(index: bigint, fingerprint: number): boolean {
    const start = Number(index) * CUCKOO_BUCKET_SIZE;
    for (let slot = 0; slot < CUCKOO_BUCKET_SIZE; slot += 1) {
      if (this.buckets[start + slot] === 0) {
        this.buckets[start + slot] = fingerprint;
        return true;
      }
    }
    return false;
  }

  insert(item: string): boolean {
    const { index, fingerprint } = this.hashPair(item);
    if (this.bucketInsert(index, fingerprint)) {
      this.itemCount += 1;
      return true;
    }
    let currentIndex = index;
    let currentFingerprint = fingerprint;
    for (let kick = 0; kick < this.maxKicks; kick += 1) {
      const alternate = this.alternate(currentIndex, currentFingerprint);
      const start = Number(alternate) * CUCKOO_BUCKET_SIZE;
      const slot = kick % CUCKOO_BUCKET_SIZE;
      const victim = this.buckets[start + slot];
      if (victim === 0) {
        this.buckets[start + slot] = currentFingerprint;
        this.itemCount += 1;
        return true;
      }
      this.buckets[start + slot] = currentFingerprint;
      currentFingerprint = victim;
      currentIndex = alternate;
    }
    return false;
  }

  has(item: string): boolean {
    const { index, fingerprint } = this.hashPair(item);
    if (this.bucketHas(index, fingerprint)) return true;
    return this.bucketHas(this.alternate(index, fingerprint), fingerprint);
  }

  delete(item: string): boolean {
    const { index, fingerprint } = this.hashPair(item);
    const candidates = [index, this.alternate(index, fingerprint)];
    for (const candidate of candidates) {
      const start = Number(candidate) * CUCKOO_BUCKET_SIZE;
      for (let slot = 0; slot < CUCKOO_BUCKET_SIZE; slot += 1) {
        if (this.buckets[start + slot] === fingerprint) {
          this.buckets[start + slot] = 0;
          this.itemCount = Math.max(0, this.itemCount - 1);
          return true;
        }
      }
    }
    return false;
  }

  get size(): number {
    return this.itemCount;
  }

  get capacity(): number {
    return this.bucketCount * CUCKOO_BUCKET_SIZE;
  }

  get loadFactor(): number {
    return this.capacity ? this.itemCount / this.capacity : 0;
  }

  stats(): CuckooFilterStats {
    return {
      count: this.itemCount,
      bucketCount: this.bucketCount,
      slots: this.capacity,
      loadFactor: Number(this.loadFactor.toFixed(4)),
      fingerprintBits: this.fingerprintBits,
      bytes: this.byteLength(),
    };
  }

  /**
   * Header: magic, version, bits + bucket size, bucket count (u32), count (u32).
   * Occupied slots are stored densely after an occupancy bitmap, so the payload
   * scales with the number of seen items instead of the table's full capacity.
   */
  private headerBytes(): number {
    return 1 + 1 + 1 + 4 + 4;
  }

  private occupancyBytes(): number {
    return Math.ceil(this.capacity / 8);
  }

  private payloadBytes(): number {
    return Math.ceil((this.itemCount * this.fingerprintBits) / 8);
  }

  byteLength(): number {
    return this.headerBytes() + this.occupancyBytes() + this.payloadBytes();
  }

  serialize(): string {
    const bytes = new Uint8Array(this.byteLength());
    bytes[0] = MAGIC;
    bytes[1] = 1;
    bytes[2] = (this.fingerprintBits === 16 ? 16 : 12) | ((CUCKOO_BUCKET_SIZE & 15) << 4);
    const view = new DataView(bytes.buffer);
    view.setUint32(3, this.bucketCount, false);
    view.setUint32(7, this.itemCount, false);
    const bitmapOffset = this.headerBytes() * 8;
    let payloadBit = (this.headerBytes() + this.occupancyBytes()) * 8;
    for (let slot = 0; slot < this.capacity; slot += 1) {
      const value = this.buckets[slot];
      if (value === 0) continue;
      const occupancyBit = bitmapOffset + slot;
      bytes[occupancyBit >> 3] |= 1 << (7 - (occupancyBit & 7));
      for (let bit = this.fingerprintBits - 1; bit >= 0; bit -= 1) {
        if ((value >> bit) & 1) {
          const absolute = payloadBit + (this.fingerprintBits - 1 - bit);
          bytes[absolute >> 3] |= 1 << (7 - (absolute & 7));
        }
      }
      payloadBit += this.fingerprintBits;
    }
    return encodeBase64Url(bytes);
  }

  static deserialize(text: string): CuckooFilter {
    const bytes = decodeBase64Url(text);
    if (bytes.length < 11 || bytes[0] !== MAGIC) throw new Error('Not a Papertrail cuckoo filter.');
    const version = bytes[1];
    if (version !== 1) throw new Error(`Unsupported cuckoo filter version ${version}.`);
    const bits = bytes[2] & 15;
    if (bits !== 12 && bits !== 16) throw new Error('Unsupported fingerprint width.');
    if ((bytes[2] >> 4) !== CUCKOO_BUCKET_SIZE) throw new Error('Unsupported bucket size.');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const bucketCount = view.getUint32(3, false);
    const count = view.getUint32(7, false);
    if (bucketCount <= 0 || bucketCount > 1 << 24) throw new Error('Invalid bucket count.');
    const filter = new CuckooFilter({ fingerprintBits: bits as 12 | 16, bucketCount });
    if (count > filter.capacity) throw new Error('Cuckoo filter count exceeds capacity.');
    const bitmapOffset = 11 * 8;
    const occupancyBytes = Math.ceil(filter.capacity / 8);
    if (bytes.length < 11 + occupancyBytes) throw new Error('Truncated cuckoo filter.');
    let payloadBit = (11 + occupancyBytes) * 8;
    let read = 0;
    for (let slot = 0; slot < filter.capacity && read < count; slot += 1) {
      const occupancyBit = bitmapOffset + slot;
      if (!(bytes[occupancyBit >> 3] & (1 << (7 - (occupancyBit & 7))))) continue;
      let value = 0;
      for (let bit = 0; bit < bits; bit += 1) {
        const absolute = payloadBit + bit;
        if (absolute >> 3 >= bytes.length) throw new Error('Truncated cuckoo filter payload.');
        const set = bytes[absolute >> 3] & (1 << (7 - (absolute & 7)));
        value = (value << 1) | (set ? 1 : 0);
      }
      filter.buckets[slot] = value || 1;
      payloadBit += bits;
      read += 1;
    }
    if (read !== count) throw new Error('Cuckoo filter occupancy does not match its count.');
    filter.itemCount = count;
    return filter;
  }

  /** Build a filter sized so `ids` sit at or below `targetLoad`. */
  static fromIds(ids: readonly string[], options: CuckooFilterOptions & { targetLoad?: number } = {}): CuckooFilter {
    const targetLoad = Math.min(0.95, Math.max(0.5, options.targetLoad ?? 0.8));
    const requested = Math.ceil(ids.length / CUCKOO_BUCKET_SIZE / targetLoad);
    const filter = new CuckooFilter({ ...options, bucketCount: Math.max(options.bucketCount ?? 0, requested) });
    for (const id of ids) {
      if (!filter.insert(String(id))) {
        throw new Error('Cuckoo filter is full; rebuild with a larger capacity.');
      }
    }
    return filter;
  }
}
