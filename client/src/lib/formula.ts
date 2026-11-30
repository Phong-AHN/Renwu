/*
 * Formula custom fields: arithmetic over other fields, e.g. `{Budget} * 1.1` or `round({points} / 2)`.
 * A small recursive-descent parser — no eval — supporting + - * / %, parentheses, unary minus and
 * round/floor/ceil/abs/min/max. References: {Field name}, {points}, {estimate} (minutes), {tracked} (hours).
 */
import type { CustomField, Task } from './types';

type Tok = { t: 'num'; v: number } | { t: 'id'; v: string } | { t: 'op'; v: string };

function tokenize(src: string, resolve: (name: string) => number | null): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t') {
      i++;
    } else if (c === '{') {
      const end = src.indexOf('}', i);
      if (end === -1) throw new Error('Missing }');
      const v = resolve(src.slice(i + 1, end).trim());
      if (v === null) throw new Error('empty');
      out.push({ t: 'num', v });
      i = end + 1;
    } else if ((c >= '0' && c <= '9') || c === '.') {
      let j = i;
      while (j < src.length && ((src[j] >= '0' && src[j] <= '9') || src[j] === '.')) j++;
      out.push({ t: 'num', v: Number(src.slice(i, j)) });
      i = j;
    } else if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')) {
      let j = i;
      while (j < src.length && /[a-zA-Z]/.test(src[j])) j++;
      out.push({ t: 'id', v: src.slice(i, j).toLowerCase() });
      i = j;
    } else if ('+-*/%(),'.includes(c)) {
      out.push({ t: 'op', v: c });
      i++;
    } else throw new Error(`Unexpected “${c}”`);
  }
  return out;
}

const FUNCS: Record<string, (...a: number[]) => number> = {
  round: (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d,
  floor: Math.floor,
  ceil: Math.ceil,
  abs: Math.abs,
  min: Math.min,
  max: Math.max,
};

function parse(toks: Tok[]): number {
  let p = 0;
  const peek = () => toks[p];
  const eat = (v?: string) => {
    const t = toks[p++];
    if (!t || (v && (t.t !== 'op' || t.v !== v))) throw new Error('Syntax error');
    return t;
  };
  const primary = (): number => {
    const t = peek();
    if (!t) throw new Error('Unexpected end');
    if (t.t === 'num') return (p++, t.v);
    if (t.t === 'op' && t.v === '(') {
      eat('(');
      const v = expr();
      eat(')');
      return v;
    }
    if (t.t === 'op' && t.v === '-') return (p++, -primary());
    if (t.t === 'id') {
      p++;
      const fn = FUNCS[t.v];
      if (!fn) throw new Error(`Unknown function ${t.v}`);
      eat('(');
      const args = [expr()];
      while (peek()?.t === 'op' && peek()!.v === ',') (eat(','), args.push(expr()));
      eat(')');
      return fn(...args);
    }
    throw new Error('Syntax error');
  };
  const term = (): number => {
    let v = primary();
    while (peek()?.t === 'op' && '*/%'.includes(String(peek()!.v))) {
      const op = String(eat().v);
      const r = primary();
      v = op === '*' ? v * r : op === '/' ? v / r : v % r;
    }
    return v;
  };
  const expr = (): number => {
    let v = term();
    while (peek()?.t === 'op' && '+-'.includes(String(peek()!.v))) {
      const op = String(eat().v);
      const r = term();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  };
  const v = expr();
  if (p < toks.length) throw new Error('Syntax error');
  return v;
}

/** Value of a formula field for a task (null when an input is empty or the formula is invalid). */
export function evalFormula(field: CustomField, task: Task, fields: CustomField[]): number | null {
  const src = String(field.config.expression ?? '').trim();
  if (!src) return null;
  const resolve = (name: string): number | null => {
    const k = name.toLowerCase();
    if (k === 'points') return task.points ?? null;
    if (k === 'estimate') return task.timeEstimate ?? null;
    if (k === 'tracked') return task.timeSpent ? task.timeSpent / 3600 : 0;
    const f = fields.find((x) => x.name.toLowerCase() === k && x.id !== field.id);
    if (!f) return null;
    const v = f.type === 'formula' ? evalFormula(f, task, fields.filter((x) => x.id !== field.id)) : task.fields[f.id];
    const n = Number(v);
    return v === null || v === undefined || v === '' || Number.isNaN(n) ? null : n;
  };
  try {
    const v = parse(tokenize(src, resolve));
    return Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : null;
  } catch {
    return null;
  }
}

/** Validate an expression (for the field editor). Returns an error message or null. */
export function formulaError(src: string, fieldNames: string[]) {
  try {
    parse(tokenize(src, (n) => (['points', 'estimate', 'tracked', ...fieldNames.map((x) => x.toLowerCase())].includes(n.toLowerCase()) ? 1 : (() => {
      throw new Error(`Unknown field {${n}}`);
    })())));
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : 'Invalid formula';
  }
}
