/* Highlights on a lyric sheet. A mark is { a, b, c }: the characters from a up to b, in colour c
   ('work' needs work, 'redo' rewrite, 'keep' keeper). Marks are kept as positions in the lyrics,
   so they are moved along as the text is edited. */
export const MARK_KINDS = ['work', 'redo', 'keep'];
export const MARK_LABEL = { work: 'Needs work', redo: 'Rewrite', keep: 'Keeper' };

/* Move marks to follow an edit. Works out what changed by comparing the start and end of the
   old and new text. Text typed at the edge of a mark stays outside it, text typed inside it
   joins it, and a mark whose words are all deleted goes away. */
export function shiftMarks(oldText, newText, marks) {
  if (!marks.length || oldText === newText) return marks;
  let p = 0;
  const max = Math.min(oldText.length, newText.length);
  while (p < max && oldText.charCodeAt(p) === newText.charCodeAt(p)) p++;
  let s = 0;
  while (s < max - p && oldText.charCodeAt(oldText.length - 1 - s) === newText.charCodeAt(newText.length - 1 - s)) s++;
  const oldEnd = oldText.length - s;
  const newEnd = newText.length - s;
  const d = newText.length - oldText.length;
  const out = [];
  for (const m of marks) {
    const a = m.a >= oldEnd ? m.a + d : m.a <= p ? m.a : newEnd;
    const b = m.b <= p ? m.b : m.b >= oldEnd ? m.b + d : p;
    if (b > a) out.push({ a, b, c: m.c });
  }
  return out;
}

/* Sort, and join marks of one colour that touch. */
export function normalize(marks) {
  const sorted = marks.filter((m) => m.b > m.a).sort((x, y) => x.a - y.a || x.b - y.b);
  const out = [];
  for (const m of sorted) {
    const last = out[out.length - 1];
    if (last && last.c === m.c && m.a <= last.b) last.b = Math.max(last.b, m.b);
    else out.push({ a: m.a, b: m.b, c: m.c });
  }
  return out;
}

function covered(marks, a, b, kind) {
  let at = a;
  for (const m of marks.filter((x) => x.c === kind).sort((x, y) => x.a - y.a)) {
    if (m.b <= at) continue;
    if (m.a > at) return false;
    at = m.b;
    if (at >= b) return true;
  }
  return at >= b;
}

/* Put a colour on a span. A null kind clears the span. Marking a span that already has that
   colour all the way through takes it off again. */
export function applyMark(marks, a, b, kind) {
  const toggleOff = kind && covered(marks, a, b, kind);
  const out = [];
  for (const m of marks) {
    if (m.b <= a || m.a >= b) { out.push(m); continue; }
    if (m.a < a) out.push({ a: m.a, b: a, c: m.c });
    if (m.b > b) out.push({ a: b, b: m.b, c: m.c });
  }
  if (kind && !toggleOff) out.push({ a, b, c: kind });
  return normalize(out);
}

/* What to mark: the selected words, or the whole line the cursor is on. */
export function markTarget(text, start, end) {
  let a = start;
  let b = end;
  if (end <= start) {
    a = start === 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1;
    b = text.indexOf('\n', start);
    if (b < 0) b = text.length;
  }
  while (a < b && /\s/.test(text[a])) a++;
  while (b > a && /\s/.test(text[b - 1])) b--;
  if (b <= a) return null;
  if (end <= start && /^\s*[[(].*[\])]\s*$/.test(text.slice(a, b))) return null; // a section label like [Chorus]
  return [a, b];
}

export function countMarks(marks) {
  const n = { work: 0, redo: 0, keep: 0 };
  for (const m of marks) if (m.c in n) n[m.c]++;
  return n;
}
