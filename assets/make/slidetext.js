// Selecting a slide's words, and what a selection becomes on a text card: the
// add-on's slide_text.py, function for function; keep the two in step.
// Lines are lists of words [text, x0, y0, x1, y1] in slide px (groupLines); a
// selection is a list of [line, word] indexes in reading order.

const BULLET = /^[^\p{L}\p{N}_\s()[\]"'“‘+±<>=≤≥~$#&@%/\\]+$|^o$/u;
const END = ",.;:!?";
const isWord = (c) => /[\p{L}\p{N}_]/u.test(c);

function dist(w, x, y) {
  const dx = Math.max(w[1] - x, 0, x - w[3]), dy = Math.max(w[2] - y, 0, y - w[4]);
  return [dx + 3 * dy, (w[3] - w[1]) * (w[4] - w[2])];
}
export function nearest(lines, x, y) {
  let best = null, at = null;
  lines.forEach((line, li) => line.forEach((w, wi) => {
    const d = dist(w, x, y);
    if (!best || d[0] < best[0] || (d[0] === best[0] && d[1] < best[1])) { best = d; at = [li, wi]; }
  }));
  return at;
}
export function wordAt(lines, x, y, slack = 3) {
  const hit = nearest(lines, x, y);
  return hit && dist(lines[hit[0]][hit[1]], x, y)[0] <= slack ? hit : null;
}
const span = (line) => [Math.min(...line.map((w) => w[1])), Math.min(...line.map((w) => w[2])), Math.max(...line.map((w) => w[3])), Math.max(...line.map((w) => w[4]))];

export function between(lines, a, b) {
  const out = [];
  if (a[0] === b[0]) {
    for (let i = Math.min(a[1], b[1]); i <= Math.max(a[1], b[1]); i++) out.push([a[0], i]);
    return out;
  }
  let sa = span(lines[a[0]]), sb = span(lines[b[0]]);
  let ma = (sa[1] + sa[3]) / 2, mb = (sb[1] + sb[3]) / 2;
  const row = Math.abs(ma - mb) < Math.min(sa[3] - sa[1], sb[3] - sb[1]) / 2;
  if (row ? sa[0] > sb[0] : ma > mb) [a, b, sa, sb, ma, mb] = [b, a, sb, sa, mb, ma];
  const x0 = Math.min(sa[0], sb[0]), x1 = Math.max(sa[2], sb[2]);
  const mids = [];
  lines.forEach((line, li) => {
    if (li === a[0] || li === b[0]) return;
    const s = span(line), m = (s[1] + s[3]) / 2;
    if (row) { if (Math.abs(m - ma) < (sa[3] - sa[1]) / 2 && sa[2] <= s[0] && s[2] <= sb[0]) mids.push([s[0], li]); }
    else if (ma < m && m < mb && s[0] <= x1 && s[2] >= x0) mids.push([m, li]);
  });
  mids.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  for (let i = a[1]; i < lines[a[0]].length; i++) out.push([a[0], i]);
  for (const [, li] of mids) for (let i = 0; i < lines[li].length; i++) out.push([li, i]);
  for (let i = 0; i <= b[1]; i++) out.push([b[0], i]);
  return out;
}

// One [x0, y0, x1, y1] per line of a selection.
export function highlight(lines, sel) {
  const by = new Map();
  for (const [li, wi] of sel) by.set(li, [...(by.get(li) || []), lines[li][wi]]);
  return [...by.values()].map((words) => {
    const [x0, y0, x1, y1] = span(words), pad = (y1 - y0) * 0.18;
    return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
  });
}

const body = (line) => (line.length > 1 && BULLET.test(line[0][0]) ? 1 : 0);
function continues(prev, line) {
  if (body(line) || !/^\p{Ll}/u.test(line[0][0])) return false;
  const p = span(prev), s = span(line), h = Math.max(p[3] - p[1], s[3] - s[1]);
  return -0.5 * h < s[1] - p[3] && s[1] - p[3] < 1.3 * h && s[0] <= p[2] && s[2] >= p[0];
}

// [text, start, end]: the whole of the lines a selection is on, and where it is in them
export function sentence(lines, sel) {
  const ids = [...new Set(sel.map(([li]) => li))];
  while (ids[0] > 0 && continues(lines[ids[0] - 1], lines[ids[0]])) ids.unshift(ids[0] - 1);
  for (let n = ids[ids.length - 1]; n + 1 < lines.length && !ids.includes(n + 1) && continues(lines[n], lines[n + 1]); n++) ids.push(n + 1);
  const chosen = new Set(sel.map(String));
  let text = "", start = null, end = 0, prev = null;
  for (const li of ids) {
    const line = lines[li];
    for (let wi = body(line); wi < line.length; wi++) {
      if (text) text += wi > body(line) || (prev !== null && continues(lines[prev], line)) ? " " : "\n";
      const on = chosen.has(`${li},${wi}`);
      if (on && start === null) start = text.length;
      text += line[wi][0];
      if (on) end = text.length;
    }
    prev = li;
  }
  if (start === null) return [text, 0, 0];
  const inside = () => text.slice(start, end);
  while (end > start + 1 && END.includes(text[end - 1])) end--;
  if (text[end - 1] === ")" && !inside().includes("(") && end > start + 1) end--;
  if (text[start] === "(" && !inside().includes(")") && end > start + 1) start++;
  return [text, start, end];
}

export function selectedText(lines, sel) {
  let out = "", prev = null;
  for (const [li, wi] of sel) {
    if (wi < body(lines[li])) continue;
    if (out) out += prev === li || (prev !== null && continues(lines[prev], lines[li])) ? " " : "\n";
    out += lines[li][wi][0];
    prev = li;
  }
  return out;
}

// a cloze's text without its markers, where each character is, and whether it is in a blank
function unmarked(text) {
  let plain = "", pos = 0;
  const at = [], hidden = [];
  const take = (from, to, h) => { for (let i = from; i < to; i++) { plain += text[i]; at.push(i); hidden.push(h); } };
  for (const m of text.matchAll(/(\{\{c\d+::)([\s\S]*?)(?:::[^}]*)?\}\}/g)) {
    take(pos, m.index, false);
    const from = m.index + m[1].length;
    take(from, from + m[2].length, true);
    pos = m.index + m[0].length;
  }
  take(pos, text.length, false);
  return { plain, at, hidden };
}

// [new text, "cloze" | "text" | "hidden" | ""]
export function clozeInto(existing, text, start, end, n) {
  if (end <= start) return [existing, ""];
  const whole = ![...(text.slice(0, start) + text.slice(end))].some(isWord);
  const { plain, at, hidden } = unmarked(existing);
  let found = -1;
  const p = plain.indexOf(text);
  if (p >= 0) {
    found = p + start;
    if (hidden.slice(found, p + end).some(Boolean)) return [existing, "hidden"];
  } else if (whole) {
    const phrase = text.slice(start, end);
    let i = -1, seen = false;
    while (found < 0) {
      i = plain.indexOf(phrase, i + 1);
      if (i < 0) break;
      const j = i + phrase.length;
      if ((i && isWord(plain[i - 1])) || (j < plain.length && isWord(plain[j]))) continue;
      if (hidden.slice(i, j).some(Boolean)) seen = true;
      else found = i;
    }
    if (found < 0 && seen) return [existing, "hidden"];
  }
  if (found >= 0) {
    const a = at[found], b = at[found + end - start - 1] + 1;
    return [`${existing.slice(0, a)}{{c${n}::${existing.slice(a, b)}}}${existing.slice(b)}`, "cloze"];
  }
  const add = whole ? text : `${text.slice(0, start)}{{c${n}::${text.slice(start, end)}}}${text.slice(end)}`;
  return [append(existing, add), whole ? "text" : "cloze"];
}

export const append = (existing, text) => (existing.trim() ? `${existing.trimEnd()}\n${text}` : text);
