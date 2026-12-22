/**
 * Mathematically aware answer equivalence.
 *
 * Compares what a student wrote with what the markscheme accepts instead of
 * string matching: fractions, decimals, percentages, repeating decimals,
 * simplified surds, mixed numbers and unit spellings all collapse to the same
 * value. The result keeps value and unit agreement separate so a unit mark can
 * be awarded independently.
 */

export interface Rational {
  numerator: number;
  denominator: number;
}

export interface Radical {
  coefficient: number;
  radicand: number;
}

export type ParsedKind = 'rational' | 'radical' | 'text';

export interface ParsedAnswer {
  raw: string;
  clean: string;
  kind: ParsedKind;
  rational?: Rational;
  radical?: Radical;
  unit?: string;
  percent?: boolean;
  approximate?: boolean;
}

export interface EquivalenceResult {
  equivalent: boolean;
  valueEquivalent: boolean;
  unitMatch: boolean;
  left: ParsedAnswer;
  right: ParsedAnswer;
  reason: string;
}

export interface EquivalenceOptions {
  requireUnits?: boolean;
  tolerance?: number;
}

const UNIT_ALIASES: Record<string, string> = {
  'm/s': 'm s^-1',
  'm s-1': 'm s^-1',
  'm s^{-1}': 'm s^-1',
  'ms-1': 'm s^-1',
  'm/sec': 'm s^-1',
  'metres per second': 'm s^-1',
  'meters per second': 'm s^-1',
  'km/h': 'km h^-1',
  'km h-1': 'km h^-1',
  'km h^{-1}': 'km h^-1',
  'cm3': 'cm^3',
  'cm^3': 'cm^3',
  'cm2': 'cm^2',
  'cm^2': 'cm^2',
  'm2': 'm^2',
  'm^2': 'm^2',
  m: 'm',
  metre: 'm',
  metres: 'm',
  meter: 'm',
  meters: 'm',
  s: 's',
  sec: 's',
  secs: 's',
  second: 's',
  seconds: 's',
  '%': '%',
  '\\%': '%',
};

function gcd(a: number, b: number): number {
  const x = Math.abs(Math.round(a));
  const y = Math.abs(Math.round(b));
  return y === 0 ? Math.max(1, x) : gcd(y, x % y);
}

export function reduceRational(value: Rational): Rational {
  const sign = value.denominator < 0 ? -1 : 1;
  const numerator = Math.round(value.numerator) * sign;
  const denominator = Math.max(1, Math.round(Math.abs(value.denominator)));
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

export function rationalToNumber(value: Rational): number {
  return value.numerator / value.denominator;
}

function decimalToRational(text: string): Rational | null {
  const match = text.match(/^([+-]?)(\d*)\.(\d+)$/);
  if (!match) return null;
  const sign = match[1] === '-' ? -1 : 1;
  const whole = match[2] ? Number(match[2]) : 0;
  const fraction = match[3];
  const denominator = 10 ** fraction.length;
  return reduceRational({ numerator: sign * (whole * denominator + Number(fraction)), denominator });
}

function repeatingDecimalToRational(text: string): Rational | null {
  const ellipsis = text.match(/^([+-]?)(\d*)\.(\d+?)\.\.\.$/);
  if (ellipsis) {
    const sign = ellipsis[1] === '-' ? -1 : 1;
    const whole = ellipsis[2] ? Number(ellipsis[2]) : 0;
    const repeat = ellipsis[3];
    const denominator = 10 ** repeat.length - 1;
    const numerator = whole * denominator + Number(repeat);
    return reduceRational({ numerator: sign * numerator, denominator });
  }
  const overline = text.match(/^([+-]?)(\d*)\.(\d*)\\overline\{(\d+)\}$/);
  if (overline) {
    const sign = overline[1] === '-' ? -1 : 1;
    const whole = overline[2] ? Number(overline[2]) : 0;
    const prefix = overline[3] || '';
    const repeat = overline[4];
    const prefixScale = 10 ** prefix.length;
    const repeatScale = 10 ** repeat.length - 1;
    const denominator = prefixScale * repeatScale;
    const numerator =
      whole * denominator + (prefix ? Number(prefix) * repeatScale : 0) + Number(repeat);
    return reduceRational({ numerator: sign * numerator, denominator });
  }
  return null;
}

function simplifyRadical(radicand: number, coefficient = 1): Radical {
  let outside = coefficient;
  let inside = Math.abs(radicand);
  for (let factor = Math.floor(Math.sqrt(inside)); factor >= 2; factor -= 1) {
    const square = factor * factor;
    if (inside % square === 0) {
      outside *= factor;
      inside /= square;
      factor = Math.floor(Math.sqrt(inside)) + 1;
    }
  }
  return { coefficient: outside * (radicand < 0 ? -1 : 1), radicand: inside };
}

function radicalValue(value: Radical): number {
  return value.coefficient * Math.sqrt(value.radicand);
}

export function normalizeUnit(unit: string | undefined): string {
  const raw = String(unit ?? '')
    .trim()
    .toLowerCase()
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\\,|\\;|\\!|\\ /g, ' ')
    .replace(/\\cdot|\\times|·/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\^\s*\{?(-?\d+)\}?/g, '^$1')
    .trim();
  return UNIT_ALIASES[raw] ?? raw;
}

function stripDelimiters(raw: string): string {
  return String(raw ?? '')
    .replace(/\$\$?/g, ' ')
    .replace(/\\left|\\right/g, '')
    .replace(/\\dfrac|\\tfrac/g, '\\frac')
    .replace(/\\,|\\;|\\!|\\ /g, ' ')
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitUnit(text: string): { body: string; unit?: string } {
  const prefix = text.match(
    /^(\\frac\{[^{}]+\}\{[^{}]+\}|[+-]?\d*\.\d+(?:\\overline\{\d+\}|\.\.\.)?|[+-]?\d*\\sqrt\{[^{}]+\}|[+-]?\d[\d,]*(?:\.\d+)?(?:\s*\/\s*[+-]?\d+(?:\.\d+)?)?|\d+)/,
  );
  if (!prefix) return { body: text };
  const body = prefix[0].trim();
  const unit = text.slice(prefix[0].length).trim();
  if (!unit || !/[a-zA-Z%°]/.test(unit)) return { body: text };
  return { body, unit };
}

function parseRadicalExpression(text: string): Radical | null {
  const clean = text.replace(/\s+/g, '');
  const plain = clean.match(/^([+-]?\d+(?:\.\d+)?)?\\?sqrt\{(\d+(?:\.\d+)?)\}$/);
  if (plain) {
    const coefficient = plain[1] === undefined || plain[1] === '' || plain[1] === '+' ? 1 : Number(plain[1]);
    return simplifyRadical(Number(plain[2]), coefficient);
  }
  const leading = clean.match(/^\\sqrt\{(\d+(?:\.\d+)?)\}([+-]?\d+(?:\.\d+)?)$/);
  if (leading) {
    return simplifyRadical(Number(leading[1]), Number(leading[2]));
  }
  const product = clean.match(/^([+-]?\d+(?:\.\d+)?)\\sqrt\{(\d+(?:\.\d+)?)\}$/);
  if (product) return simplifyRadical(Number(product[2]), Number(product[1]));
  return null;
}

function parseFractionExpression(text: string): Rational | null {
  const frac = text.match(/^\\frac\{([^{}]+)\}\{([^{}]+)\}$/);
  if (frac) {
    const numerator = parseValue(frac[1]);
    const denominator = parseValue(frac[2]);
    if (numerator?.rational && denominator?.rational) {
      const denominatorValue = rationalToNumber(denominator.rational);
      if (denominatorValue === 0) return null;
      return reduceRational({
        numerator: rationalToNumber(numerator.rational) * denominator.rational.denominator,
        denominator: denominator.rational.numerator,
      });
    }
    return null;
  }
  const simple = text.match(/^([+-]?\d+(?:\.\d+)?)\s*\/\s*([+-]?\d+(?:\.\d+)?)$/);
  if (simple) {
    const denominator = Number(simple[2]);
    if (denominator === 0) return null;
    const numerator = Number(simple[1]);
    if (Number.isInteger(numerator) && Number.isInteger(denominator)) {
      return reduceRational({ numerator, denominator });
    }
    return reduceRational({ numerator: Math.round(numerator * 1e6), denominator: Math.round(denominator * 1e6) });
  }
  const mixed = text.match(/^([+-]?\d+)\s+(\d+)\s*\/\s*(\d+)$/);
  if (mixed) {
    const whole = Number(mixed[1]);
    const sign = whole < 0 ? -1 : 1;
    const fraction = reduceRational({ numerator: Number(mixed[2]), denominator: Number(mixed[3]) });
    return reduceRational({
      numerator: sign * (Math.abs(whole) * fraction.denominator + fraction.numerator),
      denominator: fraction.denominator,
    });
  }
  return null;
}

function parseValue(raw: string): ParsedAnswer | null {
  const clean = stripDelimiters(raw);
  if (!clean) return null;
  const percent = /\\?%\s*$/.test(clean);
  const withoutPercent = clean.replace(/\\?%\s*$/, '').trim();
  const directRepeating = repeatingDecimalToRational(withoutPercent);
  if (directRepeating) {
    return {
      raw,
      clean,
      kind: 'rational',
      rational: percent
        ? reduceRational({ numerator: directRepeating.numerator, denominator: directRepeating.denominator * 100 })
        : directRepeating,
      unit: percent ? '%' : undefined,
      percent,
    };
  }
  const { body, unit } = splitUnit(withoutPercent);
  const numeric = body
    .trim()
    .replace(/^([+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?)$/, (amount) => amount.replace(/,/g, ''));
  const normalizedUnit = percent ? '%' : unit;

  const repeating = repeatingDecimalToRational(numeric);
  if (repeating) {
    return {
      raw,
      clean,
      kind: 'rational',
      rational: percent ? reduceRational({ numerator: repeating.numerator, denominator: repeating.denominator * 100 }) : repeating,
      unit: normalizedUnit,
      percent,
    };
  }

  const frac = parseFractionExpression(numeric);
  if (frac) {
    return {
      raw,
      clean,
      kind: 'rational',
      rational: percent ? reduceRational({ numerator: frac.numerator, denominator: frac.denominator * 100 }) : frac,
      unit: normalizedUnit,
      percent,
    };
  }

  const decimal = decimalToRational(numeric);
  if (decimal) {
    return {
      raw,
      clean,
      kind: 'rational',
      rational: percent ? reduceRational({ numerator: decimal.numerator, denominator: decimal.denominator * 100 }) : decimal,
      unit: normalizedUnit,
      percent,
    };
  }

  if (/^[+-]?\d+$/.test(numeric)) {
    const rational = reduceRational({ numerator: Number(numeric), denominator: 1 });
    return {
      raw,
      clean,
      kind: 'rational',
      rational: percent ? reduceRational({ numerator: rational.numerator, denominator: 100 }) : rational,
      unit: normalizedUnit,
      percent,
    };
  }

  const radical = parseRadicalExpression(numeric);
  if (radical) {
    return { raw, clean, kind: 'radical', radical, unit: normalizedUnit, percent };
  }

  return {
    raw,
    clean,
    kind: 'text',
    unit: normalizedUnit,
    percent,
  };
}

export function parseAnswer(raw: unknown): ParsedAnswer {
  const parsed = parseValue(String(raw ?? ''));
  if (parsed) return parsed;
  return { raw: String(raw ?? ''), clean: stripDelimiters(String(raw ?? '')), kind: 'text' };
}

export function canonicalText(raw: string): string {
  return stripDelimiters(raw)
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/\{([^{}])\}/g, '$1')
    .replace(/[.,;:]+$/g, '');
}

function valuesEqual(left: ParsedAnswer, right: ParsedAnswer, tolerance: number): boolean {
  if (left.kind === 'rational' && right.kind === 'rational' && left.rational && right.rational) {
    const a = reduceRational(left.rational);
    const b = reduceRational(right.rational);
    const crossDifference = Math.abs(a.numerator * b.denominator - b.numerator * a.denominator);
    return crossDifference / (a.denominator * b.denominator) <= tolerance;
  }
  if (left.kind === 'radical' && right.kind === 'radical' && left.radical && right.radical) {
    const a = simplifyRadical(left.radical.radicand, left.radical.coefficient);
    const b = simplifyRadical(right.radical.radicand, right.radical.coefficient);
    return a.radicand === b.radicand && Math.abs(a.coefficient - b.coefficient) <= tolerance;
  }
  const numericLeft =
    left.kind === 'rational' && left.rational
      ? rationalToNumber(left.rational)
      : left.kind === 'radical' && left.radical
        ? radicalValue(left.radical)
        : null;
  const numericRight =
    right.kind === 'rational' && right.rational
      ? rationalToNumber(right.rational)
      : right.kind === 'radical' && right.radical
        ? radicalValue(right.radical)
        : null;
  if (numericLeft !== null && numericRight !== null) {
    return Math.abs(numericLeft - numericRight) <= Math.max(tolerance, Math.abs(numericRight) * 1e-6);
  }
  if (left.kind === 'text' && right.kind === 'text') {
    const a = canonicalText(left.clean);
    const b = canonicalText(right.clean);
    return Boolean(a) && a === b;
  }
  return false;
}

export function answersEquivalent(
  studentAnswer: unknown,
  expectedAnswer: unknown,
  options: EquivalenceOptions = {},
): EquivalenceResult {
  const left = parseAnswer(studentAnswer);
  const right = parseAnswer(expectedAnswer);
  const tolerance = Math.max(0, options.tolerance ?? 1e-9);
  const valueEquivalent = valuesEqual(left, right, tolerance);
  const leftUnit = normalizeUnit(left.unit);
  const rightUnit = normalizeUnit(right.unit);
  const unitMatch = leftUnit === rightUnit;
  const unitsOk = options.requireUnits ? unitMatch : true;
  const equivalent = valueEquivalent && unitsOk;
  let reason = 'different-value';
  if (equivalent) reason = unitMatch ? 'equivalent' : 'equivalent-value-missing-or-variant-unit';
  else if (valueEquivalent && !unitsOk) reason = 'unit-mismatch';
  else if (left.kind === 'text' || right.kind === 'text') reason = 'text-mismatch';
  return { equivalent, valueEquivalent, unitMatch, left, right, reason };
}
