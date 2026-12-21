import { createPcg64 } from './math/pcg64.ts';

export type RandomizationMode = 'fixed' | 'shuffle' | 'ai_variants';

export function hashSeed(seedStr: string): number {
  let h = 2166136261 >>> 0;
  const clean = String(seedStr || 'papertrail-seed');
  for (let i = 0; i < clean.length; i += 1) {
    h ^= clean.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function createSeededRng(seedStr: string): () => number {
  let state = hashSeed(seedStr) || 1;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Safe recursive-descent arithmetic evaluator (no eval / Function).
 */
export function evaluateSafeArithmetic(
  expr: string,
  vars: Record<string, number> = {},
): number | null {
  const input = String(expr || '').trim();
  if (!input || input.length > 160) return null;
  let pos = 0;

  const skipWs = () => {
    while (pos < input.length && /\s/.test(input[pos])) pos += 1;
  };

  const parseExpr = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (true) {
      skipWs();
      const ch = input[pos];
      if (ch === '+' || ch === '-') {
        pos += 1;
        const right = parseTerm();
        if (right === null) return null;
        left = ch === '+' ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  };

  const parseTerm = (): number | null => {
    let left = parsePower();
    if (left === null) return null;
    while (true) {
      skipWs();
      const ch = input[pos];
      if (ch === '*' || ch === '/') {
        pos += 1;
        const right = parsePower();
        if (right === null) return null;
        if (ch === '/') {
          if (right === 0) return null;
          left = left / right;
        } else {
          left = left * right;
        }
      } else {
        break;
      }
    }
    return left;
  };

  const parsePower = (): number | null => {
    const base = parseUnary();
    if (base === null) return null;
    skipWs();
    if (input[pos] === '^') {
      pos += 1;
      const exp = parsePower();
      if (exp === null) return null;
      return Math.pow(base, exp);
    }
    return base;
  };

  const parseUnary = (): number | null => {
    skipWs();
    if (input[pos] === '-') {
      pos += 1;
      const val = parseUnary();
      return val === null ? null : -val;
    }
    if (input[pos] === '+') {
      pos += 1;
      return parseUnary();
    }
    return parsePrimary();
  };

  const parsePrimary = (): number | null => {
    skipWs();
    if (input[pos] === '(') {
      pos += 1;
      const val = parseExpr();
      skipWs();
      if (input[pos] !== ')') return null;
      pos += 1;
      return val;
    }
    const numMatch = input.slice(pos).match(/^\d+(?:\.\d+)?/);
    if (numMatch) {
      pos += numMatch[0].length;
      return Number(numMatch[0]);
    }
    const identMatch = input.slice(pos).match(/^[a-zA-Z_][a-zA-Z0-9_]*/);
    if (identMatch) {
      const ident = identMatch[0];
      pos += ident.length;
      skipWs();
      if (input[pos] === '(') {
        pos += 1;
        const arg = parseExpr();
        skipWs();
        if (input[pos] !== ')' || arg === null) return null;
        pos += 1;
        if (ident === 'sqrt') return arg >= 0 ? Math.sqrt(arg) : null;
        if (ident === 'abs') return Math.abs(arg);
        if (ident === 'round') return Math.round(arg);
        if (ident === 'floor') return Math.floor(arg);
        if (ident === 'ceil') return Math.ceil(arg);
        return null;
      }
      if (ident in vars && Number.isFinite(vars[ident])) {
        return vars[ident];
      }
      if (ident === 'pi') return Math.PI;
      return null;
    }
    return null;
  };

  const result = parseExpr();
  skipWs();
  if (result === null || pos !== input.length || !Number.isFinite(result)) return null;
  return Math.round(result * 10000) / 10000;
}

/**
 * Generates deterministic variable bindings for `{{a}}` or `{{a:2:9}}` placeholders,
 * then resolves `{{=expr}}` formulas across stems, options, and answer keys.
 */
export function buildTemplateVariableBindings(
  texts: string[],
  seed: string,
): Record<string, number> {
  const rng = createSeededRng(seed);
  const vars: Record<string, number> = {};
  const combined = texts.join('\n');

  // Explicit range syntax: {{a:2:9}}
  const rangeRe = /\{\{([a-zA-Z_][a-zA-Z0-9_]*):(-?\d+):(-?\d+)\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = rangeRe.exec(combined)) !== null) {
    const name = m[1];
    const lo = Math.min(Number(m[2]), Number(m[3]));
    const hi = Math.max(Number(m[2]), Number(m[3]));
    if (!(name in vars)) {
      vars[name] = lo + Math.floor(rng() * (hi - lo + 1));
    }
  }

  // Plain variable tokens: {{a}}, {{b}}, etc.
  const plainRe = /\{\{([a-zA-Z_][a-zA-Z0-9_]*)\}\}/g;
  while ((m = plainRe.exec(combined)) !== null) {
    const name = m[1];
    if (!(name in vars)) {
      vars[name] = 2 + Math.floor(rng() * 8); // clean non-trivial 2..9 integers
    }
  }
  return vars;
}

export function renderVariantTemplateString(
  text: string,
  vars: Record<string, number>,
): string {
  if (!text || !text.includes('{{')) return text;
  let out = text.replace(/\{\{([a-zA-Z_][a-zA-Z0-9_]*):(-?\d+):(-?\d+)\}\}/g, (_all, name) =>
    name in vars ? String(vars[name]) : _all,
  );
  out = out.replace(/\{\{([a-zA-Z_][a-zA-Z0-9_]*)\}\}/g, (_all, name) =>
    name in vars ? String(vars[name]) : _all,
  );
  out = out.replace(/\{\{=([^}]+)\}\}/g, (_all, expr) => {
    const val = evaluateSafeArithmetic(expr, vars);
    return val !== null ? String(val) : _all;
  });
  return out;
}

export interface RandomizedQuestionResult<T extends Record<string, any>> {
  questions: T[];
  variantMap: Record<string, { options?: string[]; answer_key?: string }>;
}

/**
 * Pure, deterministic per-attempt paper randomization engine.
 * - Never mutates teacher canonical question objects.
 * - Keeps sections as strict boundaries.
 * - Keeps grouped subparts (`parent_id`) pinned immediately beneath their parent stem.
 * - Honors `lock_position` on top-level items.
 */
export function applyPaperRandomization<T extends Record<string, any>>(
  rawQuestions: T[],
  options: {
    mode: RandomizationMode;
    seed: string;
    shuffleChoices?: boolean;
    aiVariantOverrides?: Record<string, Partial<Pick<T, 'prompt' | 'options' | 'answer_key' | 'explanation'>>>;
  },
): RandomizedQuestionResult<T> {
  const source = Array.isArray(rawQuestions) ? rawQuestions.map((q) => ({ ...q })) : [];
  if (!source.length || options.mode === 'fixed') {
    return { questions: source, variantMap: {} };
  }

  const variantMap: Record<string, { options?: string[]; answer_key?: string }> = {};

  // Step 1: Hydrate variable templates or AI variant overrides when requested
  const hydrated = source.map((q) => {
    const qId = String(q.id || q.client_id || q.position || '');
    const next: Record<string, any> = {
      ...q,
      options: Array.isArray(q.options) ? [...q.options] : [],
    };
    const override = options.aiVariantOverrides?.[qId];
    if (options.mode === 'ai_variants' && override) {
      if (typeof override.prompt === 'string' && override.prompt.trim()) next.prompt = override.prompt;
      if (Array.isArray(override.options) && override.options.length) next.options = [...override.options];
      if (typeof override.answer_key === 'string') next.answer_key = override.answer_key;
      if (typeof override.explanation === 'string') next.explanation = override.explanation;
    }

    const shouldRandomizeValues =
      options.mode === 'ai_variants' || Boolean(next.randomize_values);
    if (shouldRandomizeValues) {
      const texts = [
        String(next.prompt || ''),
        String(next.source || ''),
        String(next.answer_key || ''),
        ...(Array.isArray(next.options) ? next.options.map(String) : []),
      ];
      if (texts.some((t) => t.includes('{{'))) {
        const vars = buildTemplateVariableBindings(texts, `${options.seed}:${qId}`);
        next.prompt = renderVariantTemplateString(String(next.prompt || ''), vars);
        if (next.source) next.source = renderVariantTemplateString(String(next.source), vars);
        if (next.answer_key) next.answer_key = renderVariantTemplateString(String(next.answer_key), vars);
        if (next.explanation) next.explanation = renderVariantTemplateString(String(next.explanation), vars);
        if (Array.isArray(next.options)) {
          next.options = next.options.map((opt: any) => renderVariantTemplateString(String(opt ?? ''), vars));
        }
      }
    }
    return next as T;
  });

  // Step 2: Group items into sections, keeping subparts (`parent_id`) bound to their parent
  type GroupUnit = { parent: T; children: T[]; locked: boolean };
  type SectionBucket = { header: T | null; units: GroupUnit[] };

  const sections: SectionBucket[] = [{ header: null, units: [] }];
  const unitByParentId = new Map<string, GroupUnit>();

  for (const item of hydrated) {
    const qType = String(item.question_type || 'long');
    if (qType === 'section') {
      sections.push({ header: item, units: [] });
      continue;
    }
    const parentId = String(item.parent_id || '').trim();
    if (parentId && unitByParentId.has(parentId)) {
      unitByParentId.get(parentId)!.children.push(item);
      continue;
    }
    const unit: GroupUnit = {
      parent: item,
      children: [],
      locked: Boolean(item.lock_position),
    };
    const itemId = String(item.id || item.client_id || '');
    if (itemId) unitByParentId.set(itemId, unit);
    sections[sections.length - 1].units.push(unit);
  }

  // Step 3: Deterministically shuffle unlocked units within each section
  const rng = createPcg64(`${options.seed}:order`);
  const ordered: T[] = [];

  for (const sec of sections) {
    if (sec.header) ordered.push(sec.header);
    const unlockedIndices: number[] = [];
    const unlockedUnits: GroupUnit[] = [];
    sec.units.forEach((u, idx) => {
      if (!u.locked) {
        unlockedIndices.push(idx);
        unlockedUnits.push(u);
      }
    });
    for (let i = unlockedUnits.length - 1; i > 0; i -= 1) {
      const j = rng.nextInt(i + 1);
      [unlockedUnits[i], unlockedUnits[j]] = [unlockedUnits[j], unlockedUnits[i]];
    }
    const arranged = [...sec.units];
    unlockedIndices.forEach((slotIdx, k) => {
      arranged[slotIdx] = unlockedUnits[k];
    });
    for (const unit of arranged) {
      ordered.push(unit.parent, ...unit.children);
    }
  }

  // Step 4: Deterministically shuffle MCQ options when enabled
  const shouldShuffleChoices = options.shuffleChoices !== false;
  const finalList = ordered.map((item) => {
    const qType = String(item.question_type || 'long');
    const qId = String(item.id || item.client_id || '');
    const opts = Array.isArray(item.options) ? [...item.options] : [];
    if (shouldShuffleChoices && qType === 'mcq' && opts.length > 1 && !item.lock_choices) {
      const choiceRng = createPcg64(`${options.seed}:choices:${qId}`);
      for (let i = opts.length - 1; i > 0; i -= 1) {
        const j = choiceRng.nextInt(i + 1);
        [opts[i], opts[j]] = [opts[j], opts[i]];
      }
    }
    if (qId) {
      variantMap[qId] = {
        ...(opts.length ? { options: opts } : {}),
        ...(item.answer_key !== undefined ? { answer_key: String(item.answer_key || '') } : {}),
      };
    }
    return {
      ...item,
      options: opts,
    };
  });

  return { questions: finalList, variantMap };
}
