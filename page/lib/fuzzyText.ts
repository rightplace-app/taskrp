// Copy of the app's fuzzy text match (rightplace-project apps/rightplace-core/src/lib/fuzzyText.ts and
// the word rules it takes from searchScoring.ts), so the sidebar search finds tickets by the same
// rules the app finds menu rows by. Keep the two alike.
//
// Fuzzy match of a typed query against a short text (a menu row, a title). The word rules and
// their scores are the global search's (`searchScoring.ts`): whole text, start of the text, start
// of a word, inside a word, and one or two typing mistakes in a longer word. Below those, letters
// typed in order also match ("dsgn" finds "Design", "sbs" finds "Sidebar search"). Every word of
// the query must match.
const FUZZY_MATCH_SCORE = 0.35;
const FUZZY_MIN_LEN = 4;

/** Optimal-string-alignment (Damerau-Levenshtein) distance capped at `max`.
 *  Returns null once the best possible distance exceeds max.  */
function boundedEditDistance(a: string, b: string, max: number): number | null {
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > max) return null;
  let prev2: number[] = new Array(lb + 1).fill(0);
  let prev1: number[] = Array.from({ length: lb + 1 }, (_, j) => j);
  let curr: number[] = new Array(lb + 1).fill(0);
  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(prev1[j] + 1, curr[j - 1] + 1, prev1[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, prev2[j - 2] + 1);
      }
      curr[j] = val;
      rowMin = Math.min(rowMin, val);
    }
    if (rowMin > max) return null;
    [prev2, prev1, curr] = [prev1, curr, prev2];
  }
  const d = prev1[lb];
  return d <= max ? d : null;
}

function fuzzyWordMatch(text: string, term: string): boolean {
  if (term.length < FUZZY_MIN_LEN) return false;
  // Budget 2 from 7 chars — "pulgnis"→"plugins" (len 7) is distance 2.
  const budget = term.length >= 7 ? 2 : 1;
  return text
    .split(/[^a-z0-9]+/i)
    .some((w) => w.length > 0 && boundedEditDistance(w, term, budget) !== null);
}

function matchQuality(text: string, term: string): number {
  if (text === term) return 1.0;
  if (text.startsWith(term)) return 0.8;
  if (text.split(/[^a-z0-9]+/i).some((w) => w.length > 0 && w.startsWith(term))) return 0.65;
  if (text.includes(term)) return 0.5;
  if (fuzzyWordMatch(text, term)) return FUZZY_MATCH_SCORE;
  return 0.0;
}

function queryTerms(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

export interface FuzzyMatch {
  /** Above 0; higher is better. */
  score: number;
  /** What matched, as [start, end) UTF-16 offsets into the text: sorted, not overlapping. */
  ranges: [number, number][];
}

const LETTERS_SCORE = 0.25;
/** Letters typed in order must lie within this many times the typed length, so that a long
 *  title does not match nearly every short query. */
const LETTERS_SPAN = 3;
const WORD_CHAR = /[\p{L}\p{N}]/u;

const isWordStart = (text: string, at: number) => at === 0 || !WORD_CHAR.test(text[at - 1]);

/** The offsets of the term's letters, in order from the start of a word; null when they are not there. */
function lettersInOrder(text: string, term: string): number[] | null {
  if (term.length < 2) return null;
  for (let start = text.indexOf(term[0]); start >= 0; start = text.indexOf(term[0], start + 1)) {
    if (!isWordStart(text, start)) continue;
    const near = [start];
    for (let at = start + 1; at < text.length && at - start < term.length * LETTERS_SPAN && near.length < term.length; at++) {
      if (text[at] === term[near.length]) near.push(at);
    }
    if (near.length === term.length) return near;
    // The first letters of words, however long the words are.
    const initials = [start];
    for (let at = start + 1; at < text.length && initials.length < term.length; at++) {
      if (text[at] === term[initials.length] && isWordStart(text, at)) initials.push(at);
    }
    if (initials.length === term.length) return initials;
  }
  return null;
}

/** Where the term stands in the text, at the start of a word when it can. */
function placeOf(text: string, term: string): number {
  for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + 1)) {
    if (isWordStart(text, at)) return at;
  }
  return text.indexOf(term);
}

function joined(ranges: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    const last = out[out.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  }
  return out;
}

/** Null when a word of the query is not in the text, or the query is empty. */
export function fuzzyMatchText(text: string, query: string): FuzzyMatch | null {
  // File names from macOS can hold Hangul and accents as separate marks; typed text does not.
  const composed = text.normalize("NFC");
  const lower = composed.toLowerCase();
  const terms = queryTerms(query.normalize("NFC"));
  if (terms.length === 0) return null;
  const ranges: [number, number][] = [];
  let sum = 0;
  let typed = 0;
  for (const term of terms) {
    typed += term.length;
    const quality = matchQuality(lower, term);
    if (quality > 0) {
      sum += quality;
      const at = placeOf(lower, term);
      // A typing mistake has no exact place to mark.
      if (at >= 0) ranges.push([at, at + term.length]);
      continue;
    }
    const letters = lettersInOrder(lower, term);
    if (!letters) return null;
    sum += LETTERS_SCORE;
    for (const at of letters) ranges.push([at, at + 1]);
  }
  // Between equal matches the text the query covers more of comes first.
  const score = sum / terms.length + 0.05 * Math.min(1, typed / Math.max(1, lower.length));
  return { score, ranges: composed === text && lower.length === text.length ? joined(ranges) : [] };
}
