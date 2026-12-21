/**
 * Deterministic, returnable student variants from one master seed.
 *
 * A single 64-bit seed per student fully reconstructs:
 *   - which items that student receives,
 *   - the option/distractor order of every item,
 *   - the geometry seed for every deterministic SVG diagram.
 *
 * Nothing is stored per question: the plan is a pure function of
 * (masterSeed, studentId, attempt). A compact Cuckoo filter plus an exact
 * in-memory signature set keeps variants distinct without shipping a large
 * assignment table between devices; the serialized form restores both.
 */

import { CuckooFilter } from './cuckooFilter.ts';
import { Pcg64, createPcg64, parseSeed, seedToHex, type Pcg64Snapshot } from './pcg64.ts';

export interface VariantPlannerInput {
  masterSeed: bigint | number | string;
  itemIds: readonly string[];
  /** How many items each student receives. Defaults to every item. */
  itemsPerVariant?: number;
  /** Optional option counts per item, used to permute distractors. */
  optionCounts?: Record<string, number>;
  salt?: string;
  maxAttempts?: number;
}

export interface StudentVariant {
  studentId: string;
  attempt: number;
  /** 64-bit seed, 16 lowercase hex characters. */
  seedHex: string;
  itemIds: string[];
  optionOrder: Record<string, number[]>;
  diagramSeeds: Record<string, string>;
  signature: string;
  unique: boolean;
  generator: Pcg64Snapshot;
}

interface SerializedPlanner {
  v: 1;
  masterSeed: string;
  salt: string;
  filter: string;
  variants: StudentVariant[];
}

const PLANNER_VERSION = 1;
const DEFAULT_MAX_ATTEMPTS = 64;

function cleanIds(itemIds: readonly string[]): string[] {
  return [...new Set((itemIds || []).map((id) => String(id ?? '').trim()).filter(Boolean))];
}

function signatureOf(itemIds: readonly string[]): string {
  return [...itemIds].sort().join('|');
}

export class VariantPlanner {
  private readonly masterSeed: bigint;
  private readonly salt: string;
  private readonly itemIds: string[];
  private readonly itemsPerVariant: number;
  private readonly optionCounts: Record<string, number>;
  private readonly maxAttempts: number;
  private readonly assignments = new Map<string, StudentVariant>();
  private readonly exact = new Set<string>();
  private index: CuckooFilter;

  constructor(input: VariantPlannerInput) {
    this.masterSeed = parseSeed(input.masterSeed);
    this.salt = String(input.salt || 'variant');
    this.itemIds = cleanIds(input.itemIds);
    if (!this.itemIds.length) throw new Error('A variant pool needs at least one item.');
    this.itemsPerVariant = Math.max(1, Math.min(this.itemIds.length, Math.trunc(Number(input.itemsPerVariant) || this.itemIds.length)));
    this.optionCounts = input.optionCounts || {};
    this.maxAttempts = Math.max(1, Math.min(4096, Math.trunc(Number(input.maxAttempts) || DEFAULT_MAX_ATTEMPTS)));
    this.index = new CuckooFilter({ bucketCount: 1024 });
  }

  get size(): number {
    return this.assignments.size;
  }

  get poolSize(): number {
    return this.itemIds.length;
  }

  /** Stream label isolates one student's sequence from every other student. */
  private streamSequence(studentId: string, attempt: number): bigint {
    return parseSeed(`${this.salt}:${studentId}:${attempt}`);
  }

  private derive(studentId: string, attempt: number): StudentVariant {
    const generator = createPcg64(this.masterSeed, this.streamSequence(studentId, attempt));
    const seed = generator.nextUint64();
    const selectionGenerator = createPcg64(seed, parseSeed(this.salt));
    const itemIds = selectionGenerator.shuffle(this.itemIds).slice(0, this.itemsPerVariant);

    const optionOrder: Record<string, number[]> = {};
    const diagramSeeds: Record<string, string> = {};
    for (const itemId of itemIds) {
      const optionCount = Math.max(0, Math.trunc(Number(this.optionCounts[itemId]) || 0));
      if (optionCount > 0) {
        optionOrder[itemId] = selectionGenerator
          .fork(`options:${itemId}`)
          .shuffle(Array.from({ length: optionCount }, (_, index) => index));
      }
      diagramSeeds[itemId] = seedToHex(selectionGenerator.fork(`diagram:${itemId}`).nextUint64()).slice(-16);
    }

    return {
      studentId: String(studentId),
      attempt,
      seedHex: seedToHex(seed).slice(-16),
      itemIds,
      optionOrder,
      diagramSeeds,
      signature: signatureOf(itemIds),
      unique: false,
      generator: generator.snapshot(),
    };
  }

  /**
   * Returns the same variant for the same student forever. On a signature
   * collision the stream advances deterministically until the variant is new;
   * a truly exhausted pool reuses the last attempt and reports `unique: false`.
   */
  plan(studentId: string): StudentVariant {
    const id = String(studentId || '').trim() || 'anonymous';
    const existing = this.assignments.get(id);
    if (existing) return existing;

    let candidate = this.derive(id, 0);
    for (let attempt = 0; attempt < this.maxAttempts && this.exact.has(candidate.signature); attempt += 1) {
      candidate = this.derive(id, attempt + 1);
    }
    const unique = !this.exact.has(candidate.signature);
    if (unique) {
      this.exact.add(candidate.signature);
      this.index.insert(candidate.signature);
    }
    const planned: StudentVariant = { ...candidate, unique };
    this.assignments.set(id, planned);
    return planned;
  }

  /** Frees a student's slot (e.g. a removed enrolment). The plan is not reused. */
  release(studentId: string): boolean {
    const id = String(studentId || '').trim();
    const existing = this.assignments.get(id);
    if (!existing) return false;
    this.assignments.delete(id);
    this.exact.delete(existing.signature);
    this.index.delete(existing.signature);
    return true;
  }

  /** Probabilistic membership, useful for cross-device "have I seen this". */
  has(signature: string): boolean {
    return this.exact.has(signature) || this.index.has(signature);
  }

  serialize(): string {
    const payload: SerializedPlanner = {
      v: PLANNER_VERSION,
      masterSeed: seedToHex(this.masterSeed),
      salt: this.salt,
      filter: this.index.serialize(),
      variants: [...this.assignments.values()].sort((left, right) => left.studentId.localeCompare(right.studentId)),
    };
    return JSON.stringify(payload);
  }

  static restore(serialized: string, input: Omit<VariantPlannerInput, 'masterSeed'> & { masterSeed?: bigint | number | string }): VariantPlanner {
    const parsed = JSON.parse(String(serialized || '{}')) as SerializedPlanner;
    if (parsed?.v !== PLANNER_VERSION) throw new Error('Unsupported variant planner payload.');
    const planner = new VariantPlanner({
      ...input,
      masterSeed: input.masterSeed ?? `0x${parsed.masterSeed}`,
      salt: input.salt ?? parsed.salt,
    });
    planner.index = CuckooFilter.deserialize(parsed.filter);
    for (const variant of parsed.variants || []) {
      planner.assignments.set(variant.studentId, variant);
      if (variant.unique) planner.exact.add(variant.signature);
    }
    return planner;
  }
}

/** 64-bit geometry seed for one diagram, stable for a student and item. */
export function diagramGeometrySeed(studentSeed: string | bigint, itemId: string): string {
  const generator = createPcg64(parseSeed(studentSeed), parseSeed(`diagram:${itemId}`));
  return seedToHex(generator.nextUint64()).slice(-16);
}
