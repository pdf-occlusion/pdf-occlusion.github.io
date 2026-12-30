// Hover explainers for the top bar and the stage's controls: the add-on's
// hover_explain.py, ported call for call.
//
// Rest the pointer on a control and, after a moment, a small card fades in
// below it: a looping, abstract animation of what the control does, with its
// name and shortcut underneath. Everything is painted on one canvas with the
// same calls the add-on makes with QPainter: a slide is a rounded rectangle,
// text is rounded grey bars, a figure is a soft blob, boxes are the app's own
// grey masks with the purple "this box" outline.
//
// The card never takes focus or pointer events; its frame loop only runs
// while it is on screen. make.js imports this only where a pointer can hover.

// ---------------------------------------------------------------- timing --

const clamp = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const ph = (t, a, b) => clamp((t - a) / (b - a));
const io = (x) => { x = clamp(x); return x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2; };
const out = (x) => { x = clamp(x); return 1 - (1 - x) ** 3; };
const back = (x, s = 1.6) => { x = clamp(x) - 1; return 1 + (s + 1) * x ** 3 + s * x ** 2; };
const lerp = (a, b, x) => a + (b - a) * x;

// QPointF and QRectF, as plain objects
const P = (x, y) => ({ x, y });
const padd = (a, b) => P(a.x + b.x, a.y + b.y);
const pmul = (a, s) => P(a.x * s, a.y * s);
const lerpPt = (a, b, x) => P(lerp(a.x, b.x, x), lerp(a.y, b.y, x));
const R = (x, y, w, h) => ({ x, y, w, h });
const fromPts = (a, b) => R(a.x, a.y, b.x - a.x, b.y - a.y);
const adjusted = (r, x1, y1, x2, y2) => R(r.x + x1, r.y + y1, r.w - x1 + x2, r.h - y1 + y2);
const translated = (r, dx, dy) => R(r.x + dx, r.y + dy, r.w, r.h);
const center = (r) => P(r.x + r.w / 2, r.y + r.h / 2);
const right = (r) => r.x + r.w;
const bottom = (r) => r.y + r.h;
const normalized = (r) => {
  let { x, y, w, h } = r;
  if (w < 0) { x += w; w = -w; }
  if (h < 0) { y += h; h = -h; }
  return R(x, y, w, h);
};
const lerpRect = (a, b, x) => R(lerp(a.x, b.x, x), lerp(a.y, b.y, x), lerp(a.w, b.w, x), lerp(a.h, b.h, x));
const scaled = (r, s) => { const c = center(r), w = r.w * s, h = r.h * s; return R(c.x - w / 2, c.y - h / 2, w, h); };
// QRectF::contains(QRectF)
function contains(a, b) {
  let l1 = a.x, r1 = a.x; if (a.w < 0) l1 += a.w; else r1 += a.w;
  if (l1 === r1) return false;
  let l2 = b.x, r2 = b.x; if (b.w < 0) l2 += b.w; else r2 += b.w;
  if (l2 === r2) return false;
  if (l2 < l1 || r2 > r1) return false;
  let t1 = a.y, b1 = a.y; if (a.h < 0) t1 += a.h; else b1 += a.h;
  if (t1 === b1) return false;
  let t2 = b.y, b2 = b.y; if (b.h < 0) t2 += b.h; else b2 += b.h;
  if (t2 === b2) return false;
  return !(t2 < t1 || b2 > b1);
}

// --------------------------------------------------------------- palette --

// QColor: 0..255 channels, alpha 0..1 (alphaF)
const C = (r, g, b, a = 255) => ({ r, g, b, a: a / 255 });
const hex = (h) => C(parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16));
const css = (c) => `rgba(${c.r},${c.g},${c.b},${c.a})`;
const A = (col, alpha) => ({ ...col, a: clamp(col.a * alpha) });
const withAlphaF = (col, a) => ({ ...col, a });
// QColor::lightness(): HSL lightness, 0..255
const lightness = (c) => (Math.max(c.r, c.g, c.b) + Math.min(c.r, c.g, c.b)) / 2;

// _LIGHT and _DARK in pdf_occlusion_dialog.py, the keys the cards read
const LIGHT = {
  window: "#fbfbfd", line: "#e3e3e8", stage: "#ececf0", text: "#1d1d1f", sub: "#86868b",
  btn: "#ffffff", btn_line: "#d2d2d7", rail_on: "#dcd6ee", placeholder: "#ffffff", shadow: 26,
};
const DARK = {
  window: "#2a2a2c", line: "#3a3a3d", stage: "#1e1e20", text: "#f2f2f7", sub: "#98989d",
  btn: "#3a3a3d", btn_line: "#4a4a4e", rail_on: "#433b5e", placeholder: "#d8d8dc", shadow: 90,
};
const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
const colors = () => (darkQuery.matches ? DARK : LIGHT);

// _K: the colours one frame is painted with, from the window's dict
function palette(c) {
  const k = {
    card: hex(c.window), line: hex(c.line), text: hex(c.text), sub: hex(c.sub), stage: hex(c.stage),
    slide: hex(c.placeholder || "#ffffff"), btn: hex(c.btn || "#ffffff"), btn_line: hex(c.btn_line || "#d2d2d7"),
    rail_on: hex(c.rail_on || "#dcd6ee"), shadow: Math.trunc(c.shadow ?? 26),
    // on the slide, which is light in both themes
    slide_line: C(0, 0, 0, 22), bar: C(0, 0, 0, 34), title: C(0, 0, 0, 64), blob: C(0, 0, 0, 20),
    ink: C(28, 28, 30, 190),
    // the canvas's own mask and selection colours
    mask: C(120, 120, 120, 165), mask_line: C(72, 72, 72, 225), sel_fill: C(102, 102, 102, 175),
    accent: C(110, 90, 168), band: C(131, 110, 170, 40), band_line: C(131, 110, 170, 220),
    hint: C(131, 110, 170, 150),
  };
  k.night = lightness(k.card) < 128;
  return k;
}

// --------------------------------------------------------------- painter --
//
// A QPainter over a 2D context: a pen (colour, width, cap, join, dash) and a
// brush (colour), each shape filled then stroked, as Qt does. Qt's defaults
// for a QPen made from a colour and a width are a square cap, a bevel join.

const KAPPA = 0.5522847498;
const pen = (color, width = 1, cap = "square", join = "bevel", dash = null) => ({ color, width, cap, join, dash });

class Painter {
  constructor(ctx, family) {
    this.c = ctx;
    this.family = family;
    this.pen = null;
    this.brush = null;
    this.font = { px: 13, weight: 400 };
    this.stack = [];
  }
  setPen(p) { this.pen = p && p.color ? p : p ? pen(p) : null; }
  setBrush(b) { this.brush = b || null; }
  setFont(f) { this.font = f; }
  save() { this.stack.push([this.pen, this.brush, this.font]); this.c.save(); }
  restore() { [this.pen, this.brush, this.font] = this.stack.pop(); this.c.restore(); }
  translate(x, y) { this.c.translate(x, y); }
  rotate(deg) { this.c.rotate((deg * Math.PI) / 180); }
  scale(sx, sy) { this.c.scale(sx, sy); }
  setOpacity(o) { this.c.globalAlpha = o; }
  _paint(fill = true) {
    const c = this.c;
    if (fill && this.brush && this.brush.a > 0) { c.fillStyle = css(this.brush); c.fill("evenodd"); }
    const p = this.pen;
    if (p && p.color.a > 0) {
      c.strokeStyle = css(p.color);
      c.lineWidth = p.width;
      c.lineCap = p.cap;
      c.lineJoin = p.join;
      c.setLineDash(p.dash ? p.dash.map((d) => d * p.width) : []);
      c.stroke();
    }
  }
  // QPaintEngineEx::drawRoundedRect: each radius held to half its side
  _rrectPath(r, xr, yr) {
    const c = this.c;
    xr = Math.min(xr, r.w / 2);
    yr = Math.min(yr, r.h / 2);
    const x1 = r.x, x2 = r.x + r.w, y1 = r.y, y2 = r.y + r.h, k = 1 - KAPPA;
    c.moveTo(x1 + xr, y1);
    c.lineTo(x2 - xr, y1);
    c.bezierCurveTo(x2 - k * xr, y1, x2, y1 + k * yr, x2, y1 + yr);
    c.lineTo(x2, y2 - yr);
    c.bezierCurveTo(x2, y2 - k * yr, x2 - k * xr, y2, x2 - xr, y2);
    c.lineTo(x1 + xr, y2);
    c.bezierCurveTo(x1 + k * xr, y2, x1, y2 - k * yr, x1, y2 - yr);
    c.lineTo(x1, y1 + yr);
    c.bezierCurveTo(x1, y1 + k * yr, x1 + k * xr, y1, x1 + xr, y1);
    c.closePath();
  }
  drawRoundedRect(r, xr, yr) {
    if (xr <= 0 || yr <= 0) return this.drawRect(r);
    this.c.beginPath();
    this._rrectPath(r, xr, yr);
    this._paint();
  }
  drawRect(r) {
    this.c.beginPath();
    this.c.rect(r.x, r.y, r.w, r.h);
    this._paint();
  }
  drawEllipse(ct, rx, ry) {
    this.c.beginPath();
    this.c.ellipse(ct.x, ct.y, Math.abs(rx), Math.abs(ry), 0, 0, 2 * Math.PI);
    this._paint();
  }
  drawLine(a, b) {
    this.c.beginPath();
    this.c.moveTo(a.x, a.y);
    this.c.lineTo(b.x, b.y);
    this._paint(false);
  }
  drawPolygon(pts) {
    this.c.beginPath();
    pts.forEach((q, i) => (i ? this.c.lineTo(q.x, q.y) : this.c.moveTo(q.x, q.y)));
    this.c.closePath();
    this._paint();
  }
  drawPolyline(pts) {
    this.c.beginPath();
    pts.forEach((q, i) => (i ? this.c.lineTo(q.x, q.y) : this.c.moveTo(q.x, q.y)));
    this._paint(false);
  }
  // build(ctx) adds the path's subpaths
  drawPath(build) {
    this.c.beginPath();
    build(this.c, this);
    this._paint();
  }
  setClipRounded(r, rad) {
    this.c.beginPath();
    this._rrectPath(r, rad, rad);
    this.c.clip();
  }
  cssFont(f = this.font) { return `${f.weight} ${f.px}px ${this.family}`; }
  useFont(f) {
    this.c.font = this.cssFont(f);
    if ("letterSpacing" in this.c) this.c.letterSpacing = `${tracking(this.c, f, this.family)}px`;
  }
  metrics(f, text) {
    this.useFont(f);
    const m = this.c.measureText(text);
    const ascent = m.fontBoundingBoxAscent ?? m.actualBoundingBoxAscent;
    const descent = m.fontBoundingBoxDescent ?? m.actualBoundingBoxDescent;
    // QFontMetrics: whole pixels
    return { advance: Math.round(m.width), ascent: Math.round(ascent), descent: Math.round(descent), raw: m };
  }
  drawText(at, text) {
    const c = this.c;
    this.useFont(this.font);
    c.textAlign = "left";
    c.textBaseline = "alphabetic";
    c.fillStyle = css(this.pen ? this.pen.color : C(0, 0, 0));
    c.fillText(text, at.x, at.y);
  }
  // drawText(QRectF, AlignCenter, text)
  drawTextCentered(r, text) {
    const m = this.metrics(this.font, text);
    const fa = m.raw.fontBoundingBoxAscent ?? m.ascent, fd = m.raw.fontBoundingBoxDescent ?? m.descent;
    const x = r.x + (r.w - m.raw.width) / 2;
    const y = r.y + (r.h - (fa + fd)) / 2 + fa;
    this.drawText(P(x, y), text);
  }
}

// On a Mac, Qt sets text in the system font with Core Text's tracking for
// the size, which Chromium leaves out, so every word comes out a little
// narrower. The add-on's widths for a few of its strings in each card font
// (QFontMetricsF, summed) give the spacing to add back; a browser that
// already tracks like Qt measures the same and adds nothing.
const TRACK_REF = ["Cloze Cards", "Open PDF", "Generate", "Create Cards", "Hide All", "12 occlusion, 4 cloze"];
const TRACK_QT = { "600/12": 441.65625, "400/12": 426.0625, "400/11": 399.421875, "700/9": 359.328125 };
const trackCache = new Map();
function tracking(c, f, family) {
  const id = `${f.weight}/${f.px}`;
  if (trackCache.has(id)) return trackCache.get(id);
  let ls = 0;
  if (isMac && TRACK_QT[id] && "letterSpacing" in c) {
    c.letterSpacing = "0px";
    c.font = `${f.weight} ${f.px}px ${family}`;
    const text = TRACK_REF.join("");
    const w = TRACK_REF.reduce((n, t) => n + c.measureText(t).width, 0);
    ls = Math.max(0, Math.min(0.5, (TRACK_QT[id] - w) / text.length));
  }
  trackCache.set(id, ls);
  return ls;
}

// ------------------------------------------------------------ primitives --

const slideRect = (art) => adjusted(art, 18, 12, -18, -12);
const U = (s, x, y, w, h) => R(s.x + x * s.w, s.y + y * s.h, w * s.w, h * s.h);
const UP = (s, x, y) => P(s.x + x * s.w, s.y + y * s.h);

function rrect(p, r, radius, fill, line = null, width = 1.0) {
  p.setPen(line ? pen(line, width) : null);
  p.setBrush(fill || null);
  p.drawRoundedRect(r, radius, radius);
}

function slide(p, s, k, alpha = 1.0) {
  rrect(p, adjusted(s, 0.5, 0.5, -0.5, -0.5), 3, A(k.slide, alpha), A(k.slide_line, alpha));
}

function bar(p, r, col) {
  if (r.w <= 0.5) return;
  rrect(p, r, Math.min(r.h / 2, r.w / 2), col);
}

// The slide every animation starts from: a title, a figure, three labels.
const TITLE = [0.08, 0.10, 0.40, 0.08];
const LABELS_AT = [[0.58, 0.30, 0.30, 0.075], [0.58, 0.49, 0.24, 0.075], [0.58, 0.68, 0.28, 0.075]];
const BOXES = [[0.54, 0.2625, 0.38, 0.15], [0.54, 0.4525, 0.32, 0.15], [0.54, 0.6425, 0.36, 0.15]];

function content(p, s, k, alpha = 1.0, labels = true, figure = true) {
  bar(p, U(s, ...TITLE), A(k.title, alpha));
  if (figure) {
    p.setPen(null);
    p.setBrush(A(k.blob, alpha));
    const c = UP(s, 0.27, 0.60);
    const r = 0.25 * s.h;
    p.drawEllipse(c, r * 1.12, r);
  }
  if (labels) for (const lab of LABELS_AT) bar(p, U(s, ...lab), A(k.bar, alpha));
}

// A second, different-looking slide: a title and bullet lines.
function textSlide(p, s, k, alpha = 1.0) {
  bar(p, U(s, 0.08, 0.10, 0.48, 0.08), A(k.title, alpha));
  [0.70, 0.58, 0.66, 0.44].forEach((w, i) => {
    const y = 0.32 + i * 0.15;
    p.setPen(null);
    p.setBrush(A(k.bar, alpha));
    p.drawEllipse(UP(s, 0.11, y + 0.035), 1.6, 1.6);
    bar(p, U(s, 0.16, y, w, 0.07), A(k.bar, alpha));
  });
}

// An occlusion mask; sel 0..1 blends in the selected look.
function box(p, r, k, alpha = 1.0, sel = 0.0) {
  if (r.w < 1 || r.h < 1) return;
  let fill = { ...k.mask };
  if (sel > 0) {
    const f = k.sel_fill, fa = Math.round(fill.a * 255), sa = Math.round(f.a * 255);
    fill = C(Math.trunc(lerp(fill.r, f.r, sel)), Math.trunc(lerp(fill.g, f.g, sel)),
      Math.trunc(lerp(fill.b, f.b, sel)), Math.trunc(lerp(fa, sa, sel)));
  }
  rrect(p, r, 2, A(fill, alpha), A(k.mask_line, alpha * (1 - sel)), 1);
  if (sel > 0) rrect(p, r, 2, null, A(k.accent, alpha * sel), 1.5);
}

function handles(p, r, k, alpha) {
  if (alpha <= 0) return;
  p.setPen(pen(A(k.accent, alpha), 1.2));
  p.setBrush(A(C(255, 255, 255), alpha));
  for (const q of [P(r.x, r.y), P(right(r), r.y), P(r.x, bottom(r)), P(right(r), bottom(r))]) {
    p.drawRect(R(q.x - 2, q.y - 2, 4, 4));
  }
}

// A small arrow pointer; down 0..1 presses it in slightly.
function cursor(p, tip, alpha = 1.0, down = 0.0) {
  if (alpha <= 0) return;
  const s = 0.78 * (1 - 0.08 * down);
  const pts = [[0, 0], [0, 14], [3.6, 10.6], [6.2, 16.2], [8.4, 15.2], [5.9, 9.8], [10.6, 9.8]];
  p.setPen(pen(A(C(255, 255, 255), alpha), 1.3, "round", "round"));
  p.setBrush(A(C(29, 29, 31), alpha));
  p.drawPolygon(pts.map(([x, y]) => P(tip.x + x * s, tip.y + y * s)));
}

// (scale, alpha) of something popping into place.
function pop(x) {
  if (x <= 0) return [0.0, 0.0];
  return [lerp(0.55, 1.0, back(x)), clamp(x * 2.5)];
}

// -------------------------------------------------------------- painters --
//
// Each takes (painter, art rect, t in 0..1, palette). The art rect is the
// stage-coloured window inside the card; painters may clip to it.

function paintDraw(p, art, t, k) {
  const s = slideRect(art);
  slide(p, s, k);
  content(p, s, k);
  const fade = 1 - ph(t, 0.86, 0.98);
  const bx = U(s, ...BOXES[1]);
  const start = P(bx.x, bx.y), end = P(right(bx), bottom(bx));
  const home = UP(s, 0.30, 1.02);
  let cur;
  if (t < 0.22) {
    cur = lerpPt(home, start, io(ph(t, 0.02, 0.20)));
  } else {
    cur = lerpPt(start, end, io(ph(t, 0.24, 0.58)));
    const away = io(ph(t, 0.64, 0.80));
    cur = padd(cur, P(10 * away, 8 * away));
  }
  if (t >= 0.22) {
    const drag = lerpPt(start, end, io(ph(t, 0.24, 0.58)));
    const r = normalized(fromPts(start, drag));
    box(p, r, k, fade, 1.0);
    handles(p, r, k, fade * ph(t, 0.58, 0.66));
  }
  const down = ph(t, 0.20, 0.24) * (1 - ph(t, 0.58, 0.62));
  cursor(p, cur, fade, down);
}

function paintSelect(p, art, t, k) {
  const s = slideRect(art);
  slide(p, s, k);
  content(p, s, k);
  const boxes = [U(s, ...BOXES[0]), U(s, ...BOXES[1])];
  const a = UP(s, 0.47, 0.14), b = UP(s, 0.97, 0.68);
  const home = UP(s, 0.36, 0.02);
  const drag = io(ph(t, 0.20, 0.56));
  const band = normalized(fromPts(a, lerpPt(a, b, drag)));
  const pressing = t >= 0.18 && t < 0.58;
  const unsel = ph(t, 0.84, 0.96);
  for (const r of boxes) {
    // selected once the band covers it; the band only grows, so it stays
    const sel = t >= 0.18 && contains(band, r) ? 1.0 : 0.0;
    box(p, r, k, 1.0, sel * (1 - unsel));
  }
  if (pressing) rrect(p, band, 1.5, k.band, k.band_line, 1);
  let cur;
  if (t < 0.18) {
    cur = lerpPt(home, a, io(ph(t, 0.02, 0.16)));
  } else {
    cur = lerpPt(a, b, drag);
    const away = io(ph(t, 0.62, 0.78));
    cur = padd(cur, P(8 * away, 8 * away));
  }
  const down = ph(t, 0.16, 0.20) * (1 - ph(t, 0.56, 0.60));
  cursor(p, cur, 1 - ph(t, 0.84, 0.96), down);
}

// A line of text typing in a word at a time; returns where the caret is.
function typed(p, x0, y, width, x, col) {
  const n = x < 1 ? Math.floor(x * 5) / 5 : 1.0;
  bar(p, R(x0, y, width * n, 5), col);
  return P(x0 + width * n + 2, y);
}

function caret(p, at, k, alpha, t) {
  if (at && alpha > 0 && (t * 5.2) % 1 < 0.6) {
    p.setPen(pen(A(k.accent, alpha), 1.2));
    p.drawLine(padd(at, P(0, -1)), padd(at, P(0, 6)));
  }
}

// Two things the Text tool writes: a text box on the slide, then a label
// typed across an occlusion box.
function paintText(p, art, t, k) {
  const s = slideRect(art);
  slide(p, s, k);
  content(p, s, k, 1.0, false);
  bar(p, U(s, ...LABELS_AT[2]), k.bar);
  const fade = 1 - ph(t, 0.90, 0.99);
  const mask = U(s, ...BOXES[2]);

  // 1) click an empty spot: a box opens and the words type in, the format
  //    bar riding above it while it is selected
  const spot = UP(s, 0.58, 0.24);
  const full = U(s, 0.55, 0.20, 0.38, 0.17);
  const grow = out(ph(t, 0.14, 0.22));
  const typing = ph(t, 0.22, 0.40);
  const selected = grow * (1 - ph(t, 0.44, 0.48));
  if (grow > 0) {
    const r = R(full.x, full.y, lerp(8, full.w, grow), full.h);
    rrect(p, r, 2, A(C(255, 255, 255), fade * grow), A(k.hint, fade * selected), 1);
    const at = typed(p, full.x + 6, full.y + full.h / 2 - 2.5, 0.30 * s.w, typing, A(k.ink, fade));
    if (selected > 0) {
      const fb = R(center(full).x - 22, full.y - 13, 44, 9);
      rrect(p, fb, 4.5, A(k.btn, selected), A(k.btn_line, selected), 1);
      [k.ink, C(217, 48, 37), C(26, 115, 232), k.accent].forEach((col, n) => {
        p.setPen(null);
        p.setBrush(A(col, selected));
        p.drawEllipse(P(fb.x + 9 + n * 9, center(fb).y), 2.2, 2.2);
      });
      caret(p, at, k, fade * selected, t);
    }
  }

  // 2) click an occlusion box: its label types across the mask, in white
  box(p, mask, k, fade);
  const onBox = ph(t, 0.58, 0.62);
  const label = ph(t, 0.62, 0.80);
  if (onBox > 0) {
    rrect(p, mask, 2, null, A(k.accent, fade * onBox * (1 - ph(t, 0.84, 0.88))), 1.5);
    const w = 0.22 * s.w;
    const at = typed(p, center(mask).x - w / 2, center(mask).y - 2.5, w, label, A(C(255, 255, 255), fade * 0.95));
    caret(p, at, k, fade * (1 - ph(t, 0.82, 0.86)), t);
  }

  // the pointer: in from below, click the slide, then click the box
  const home = UP(s, 0.40, 1.02);
  const boxPt = padd(center(mask), P(-mask.w * 0.25, 0));
  let cur;
  if (t < 0.30) {
    cur = lerpPt(home, spot, io(ph(t, 0.02, 0.13)));
    cur = padd(cur, pmul(P(12, 14), io(ph(t, 0.20, 0.30))));
  } else {
    cur = lerpPt(padd(spot, P(12, 14)), boxPt, io(ph(t, 0.44, 0.57)));
    cur = padd(cur, pmul(P(10, 12), io(ph(t, 0.62, 0.72))));
  }
  const down = Math.max(ph(t, 0.13, 0.15) * (1 - ph(t, 0.16, 0.18)),
    ph(t, 0.57, 0.59) * (1 - ph(t, 0.60, 0.62)));
  cursor(p, cur, fade * (1 - ph(t, 0.76, 0.84)), down);
}

function paintDetect(p, art, t, k) {
  const s = slideRect(art);
  slide(p, s, k);
  bar(p, U(s, ...TITLE), k.title);
  p.setPen(null);
  p.setBrush(k.blob);
  p.drawEllipse(UP(s, 0.25, 0.60), 0.25 * s.h * 1.05, 0.25 * s.h);
  const rows = [[0.56, 0.27, 0.34], [0.56, 0.42, 0.26], [0.56, 0.57, 0.31], [0.56, 0.72, 0.20]];
  for (const [x, y, w] of rows) bar(p, U(s, x, y, w, 0.07), k.bar);
  const fade = 1 - ph(t, 0.86, 0.98);
  const a = UP(s, 0.50, 0.17), b = UP(s, 0.95, 0.86);
  const drag = io(ph(t, 0.12, 0.44));
  const home = UP(s, 0.42, 1.02);
  const region = normalized(fromPts(a, lerpPt(a, b, drag)));
  if (t >= 0.10 && t < 0.62) {
    const gone = ph(t, 0.46, 0.60);
    // shade outside the region, then a dashed edge
    p.setPen(null);
    p.setBrush(C(0, 0, 0, Math.trunc(26 * clamp(drag * 3) * (1 - gone))));
    p.drawPath((c) => { c.rect(s.x, s.y, s.w, s.h); c.rect(region.x, region.y, region.w, region.h); });
    p.setPen(pen(A(k.band_line, 1 - gone), 1.2, "square", "bevel", [3, 2.5]));
    p.setBrush(null);
    p.drawRect(region);
  }
  rows.forEach(([x, y, w], i) => {
    const [sc, al] = pop(ph(t, 0.46 + i * 0.07, 0.60 + i * 0.07));
    if (al > 0) box(p, scaled(U(s, x - 0.025, y - 0.02, w + 0.05, 0.11), sc), k, al * fade);
  });
  let cur;
  if (t < 0.12) cur = lerpPt(home, a, io(ph(t, 0.0, 0.11)));
  else cur = padd(lerpPt(a, b, drag), pmul(P(8, 6), io(ph(t, 0.50, 0.64))));
  const down = ph(t, 0.10, 0.13) * (1 - ph(t, 0.44, 0.47));
  cursor(p, cur, fade * (1 - ph(t, 0.64, 0.72)), down);
}

// words are selected on the slide, slid into the panel, and hidden there
function paintCloze(p, art, t, k) {
  const s = adjusted(art, 8, 14, -62, -14);
  const panel = R(right(s) + 8, s.y, 46, s.h);
  slide(p, s, k);
  const fade = 1 - ph(t, 0.90, 0.99);
  const drop = ph(t, 0.60, 0.68);
  rrect(p, adjusted(panel, 0.5, 0.5, -0.5, -0.5), 4, k.btn, k.btn_line);
  const over = ph(t, 0.50, 0.56) * (1 - ph(t, 0.62, 0.70));
  if (over > 0) rrect(p, adjusted(panel, 0.5, 0.5, -0.5, -0.5), 4, A(k.band, over), A(k.accent, over), 1.4);
  bar(p, U(s, 0.10, 0.12, 0.44, 0.08), k.title);
  for (const [x, y, w] of [[0.10, 0.36, 0.30], [0.10, 0.56, 0.22], [0.36, 0.56, 0.20], [0.60, 0.56, 0.26], [0.10, 0.76, 0.42]]) {
    bar(p, U(s, x, y, w, 0.08), k.bar);
  }
  // the selection, swept across two words
  const a = UP(s, 0.34, 0.60), b = UP(s, 0.88, 0.60);
  const sweep = io(ph(t, 0.14, 0.30));
  if (sweep > 0) rrect(p, U(s, 0.34, 0.52, 0.54 * sweep, 0.16), 2, A(C(131, 110, 170, 85), fade * (1 - drop)));
  // its text on the way to the panel
  const grab = UP(s, 0.62, 0.60);
  const tag = ph(t, 0.40, 0.44) * (1 - drop);
  const at = lerpPt(grab, center(panel), io(ph(t, 0.40, 0.58)));
  if (tag > 0) rrect(p, R(at.x - 13, at.y - 5, 26, 10), 3, A(k.accent, tag));
  // the line in the panel, with those words hidden
  if (drop > 0) {
    const x = panel.x + 6, y = center(panel).y;
    bar(p, R(x, y - 13, 32, 5), A(k.night ? k.sub : k.bar, drop * fade));
    const [sc, pa] = pop(ph(t, 0.62, 0.76));
    if (pa > 0) {
      const blank = scaled(R(x, y - 3, 30, 12), sc);
      rrect(p, blank, 3, A(k.accent, pa * fade));
      p.setPen(null);
      p.setBrush(A(C(255, 255, 255), pa * fade));
      for (const d of [-1, 0, 1]) p.drawEllipse(padd(center(blank), P(d * 5, 0)), 1.2, 1.2);
    }
  }
  const home = UP(s, 0.30, 1.05);
  let cur;
  if (t < 0.14) cur = lerpPt(home, a, io(ph(t, 0.0, 0.12)));
  else if (t < 0.32) cur = lerpPt(a, b, sweep);
  else if (t < 0.40) cur = lerpPt(b, grab, io(ph(t, 0.32, 0.38)));
  else cur = padd(at, pmul(P(8, 10), io(ph(t, 0.64, 0.76))));
  const down = Math.max(ph(t, 0.12, 0.14) * (1 - ph(t, 0.30, 0.32)), ph(t, 0.38, 0.40) * (1 - ph(t, 0.59, 0.61)));
  cursor(p, cur, fade * (1 - ph(t, 0.78, 0.86)), down);
}

// Generate: the lecture on the left becomes, in turn, occlusion boxes, cloze
// cards and a practice quiz on the right.
function paintAuto(p, art, t, k) {
  const src = R(art.x + 10, art.y + 26, 62, 44);
  slide(p, src, k);
  content(p, src, k);
  // the three results, a third of the loop each
  const o = R(right(art) - 82, art.y + 18, 72, 60);
  const phase = Math.min(2, Math.trunc(t * 3));
  const local = t * 3 - phase;
  const enter = out(ph(local, 0.0, 0.22));
  const leave = ph(local, 0.80, 0.98);
  const al = clamp(enter * (1 - leave));
  const dx = 10 * (1 - enter) - 10 * leave;
  // a small arrow from the lecture to the result, pulsing as each one arrives
  const a0 = P(right(src) + 6, center(src).y);
  const a1 = P(o.x - 6 + 0 * dx, center(src).y);
  const pulse = 0.5 + 0.5 * (1 - ph(local, 0.0, 0.35));
  p.setPen(pen(A(k.accent, 0.55 + 0.35 * pulse), 1.4, "round"));
  p.drawLine(a0, a1);
  p.drawLine(a1, padd(a1, P(-4, -3))); p.drawLine(a1, padd(a1, P(-4, 3)));
  p.save();
  p.translate(dx, 0);
  if (phase === 0) {          // image occlusion: the slide itself, boxed
    const s = R(o.x, o.y + 6, o.w, o.h - 12);
    slide(p, s, k, al);
    content(p, s, k, al);
    BOXES.forEach((b, n) => {
      const [sc, a2] = pop(ph(local, 0.18 + n * 0.12, 0.34 + n * 0.12));
      if (a2 > 0) box(p, scaled(U(s, ...b), sc), k, al * a2);
    });
  } else if (phase === 1) {   // cloze cards: a small stack, a sentence with one blank
    for (const n of [2, 1, 0]) {
      const c = R(o.x + n * 4, o.y + 10 - n * 4, o.w - 10, o.h - 22);
      rrect(p, c, 3, A(k.slide, al), A(C(0, 0, 0, 40), al));
    }
    const c = R(o.x, o.y + 10, o.w - 10, o.h - 22);
    bar(p, R(c.x + 6, c.y + 8, c.w - 12, 3.5), A(k.bar, al));
    bar(p, R(c.x + 6, c.y + 16, 10, 3.5), A(k.bar, al));
    const blank = ph(local, 0.25, 0.45);
    rrect(p, R(c.x + 19, c.y + 14.5, 18, 6.5), 1.5, A(k.accent, al * (0.35 + 0.65 * blank)));
    bar(p, R(c.x + 40, c.y + 16, c.w - 46, 3.5), A(k.bar, al));
    bar(p, R(c.x + 6, c.y + 24, c.w - 24, 3.5), A(k.bar, al));
  } else {                    // practice quiz: a question, five choices, one picked
    const c = R(o.x, o.y + 2, o.w - 6, o.h - 4);
    rrect(p, c, 3, A(k.slide, al), A(C(0, 0, 0, 40), al));
    bar(p, R(c.x + 6, c.y + 6, c.w - 12, 3), A(k.title, al));
    bar(p, R(c.x + 6, c.y + 12, c.w - 22, 3), A(k.title, al));
    const pick = ph(local, 0.40, 0.55);
    for (let n = 0; n < 5; n++) {
      const y = c.y + 21 + n * 6.4;
      const on = n === 2 && pick > 0;
      p.setPen(pen(A(on ? k.accent : C(0, 0, 0, 90), al), 1));
      p.setBrush(on ? A(k.accent, al * pick) : null);
      p.drawEllipse(P(c.x + 9, y + 1.5), 2.2, 2.2);
      bar(p, R(c.x + 15, y, c.w - 26 - (n % 2) * 8, 3), A(k.bar, al));
    }
  }
  // the result's name under it: Boxes, Cards, Quiz
  p.setFont({ px: 9, weight: 700 });
  p.setPen(A(k.sub, al));
  p.drawTextCentered(R(o.x - 4, bottom(art) - 15, o.w, 12), ["Boxes", "Cards", "Quiz"][phase]);
  p.restore();
}

function paintCreate(p, art, t, k) {
  const s = R(art.x + 12, art.y + 24, 86, 52);
  slide(p, s, k);
  content(p, s, k);
  const fade = 1 - ph(t, 0.86, 0.98);
  const boxes = BOXES.map((b) => U(s, ...b));
  for (const r of boxes) box(p, r, k);
  const centre = P(right(art) - 33, center(art).y + 3);
  const cardW = 38, cardH = 27;
  const angles = [-13, -2, 10];
  const offs = [P(-7, 2), P(0, -1), P(7, 2)];
  boxes.forEach((r, i) => {
    const m = io(ph(t, 0.14 + i * 0.13, 0.46 + i * 0.13));
    if (m <= 0) return;
    const c = lerpPt(center(r), padd(centre, offs[i]), m);
    const w = lerp(r.w, cardW, m);
    const h = lerp(r.h, cardH, m);
    p.save();
    p.translate(c.x, c.y);
    p.rotate(angles[i] * m);
    const body = R(-w / 2, -h / 2, w, h);
    // a card lifting off the box, with that box on it
    const al = fade * clamp(m * 3);
    rrect(p, body, 3, A(k.slide, al), A(C(0, 0, 0, 40), al));
    bar(p, R(-w / 2 + 5, -h / 2 + 5, w * 0.45, 3), A(k.title, al * m));
    box(p, R(-w / 2 + 5, -h / 2 + 12, w * 0.55, h * 0.3), k, al);
    p.restore();
  });
}

function paintZoom(p, art, t, k) {
  const s = slideRect(art);
  const z = io(ph(t, 0.10, 0.42)) - io(ph(t, 0.58, 0.90));
  const sc = 1 + 0.2 * z;
  const anchor = center(s);
  p.save();
  p.setClipRounded(art, 7);
  p.translate(anchor.x, anchor.y);
  p.scale(sc, sc);
  p.translate(-anchor.x, -anchor.y);
  slide(p, s, k);
  content(p, s, k);
  box(p, U(s, ...BOXES[1]), k);
  p.restore();
}

function paintOpen(p, art, t, k) {
  p.save();
  p.setClipRounded(art, 7);
  const fade = 1 - ph(t, 0.86, 0.98);
  const final = slideRect(art);
  const dw = 40, dh = 52;
  const landed = R(center(art).x - dw / 2, center(art).y - dh / 2, dw, dh);
  const drop = back(ph(t, 0.04, 0.36), 1.1);
  const y = lerp(art.y - dh - 4, landed.y, drop);
  const doc = R(landed.x, y, dw, dh);
  const m = io(ph(t, 0.46, 0.68));
  const r = lerpRect(doc, final, m);
  const fold = 9 * (1 - m);
  const L = r.x, T = r.y, Rt = right(r), B = bottom(r);
  p.setPen(pen(A(C(0, 0, 0, 40), fade), 1));
  p.setBrush(A(k.slide, fade));
  p.drawPath((c) => {
    c.moveTo(L + 3, T);
    c.lineTo(Rt - fold - (fold < 1 ? 3 : 0), T);
    c.lineTo(Rt, T + fold + (fold < 1 ? 3 : 0));
    c.lineTo(Rt, B - 3);
    c.quadraticCurveTo(Rt, B, Rt - 3, B);
    c.lineTo(L + 3, B);
    c.quadraticCurveTo(L, B, L, B - 3);
    c.lineTo(L, T + 3);
    c.quadraticCurveTo(L, T, L + 3, T);
  });
  if (fold > 0.5) {
    p.setBrush(A(C(0, 0, 0, 22), fade));
    p.drawPolygon([P(Rt - fold, T), P(Rt - fold, T + fold), P(Rt, T + fold)]);
  }
  // a page of lines, turning into the slide
  [0.55, 0.70, 0.62, 0.70, 0.40].forEach((w, i) => {
    bar(p, R(r.x + 6, r.y + 12 + i * 7, (r.w - 12) * w, 3), A(k.bar, fade * (1 - m)));
  });
  if (m > 0) content(p, r, k, fade * m);
  p.restore();
}

function paintLecture(p, art, t, k) {
  const fade = 1 - ph(t, 0.86, 0.98);
  const a = out(ph(t, 0.03, 0.20));
  const pp = R(art.x + 22, art.y + 13 - 6 * (1 - a), art.w - 44, art.h - 26);
  const al = a * fade;
  rrect(p, adjusted(pp, 0.5, 0.5, -0.5, -0.5), 7, A(k.card, al), A(k.line, al));
  const fx = pp.x + 34;
  const fw = right(pp) - 10 - fx;
  // row 1: the lecture's name types into its field
  const y1 = pp.y + 15;
  bar(p, R(pp.x + 10, y1 + 5, 16, 4), A(k.sub, al * 0.55));
  rrect(p, R(fx, y1, fw, 14), 3, A(k.btn, al), A(k.btn_line, al));
  let ty = ph(t, 0.22, 0.46);
  ty = ty < 1 ? Math.floor(ty * 6) / 6 : 1.0;
  const tc = withAlphaF(k.text, 0.75);
  bar(p, R(fx + 5, y1 + 5, (fw - 22) * ty, 4), A(tc, al));
  // row 2: the deck, a stack that builds up
  const y2 = pp.y + 40;
  bar(p, R(pp.x + 10, y2 + 8, 16, 4), A(k.sub, al * 0.55));
  for (let i = 0; i < 3; i++) {
    const [sc, pa] = pop(ph(t, 0.48 + i * 0.08, 0.60 + i * 0.08));
    if (pa <= 0) continue;
    const r = R(fx + 4 + i * 4, y2 + 4 - i * 3, 24, 15);
    rrect(p, scaled(r, sc), 3, A(k.slide, al * pa), A(!k.night ? C(0, 0, 0, 50) : C(0, 0, 0, 90), al * pa));
  }
  bar(p, R(fx + 42, y2 + 8, 30, 4), A(tc, al * ph(t, 0.70, 0.78)));
}

function paintSlides(p, art, t, k) {
  const r = io(ph(t, 0.08, 0.32)) * (1 - io(ph(t, 0.58, 0.82)));
  const railW = 32;
  p.save();
  p.setClipRounded(art, 7);
  const x0 = art.x - railW + railW * r;
  const rail = R(x0, art.y, railW, art.h);
  if (r > 0) {
    p.setPen(null);
    p.setBrush(k.card);
    p.drawRect(rail);
    p.setPen(pen(k.line, 1));
    p.drawLine(P(right(rail) - 0.5, rail.y), P(right(rail) - 0.5, bottom(rail)));
    for (let i = 0; i < 4; i++) {
      const th = R(rail.x + 6, art.y + 8 + i * 22, railW - 12, 13);
      if (i === 1) rrect(p, adjusted(th, -3, -3, 3, 3), 3, k.rail_on);
      slide(p, th, k);
      bar(p, R(th.x + 2, th.y + 2.5, th.w * 0.45, 1.6), k.title);
      p.setPen(null);
      p.setBrush(k.blob);
      p.drawEllipse(P(th.x + th.w * 0.3, th.y + th.h * 0.62), 3, 2.6);
    }
  }
  const room = adjusted(art, railW * r, 0, 0, 0);
  const full = slideRect(art);
  const aspect = full.h / full.w;
  const w = Math.min(full.w, room.w - 24);
  const h = w * aspect;
  const s = R(center(room).x - w / 2, center(room).y - h / 2, w, h);
  slide(p, s, k);
  content(p, s, k);
  p.restore();
}

function carousel(direction) {
  return (p, art, t, k) => {
    const s0 = slideRect(art);
    const gap = s0.w + 22;
    const pos = io(ph(t, 0.14, 0.42)) + io(ph(t, 0.58, 0.86));
    p.save();
    p.setClipRounded(art, 7);
    [content, textSlide, content].forEach((draw, i) => {
      const dx = (i - pos) * gap * direction;
      if (Math.abs(dx) > art.w) return;
      const s = translated(s0, dx, 0);
      slide(p, s, k);
      draw(p, s, k);
    });
    p.restore();
  };
}

// The tested label moves down the slide; the others are covered too (hide
// all) or left showing (hide one).
function mode(hideAll) {
  return (p, art, t, k) => {
    const s = slideRect(art);
    slide(p, s, k);
    content(p, s, k);
    const step = Math.min(2, Math.trunc(t * 3));
    const local = t * 3 - step;
    BOXES.forEach((b, i) => {
      const r = U(s, ...b);
      if (i === step) {
        const [sc, a] = pop(ph(local, 0.0, 0.25));
        box(p, scaled(r, sc), k, a, 1.0);
      } else if (hideAll) {
        box(p, r, k, 1.0);
      }
    });
    // a small card edge flips in each step, so it reads as one card each
    const flip = ph(local, 0.0, 0.18) * (1 - ph(local, 0.82, 1.0));
    if (flip > 0) rrect(p, adjusted(s, -1, -1, 1, 1), 4, null, A(k.accent, 0.35 * flip), 1.2);
  };
}

// The review-only painters (undo, show_all) belong to whole_slide.py, which
// the web editor doesn't have.
const PAINTERS = {
  mode_ao: mode(true),
  mode_oa: mode(false),
  open: paintOpen,
  lecture: paintLecture,
  slides: paintSlides,
  prev: carousel(-1),
  next: carousel(1),
  draw: paintDraw,
  select: paintSelect,
  text: paintText,
  detect: paintDetect,
  cloze: paintCloze,
  zoom: paintZoom,
  auto: paintAuto,
  create: paintCreate,
};

// name, shortcut (portable text, shown in the platform's own notation)
const LABELS = {
  mode_ao: ["Hide All", ""],
  mode_oa: ["Hide One", ""],
  open: ["Open PDF", "Ctrl+O"],
  lecture: ["Lecture", ""],
  slides: ["Slides", ""],
  prev: ["Previous", "Left"],
  next: ["Next", "Right"],
  draw: ["Draw", "D"],
  select: ["Select", "V"],
  text: ["Text", "T"],
  detect: ["Detect", "F"],
  cloze: ["Text Cards", "Ctrl+Shift+V"],
  zoom: ["Zoom", "Ctrl+= Ctrl+-"],
  auto: ["Generate", ""],
  create: ["Create Cards", ""],
};

// Keys whose control's tooltip says something live (the card counts on
// Create), shown as a second, smaller line.
const LIVE_TIP = new Set(["create"]);

const PERIOD = { auto: 4.5, mode_ao: 3.6, mode_oa: 3.6, text: 3.8, cloze: 4.4, create: 3.0, zoom: 2.8, slides: 3.0, prev: 3.0, next: 3.0 };

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

// QKeySequence's NativeText: on a Mac the modifiers are symbols in the
// order ⌃⌥⇧⌘, run together; elsewhere "Ctrl+Shift+V". Arrows as arrows.
function nativeKey(part) {
  if (part === "Left") return "\u2190";
  if (part === "Right") return "\u2192";
  if (!isMac) return part;
  const bits = part.split("+");
  const key = bits.pop();
  const sym = { Meta: "\u2303", Alt: "\u2325", Shift: "\u21e7", Ctrl: "\u2318" };
  return ["Meta", "Alt", "Shift", "Ctrl"].filter((m) => bits.includes(m)).map((m) => sym[m]).join("") + key;
}
const shortcutText = (keys) => keys.split(" ").filter(Boolean).map(nativeKey).join("  ");

// ------------------------------------------------------------------ card --

const M = 10;            // room round the card for its shadow
const PAD = 10;
const ART_W = 164, ART_H = 100;
const DELAY_MS = 450;
const FADE_S = 0.15;
const WARM_S = 0.4;      // moving straight to a neighbour shows it at once

const FAMILY = (getComputedStyle(document.documentElement).getPropertyValue("--w-font") || "").trim()
  || '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif';

const cardSize = (extra) => [PAD * 2 + ART_W + 2 * M, PAD + ART_H + 8 + 15 + (extra ? 14 : 0) + PAD - 2 + 2 * M];

function elide(p, f, text, width) {
  if (p.metrics(f, text).advance <= width) return text;
  let s = text;
  while (s && p.metrics(f, s + "\u2026").advance > width) s = s.slice(0, -1);
  return s + "\u2026";
}

// _Card.paintEvent: elapsed is seconds since the card was presented
function paintCard(ctx, W, H, key, elapsed, name, keys, extra, c) {
  const k = palette(c);
  const appear = out(elapsed / FADE_S);
  const period = PERIOD[key] ?? 2.6;
  const t = (elapsed / period) % 1.0;
  const p = new Painter(ctx, FAMILY);
  p.setOpacity(appear);
  p.translate(0, -5 * (1 - appear));
  const card = adjusted(R(0, 0, W, H), M, M, -M, -M);
  // a soft shadow, a few faint layers wide
  p.setPen(null);
  for (let i = M; i > 0; i -= 2) {
    p.setBrush(C(0, 0, 0, Math.max(1, Math.trunc(k.shadow * 0.22 * (1 - i / M) ** 2))));
    p.drawRoundedRect(adjusted(card, -i, -i + 3, i, i + 3), 10 + i, 10 + i);
  }
  rrect(p, adjusted(card, 0.5, 0.5, -0.5, -0.5), 10, k.card, k.line);

  const art = R(card.x + PAD, card.y + PAD, ART_W, ART_H);
  rrect(p, art, 7, k.stage);
  const paint = PAINTERS[key];
  if (paint) {
    p.save();
    try { paint(p, art, t, k); } catch (e) { /* as the add-on: a bad frame paints nothing more */ }
    p.restore();
  }

  const nameF = { px: 12, weight: 600 }, keysF = { px: 12, weight: 400 }, extraF = { px: 11, weight: 400 };
  const fn = p.metrics(nameF, name), fk = p.metrics(keysF, keys);
  const gap = keys ? 8 : 0;
  const total = fn.advance + gap + (keys ? fk.advance : 0);
  const x = center(card).x - total / 2;
  const base = bottom(art) + 8 + fn.ascent;
  p.setFont(nameF);
  p.setPen(k.text);
  p.drawText(P(x, base), name);
  if (keys) {
    p.setFont(keysF);
    p.setPen(k.sub);
    p.drawText(P(x + fn.advance + gap, base), keys);
  }
  if (extra) {
    const txt = elide(p, extraF, extra, Math.trunc(card.w - 2 * PAD));
    const fe = p.metrics(extraF, txt);
    p.setFont(extraF);
    p.setPen(k.sub);
    p.drawText(P(center(card).x - fe.advance / 2, base + fn.descent + 3 + fe.ascent), txt);
  }
}

// One frame of a card, on its own canvas (for checking against the add-on's
// own rendering; nothing in the page calls it).
export function frame(key, elapsed, { dark = false, extra = "", scale = 2 } = {}) {
  const [W, H] = cardSize(extra);
  const cv = document.createElement("canvas");
  cv.width = W * scale;
  cv.height = H * scale;
  const ctx = cv.getContext("2d");
  ctx.scale(scale, scale);
  const [name, keys] = LABELS[key] || [key, ""];
  paintCard(ctx, W, H, key, elapsed, name, keys ? shortcutText(keys) : "", extra, dark ? DARK : LIGHT);
  return cv;
}

let canvas = null;
const state = { target: null, key: "", name: "", keys: "", extra: "", shown: 0, raf: 0, W: 0, H: 0 };

function ensureCanvas() {
  if (canvas) return canvas;
  canvas = document.createElement("canvas");
  canvas.className = "w-hover-card";
  canvas.setAttribute("aria-hidden", "true");
  canvas.tabIndex = -1;
  Object.assign(canvas.style, {
    position: "fixed", left: "0", top: "0", zIndex: "2147483000", pointerEvents: "none",
    display: "none", userSelect: "none",
  });
  document.body.append(canvas);
  return canvas;
}

// Below the control, flipped above when that would run off the window, and
// held inside it across.
function place(el) {
  const W = state.W, H = state.H;
  const r = el.getBoundingClientRect();
  const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
  const ix = Math.round(r.left), iy = Math.round(r.top), iw = Math.round(r.width), ih = Math.round(r.height);
  let x = ix + Math.trunc(iw / 2) - Math.trunc(W / 2);
  const yBelow = iy + ih + 6 - M;
  const yAbove = iy - 6 - H + M;
  let y = yBelow;
  if (y + H - M > vh - 1) y = yAbove;
  x = Math.max(4 - M, Math.min(x, vw - 1 - 4 - W + M));
  canvas.style.left = `${x}px`;
  canvas.style.top = `${y}px`;
}

function frameLoop() {
  state.raf = 0;
  const el = state.target;
  if (!el) return;
  // Qt hides the card when its control is hidden
  if (!el.isConnected || !el.getClientRects().length) { hide(); return; }
  const dpr = window.devicePixelRatio || 1;
  const pw = Math.round(state.W * dpr), phh = Math.round(state.H * dpr);
  if (canvas.width !== pw || canvas.height !== phh) { canvas.width = pw; canvas.height = phh; }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, pw, phh);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalAlpha = 1;
  paintCard(ctx, state.W, state.H, state.key, (performance.now() - state.shown) / 1000,
    state.name, state.keys, state.extra, colors());
  state.raf = requestAnimationFrame(frameLoop);
}

function present(el, key) {
  ensureCanvas();
  state.target = el;
  state.key = key;
  const [name, keys] = LABELS[key] || [key, ""];
  state.name = name;
  state.keys = keys ? shortcutText(keys) : "";
  state.extra = LIVE_TIP.has(key) ? tips.get(el) || "" : "";
  [state.W, state.H] = cardSize(state.extra);
  canvas.style.width = `${state.W}px`;
  canvas.style.height = `${state.H}px`;
  place(el);
  state.shown = performance.now();
  canvas.style.display = "block";
  cancelAnimationFrame(state.raf);
  frameLoop();
  noteSeen(key);
}

let lastHide = 0;
let pending = null;
let delay = 0;

function hide(warm = false) {
  if (!canvas || !state.target) return;
  cancelAnimationFrame(state.raf);
  state.raf = 0;
  canvas.style.display = "none";
  state.target = null;
  lastHide = warm ? performance.now() : 0;
}

function cancelPending() {
  clearTimeout(delay);
  pending = null;
}

function showPending() {
  const el = pending;
  pending = null;
  if (!el || !el.isConnected || !el.getClientRects().length) return;
  const key = keyOf.get(el);
  if (key) present(el, key);
}

// The card replaces the plain tooltip: a title the page gives a control
// (Create's live card counts) is kept here instead, for the card's second line.
const tips = new WeakMap();
const keyOf = new WeakMap();
const tipWatch = new MutationObserver((recs) => {
  for (const r of recs) {
    const el = r.target;
    if (!el.hasAttribute("title")) continue;
    tips.set(el, el.getAttribute("title"));
    el.removeAttribute("title");
    if (state.target === el && LIVE_TIP.has(state.key) && tips.get(el) !== state.extra) present(el, state.key);
  }
});

const seen = new Set();
// Which controls people hover long enough to see explained: once per key per
// page, so it shows what needs explaining without flooding.
function noteSeen(key) {
  if (seen.has(key)) return;
  seen.add(key);
  try { window.poTrack?.("hover_card", { key }); } catch (e) { /* counting never breaks the page */ }
}

function add(el, key) {
  if (!el || keyOf.has(el) || !PAINTERS[key]) return;
  keyOf.set(el, key);
  if (el.hasAttribute("title")) { tips.set(el, el.getAttribute("title")); el.removeAttribute("title"); }
  tipWatch.observe(el, { attributes: true, attributeFilter: ["title"] });
  el.addEventListener("pointerenter", (e) => {
    if (e.pointerType === "touch") return;
    pending = el;
    const warm = performance.now() - lastHide < WARM_S * 1000;
    clearTimeout(delay);
    delay = setTimeout(showPending, warm ? 40 : DELAY_MS);
  });
  const leave = (e) => {
    if (pending === el) cancelPending();
    if (state.target === el) hide(e.type === "pointerleave");
  };
  for (const type of ["pointerleave", "pointerdown", "dblclick", "wheel", "keydown"]) {
    el.addEventListener(type, leave, { passive: true });
  }
}

// The controls and their cards: the top bar's own copies (not the phone's
// low tool row), then the stage's pager and modes.
const CONTROLS = [
  ["#w-open", "open"], ["#w-title", "lecture"], ["#w-rail-btn", "slides"],
  ["#w-prev", "prev"], ["#w-next", "next"],
  [".w-top [data-tool=draw]", "draw"], [".w-top [data-tool=select]", "select"],
  [".w-top [data-tool=text]", "text"], [".w-top [data-tool=detect]", "detect"],
  [".w-top [data-cloze]", "cloze"], ["#w-zoom", "zoom"], ["#w-generate", "auto"],
  ["[data-mode=ao]", "mode_ao"], ["[data-mode=oa]", "mode_oa"], ["#w-create", "create"],
];

let installed = false;
export function installAll() {
  if (installed) return;
  installed = true;
  for (const [sel, key] of CONTROLS) for (const el of document.querySelectorAll(sel)) add(el, key);
  const all = () => { cancelPending(); hide(); };
  window.addEventListener("scroll", all, { capture: true, passive: true });
  window.addEventListener("blur", all);
  document.addEventListener("pointerdown", all, { capture: true, passive: true });
  window.addEventListener("resize", all);
  document.addEventListener("visibilitychange", all);
}
