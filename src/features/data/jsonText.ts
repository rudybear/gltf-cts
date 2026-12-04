/**
 * Raw JSON text rewrites for the modules whose assets cannot be written by JSON.stringify: integers spelled as decimals / with exponents
 * (Specification.adoc l.477) and duplicate object keys (l.475). They are token-level (strings are skipped), so they work on pretty and compact text alike.
 */

/** Ways to spell an integer: `4.0`, `4e0`, `0.4e1` (mantissa with an exponent), `4E+0`; "mixed" cycles through all of them per occurrence. */
export const INT_FORMS = ["decimal", "exponent", "fraction-exponent", "mixed"] as const;
export type IntForm = (typeof INT_FORMS)[number];

const SPELL: ((neg: string, digits: string) => string)[] = [
  (n, d) => `${n}${d}.0`,
  (n, d) => `${n}${d}e0`,
  (n, d) => `${n}0.${d}e${d.length}`,
  (n, d) => `${n}${d}E+0`
];

/** Visit the string tokens (with their end index) and number tokens of JSON text; `onNumber` / `onString` return replacement text or undefined. */
function scan(text: string, onNumber: (tok: string, at: number) => string | undefined, onString?: (tok: string, afterColon: boolean) => string | undefined): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      const tok = text.slice(i, j + 1);
      let k = j + 1;
      while (k < text.length && " \t\r\n".includes(text[k])) k++;
      out += onString?.(tok, text[k] === ":") ?? tok;
      i = j + 1;
    } else if (c === "-" || (c >= "0" && c <= "9")) {
      let j = i + 1;
      while (j < text.length && /[0-9.eE+-]/.test(text[j])) j++;
      const tok = text.slice(i, j);
      out += onNumber(tok, i) ?? tok;
      i = j;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Respell every integer literal of the JSON text (outside strings) in `form`. Fractions and exponents already present are left alone. */
export function respellIntegers(text: string, form: IntForm): string {
  let n = 0;
  return scan(text, (tok) => {
    const m = /^(-?)(\d+)$/.exec(tok);
    if (!m || m[2].length > 15) return undefined;
    const spell = SPELL[form === "decimal" ? 0 : form === "exponent" ? 1 : form === "fraction-exponent" ? 2 : n++ % SPELL.length];
    return spell(m[1], m[2]);
  });
}

/** Rename object keys: every string token that is a key (followed by `:`) and listed in `names` is replaced. Used to make duplicate keys out of unique sentinels. */
export function renameKeys(text: string, names: (key: string) => string | undefined): string {
  return scan(text, () => undefined, (tok, isKey) => {
    if (!isKey) return undefined;
    const to = names(JSON.parse(tok) as string);
    return to === undefined ? undefined : JSON.stringify(to);
  });
}

/** Prefix of the sentinel keys of `renameKeys`-made duplicates: `CTS_dup_first__translation` is written as a SECOND `translation` key before the real one. */
export const DUP_PREFIX = "CTS_dup_first__";
export const dupKey = (key: string): string => `${DUP_PREFIX}${key}`;
export const undupKeys = (text: string): string => renameKeys(text, (k) => (k.startsWith(DUP_PREFIX) ? k.slice(DUP_PREFIX.length) : undefined));

/** Mutant helper: a viewer in which the FIRST of two duplicate keys wins (the sentinel's value replaces the real one). */
export function firstDuplicateWins(j: unknown): void {
  const visit = (o: unknown): void => {
    if (!o || typeof o !== "object") return;
    const obj = o as Record<string, unknown>;
    for (const k of Object.keys(obj)) {
      if (k.startsWith(DUP_PREFIX)) {
        obj[k.slice(DUP_PREFIX.length)] = obj[k];
        delete obj[k];
      } else visit(obj[k]);
    }
  };
  visit(j);
}
/** Insert `value` under the sentinel key of `key` immediately BEFORE `key` in `obj` (a duplicate written first; the real key stays last and wins). */
export function insertDuplicateBefore(obj: Record<string, unknown>, key: string, value: unknown): void {
  const entries = Object.entries(obj);
  for (const k of Object.keys(obj)) delete obj[k];
  let placed = false;
  for (const [k, v] of entries) {
    if (k === key) {
      obj[dupKey(key)] = value;
      placed = true;
    }
    obj[k] = v;
  }
  if (!placed) throw new Error(`no key ${key} to duplicate`);
}
