// Selecting a slide's words, and what a selection becomes on a text card: the
// add-on's slide_text.py, function for function; keep the two in step.
// Lines are lists of words [text, x0, y0, x1, y1] in slide px (groupLines); a
// selection is a list of [line, word] indexes in reading order.

const BULLET = /^[^\p{L}\p{N}_\s()[\]"'“‘+±<>=≤≥~$#&@%/\\]+$|^o$/u;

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

export const append = (existing, text) => (existing.trim() ? `${existing.trimEnd()}\n${text}` : text);
