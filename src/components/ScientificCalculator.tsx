import React, { useState } from 'react';
import { Calculator, Delete, RotateCcw, X } from 'lucide-react';

/**
 * Pure safe recursive-descent mathematical expression evaluator.
 * Supports: +, -, *, /, ^, parentheses, pi, e, Ans,
 * and functions: sin, cos, tan, asin, acos, atan, log (base 10), ln, sqrt, abs.
 * Respects degree/radian toggle for trig functions without ever invoking eval().
 */
export function evaluateSciExpression(rawInput: string, ans = 0, degrees = true): number {
  const src = String(rawInput || '')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/π/g, 'pi')
    .replace(/√\(/g, 'sqrt(')
    .replace(/\s+/g, '');

  if (!src) throw new Error('Enter an expression');

  let pos = 0;
  const peek = () => src[pos] || '';
  const consume = () => src[pos++];

  const toRad = (v: number) => (degrees ? (v * Math.PI) / 180 : v);
  const fromRad = (v: number) => (degrees ? (v * 180) / Math.PI : v);

  function parseExpression(): number {
    let val = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const rhs = parseTerm();
      val = op === '+' ? val + rhs : val - rhs;
    }
    return val;
  }

  function parseTerm(): number {
    let val = parsePower();
    while (peek() === '*' || peek() === '/') {
      const op = consume();
      const rhs = parsePower();
      if (op === '/') {
        if (rhs === 0) throw new Error('Division by zero');
        val /= rhs;
      } else {
        val *= rhs;
      }
    }
    return val;
  }

  function parsePower(): number {
    const base = parseUnary();
    if (peek() === '^') {
      consume();
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number {
    if (peek() === '+') {
      consume();
      return parseUnary();
    }
    if (peek() === '-') {
      consume();
      return -parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    if (peek() === '(') {
      consume();
      const val = parseExpression();
      if (peek() !== ')') throw new Error('Missing closing parenthesis');
      consume();
      return val;
    }

    if (/[0-9.]/.test(peek())) {
      const start = pos;
      while (/[0-9.eE]/.test(peek())) {
        if ((peek() === 'e' || peek() === 'E') && (src[pos + 1] === '+' || src[pos + 1] === '-')) {
          pos += 2;
          continue;
        }
        if (peek() === 'e' && !/[0-9+-]/.test(src[pos + 1] || '')) break;
        pos += 1;
      }
      const num = Number(src.slice(start, pos));
      if (!Number.isFinite(num)) throw new Error('Invalid number');
      return num;
    }

    if (/[a-zA-Z]/.test(peek())) {
      const start = pos;
      while (/[a-zA-Z]/.test(peek())) pos += 1;
      const ident = src.slice(start, pos).toLowerCase();

      if (ident === 'pi') return Math.PI;
      if (ident === 'e') return Math.E;
      if (ident === 'ans') return ans;

      if (peek() !== '(') throw new Error(`Unknown symbol: ${ident}`);
      consume();
      const arg = parseExpression();
      if (peek() !== ')') throw new Error('Missing closing parenthesis');
      consume();

      switch (ident) {
        case 'sin':
          return Math.sin(toRad(arg));
        case 'cos':
          return Math.cos(toRad(arg));
        case 'tan':
          return Math.tan(toRad(arg));
        case 'asin':
          return fromRad(Math.asin(arg));
        case 'acos':
          return fromRad(Math.acos(arg));
        case 'atan':
          return fromRad(Math.atan(arg));
        case 'log':
          if (arg <= 0) throw new Error('Domain error');
          return Math.log10(arg);
        case 'ln':
          if (arg <= 0) throw new Error('Domain error');
          return Math.log(arg);
        case 'sqrt':
          if (arg < 0) throw new Error('Complex root');
          return Math.sqrt(arg);
        case 'abs':
          return Math.abs(arg);
        default:
          throw new Error(`Unknown function: ${ident}`);
      }
    }

    throw new Error('Syntax error');
  }

  const out = parseExpression();
  if (pos < src.length) throw new Error('Unexpected trailing input');
  if (!Number.isFinite(out)) throw new Error('Math overflow');
  return Number(out.toPrecision(12));
}

export function ScientificCalculator({
  onClose,
  onInsertResult,
  inline = false,
}: {
  onClose?: () => void;
  onInsertResult?: (val: string) => void;
  inline?: boolean;
}) {
  const [expr, setExpr] = useState('');
  const [result, setResult] = useState<string>('0');
  const [ans, setAns] = useState<number>(0);
  const [degrees, setDegrees] = useState(true);
  const [error, setError] = useState('');
  const [history, setHistory] = useState<Array<{ expr: string; res: string }>>([]);

  const append = (token: string) => {
    setError('');
    setExpr((prev) => prev + token);
  };

  const evaluate = () => {
    if (!expr.trim()) return;
    try {
      const value = evaluateSciExpression(expr, ans, degrees);
      const formatted = String(value);
      setResult(formatted);
      setAns(value);
      setError('');
      setHistory((prev) => [{ expr, res: formatted }, ...prev].slice(0, 6));
    } catch (err: any) {
      setError(err?.message || 'Math Error');
    }
  };

  const keys: Array<{ label: string; insert?: string; action?: () => void; accent?: boolean; muted?: boolean }> = [
    { label: degrees ? 'DEG' : 'RAD', action: () => setDegrees((d) => !d), muted: true },
    { label: 'sin', insert: 'sin(' },
    { label: 'cos', insert: 'cos(' },
    { label: 'tan', insert: 'tan(' },
    { label: 'AC', action: () => { setExpr(''); setResult('0'); setError(''); }, muted: true },

    { label: 'ln', insert: 'ln(' },
    { label: 'log', insert: 'log(' },
    { label: '√', insert: 'sqrt(' },
    { label: 'xʸ', insert: '^' },
    { label: 'DEL', action: () => setExpr((prev) => prev.slice(0, -1)), muted: true },

    { label: '(', insert: '(' },
    { label: ')', insert: ')' },
    { label: 'π', insert: 'π' },
    { label: 'e', insert: 'e' },
    { label: '÷', insert: '/' },

    { label: '7', insert: '7' },
    { label: '8', insert: '8' },
    { label: '9', insert: '9' },
    { label: 'Ans', insert: 'Ans' },
    { label: '×', insert: '*' },

    { label: '4', insert: '4' },
    { label: '5', insert: '5' },
    { label: '6', insert: '6' },
    { label: 'x²', insert: '^2' },
    { label: '−', insert: '-' },

    { label: '1', insert: '1' },
    { label: '2', insert: '2' },
    { label: '3', insert: '3' },
    { label: '0', insert: '0' },
    { label: '+', insert: '+' },

    { label: '.', insert: '.' },
    { label: '10ˣ', insert: '10^' },
    { label: 'abs', insert: 'abs(' },
    { label: 'asin', insert: 'asin(' },
    { label: '=', action: evaluate, accent: true },
  ];

  return (
    <section
      className={inline ? 'sci-calc-panel inline' : 'sci-calc-panel'}
      aria-label="Scientific calculator"
    >
      <div className="sci-calc-head">
        <span className="sci-calc-title">
          <Calculator size={15} />
          <strong>Scientific Calculator</strong>
          <small>{degrees ? 'Degrees' : 'Radians'}</small>
        </span>
        <div className="sci-calc-head-actions">
          {onInsertResult && result !== '' && (
            <button
              type="button"
              className="button secondary small"
              onClick={() => onInsertResult(result)}
              title="Use current result as answer"
            >
              Use {result}
            </button>
          )}
          {onClose && (
            <button type="button" className="icon-button" aria-label="Close calculator" onClick={onClose}>
              <X size={15} />
            </button>
          )}
        </div>
      </div>

      <div className="sci-calc-screen">
        <input
          type="text"
          className="sci-calc-input"
          aria-label="Calculator expression"
          placeholder="Type or tap: 2*sin(30) + sqrt(16)"
          value={expr}
          onChange={(e) => {
            setError('');
            setExpr(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              evaluate();
            }
          }}
        />
        <div className="sci-calc-output">
          {error ? <span className="sci-calc-err">{error}</span> : <strong>{result}</strong>}
        </div>
      </div>

      <div className="sci-calc-grid">
        {keys.map((k) => (
          <button
            key={k.label}
            type="button"
            className={`sci-key ${k.accent ? 'accent' : k.muted ? 'muted' : ''}`}
            onClick={() => (k.action ? k.action() : append(k.insert || ''))}
          >
            {k.label === 'DEL' ? <Delete size={14} /> : k.label === 'AC' ? <RotateCcw size={13} /> : k.label}
          </button>
        ))}
      </div>

      {history.length > 0 && (
        <div className="sci-calc-tape">
          {history.map((item, idx) => (
            <button
              key={idx}
              type="button"
              className="sci-tape-row"
              onClick={() => {
                setExpr(item.expr);
                setResult(item.res);
              }}
            >
              <span>{item.expr}</span>
              <strong>= {item.res}</strong>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
