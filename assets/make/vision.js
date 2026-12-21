// The add-on's vision.py, line for line: a slide's words grouped into layout
// units, the marked image the model reads, and the model's answer turned into
// boxes shaped the way a person draws them. Plus _separate from
// auto_occlude.py. Numbers follow Python's rules where they could change a
// result: round() rounds halves to even, sum() of floats is compensated
// (Python 3.12+), and a set of small ints is walked in CPython's order.

export const MAX_PIXELS = 1_150_000;

// ------------------------------------------------------------------ Python's arithmetic

export function pyRound(x) {
  const f = Math.floor(x), d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}
const int = Math.trunc;
const floorDiv = (a, b) => Math.floor(a / b);

// sum() of floats since Python 3.12: Neumaier's compensated sum
function pySum(xs) {
  let s = 0, c = 0, first = true;
  for (const x of xs) {
    if (first) { s = x; first = false; continue; }
    const t = s + x;
    if (Math.abs(s) >= Math.abs(x)) c += (s - t) + x;
    else c += (x - t) + s;
    s = t;
  }
  if (c && Number.isFinite(c)) s += c;
  return s;
}

export function median(xs) {
  const d = [...xs].sort((a, b) => a - b), n = d.length;
  if (!n) throw new Error("no median for empty data");
  if (n % 2 === 1) return d[floorDiv(n, 2)];
  const i = floorDiv(n, 2);
  return (d[i - 1] + d[i]) / 2;
}

// The order CPython walks a set of small non-negative ints in (hash(i) == i):
// open addressing with linear probes, resized at 3/5 full.
export function pySetOrder(values) {
  const LINEAR = 9, SHIFT = 5;
  let mask = 7, table = new Array(8).fill(null), fill = 0, used = 0;
  const clean = (tbl, msk, key) => {
    let perturb = key, i = key & msk;
    for (;;) {
      if (tbl[i] === null) { tbl[i] = key; return; }
      if (i + LINEAR <= msk) for (let j = 1; j <= LINEAR; j++) if (tbl[i + j] === null) { tbl[i + j] = key; return; }
      perturb = Math.floor(perturb / 2 ** SHIFT);
      i = (i * 5 + 1 + perturb) & msk;
    }
  };
  for (const key of values) {
    let perturb = key, i = key & mask, found = false, slot = -1;
    outer: for (;;) {
      const probes = i + LINEAR <= mask ? LINEAR : 0;
      for (let j = 0; j <= probes; j++) {
        const e = table[i + j];
        if (e === null) { slot = i + j; break outer; }
        if (e === key) { found = true; break outer; }
      }
      perturb = Math.floor(perturb / 2 ** SHIFT);
      i = (i * 5 + 1 + perturb) & mask;
    }
    if (found) continue;
    table[slot] = key; fill++; used++;
    if (fill * 5 >= mask * 3) {
      const minused = used > 50000 ? used * 2 : used * 4;
      let size = 8;
      while (size <= minused) size *= 2;
      const next = new Array(size).fill(null);
      for (const k of table) if (k !== null) clean(next, size - 1, k);
      table = next; mask = size - 1; fill = used;
    }
  }
  return table.filter((k) => k !== null);
}

// difflib.SequenceMatcher(None, a, b).ratio()
export function seqRatio(a, b) {
  a = Array.from(a); b = Array.from(b);
  const b2j = new Map();
  b.forEach((c, i) => { if (!b2j.has(c)) b2j.set(c, []); b2j.get(c).push(i); });
  const n = b.length;
  if (n >= 200) {
    const ntest = floorDiv(n, 100) + 1;
    for (const [c, idx] of [...b2j]) if (idx.length > ntest) b2j.delete(c);
  }
  const longest = (alo, ahi, blo, bhi) => {
    let besti = alo, bestj = blo, bestsize = 0, j2len = new Map();
    for (let i = alo; i < ahi; i++) {
      const next = new Map();
      for (const j of b2j.get(a[i]) || []) {
        if (j < blo) continue;
        if (j >= bhi) break;
        const k = (j2len.get(j - 1) || 0) + 1;
        next.set(j, k);
        if (k > bestsize) { besti = i - k + 1; bestj = j - k + 1; bestsize = k; }
      }
      j2len = next;
    }
    // no junk: popular elements still extend a match
    while (besti > alo && bestj > blo && a[besti - 1] === b[bestj - 1]) { besti--; bestj--; bestsize++; }
    while (besti + bestsize < ahi && bestj + bestsize < bhi && a[besti + bestsize] === b[bestj + bestsize]) bestsize++;
    return [besti, bestj, bestsize];
  };
  let matches = 0;
  const queue = [[0, a.length, 0, b.length]];
  while (queue.length) {
    const [alo, ahi, blo, bhi] = queue.pop();
    const [i, j, k] = longest(alo, ahi, blo, bhi);
    if (k) {
      matches += k;
      if (alo < i && blo < j) queue.push([alo, i, blo, j]);
      if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi]);
    }
  }
  const len = a.length + b.length;
  return len ? (2.0 * matches) / len : 1.0;
}

const isUpper = (c) => !!c && c !== c.toLowerCase() && c === c.toUpperCase();
// Python's str.split() with no argument
const pySplit = (s) => String(s).split(/\s+/).filter(Boolean);

// ------------------------------------------------------------------ words -> lines -> units

export function linesFromWords(words, W = 1, H = 1) {
  const px = words.filter((w) => w.w > 0 && w.h > 0 && w.t.trim())
    .map((w) => ({ t: w.t, x0: w.x * W, y0: w.y * H, x1: (w.x + w.w) * W, y1: (w.y + w.h) * H }));
  px.sort((p, q) => (p.y0 + p.y1) / 2 - (q.y0 + q.y1) / 2);
  const rows = [];
  for (const w of px) {
    const h = w.y1 - w.y0, cy = (w.y0 + w.y1) / 2;
    let home = null;
    for (const r of rows) {
      const rh = r.h;
      if (Math.abs(r.cy - cy) < 0.4 * Math.max(h, rh) && 0.55 < h / rh && h / rh < 1.8) { home = r; break; }
    }
    if (home) {
      home.ws.push(w);
      home.cy = pySum(home.ws.map((v) => (v.y0 + v.y1) / 2)) / home.ws.length;
      home.h = median(home.ws.map((v) => v.y1 - v.y0));
    } else rows.push({ ws: [w], cy, h });
  }
  const lines = [];
  for (const r of rows) {
    const ws = [...r.ws].sort((p, q) => p.x0 - q.x0);
    let cur = [ws[0]];
    for (const w of ws.slice(1)) {
      if (w.x0 - cur[cur.length - 1].x1 > 1.2 * r.h) { lines.push({ words: cur }); cur = [w]; }
      else cur.push(w);
    }
    lines.push({ words: cur });
  }
  for (const ln of lines) {
    const ws = ln.words;
    ln.x0 = Math.min(...ws.map((w) => w.x0)); ln.y0 = Math.min(...ws.map((w) => w.y0));
    ln.x1 = Math.max(...ws.map((w) => w.x1)); ln.y1 = Math.max(...ws.map((w) => w.y1));
    ln.h = median(ws.map((w) => w.y1 - w.y0));
    ln.text = ws.map((w) => w.t).join(" ");
  }
  lines.sort((p, q) => p.y0 - q.y0 || p.x0 - q.x0);
  return lines;
}

export function unitsFromLines(lines) {
  const units = [];
  for (const ln of lines) {
    let home = null;
    for (let k = units.length - 1; k >= 0; k--) {
      const u = units[k], last = u.lines[u.lines.length - 1];
      const gap = ln.y0 - last.y1;
      const hs = Math.max(ln.h, last.h);
      const similar = 0.7 < ln.h / last.h && ln.h / last.h < 1.4;
      const overlap = Math.min(ln.x1, last.x1) - Math.max(ln.x0, last.x0);
      const leftOk = Math.abs(ln.x0 - last.x0) < 1.5 * hs || Math.abs(ln.x0 - u.lines[0].x0) < 1.5 * hs;
      const centred = Math.abs((ln.x0 + ln.x1) / 2 - (last.x0 + last.x1) / 2) < 1.5 * hs;
      const startsNew = "•-–▪◦●○■".includes(ln.text.slice(0, 1))
        || (".:;".includes(last.text.trimEnd().slice(-1)) && isUpper(ln.text.slice(0, 1)));
      if (-0.3 * hs < gap && gap < 0.8 * hs && similar && overlap > 0 && (leftOk || centred) && !startsNew) { home = u; break; }
    }
    if (home === null) units.push({ lines: [ln] });
    else home.lines.push(ln);
  }
  units.forEach((u, k) => {
    const ls = u.lines;
    Object.assign(u, {
      id: `U${k + 1}`, x0: Math.min(...ls.map((l) => l.x0)), y0: Math.min(...ls.map((l) => l.y0)),
      x1: Math.max(...ls.map((l) => l.x1)), y1: Math.max(...ls.map((l) => l.y1)), h: median(ls.map((l) => l.h)),
    });
    u.text = ls.map((l) => l.text).join(" / ");
  });
  return units;
}

// ------------------------------------------------------------------ geometry

const PAD_Y = 0.30, PAD_L = 0.30, PAD_R = 0.50;
const WORDISH = /[\p{L}\p{N}_<>≤≥±↑↓%]/u;

export function norm(t) {
  const s = Array.from(String(t).normalize("NFKC").toLowerCase());
  let a = 0, b = s.length;
  while (a < b && !WORDISH.test(s[a])) a++;
  while (b > a && !WORDISH.test(s[b - 1])) b--;
  return s.slice(a, b).join("");
}

const bbox = (ws) => [Math.min(...ws.map((w) => w.x0)), Math.min(...ws.map((w) => w.y0)), Math.max(...ws.map((w) => w.x1)), Math.max(...ws.map((w) => w.y1))];
function contains(r, w) {
  const cx = (w.x0 + w.x1) / 2, cy = (w.y0 + w.y1) / 2;
  return r[0] <= cx && cx <= r[2] && r[1] <= cy && cy <= r[3];
}

function fuzzyWords(flat, toks, cutoff = 0.8) {
  const want = toks.join(" "), n = toks.length;
  let best = [cutoff, null];
  for (const m of pySetOrder([Math.max(1, n - 1), n, n + 1])) {
    for (let s = 0; s < flat.length - m + 1; s++) {
      const got = flat.slice(s, s + m).map(([, w]) => norm(w.t)).join(" ");
      const r = seqRatio(want, got);
      if (r > best[0]) best = [r, flat.slice(s, s + m)];
    }
  }
  return best[1];
}

export function phraseWords(unit, text, img = null) {
  const flat = [];
  unit.lines.forEach((ln, k) => { for (const w of ln.words) if (norm(w.t)) flat.push([k, w]); });
  const toks = pySplit(text).map(norm).filter(Boolean);
  if (!toks.length) throw new Error("empty phrase");
  const n = toks.length;
  for (let s = 0; s < flat.length - n + 1; s++) {
    let all = true;
    for (let i = 0; i < n; i++) if (norm(flat[s + i][1].t) !== toks[i]) { all = false; break; }
    if (all) return flat.slice(s, s + n);
  }
  const joined = toks.join("");
  for (let s = 0; s < flat.length; s++) {
    let acc = "";
    for (let e = s; e < flat.length; e++) {
      acc += norm(flat[e][1].t);
      if (acc === joined) return flat.slice(s, e + 1);
      if (!joined.startsWith(acc)) break;
    }
  }
  const raw = [];
  unit.lines.forEach((ln, k) => { for (const w of ln.words) raw.push([k, w]); });
  let s = "";
  const spans = [];
  for (const [k, w] of raw) {
    if (s) s += " ";
    spans.push([s.length, s.length + w.t.length, k, w]);
    s += w.t;
  }
  const want = pySplit(text).join(" ").toLowerCase();
  const at = s.toLowerCase().indexOf(want);
  if (at < 0) {
    const fuzzy = fuzzyWords(flat, toks);
    if (fuzzy) return fuzzy;
    throw new Error(`phrase not in ${unit.id}: ${text}`);
  }
  const end = at + want.length;
  const out = [];
  for (const [a0, a1, k, w] of spans) {
    const lo = Math.max(a0, at), hi = Math.min(a1, end);
    if (lo >= hi) continue;
    const nn = Math.max(1, a1 - a0);
    const part = { ...w };
    part.x0 = w.x0 + ((w.x1 - w.x0) * (lo - a0)) / nn;
    part.x1 = w.x0 + ((w.x1 - w.x0) * (hi - a0)) / nn;
    part._of = w;
    if (img !== null) {
      if (lo > a0) part.x0 = blankCol(img, part.x0, w);
      if (hi < a1) part.x1 = blankCol(img, part.x1, w);
    }
    out.push([k, part]);
  }
  return out;
}

function blankCol(g, x, w) {
  const y0 = int(w.y0), y1 = Math.max(int(w.y0) + 1, int(w.y1));
  const span = (w.x1 - w.x0) / 3;
  const lo = int(Math.max(w.x0, x - span)), hi = int(Math.min(w.x1, x + span));
  if (hi - lo < 2) return x;
  const edge = [];
  for (let yy = y0; yy < y1; yy += Math.max(1, floorDiv(y1 - y0, 8))) edge.push(g.getpixel(int(w.x0), yy));
  const bg = [...edge].sort((a, b) => a - b)[floorDiv(edge.length, 2)];
  let best = null;
  for (let cx = lo; cx < hi; cx++) {
    let ink = 0;
    for (let yy = y0; yy < y1; yy += Math.max(1, floorDiv(y1 - y0, 12))) if (Math.abs(g.getpixel(cx, yy) - bg) > 60) ink++;
    if (ink === 0 && (best === null || Math.abs(cx - x) < Math.abs(best - x))) best = cx;
  }
  return best !== null ? best : x;
}

const BULLETS = new Set(Array.from("•◦▪▫●○■□►▸*·"));
const KEEP = new Set(Array.from("<>≤≥±↑↓→←%+=×/~"));
const hasKeep = (t) => Array.from(t).some((c) => KEEP.has(c));

function stripMarks(ws) {
  const mark = (w) => BULLETS.has(w.t) || (!norm(w.t) && !hasKeep(w.t));
  let a = 0, b = ws.length;
  while (a < b && mark(ws[a])) a++;
  while (b > a && mark(ws[b - 1])) b--;
  return ws.slice(a, b);
}

function tidyRects(spans, others) {
  const rects = [];
  for (let ws of spans) {
    ws = stripMarks(ws);
    if (!ws.length) continue;
    const b = bbox(ws);
    if (rects.length) {
      const last = rects[rects.length - 1];
      const u = [Math.min(last[0], b[0]), last[1], Math.max(last[2], b[2]), b[3]];
      if (!others.some((o) => contains(u, o))) { rects[rects.length - 1] = u; continue; }
    }
    rects.push(b);
  }
  return rects;
}

function pad(r, h, others, W, H) {
  const [x0, y0, x1, y1] = r;
  const gap = 0.12 * h;
  let L = x0 - PAD_L * h, T = y0 - PAD_Y * h, R = x1 + PAD_R * h, B = y1 + PAD_Y * h;
  for (const o of others) {
    const vert = o.y1 > y0 && o.y0 < y1;
    const horiz = o.x1 > x0 && o.x0 < x1;
    if (vert && o.x1 <= x0) L = Math.max(L, Math.min(x0, o.x1 + gap));
    if (vert && o.x0 >= x1) R = Math.min(R, Math.max(x1, o.x0 - gap));
    if (horiz && o.y1 <= y0) T = Math.max(T, Math.min(y0, o.y1 + gap));
    if (horiz && o.y0 >= y1) B = Math.min(B, Math.max(y1, o.y0 - gap));
  }
  return [Math.max(0, L), Math.max(0, T), Math.min(W, R), Math.min(H, B)];
}

function resolveRegion(r, words, img, W, H) {
  const [x0, y0, x1, y1] = r;
  const inside = [], others = [];
  for (const w of words) {
    const ix = Math.max(0, Math.min(x1, w.x1) - Math.max(x0, w.x0)), iy = Math.max(0, Math.min(y1, w.y1) - Math.max(y0, w.y0));
    const area = Math.max(1e-6, (w.x1 - w.x0) * (w.y1 - w.y0));
    ((ix * iy) / area >= 0.5 ? inside : others).push(w);
  }
  if (inside.length) {
    const b = bbox(inside);
    const h = inside.map((w) => w.y1 - w.y0).sort((a, c) => a - c)[floorDiv(inside.length, 2)];
    return [pad(b, h, others, W, H), true];
  }
  const shrunk = snapRegion(r, img, W, H, false);
  const c = clip(shrunk, others);
  return [c[2] - c[0] > 2 && c[3] - c[1] > 2 ? c : shrunk, false];
}

function clip(r, others) {
  let [x0, y0, x1, y1] = r;
  for (const o of others) {
    if (o.x1 <= x0 || o.x0 >= x1 || o.y1 <= y0 || o.y0 >= y1) continue;
    // min() of (amount, side) tuples: the smallest cut, ties by side name
    const cuts = [[o.x1 - x0, "L"], [x1 - o.x0, "R"], [o.y1 - y0, "T"], [y1 - o.y0, "B"]];
    let best = cuts[0];
    for (const c of cuts.slice(1)) if (c[0] < best[0] || (c[0] === best[0] && c[1] < best[1])) best = c;
    const side = best[1];
    if (side === "L") x0 = o.x1;
    else if (side === "R") x1 = o.x0;
    else if (side === "T") y0 = o.y1;
    else y1 = o.y0;
  }
  return [x0, y0, x1, y1];
}

function snapRegion(r, g, W, H, grow = true) {
  if (g === null) return r;
  const [x0, y0, x1, y1] = r.map(pyRound);
  const [mx, my] = grow ? [int(0.15 * (x1 - x0)), int(0.15 * (y1 - y0))] : [0, 0];
  const X0 = Math.max(0, x0 - mx), Y0 = Math.max(0, y0 - my), X1 = Math.min(g.width, x1 + mx), Y1 = Math.min(g.height, y1 + my);
  if (X1 - X0 < 4 || Y1 - Y0 < 4) return r;
  const step = Math.max(1, int(Math.max(X1 - X0, Y1 - Y0) / 200));
  const edge = [];
  for (let x = X0; x < X1; x += step) edge.push(g.getpixel(x, Y0));
  for (let x = X0; x < X1; x += step) edge.push(g.getpixel(x, Y1 - 1));
  const bg = [...edge].sort((a, b) => a - b)[floorDiv(edge.length, 2)];
  let bx0 = 10 ** 9, by0 = 10 ** 9, bx1 = -1, by1 = -1;
  for (let y = Y0; y < Y1; y += step) {
    for (let x = X0; x < X1; x += step) {
      if (Math.abs(g.getpixel(x, y) - bg) > 40) {
        bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x + step); by1 = Math.max(by1, y + step);
      }
    }
  }
  if (bx1 < 0 || (bx1 - bx0) * (by1 - by0) < 0.05 * Math.max(1, (x1 - x0) * (y1 - y0))) return r;
  if (!grow) return [Math.max(x0, bx0), Math.max(y0, by0), Math.min(x1, bx1), Math.min(y1, by1)];
  const h = Math.max(8, 0.25 * Math.min(bx1 - bx0, by1 - by0));
  return [Math.max(0, bx0 - 0.3 * h), Math.max(0, by0 - 0.3 * h), Math.min(W, bx1 + 0.3 * h), Math.min(H, by1 + 0.3 * h)];
}

function cleanEdges(r, g) {
  if (g === null) return;
  const [x, y, w, h] = r;
  const y0 = int(y + 0.15 * h), y1 = int(y + 0.85 * h);
  if (y1 - y0 < 3) return;
  const rows = [];
  for (let yy = y0; yy < y1; yy += Math.max(1, floorDiv(y1 - y0, 10))) rows.push(yy);
  const Wd = g.width;
  const inked = (cx) => {
    if (cx < 0 || cx >= Wd) return false;
    const col = rows.map((yy) => g.getpixel(cx, yy));
    let bg = null, most = -1;
    for (const v of pySetOrder(col)) {
      const n = col.filter((c) => c === v).length;
      if (n > most) { most = n; bg = v; }
    }
    return col.some((v) => Math.abs(v - bg) > 70) && new Set(col.map((v) => floorDiv(v, 32))).size > 1;
  };
  const reach = int(Math.max(3, 0.5 * h));
  for (const side of ["L", "R"]) {
    const cx = side === "L" ? int(x) : int(x + w);
    if (!inked(cx)) continue;
    let done = false;
    for (let d = 1; d < reach && !done; d++) {
      for (const c of [cx - d, cx + d]) {
        if (!inked(c)) {
          if (side === "L") { r[2] = (x + w) - c; r[0] = c; }
          else r[2] = c - r[0];
          done = true;
          break;
        }
      }
    }
  }
}

function splitOwn(rects) {
  rects.sort((a, b) => a[1] - b[1]);
  for (let i = 0; i + 1 < rects.length; i++) {
    const a = rects[i], b = rects[i + 1];
    const oy = a[1] + a[3] - b[1];
    const ox = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
    if (oy > 0 && ox > 0) {
      const mid = b[1] + oy / 2;
      a[3] = mid - a[1];
      b[3] = b[1] + b[3] - mid;
      b[1] = mid;
    }
  }
}

function evenRegions(cards, regionIds) {
  const regs = [];
  cards.forEach(([rects], k) => rects.forEach((r, j) => { if (regionIds.has(`${k},${j}`)) regs.push(r); }));
  for (const axis of [0, 1]) {
    const groups = [];
    for (const r of regs) {
      const c = r[axis] + r[axis + 2] / 2;
      const g = groups.find((gr) => Math.abs(gr[0] - c) < 0.5 * Math.max(r[2 + axis], 1));
      if (g) g[1].push(r);
      else groups.push([c, [r]]);
    }
    for (const [, g] of groups) {
      if (g.length < 2) continue;
      const ws = g.map((r) => r[2]), hs = g.map((r) => r[3]);
      if (Math.max(...ws) > 1.6 * Math.min(...ws) || Math.max(...hs) > 1.6 * Math.min(...hs)) continue;
      const w = Math.max(...ws), h = Math.max(...hs);
      for (const r of g) {
        const cx = r[0] + r[2] / 2, cy = r[1] + r[3] / 2;
        r[0] = cx - w / 2; r[1] = cy - h / 2; r[2] = w; r[3] = h;
      }
    }
  }
}

// auto_occlude._separate
export function separate(cards) {
  const boxes = [];
  cards.forEach(([rects], k) => { for (const r of rects) boxes.push([k, r]); });
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const [ki, a] = boxes[i], [kj, b] = boxes[j];
      if (ki === kj) continue;
      const ox = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
      const oy = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
      if (ox <= 0 || oy <= 0) continue;
      if (ox > 0.5 * Math.min(a[2], b[2]) && oy > 0.5 * Math.min(a[3], b[3])) continue;
      if (oy <= ox) {
        const [top, bot] = a[1] < b[1] ? [a, b] : [b, a];
        const mid = (top[1] + top[3] + bot[1]) / 2;
        const cut = top[1] + top[3] - mid;
        top[3] = pyRound(top[3] - cut);
        bot[3] = pyRound(bot[3] - (mid - bot[1]));
        bot[1] = pyRound(mid);
      } else {
        const [left, right] = a[0] < b[0] ? [a, b] : [b, a];
        const mid = (left[0] + left[2] + right[0]) / 2;
        const cut = left[0] + left[2] - mid;
        left[2] = pyRound(left[2] - cut);
        right[2] = pyRound(right[2] - (mid - right[0]));
        right[0] = pyRound(mid);
      }
    }
  }
}

const isDict = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
// float(v): numbers, bools and numeric strings; anything else is a bad target
function pyFloat(v) {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string" && v.trim() && !Number.isNaN(Number(v.trim()))) return Number(v.trim());
  throw new TypeError(`not a number: ${v}`);
}

export function planToBoxes(plan, units, W, H, img = null) {
  const byId = new Map(units.map((u) => [u.id, u]));
  const allWords = units.flatMap((u) => u.lines.flatMap((ln) => ln.words));
  const cards = [], regionIds = new Set();
  let dropped = 0;
  const list = isDict(plan) && Array.isArray(plan.cards) ? plan.cards : [];
  for (const card of list) {
    let hide = isDict(card) ? card.hide : card;
    if (typeof hide === "string" || isDict(hide)) hide = [hide];
    const rects = [];
    for (const t of Array.isArray(hide) ? hide : []) {
      try {
        let target, spans;
        if (typeof t === "string" && byId.has(t.trim())) {
          const u = byId.get(t.trim());
          target = u.lines.flatMap((ln) => ln.words);
          spans = u.lines.map((ln) => ln.words);
        } else if (isDict(t) && "unit" in t && "text" in t) {
          const u = byId.get(String(t.unit).trim());
          if (!u) throw new Error("no such unit");
          const pw = phraseWords(u, t.text, img);
          target = pw.map(([, w]) => w);
          const ks = [...new Set(pw.map(([k]) => k))].sort((a, b) => a - b);
          spans = ks.map((k) => pw.filter(([k2]) => k2 === k).map(([, w]) => w));
        } else if (isDict(t) && "region" in t) {
          if (!Array.isArray(t.region) || t.region.length !== 4) throw new Error("bad region");
          const [x0, y0, x1, y1] = t.region.map(pyFloat);
          const [box, hadText] = resolveRegion([Math.max(0, x0), Math.max(0, y0), Math.min(W, x1), Math.min(H, y1)], allWords, img, W, H);
          rects.push(box);
          if (!hadText) regionIds.add(`${cards.length},${rects.length - 1}`);
          continue;
        } else throw new Error("bad target");
        target = target.filter((w) => !BULLETS.has(w.t) && (norm(w.t) || hasKeep(w.t)));
        if (!target.length) throw new Error("only marks");
        const whole = new Set(target.filter((x) => x._of === undefined));
        const others = allWords.filter((w) => !whole.has(w) && !target.some((x) => x._of === w));
        for (const x of target) {
          if (x._of !== undefined) {
            const src = x._of;
            if (x.x0 > src.x0 + 1) others.push({ ...src, x1: x.x0 });
            if (x.x1 < src.x1 - 1) others.push({ ...src, x0: x.x1 });
          }
        }
        const h = target.map((w) => w.y1 - w.y0).sort((a, b) => a - b)[floorDiv(target.length, 2)];
        for (const r of tidyRects(spans, others)) rects.push(pad(r, h, others, W, H));
      } catch { continue; }
    }
    if (rects.length) cards.push([rects.map((r) => [r[0], r[1], r[2] - r[0], r[3] - r[1]]), isDict(card) ? card.q ?? "" : ""]);
    else dropped++;
  }
  for (const [rects] of cards) {
    for (const r of rects) cleanEdges(r, img);
    splitOwn(rects);
  }
  evenRegions(cards, regionIds);
  separate(cards);
  const out = [];
  cards.forEach(([rects], g) => { for (const r of rects) out.push({ x: r[0], y: r[1], w: r[2], h: r[3], group: g }); });
  return [out, cards.length, dropped];
}

// A slide's pixels seen the way _Gray sees a QImage: qGray, clamped reads.
export class Gray {
  constructor(imageData) {
    this.width = imageData.width;
    this.height = imageData.height;
    const d = imageData.data, n = this.width * this.height;
    this.g = new Uint8Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) this.g[i] = (d[p] * 11 + d[p + 1] * 16 + d[p + 2] * 5) >> 5;
  }
  getpixel(x, y) {
    x = Math.min(this.width - 1, Math.max(0, int(x)));
    y = Math.min(this.height - 1, Math.max(0, int(y)));
    return this.g[y * this.width + x];
  }
}

// ------------------------------------------------------------------ add-on glue

export function unitsForSlide(lines) {
  const words = [];
  for (const ln of lines) for (const w of ln.words) if ((w.w || 0) > 0 && (w.h || 0) > 0) words.push({ t: w.t, x: w.x, y: w.y, w: w.w, h: w.h });
  return unitsFromLines(linesFromWords(words));
}

// Scaled copy of the slide with each unit outlined and numbered (vision._marked).
export function marked(canvas, units, f) {
  const out = document.createElement("canvas");
  out.width = f < 1 ? int(canvas.width * f) : canvas.width;
  out.height = f < 1 ? int(canvas.height * f) : canvas.height;
  const p = out.getContext("2d");
  p.imageSmoothingEnabled = true;
  p.imageSmoothingQuality = "high";
  p.drawImage(canvas, 0, 0, out.width, out.height);
  const size = Math.max(12, int(out.height / 60));
  p.font = `bold ${size}px Arial, Helvetica, sans-serif`;
  p.textBaseline = "top";
  for (const u of units) {
    const rx = u.x0 * f - 2, ry = u.y0 * f - 2, rw = (u.x1 - u.x0) * f + 4, rh = (u.y1 - u.y0) * f + 4;
    p.strokeStyle = "rgba(0,110,255,0.667)";
    p.lineWidth = 2;
    p.strokeRect(rx, ry, rw, rh);
    const tag = u.id.slice(1);
    const tw = p.measureText(tag).width;
    const tx = Math.max(0, rx - tw - 4), ty = Math.max(0, ry);
    p.fillStyle = "rgba(0,110,255,0.824)";
    p.fillRect(tx - 2, ty - 1, tw + 4, size + 3);
    p.fillStyle = "#fff";
    p.fillText(tag, tx, ty);
  }
  return out;
}

const b64 = (canvas, q) => canvas.toDataURL("image/jpeg", q).split(",")[1];

export function slidePayload(n, canvas, units) {
  const f = Math.min(1.0, (MAX_PIXELS / Math.max(1, canvas.width * canvas.height)) ** 0.5);
  const img = marked(canvas, units, f);
  return {
    n, w: img.width, h: img.height, media_type: "image/jpeg", image: b64(img, 0.88),
    units: units.map((u) => ({ id: u.id, x: u.x0 * f, y: u.y0 * f, w: (u.x1 - u.x0) * f, h: (u.y1 - u.y0) * f, text: u.text })),
    _scale: f,
  };
}

// auto_occlude.atomic_payload: the plain slide and its text
export function atomicPayload(n, canvas, lines) {
  let img = canvas;
  if (canvas.width * canvas.height > MAX_PIXELS) {
    const f = (MAX_PIXELS / (canvas.width * canvas.height)) ** 0.5;
    img = document.createElement("canvas");
    img.width = int(canvas.width * f);
    img.height = int(canvas.height * f);
    const p = img.getContext("2d");
    p.imageSmoothingQuality = "high";
    p.drawImage(canvas, 0, 0, img.width, img.height);
  }
  return {
    n, media_type: "image/jpeg", image: b64(img, 0.85),
    text: lines.map((ln) => ln.words.map((w) => w.t).join(" ")).join("\n"), _scale: 1.0,
  };
}

// vision.boxes_for_page: one page of the model's answer -> [boxes, made, dropped]
export function boxesForPage(pagePlan, units, gray, scale, nextGroup, newId) {
  const W = gray.width, H = gray.height;
  const plan = isDict(pagePlan) ? pagePlan : { cards: pagePlan || [] };
  if (plan.skip) return [[], 0, 0];
  for (const c of Array.isArray(plan.cards) ? plan.cards : []) {
    // only a list of targets is walked here, as in the add-on
    const hide = isDict(c) ? c.hide || [] : [];
    if (!Array.isArray(hide)) continue;
    for (const t of hide) {
      if (isDict(t) && "region" in t && scale && scale < 1) {
        try { t.region = t.region.map((v) => pyFloat(v) / scale); } catch {}
      }
    }
  }
  const [raw, made, dropped] = planToBoxes(plan, units, W, H, gray);
  const out = [], groups = new Map();
  for (const b of raw) {
    if (!groups.has(b.group)) groups.set(b.group, []);
    groups.get(b.group).push(b);
  }
  for (const bs of groups.values()) {
    const grouped = bs.length > 1;
    const guid = grouped ? newId() : null;
    for (const b of bs) {
      out.push({
        x: pyRound(b.x), y: pyRound(b.y), w: pyRound(b.w), h: pyRound(b.h),
        group: grouped ? nextGroup : null, group_uid: guid, shape: "rect", mode: null, note: "", id: newId(),
      });
    }
    nextGroup += grouped ? 1 : 0;
  }
  return [out, made, dropped];
}
