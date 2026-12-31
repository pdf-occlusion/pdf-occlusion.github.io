// Make Cards: the add-on's PDF Occlusion window in the browser, for an iPad,
// a phone or any computer. The canvas is occlusion_canvas.py and the window
// pdf_occlusion_dialog.py, ported one behaviour at a time: boxes, rotation,
// edge and corner resize, groups, per-box mode, notes and labels, text
// written onto the slide, Detect, Peek, the context menu and the shortcuts.
// Boxes are kept in the add-on's session format (_Box.to_dict, whole pixels
// at SCALE), so the add-on builds the same cards from them. Send to Anki
// hands the deck to the add-on through the account (eval/web-decks-contract.md);
// Download Deck makes an .apkg here.
//
// Work is kept in this browser (IndexedDB) until it is removed.

import { watchUser, signIn, signOut, api, API } from "/assets/app.js";
import * as apkg from "/assets/make/apkg.js";
import * as T from "/assets/make/slidetext.js";
import { pageWords, groupLines } from "/assets/make/pagetext.js";

const { cardCount, buildApkg } = apkg;

const SCALE = 2;                 // render_dpi_scale: one PDF point = 2 px
const DRAG = 4;                  // _DRAG_THRESHOLD, screen px before a press on a box moves it
const HANDLE = 5;                // _HANDLE_SIZE, half-size of a corner handle, screen px
const EDGE_GRAB = 5;             // _EDGE_GRAB
const ROT_RING = 18;             // _ROT_RING
const ROT_SNAP = 15;             // _ROT_SNAP, degrees while Shift is held
const KNOB_STALK = 18;           // _KNOB_STALK
const KNOB_R = 5;                // _KNOB_R
const NUDGE = 1, NUDGE_BIG = 10; // _NUDGE_STEP, _NUDGE_STEP_BIG
const MAX_HISTORY = 100;
const FIT_MARGIN = 24;           // _FIT_MARGIN
const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 1.0, 1.25, 1.5, 2.0, 3.0];
const ZOOM_MIN = 0.1, ZOOM_MAX = 4.0;   // OcclusionCanvas.set_zoom
const LONG_PRESS = 520;
const VENDOR = "/assets/vendor";
const $ = (id) => document.getElementById(id);
const enc = encodeURIComponent;
const int = Math.trunc;          // Python int()
const SVGNS = "http://www.w3.org/2000/svg";

// Python's round(): halves go to the even neighbour
function pyRound(x) {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("")).replace(/-/g, "");

// the add-on's config.json defaults
const CFG = { default_zoom: "fit", mask_color: [120, 120, 120], editing_mask_opacity: 150, occlusion_mode: "ao" };

// ------------------------------------------------------------------ colours (occlusion_canvas.py)

const PEEK_ALPHA = 45;
const SEL_BORDER = [110, 90, 168, 255];
const HANDLE_OUTLINE = [255, 255, 255, 240];
const BAND_FILL = [131, 110, 170, 40], BAND_BORDER = [131, 110, 170, 220];
const WORD_SEL = [131, 110, 170, 85], WORD_LINE = [110, 90, 168, 200];
const SCAN_SHADE = [0, 0, 0, 90], SCAN_BORDER = [131, 110, 170, 240];
const BADGE_BG = [0, 0, 0, 120], BADGE_FG = [255, 255, 255, 230];
const ANNOT_HINT = [131, 110, 170, 150];
const ANNOT_FG = [20, 20, 20, 255];
export const ANNOT_COLORS = ["#141414", "#d93025", "#1a73e8", "#6e5aa8"];
const GROUP_PALETTE = [[220, 60, 60], [50, 180, 80], [60, 120, 220], [220, 160, 0], [20, 180, 180], [230, 90, 170], [120, 100, 60], [90, 170, 240]];
const MODE_LABELS = { ao: "AO", oa: "OA" };
const RESIZE_HANDLES = { tl: ["br", "xy"], tr: ["bl", "xy"], bl: ["tr", "xy"], br: ["tl", "xy"], l: ["br", "x"], r: ["tl", "x"], t: ["br", "y"], b: ["tl", "y"] };
const HANDLE_DIR = { l: 180, r: 0, t: -90, b: 90, tl: -135, tr: -45, bl: 135, br: 45 };
const CORNERS = ["tl", "tr", "bl", "br"];
const rgba = (c, a = c[3] ?? 255) => `rgba(${c[0]},${c[1]},${c[2]},${+(a / 255).toFixed(4)})`;

// card_builder's label rule
const LABEL_FRAC = 0.024, LABEL_MIN_W = 2.6, LABEL_MIN_H = 1.6;
const labelFontSize = (imgH) => Math.max(8.0, imgH * LABEL_FRAC);
const labelFits = (w, h, imgH) => w >= labelFontSize(imgH) * LABEL_MIN_W && h >= labelFontSize(imgH) * LABEL_MIN_H;

let user = null;
let serverDecks = [];

// ------------------------------------------------------------------ storage

const idb = (() => {
  let p;
  const open = () => p || (p = new Promise((ok, no) => {
    const r = indexedDB.open("po-make", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("docs", { keyPath: "id" });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  }));
  const run = async (mode, fn) => {
    const db = await open();
    return new Promise((ok, no) => {
      const tx = db.transaction("docs", mode);
      const req = fn(tx.objectStore("docs"));
      tx.oncomplete = () => ok(req?.result);
      tx.onerror = () => no(tx.error);
    });
  };
  // A PDF is kept as its bytes: Safari keeps a picked File as a link to it,
  // which can stop working (saving then fails with no reason, sending with "Load failed").
  const pack = async (doc) => {
    const out = { ...doc };
    for (const k of ["pdf", "notes"]) if (doc[k] instanceof Blob) out[k] = { bytes: await bytesOf(doc[k]), type: "application/pdf" };
    return out;
  };
  const unpack = (doc) => {
    if (!doc) return doc;
    for (const k of ["pdf", "notes"]) if (doc[k] && !(doc[k] instanceof Blob) && doc[k].bytes) doc[k] = memBlob(doc[k].bytes);
    return doc;
  };
  return {
    all: async () => (await run("readonly", (s) => s.getAll())).map(unpack),
    get: async (id) => unpack(await run("readonly", (s) => s.get(id))),
    put: async (doc) => { const d = await pack(doc); return run("readwrite", (s) => s.put(d)); },
    del: (id) => run("readwrite", (s) => s.delete(id)),
  };
})();

// A PDF held in memory, with its bytes remembered so saving never reads it again.
const blobBytes = new WeakMap();
function memBlob(bytes) {
  const b = new Blob([bytes], { type: "application/pdf" });
  blobBytes.set(b, bytes);
  return b;
}
async function bytesOf(blob) {
  let bytes = blobBytes.get(blob);
  if (!bytes) {
    try { bytes = await blob.arrayBuffer(); } catch { throw new Error("This PDF can't be read anymore. Open it again from your files"); }
    blobBytes.set(blob, bytes);
  }
  return bytes;
}
// a file just picked: copied into memory at once, while the browser can still read it
async function pickedPdf(file) {
  try { return memBlob(await file.arrayBuffer()); } catch { throw new Error("The browser couldn't read that file"); }
}

const newId = (prefix = "") => prefix + [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");

// ------------------------------------------------------------------ pdf.js

let pdfjsP = null;
function pdfjs() {
  if (!pdfjsP) {
    pdfjsP = import(`${VENDOR}/pdfjs/pdf.min.mjs`).then((m) => {
      m.GlobalWorkerOptions.workerSrc = `${VENDOR}/pdfjs/pdf.worker.min.mjs`;
      return m;
    });
  }
  return pdfjsP;
}

async function openPdf(blob) {
  const lib = await pdfjs();
  return lib.getDocument({
    data: new Uint8Array(await blob.arrayBuffer()),
    cMapUrl: `${VENDOR}/pdfjs/cmaps/`, cMapPacked: true,
    standardFontDataUrl: `${VENDOR}/pdfjs/standard_fonts/`,
    wasmUrl: `${VENDOR}/pdfjs/wasm/`, iccUrl: `${VENDOR}/pdfjs/iccs/`,
  }).promise;
}

// pdf.js 6 closes a document through the task that loaded it
function closePdf(pdf) {
  try { (pdf?.destroy ? pdf.destroy() : pdf?.loadingTask?.destroy())?.catch?.(() => {}); } catch {}
}

// Draw one page into canvas at `scale` (SCALE for card images). Returns its size at SCALE.
async function renderPage(pdf, index, canvas, scale = SCALE) {
  const page = await pdf.getPage(index + 1);
  const vp = page.getViewport({ scale });
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const base = page.getViewport({ scale: SCALE });
  page.cleanup();
  return [Math.ceil(base.width), Math.ceil(base.height)];
}

// ------------------------------------------------------------------ icons (the add-on's _ICONS)

const ICONS = {
  draw: '<rect x="4" y="6" width="16" height="12" rx="1.5"/>',
  select: '<path d="M6 4l11 7-5 1.2L9.5 18z"/>',
  text: '<path d="M6 6h12M12 6v13"/>',
  detect: '<path d="M4 9V5h4M16 5h4v4M20 15v4h-4M8 19H4v-4"/><path d="M8 12h8"/>',
  cloze: '<path d="M9 5c-2 0-3 1-3 3v2c0 1-1 2-2 2 1 0 2 1 2 2v2c0 2 1 3 3 3M15 5c2 0 3 1 3 3v2c0 1 1 2 2 2-1 0-2 1-2 2v2c0 2-1 3-3 3"/>',
  auto: '<rect x="3.5" y="5" width="7" height="4" rx="1"/><rect x="13.5" y="5" width="7" height="4" rx="1"/><rect x="3.5" y="11" width="7" height="4" rx="1"/><rect x="13.5" y="11" width="7" height="4" rx="1"/><path d="M5 18.5h14"/>',
  open: '<path d="M3.5 7a1.5 1.5 0 0 1 1.5-1.5h4.2l2 2.2H19a1.5 1.5 0 0 1 1.5 1.5V17a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 17z"/>',
  caret: '<path d="M8 10l4 4 4-4"/>',
  rail: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M9 5v14"/>',
  prev: '<path d="M14.5 6.5L9 12l5.5 5.5"/>',
  next: '<path d="M9.5 6.5L15 12l-5.5 5.5"/>',
  cards: '<rect x="7.5" y="4.5" width="12" height="9" rx="1.6"/><path d="M4.5 9v7.9c0 .9.7 1.6 1.6 1.6H15"/>',
};
const icon = (name) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

// _mode_icon: three labels on a slide. Hide all: every one covered, the
// tested one outlined in the accent. Hide one: only the tested one covered.
// Covered labels are the icon colour at alpha 170; disabled, the accent ring
// takes the icon colour too.
function modeIcon(mode) {
  const rows = [3.5, 9, 14.5].map((y, i) => {
    const tested = i === 1;
    if (mode === "ao" || tested) {
      return `<rect x="3" y="${y}" width="16" height="5" rx="1.5" ry="1.5" fill="currentColor" fill-opacity="0.6667"${tested ? ' class="w-tested" stroke-width="1.6"' : ""}/>`;
    }
    return `<path d="M4 ${y + 2.5}H16" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`;
  });
  return `<svg viewBox="0 0 22 22" aria-hidden="true">${rows.join("")}</svg>`;
}

// _rotate_cursor: a dark arc in a white halo with an arrow head, 26 px, hot spot in the middle
const ROTATE_CURSOR = (() => {
  const arc = "M18.36 17.5A7 7 0 1 0 10.04 19.34";
  const head = "M19.5 3L19.5 11L12.5 7Z";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26">`
    + `<path d="${arc}" fill="none" stroke="rgba(255,255,255,0.94)" stroke-width="5" stroke-linecap="round"/>`
    + `<path d="${head}" fill="rgba(255,255,255,0.94)" stroke="rgba(255,255,255,0.94)" stroke-width="3"/>`
    + `<path d="${arc}" fill="none" stroke="rgba(35,35,35,0.96)" stroke-width="2.2" stroke-linecap="round"/>`
    + `<path d="${head}" fill="rgba(35,35,35,0.96)" stroke="rgba(35,35,35,0.96)" stroke-width="1.32"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 13 13, crosshair`;
})();

// _dir_cursor: a resize cursor pointing along an outward direction in degrees
function dirCursor(deg) {
  const d = ((deg % 180) + 180) % 180;
  if (d < 22.5 || d >= 157.5) return "ew-resize";
  if (d < 67.5) return "nwse-resize";
  if (d < 112.5) return "ns-resize";
  return "nesw-resize";
}

const G_ICON = '<svg class="g-icon" viewBox="0 0 18 18" aria-hidden="true"><path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"/><path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z"/><path fill="#FBBC05" d="M3.97 10.72A5.4 5.4 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.05l3.01-2.33z"/><path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"/></svg>';

// ------------------------------------------------------------------ boxes (_Box)
//
// x/y/w/h are the unrotated rectangle in image px; `angle` turns it clockwise
// about its own centre. Boxes hold floats while they are being edited and
// are written out whole (toDict) the way the add-on's get_boxes() does.

function fromDict(d) {
  return {
    x: d.x, y: d.y, w: d.w, h: d.h, angle: Number(d.angle) || 0,
    group: d.group ?? null, group_uid: d.group_uid ?? null,
    shape: d.shape === "ellipse" ? "ellipse" : "rect",
    mode: d.mode === "ao" || d.mode === "oa" ? d.mode : null,
    note: d.note || "", label: d.label || "", id: d.id || uuid(),
  };
}

function toDict(b) {
  const n = norm(b);
  const d = { x: int(n.x), y: int(n.y), w: int(n.w), h: int(n.h), group: b.group ?? null, group_uid: b.group_uid ?? null,
    shape: b.shape === "ellipse" ? "ellipse" : "rect", mode: b.mode ?? null, note: b.note || "", id: b.id };
  // only rotated and labelled boxes carry those keys, as in the add-on
  if (b.angle) d.angle = Math.round(b.angle * 1000) / 1000;
  if (b.label) d.label = b.label;
  return d;
}

function norm(b) {
  let { x, y, w, h } = b;
  if (w < 0) { x += w; w = -w; }
  if (h < 0) { y += h; h = -h; }
  return { x, y, w, h };
}
const centre = (b) => { const n = norm(b); return [n.x + n.w / 2, n.y + n.h / 2]; };
function rotVec([x, y], deg) {
  if (!deg) return [x, y];
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return [x * c - y * s, x * s + y * c];
}
function toWorld(b, p) {
  if (!b.angle) return [p[0], p[1]];
  const c = centre(b), v = rotVec([p[0] - c[0], p[1] - c[1]], b.angle);
  return [c[0] + v[0], c[1] + v[1]];
}
function toLocal(b, p) {
  if (!b.angle) return [p[0], p[1]];
  const c = centre(b), v = rotVec([p[0] - c[0], p[1] - c[1]], -b.angle);
  return [c[0] + v[0], c[1] + v[1]];
}
function localCorner(b, name) {
  const n = norm(b);
  return { tl: [n.x, n.y], tr: [n.x + n.w, n.y], bl: [n.x, n.y + n.h], br: [n.x + n.w, n.y + n.h] }[name];
}
// QRect in screen px: [left, top, width, height]
function screenRect(b, z) {
  const n = norm(b);
  return [int(n.x * z), int(n.y * z), Math.max(1, int(n.w * z)), Math.max(1, int(n.h * z))];
}
function boundsScreen(b, z) {
  if (!b.angle) return screenRect(b, z);
  const pts = CORNERS.map((c) => toWorld(b, localCorner(b, c)));
  const xs = pts.map((p) => p[0] * z), ys = pts.map((p) => p[1] * z);
  return [int(Math.min(...xs)), int(Math.min(...ys)), Math.max(1, int(Math.max(...xs) - Math.min(...xs))), Math.max(1, int(Math.max(...ys) - Math.min(...ys)))];
}
function containsScreen(b, sx, sy, z) {
  const n = norm(b), p = toLocal(b, [sx / z, sy / z]);
  return n.x <= p[0] && p[0] <= n.x + n.w && n.y <= p[1] && p[1] <= n.y + n.h;
}
function cornerPoints(b, z) {
  const out = {};
  for (const name of CORNERS) {
    const w = toWorld(b, localCorner(b, name));
    out[name] = [pyRound(w[0] * z), pyRound(w[1] * z)];
  }
  return out;
}
// QRect.contains: the right and bottom edges are left + width - 1
const qContains = (r, x, y) => x >= r[0] && x <= r[0] + r[2] - 1 && y >= r[1] && y <= r[1] + r[3] - 1;
function edgeAtBox(b, sx, sy, z, outside = true) {
  const n = norm(b), p = toLocal(b, [sx / z, sy / z]);
  const g = (EDGE_GRAB * ed.slop) / z, out = outside ? g : 0;
  if (!(n.x - out <= p[0] && p[0] <= n.x + n.w + out && n.y - out <= p[1] && p[1] <= n.y + n.h + out)) return null;
  const [xe, xd] = Math.abs(p[0] - n.x) <= Math.abs(p[0] - (n.x + n.w)) ? ["l", Math.abs(p[0] - n.x)] : ["r", Math.abs(p[0] - (n.x + n.w))];
  const [ye, yd] = Math.abs(p[1] - n.y) <= Math.abs(p[1] - (n.y + n.h)) ? ["t", Math.abs(p[1] - n.y)] : ["b", Math.abs(p[1] - (n.y + n.h))];
  if (xd <= g && yd <= g) return null;     // corner territory
  if (xd <= g) return xe;
  if (yd <= g) return ye;
  return null;
}
function rotateCornerAt(b, sx, sy, z) {
  if (containsScreen(b, sx, sy, z) || edgeAtBox(b, sx, sy, z)) return null;
  let best = null, bestD = null;
  for (const [name, pt] of Object.entries(cornerPoints(b, z))) {
    const d = Math.hypot(sx - pt[0], sy - pt[1]);
    if (d <= ROT_RING * ed.slop && (bestD === null || d < bestD)) { best = name; bestD = d; }
  }
  return best;
}
function knobPoint(b, z) {
  const n = norm(b), w = toWorld(b, [n.x + n.w / 2, n.y - KNOB_STALK / z]);
  return [pyRound(w[0] * z), pyRound(w[1] * z)];
}
const knobAt = (b, sx, sy, z) => { const k = knobPoint(b, z); return Math.hypot(sx - k[0], sy - k[1]) <= (KNOB_R + 3) * ed.slop; };

// ------------------------------------------------------------------ text on the slide (annotations)
//
// layout_annotation, annotation_rect, annotation_font and draw_annotation:
// the same code draws the text on screen and onto the card's slide image,
// so text that fits while you type it fits on the card.

const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", "Segoe UI", system-ui, sans-serif';
const mctx = document.createElement("canvas").getContext("2d");
const fontOf = (px, bold) => `${bold ? "bold " : ""}${px}px ${FONT}`;
function fmetrics(px, bold) {
  mctx.font = fontOf(px, bold);
  const m = mctx.measureText("X");
  const asc = m.fontBoundingBoxAscent ?? px * 0.95, desc = m.fontBoundingBoxDescent ?? px * 0.24;
  return { asc, desc, ls: asc + desc };
}
const advance = (s, px, bold) => { mctx.font = fontOf(px, bold); return mctx.measureText(s).width; };

// Qt's TextWordWrap: break at spaces; a word wider than the line overflows it
function wrapText(text, width, px, bold) {
  const out = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const tok of para.split(/(\s+)/)) {
      if (!tok) continue;
      const next = line + tok;
      if (!line.trim() || advance(next.trimEnd(), px, bold) <= width) line = next;
      else { out.push(line.trimEnd()); line = /^\s+$/.test(tok) ? "" : tok; }
    }
    out.push(line.trimEnd());
  }
  return out;
}

const annotationPad = (a) => { const s = Number(a.size) || 0; return [s * 0.22, s * 0.1]; };
const textPx = (a, zoom = 1) => Math.max(1, pyRound(Number(a.size) * zoom));

function layoutAnnotation(a) {
  if (!a.size) return;
  const [px, py] = annotationPad(a);
  const fs = textPx(a), bold = !!a.bold, m = fmetrics(fs, bold);
  const text = a.text || "";
  const lines = text ? text.split("\n") : [""];
  let w, h;
  if (a.auto) {
    w = Math.max(...lines.map((ln) => advance(ln || "X", fs, bold))) + 2 * px + 2;
    h = m.ls * lines.length + 2 * py;
  } else {
    w = a.w;
    const n = wrapText(text || "X", Math.max(1, w - 2 * px), fs, bold).length;
    h = Math.max(n * m.ls, m.ls) + 2 * py;
  }
  a.w = Math.ceil(w);
  a.h = Math.ceil(h);
}

const annotationRect = (a, zoom = 1) => [int(a.x * zoom), int(a.y * zoom), Math.max(1, int(a.w * zoom)), Math.max(1, int(a.h * zoom))];

// The largest font that fits `text` inside `inner`, wrapped (text boxes made before sizes existed)
function annotationFont(text, inner) {
  let size = Math.max(6, int(inner[3] * 0.8));
  while (size > 6) {
    const lines = wrapText(text || "X", inner[2], size, false);
    const need = { w: Math.max(...lines.map((l) => advance(l, size, false))), h: lines.length * fmetrics(size, false).ls };
    if (need.h <= inner[3] && need.w <= inner[2]) break;
    size -= 1;
  }
  return Math.max(6, size);
}

export function drawAnnotation(ctx, a, r, zoom = 1) {
  const text = (a.text || "").trim();
  ctx.save();
  if (a.bg === undefined || a.bg) { ctx.fillStyle = "#ffffff"; ctx.fillRect(r[0], r[1], r[2], r[3]); }
  if (text && a.size) {
    const [px, py] = annotationPad(a);
    const inner = [r[0] + px * zoom, r[1] + py * zoom, r[2] - 2 * px * zoom, r[3] - 2 * py * zoom];
    const fs = textPx(a, zoom), bold = !!a.bold, m = fmetrics(fs, bold);
    const lines = a.auto ? text.split("\n") : wrapText(text, inner[2], fs, bold);
    ctx.beginPath(); ctx.rect(inner[0], inner[1], inner[2], inner[3]); ctx.clip();
    ctx.font = fontOf(fs, bold);
    ctx.fillStyle = a.color || ANNOT_COLORS[0];
    ctx.textBaseline = "alphabetic";
    lines.forEach((ln, i) => ctx.fillText(ln, inner[0], inner[1] + m.asc + i * m.ls));
  } else if (text) {
    const inner = [r[0] + 4, r[1] + 2, r[2] - 8, r[3] - 4];
    const fs = annotationFont(text, inner), m = fmetrics(fs, false);
    const lines = wrapText(text, inner[2], fs, false);
    const top = inner[1] + (inner[3] - lines.length * m.ls) / 2;
    ctx.beginPath(); ctx.rect(inner[0], inner[1], inner[2], inner[3]); ctx.clip();
    ctx.font = fontOf(fs, false);
    ctx.fillStyle = rgba(ANNOT_FG);
    lines.forEach((ln, i) => ctx.fillText(ln, inner[0], top + m.asc + i * m.ls));
  }
  ctx.restore();
}

// ------------------------------------------------------------------ state

const ed = {
  doc: null, pdf: null, page: 0, size: [0, 0], sizes: [],
  tool: "draw", armed: false,   // armed: the next drag is a region, for Detect or ("crop") a crop
  peek: false,
  sel: new Set(),
  undo: [], redo: [], nudging: false, preDrag: null,
  words: [], wordSel: [],        // the slide's text and what is selected of it, while the text card panel is open
  clip: [],                      // the clipboard survives slide changes
  nextGid: 0,                    // _next_gid
  annots: [], annotSel: null, editing: null, editOrig: null, preAnnots: null,
  zoom: 1, k: 0.5, ox: 0, oy: 0, fitted: true,   // view: k = CSS px per page px = zoom / SCALE
  slop: 1,                       // hit areas grow for a finger
  token: 0,
};
const readOnly = () => ed.doc?.sent?.status === "in_anki";
// cards Create would make: one per group or ungrouped box, one per c-number of each cloze note
const occlusionCount = (doc) => (doc ? cardCount(doc.boxes) : 0);
const totalCards = (doc) => (doc ? apkg.totalCards(doc.boxes, doc.clozeCards || {}) : 0);
const clozeCount = (doc) => totalCards(doc) - occlusionCount(doc);
const here = () => (ed.doc.boxes[String(ed.page)] ||= []);
const boxesHere = () => (ed.doc ? ed.doc.boxes[String(ed.page)] || [] : []);
const groupMembers = (b) => (b.group == null ? new Set([b]) : new Set(boxesHere().filter((x) => x.group === b.group)));
function expandToGroups(set) { const out = new Set(); for (const b of set) for (const m of groupMembers(b)) out.add(m); return out; }
const STATUS = { uploading: "Not Sent", waiting: "Waiting for Anki", in_anki: "In Anki" };
function statusOf(doc) {
  if (!doc?.sent) return "";
  if (doc.sent.status === "waiting" && doc.sent.dirty) return "Changes Not Sent";
  return STATUS[doc.sent.status] || "";
}

function toast(msg, ms = 4000) {
  const el = $("w-toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.add("hidden"), ms);
}

// ------------------------------------------------------------------ documents

async function addFile(file) {
  if (!file) return;
  if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) { toast("That isn't a PDF."); return; }
  toast("Opening…", 60000);
  try { file = Object.assign(await pickedPdf(file), { name: file.name }); } catch (e) { failed("make_read_pdf", e, "This PDF couldn't be opened"); return; }
  let pdf;
  try { pdf = await openPdf(file); } catch (e) { failed("make_open_pdf", e, "This PDF couldn't be opened"); return; }
  const doc = {
    id: newId("d"), name: file.name, title: file.name.replace(/\.pdf$/i, ""), deck: localStorage.getItem("po-make-deck") || "",
    pdf: file, notes: null, notesName: "", pageCount: pdf.numPages, boxes: {}, pageModes: {}, annotations: {}, clozeCards: {}, crops: {},
    createdAt: Date.now(), updatedAt: Date.now(), sent: null,
  };
  closePdf(pdf);
  try { await idb.put(doc); } catch (e) { failed("make_save_pdf", e, "This browser couldn't keep the PDF"); return; }
  $("w-toast").classList.add("hidden");
  openDoc(doc.id);
}

// Something went wrong: say what on screen, and count it on the stats page.
function failed(where, e, what) {
  const msg = String(e?.message || e?.name || e || "unknown error").slice(0, 160);
  toast(`${what}: ${msg}`, 9000);
  try { window.poTrack?.("error", { where, message: msg, browser: navigator.userAgent.slice(0, 160) }); } catch {}
}
window.addEventListener("unhandledrejection", (ev) => failed("make", ev.reason, "Something went wrong"));
window.addEventListener("error", (ev) => { if (ev.error) failed("make", ev.error, "Something went wrong"); });

// A deck sent from another device that is still waiting for Anki: bring it here.
async function openRemote(s) {
  toast("Opening…");
  try {
    const full = await api(`/v1/web/decks/${enc(s.id)}`, { user });
    const get = async (kind) => {
      const res = await fetch(`${API}/v1/web/decks/${enc(s.id)}/file/${kind}`, { headers: { authorization: `Bearer ${await user.getIdToken()}` } });
      if (!res.ok) throw new Error(`Download failed (${res.status})`);
      return new Blob([await res.blob()], { type: "application/pdf" });
    };
    const pdf = await get("slides");
    const notes = full.notes_name ? await get("notes") : null;
    const doc = {
      id: newId("d"), name: full.pdf_name, title: full.title, deck: full.deck, pdf, notes, notesName: full.notes_name || "",
      pageCount: full.page_count, boxes: full.boxes || {}, pageModes: full.page_modes || {},
      annotations: full.annotations || {}, clozeCards: full.cloze_cards || {}, crops: full.crops || {},
      createdAt: Date.now(), updatedAt: Date.now(), sent: { id: s.id, status: full.status, dirty: false },
    };
    await idb.put(doc);
    $("w-toast").classList.add("hidden");
    openDoc(doc.id);
  } catch (e) { toast(e.message); }
}

async function refreshServer() {
  if (!user) { serverDecks = []; return; }
  try { serverDecks = (await api("/v1/web/decks", { user })).decks; } catch { return; }
  for (const d of await idb.all()) {
    if (!d.sent) continue;
    const s = serverDecks.find((x) => x.id === d.sent.id);
    if (!s) { if (d.sent.status !== "uploading") { d.sent = null; await idb.put(d); } }
    else if (s.status !== d.sent.status && d.sent.status !== "in_anki") { d.sent.status = s.status; await idb.put(d); }
    if (ed.doc && ed.doc.id === d.id) ed.doc.sent = d.sent;
  }
  syncBar();
}

// The open deck is waiting for Anki: notice when Anki takes it, so Send
// Changes isn't offered for a deck that can no longer be changed here.
const IN_ANKI = "Already in Anki. Edit it in the add-on on your computer.";
let checkingSent = false;
async function checkSent() {
  const doc = ed.doc;
  if (checkingSent || !user || document.hidden || doc?.sent?.status !== "waiting") return;
  checkingSent = true;
  try {
    const { status } = await api(`/v1/web/decks/${enc(doc.sent.id)}`, { user });
    if (status !== "in_anki" || ed.doc !== doc || doc.sent?.status !== "waiting") return;
    if (doc.sent.dirty) toast(IN_ANKI);
    commitEdit();
    doc.sent.status = "in_anki";
    save(); syncBar(); draw();
    if (openPop?.id === "w-pop-create") showCreate();
  } catch { /* asked again in a moment */ } finally { checkingSent = false; }
}

async function openDoc(id) {
  const doc = await idb.get(id);
  if (!doc) return;
  if (ed.doc) { leavePage(); save(); }
  if (ed.pdf) { closePdf(ed.pdf); ed.pdf = null; }
  doc.pageModes ||= {};
  doc.annotations ||= {};
  doc.clozeCards ||= {};
  doc.crops ||= {};
  ed.doc = doc;
  ed.sel.clear(); ed.armed = false;
  try { ed.pdf = await openPdf(doc.pdf); } catch { toast("This PDF couldn't be opened."); ed.doc = null; return; }
  ed.sizes = [];
  ed.page = -1;
  const q = new URLSearchParams(location.search);
  if (q.get("doc") !== id) { q.set("doc", id); history.replaceState(null, "", `${location.pathname}?${q}`); }
  document.title = doc.title || doc.name;
  $("w-empty").classList.add("hidden");
  buildRail();
  toggleRail(railOn());
  await goTo(Math.min(doc.lastPage || 0, doc.pageCount - 1));
  applyDefaultZoom();
  if (user && doc.sent) refreshServer().then(() => { draw(); syncBar(); });
  // the column of cloze cards shows whenever a slide has some, as in the add-on
  if (Object.values(doc.clozeCards).some((l) => l?.length)) loadPanel("cloze").then((m) => m.attach?.(editor)).catch(() => {});
}

let saveTimer = 0;
// boxes_changed / annotations_changed: save, recount, repaint the thumbnail
function changed({ boxes = true } = {}) {
  if (!ed.doc) return;
  ed.doc.updatedAt = Date.now();
  if (boxes && ed.doc.sent?.status === "waiting") ed.doc.sent.dirty = true;
  clearTimeout(saveTimer);
  savePending = true;
  saveTimer = setTimeout(save, 400);
  syncBar();
  paintThumb(ed.page);
  panels.generate?.changed();
}
// what the add-on's session holds: boxes as get_boxes() writes them, slides with none left out
function serialDoc(doc) {
  const boxes = {};
  for (const [k, list] of Object.entries(doc.boxes || {})) if (list?.length) boxes[k] = list.map(toDict);
  const annotations = {};
  for (const [k, list] of Object.entries(doc.annotations || {})) if (list?.length) annotations[k] = list;
  return { ...doc, boxes, annotations };
}
function save() {
  clearTimeout(saveTimer);
  savePending = false;
  const doc = ed.doc;
  if (!doc) return Promise.resolve();
  return idb.put(serialDoc(doc)).then(() => tabs?.postMessage({ id: doc.id, tab: TAB })).catch(() => toast("Couldn't save in this browser."));
}

// The same PDF open in two tabs: when one saves, the other takes up what it
// saved (keeping its own slide and view), so neither overwrites the other.
const TAB = Math.random().toString(36).slice(2);
const tabs = typeof BroadcastChannel === "function" ? new BroadcastChannel("po-make") : null;
let savePending = false;
tabs?.addEventListener("message", ({ data }) => {
  if (data?.tab !== TAB && ed.doc && data.id === ed.doc.id) takeUpSaved(data.id, 0);
});
async function takeUpSaved(id, tries) {
  if (!ed.doc || ed.doc.id !== id) return;
  // mid-gesture, mid-typing or with a change of its own still to save: wait,
  // and if this tab saves first the other one takes up its change instead
  if (gesture || ed.editing || savePending) {
    if (tries < 20) setTimeout(() => takeUpSaved(id, tries + 1), 500);
    return;
  }
  const doc = await idb.get(id);
  if (!ed.doc || ed.doc.id !== id) return;
  if (!doc) { closeDoc(); return; }
  doc.pageModes ||= {};
  doc.annotations ||= {};
  doc.clozeCards ||= {};
  doc.crops ||= {};
  doc.lastPage = ed.doc.lastPage;
  ed.doc = doc;
  document.title = doc.title || doc.name;
  showPage();
  for (let i = 0; i < doc.pageCount; i++) paintThumb(i);
  for (const fn of slideHooks) fn();
  draw();
  syncBar();
}

// ------------------------------------------------------------------ undo (per slide, as the canvas keeps it)

const snapshot = () => JSON.stringify(boxesHere().map(toDict));
function pushUndo() {
  ed.undo.push(snapshot());
  if (ed.undo.length > MAX_HISTORY) ed.undo.shift();
  ed.redo = [];
  ed.nudging = false;
}
function restoreState(s) {
  const list = JSON.parse(s).map(fromDict);
  ed.doc.boxes[String(ed.page)] = list;
  ed.sel.clear();
  const gids = list.filter((b) => b.group != null).map((b) => b.group);
  if (gids.length) ed.nextGid = Math.max(Math.max(...gids) + 1, ed.nextGid);
  changed();
  draw();
}
function undo() { if (!ed.undo.length || readOnly()) return; ed.redo.push(snapshot()); restoreState(ed.undo.pop()); ed.nudging = false; }
function redo() { if (!ed.redo.length || readOnly()) return; ed.undo.push(snapshot()); restoreState(ed.redo.pop()); ed.nudging = false; }
// _commit_drag: the pre-drag snapshot goes on the stack only if the drag changed something
function commitDrag() {
  if (ed.preDrag !== null && ed.preDrag !== snapshot()) {
    ed.undo.push(ed.preDrag);
    if (ed.undo.length > MAX_HISTORY) ed.undo.shift();
    ed.redo = [];
    ed.nudging = false;
  }
  ed.preDrag = null;
}

// ------------------------------------------------------------------ pages and view

// _save_current_boxes: take what is being typed, then keep the slide's boxes as dicts
function leavePage() {
  if (!ed.doc || ed.page < 0) return;
  commitEdit();
  const key = String(ed.page);
  const list = ed.doc.boxes[key];
  if (list?.length) ed.doc.boxes[key] = list.map((b) => fromDict(toDict(b)));
  else delete ed.doc.boxes[key];
}

async function goTo(i) {
  if (!ed.doc) return;
  i = Math.max(0, Math.min(ed.doc.pageCount - 1, i));
  if (i !== ed.page) {
    leavePage();
    ed.page = i;
    showPage();
  }
  for (const fn of slideHooks) fn();
  ed.doc.lastPage = i;
  const token = ++ed.token;
  const page = await ed.pdf.getPage(i + 1);
  const vp = page.getViewport({ scale: SCALE });
  if (token !== ed.token) return;
  ed.size = [Math.ceil(vp.width), Math.ceil(vp.height)];
  const c = $("w-canvas");
  c._page = -1;
  c.getContext("2d").clearRect(0, 0, c.width, c.height);
  $("w-page").classList.remove("hidden");
  if (ed.fitted) fitView(); else place();
  railSelect();
  syncBar();
  save();
}

// set_image + set_annotations: a fresh canvas for this slide
function showPage() {
  const list = (ed.doc.boxes[String(ed.page)] || []).map(fromDict);
  if (list.length) ed.doc.boxes[String(ed.page)] = list;
  ed.sel = new Set();
  ed.undo = []; ed.redo = []; ed.nudging = false; ed.preDrag = null;
  ed.armed = false;
  ed.annotSel = null; ed.editing = null;
  ed.words = []; ed.wordSel = [];
  panels.cloze?.wordsSelected();
  loadWords();
  const gids = list.filter((b) => b.group != null).map((b) => b.group);
  if (gids.length) ed.nextGid = Math.max(...gids) + 1;
  ed.annots = (ed.doc.annotations[String(ed.page)] || []).map((a) => ({ ...a, id: a.id || uuid() }));
  gesture = null;
}

function stageRect() { return $("w-stage").getBoundingClientRect(); }
const widgetSize = () => [int(ed.size[0] * ed.k), int(ed.size[1] * ed.k)];
const fitBottom = () => (narrow() ? 108 : FIT_MARGIN);   // a phone keeps two rows of controls under the slide

function applyDefaultZoom() {
  const z = CFG.default_zoom;
  if (z === "fit" || !Number.isFinite(Number(z))) fitView(); else setZoom(Number(z));
}

// _zoom_fit: the whole slide in view, with the margin round it
function fitView() {
  if (!ed.doc || !ed.size[0]) return;
  const st = stageRect();
  if (st.width < 2 * FIT_MARGIN + 10 || st.height < FIT_MARGIN + fitBottom() + 10) return;   // not laid out yet
  const nw = ed.size[0] / SCALE, nh = ed.size[1] / SCALE;
  setZoomValue(Math.min((st.width - 2 * FIT_MARGIN) / nw, (st.height - FIT_MARGIN - fitBottom()) / nh));
  ed.fitted = true;
  place();
}

function setZoomValue(z) {
  ed.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
  ed.k = ed.zoom / SCALE;
}
// _set_zoom: the scroll position stays where it was, as in a QScrollArea
function setZoom(z) {
  ed.fitted = false;
  setZoomValue(z);
  place();
}

// The slide sits in the middle of the stage along an axis where it fits,
// and scrolls with no margin where it doesn't (the add-on's scroll area).
function clampView() {
  const st = stageRect(), [w, h] = widgetSize();
  if (w <= st.width) ed.ox = int((st.width - w) / 2);
  else ed.ox = Math.min(0, Math.max(st.width - w, ed.ox));
  const room = st.height - (narrow() ? fitBottom() - FIT_MARGIN : 0);
  if (h <= room) ed.oy = int((room - h) / 2);
  else ed.oy = Math.min(0, Math.max(room - h, ed.oy));
}

function place() {
  if (!ed.doc || !ed.size[0]) return;
  clampView();
  const el = $("w-page"), [w, h] = widgetSize();
  el.style.width = `${w}px`;
  el.style.height = `${h}px`;
  el.style.transform = `translate(${ed.ox}px, ${ed.oy}px)`;
  // the percent the add-on shows: screen px per PDF point, int()
  $("w-zoom").textContent = `${int(ed.zoom * 100 + 1e-9)}%`;
  sharpen();
  draw();
  panels.cloze?.wordsSelected();         // its buttons keep beside the selection
}

// The slide is drawn at the size it is shown (times the screen's density), a
// moment after zooming stops, so text stays sharp at any zoom.
let sharpTimer = 0;
function sharpen() {
  clearTimeout(sharpTimer);
  sharpTimer = setTimeout(async () => {
    if (!ed.doc) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const points = (ed.size[0] / SCALE) * (ed.size[1] / SCALE);
    const scale = Math.max(0.5, Math.min(ed.k * dpr * SCALE, Math.sqrt(16e6 / points)));
    const c = $("w-canvas");
    if (c._page === ed.page && c._doc === ed.doc.id && Math.abs((c._scale || 0) - scale) / scale < 0.15) return;
    const off = document.createElement("canvas");
    const token = ed.token, page = ed.page;
    try { await renderPage(ed.pdf, page, off, scale); } catch { return; }
    if (token !== ed.token || page !== ed.page) return;
    c.width = off.width; c.height = off.height;
    c.getContext("2d").drawImage(off, 0, 0);
    off.width = off.height = 0;
    c._page = page; c._doc = ed.doc.id; c._scale = scale;
  }, ed.fitted ? 0 : 160);
}

// client px -> the canvas widget's own px (Qt's event.pos())
function spos(cx, cy) {
  const st = stageRect();
  return [Math.floor(cx - st.left - ed.ox), Math.floor(cy - st.top - ed.oy)];
}
const onPage = ([x, y]) => { const [w, h] = widgetSize(); return x >= 0 && y >= 0 && x < w && y < h; };

// _on_zoom_gesture: zoom, keeping the slide point under (cx, cy) where it is
function zoomAt(z, cx, cy) {
  const st = stageRect();
  if (cx === undefined) { cx = st.left + st.width / 2; cy = st.top + st.height / 2; }
  const px = (cx - st.left - ed.ox) / ed.k, py = (cy - st.top - ed.oy) / ed.k;
  const old = ed.zoom;
  setZoomValue(z);
  if (Math.abs(ed.zoom - old) < 1e-4) return;
  ed.fitted = false;
  ed.ox = cx - st.left - px * ed.k;
  ed.oy = cy - st.top - py * ed.k;
  place();
}
function zoomIn() { const bigger = ZOOM_STEPS.filter((s) => s > ed.zoom + 0.01); if (bigger.length) setZoom(bigger[0]); }
function zoomOut() { const smaller = ZOOM_STEPS.filter((s) => s < ed.zoom - 0.01); if (smaller.length) setZoom(smaller[smaller.length - 1]); }

// ------------------------------------------------------------------ painting (OcclusionCanvas.paintEvent)

function fillAlpha() { return ed.peek ? Math.min(PEEK_ALPHA, CFG.editing_mask_opacity) : CFG.editing_mask_opacity; }
function maskColors() {
  const [r, g, b] = CFG.mask_color, a = fillAlpha();
  return {
    fill: rgba([r, g, b], a),
    border: rgba([int(r * 0.6), int(g * 0.6), int(b * 0.6)], 225),
    sel: rgba([int(r * 0.85), int(g * 0.85), int(b * 0.85)], a),
  };
}
function groupColor(gid, selected, alpha) {
  const [r, g, b] = GROUP_PALETTE[gid % GROUP_PALETTE.length];
  if (selected) return rgba([Math.min(r + 40, 255), Math.min(g + 40, 255), Math.min(b + 40, 255)], Math.min(alpha + 30, 255));
  return rgba([r, g, b], alpha);
}
function boxColors(b, sel) {
  if (b.group != null) return { fill: groupColor(b.group, sel, fillAlpha()), border: sel ? rgba(SEL_BORDER) : groupColor(b.group, false, 230) };
  const m = maskColors();
  return { fill: sel ? m.sel : m.fill, border: sel ? rgba(SEL_BORDER) : m.border };
}
// QRect corners: right() and bottom() are one px in from left + width
const qCorners = (r) => [[r[0], r[1]], [r[0] + r[2] - 1, r[1]], [r[0], r[1] + r[3] - 1], [r[0] + r[2] - 1, r[1] + r[3] - 1]];
const dash = (w) => `${4 * w} ${2 * w}`;     // Qt's DashLine

function svgAdd(parent, tag, attrs, text) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [a, v] of Object.entries(attrs)) if (v !== null && v !== undefined) e.setAttribute(a, v);
  if (text !== undefined) e.textContent = text;
  parent.append(e);
  return e;
}
function paintShape(parent, shape, r, fill, border, bw) {
  if (shape === "ellipse") svgAdd(parent, "ellipse", { cx: r[0] + r[2] / 2, cy: r[1] + r[3] / 2, rx: r[2] / 2, ry: r[3] / 2, fill, stroke: border, "stroke-width": bw });
  else svgAdd(parent, "rect", { x: r[0], y: r[1], width: r[2], height: r[3], fill, stroke: border, "stroke-width": bw });
}

function draw() {
  if (!ed.doc || !ed.size[0]) return;
  const z = ed.k, svg = $("w-svg"), [W, H] = widgetSize();
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.textContent = "";
  paintAnnots();
  const g = gesture;

  // the Text tool outlines what it can edit; in Select a grabbed one is outlined
  for (const a of ed.annots) {
    const r = annotationRect(a, z);
    if (ed.tool === "text") {
      const sel = a.id === ed.annotSel;
      svgAdd(svg, "rect", { x: r[0], y: r[1], width: r[2], height: r[3], fill: "none", stroke: rgba(ANNOT_HINT), "stroke-width": sel ? 2 : 1, "stroke-dasharray": sel ? null : dash(1) });
      if (sel) for (const [px, py] of qCorners(r)) svgAdd(svg, "rect", { x: px - HANDLE, y: py - HANDLE, width: 2 * HANDLE, height: 2 * HANDLE, fill: "#fff", stroke: rgba(ANNOT_HINT), "stroke-width": 1 });
    } else if (g?.kind === "annotPress" && g.a === a) {
      svgAdd(svg, "rect", { x: r[0], y: r[1], width: r[2], height: r[3], fill: "none", stroke: rgba(ANNOT_HINT), "stroke-width": 2 });
    }
  }

  const imgH = ed.size[1];
  const ro = readOnly();
  for (const b of boxesHere()) {
    const sel = ed.sel.has(b);
    const r = screenRect(b, z);
    let parent = svg;
    if (b.angle) {
      const [cx, cy] = centre(b);
      parent = svgAdd(svg, "g", { transform: `rotate(${b.angle} ${cx * z} ${cy * z})` });
    }
    const { fill, border } = boxColors(b, sel);
    paintShape(parent, b.shape, r, fill, border, sel ? 2.5 : 1.5);
    const n = norm(b);
    if (b.label && labelFits(n.w, n.h, imgH)) {
      svgAdd(parent, "text", { x: r[0] + r[2] / 2, y: r[1] + r[3] / 2, "text-anchor": "middle", "dominant-baseline": "central", fill: "#fff", "font-weight": "bold", "font-size": Math.max(6, int(labelFontSize(imgH) * z)), "font-family": FONT }, b.label);
    }
    // mode-override chip, bottom left, only when the box differs from the slide
    if (b.mode && r[3] >= 16 && r[2] >= 26 && MODE_LABELS[b.mode]) {
      const chip = [r[0] + 2, r[1] + r[3] - 1 - 13, 20, 11];
      svgAdd(parent, "rect", { x: chip[0], y: chip[1], width: chip[2], height: chip[3], fill: rgba(BADGE_BG) });
      svgAdd(parent, "text", { x: chip[0] + chip[2] / 2, y: chip[1] + chip[3] / 2, "text-anchor": "middle", "dominant-baseline": "central", fill: rgba(BADGE_FG), "font-weight": "bold", "font-size": 8, "font-family": FONT }, MODE_LABELS[b.mode]);
    }
    // note dot, top right
    if (b.note) {
      const d = 7, x = r[0] + r[2] - 1 - d - 2, y = r[1] + 2;
      svgAdd(parent, "ellipse", { cx: x + d / 2, cy: y + d / 2, rx: d / 2, ry: d / 2, fill: rgba([255, 255, 255, 235]), stroke: rgba([60, 60, 60, 220]), "stroke-width": 1 });
    }
    if (sel && !ro) {
      const hfill = rgba(SEL_BORDER, 255);
      for (const [hx, hy] of qCorners(r)) svgAdd(parent, "rect", { x: hx - HANDLE, y: hy - HANDLE, width: 2 * HANDLE, height: 2 * HANDLE, fill: hfill, stroke: rgba(HANDLE_OUTLINE), "stroke-width": 1 });
      if (ed.tool === "select") {
        const tx = int((r[0] + r[0] + r[2] - 1) / 2), ty = r[1];
        svgAdd(parent, "line", { x1: tx, y1: ty, x2: tx, y2: ty - KNOB_STALK, stroke: hfill, "stroke-width": 1.5 });
        svgAdd(parent, "circle", { cx: tx, cy: ty - KNOB_STALK, r: KNOB_R, fill: hfill, stroke: rgba(HANDLE_OUTLINE), "stroke-width": 1.5 });
      }
    }
  }

  const band = bandRect();
  if (g?.kind === "draw" && band) {
    const m = maskColors();
    paintShape(svg, "rect", band, m.fill, m.border, 1.5);
  }
  if (g?.kind === "texting" && band) {
    svgAdd(svg, "rect", { x: band[0], y: band[1], width: band[2], height: band[3], fill: "#fff", stroke: rgba(ANNOT_HINT), "stroke-width": 1, "stroke-dasharray": dash(1) });
  }
  for (const [x0, y0, x1, y1] of T.highlight(ed.words, ed.wordSel)) {
    svgAdd(svg, "rect", { x: x0 * z, y: y0 * z, width: (x1 - x0) * z, height: (y1 - y0) * z, fill: rgba(WORD_SEL), stroke: rgba(WORD_LINE), "stroke-width": 1 });
  }
  // what each crop's cards will show, outlined as it was dragged
  for (const c of cropsHere()) {
    svgAdd(svg, "rect", { x: c.x * z, y: c.y * z, width: c.w * z, height: c.h * z, fill: "none", stroke: rgba(SCAN_BORDER), "stroke-width": 2, "stroke-dasharray": dash(2) });
  }
  // the region being dragged out for Detect or a crop: everything outside it dimmed
  if (g?.kind === "scan" && band) {
    const [bx, by, bw, bh] = band;
    for (const [x, y, w, h] of [[0, 0, W, by], [0, by + bh, W, H - by - bh], [0, by, bx, bh], [bx + bw, by, W - bx - bw, bh]]) {
      if (w > 0 && h > 0) svgAdd(svg, "rect", { x, y, width: w, height: h, fill: rgba(SCAN_SHADE) });
    }
    svgAdd(svg, "rect", { x: bx, y: by, width: bw, height: bh, fill: "none", stroke: rgba(SCAN_BORDER), "stroke-width": 2, "stroke-dasharray": dash(2) });
  }
  if (g?.kind === "band" && band) {
    svgAdd(svg, "rect", { x: band[0], y: band[1], width: band[2], height: band[3], fill: rgba(BAND_FILL), stroke: rgba(BAND_BORDER), "stroke-width": 1, "stroke-dasharray": dash(1) });
  }
  syncTextbar();
}

// text on the slide, under the boxes, drawn by drawAnnotation
function paintAnnots() {
  const c = $("w-annot"), [W, H] = widgetSize();
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const cw = Math.max(1, Math.round(W * dpr)), ch = Math.max(1, Math.round(H * dpr));
  if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
  const ctx = c.getContext("2d");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  if (!ed.annots.length) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const editing = ed.editing?.kind === "annot" ? ed.editing.id : null;
  for (const a of ed.annots) if (a.id !== editing) drawAnnotation(ctx, a, annotationRect(a, ed.k), ed.k);
}

// ------------------------------------------------------------------ hit testing

function handleAt(sp) {
  const s = HANDLE * ed.slop;
  for (const b of [...boxesHere()].reverse()) {
    if (!ed.sel.has(b)) continue;
    for (const [name, p] of Object.entries(cornerPoints(b, ed.k))) {
      if (qContains([p[0] - s, p[1] - s, 2 * s, 2 * s], sp[0], sp[1])) return [b, name];
    }
  }
  return [null, null];
}
function edgeAt(sp) {
  const outside = ed.tool === "select";
  for (const b of [...boxesHere()].reverse()) {
    if (!ed.sel.has(b)) continue;
    const e = edgeAtBox(b, sp[0], sp[1], ed.k, outside);
    if (e) return [b, e];
  }
  return [null, null];
}
function rotateAt(sp) {
  if (ed.tool !== "select") return [null, null];
  const list = [...boxesHere()].reverse();
  for (const b of list) if (ed.sel.has(b) && knobAt(b, sp[0], sp[1], ed.k)) return [b, "knob"];
  for (const b of list) {
    if (!ed.sel.has(b)) continue;
    const c = rotateCornerAt(b, sp[0], sp[1], ed.k);
    if (c) return [b, c];
  }
  return [null, null];
}
const boxAt = (sp) => [...boxesHere()].reverse().find((b) => containsScreen(b, sp[0], sp[1], ed.k)) || null;
const annotAt = (sp) => [...ed.annots].reverse().find((a) => qContains(annotationRect(a, ed.k), sp[0], sp[1])) || null;
const annotById = (id) => ed.annots.find((a) => a.id === id) || null;
function annotHandleAt(sp) {
  const a = ed.annotSel ? annotById(ed.annotSel) : null;
  if (!a) return [null, null];
  const r = annotationRect(a, ed.k), s = HANDLE * ed.slop;
  const names = ["tl", "tr", "bl", "br"];
  const pts = qCorners(r);
  for (let i = 0; i < 4; i++) if (qContains([pts[i][0] - s, pts[i][1] - s, 2 * s, 2 * s], sp[0], sp[1])) return [a, names[i]];
  return [null, null];
}

function bandRect() {
  const g = gesture;
  if (!g?.start || !g.cur) return null;
  return screenRect({ x: g.start[0], y: g.start[1], w: g.cur[0] - g.start[0], h: g.cur[1] - g.start[1] }, ed.k);
}
const intersects = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
function applyBandSelection(g) {
  const band = bandRect();
  if (!band) return;
  const hits = boxesHere().filter((b) => intersects(band, boundsScreen(b, ed.k)));
  ed.sel = new Set([...g.base, ...hits]);
}

// the resting cursor for the current mode (_update_cursor)
function restingCursor() {
  if (!ed.doc || readOnly()) return "default";
  return ed.armed || ed.tool === "draw" || ed.tool === "text" ? "crosshair" : "default";
}
function setCursor(c) { $("w-stage").style.cursor = c; }

// mouseMoveEvent with no button down: the cursor is the only hint for edge resize and rotation
function hover(sp) {
  if (!ed.doc || readOnly() || !onPage(sp)) { setCursor(ed.doc && onPage(sp) ? restingCursor() : "default"); return; }
  if (ed.tool === "text") {
    const [a, corner] = annotHandleAt(sp);
    if (a) setCursor(dirCursor(HANDLE_DIR[corner]));
    else if (annotAt(sp)) setCursor("move");
    else setCursor(restingCursor());
    return;
  }
  if (ed.armed) { setCursor(restingCursor()); return; }
  if (ed.tool === "words") {
    const x = sp[0] / ed.k, y = sp[1] / ed.k;
    setCursor(onWords(x, y) ? "grab" : T.wordAt(ed.words, x, y, 6) ? "text" : "default");
    return;
  }
  if (ed.tool === "select" && annotAt(sp) && !handleAt(sp)[0] && !edgeAt(sp)[0] && !rotateAt(sp)[0]) { setCursor("move"); return; }
  let [b, c] = handleAt(sp);
  if (b) { setCursor(dirCursor(HANDLE_DIR[c] + b.angle)); return; }
  [b, c] = edgeAt(sp);
  if (b) { setCursor(dirCursor(HANDLE_DIR[c] + b.angle)); return; }
  [b] = rotateAt(sp);
  if (b) { setCursor(ROTATE_CURSOR); return; }
  if (boxAt(sp)) { setCursor("move"); return; }
  setCursor(restingCursor());
}

// ------------------------------------------------------------------ the slide rail (_SlideRail)

let railObs = null;
const thumbs = new Map();    // page -> {el, inner, canvas, svg, drawn}
const RAIL_W = 150, RAIL_PAD = 8, RAIL_INSET = 4, RAIL_GAP = 3;
const THUMB_W = RAIL_W - 2 * (RAIL_PAD + RAIL_INSET);

function buildRail() {
  const rail = $("w-rail");
  rail.textContent = "";
  thumbs.clear();
  railObs?.disconnect();
  railObs = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) drawThumb(Number(e.target.dataset.page));
  }, { root: rail, rootMargin: "300px 0px" });
  for (let i = 0; i < ed.doc.pageCount; i++) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "w-thumb";
    b.dataset.page = i;
    b.tabIndex = -1;
    b.setAttribute("aria-label", `Slide ${i + 1}`);
    b.innerHTML = `<div class="w-thumb-in"><canvas></canvas><svg xmlns="${SVGNS}"></svg><span class="w-pill">${i + 1}</span><span class="w-dot hidden"></span></div>`;
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", () => { goTo(i); if (narrow()) toggleRail(false); });
    rail.append(b);
    thumbs.set(i, { el: b, inner: b.firstChild, canvas: b.querySelector("canvas"), svg: b.querySelector("svg"), drawn: false });
    sizeThumb(i, 9 / 16);
    railObs.observe(b);
    paintThumb(i);
  }
}

// row height = thumb width x aspect (capped at 1.6), a tall page sits in the middle
function sizeThumb(i, aspect) {
  const t = thumbs.get(i);
  const rowH = pyRound(THUMB_W * Math.min(1.6, aspect));
  let tw = THUMB_W, th = THUMB_W * aspect;
  if (th > rowH) { th = rowH; tw = rowH / aspect; }
  t.el.style.height = `${rowH + 2 * RAIL_INSET}px`;
  t.inner.style.width = `${tw}px`;
  t.inner.style.height = `${th}px`;
}

async function drawThumb(i) {
  const t = thumbs.get(i);
  if (!t || t.drawn || !ed.pdf) return;
  t.drawn = true;
  const pdf = ed.pdf;
  try {
    const page = await pdf.getPage(i + 1);
    const vp1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: (THUMB_W * Math.min(window.devicePixelRatio || 1, 2)) / vp1.width });
    t.canvas.width = Math.ceil(vp.width); t.canvas.height = Math.ceil(vp.height);
    sizeThumb(i, vp1.height / vp1.width);
    ed.sizes[i] = [Math.ceil(vp1.width * SCALE), Math.ceil(vp1.height * SCALE)];
    await page.render({ canvasContext: t.canvas.getContext("2d"), viewport: vp }).promise;
    page.cleanup();
    paintThumb(i);
  } catch { if (pdf === ed.pdf) t.drawn = false; }
}

// the slide's boxes in the mask colour, and the dot for a slide that has cards
function paintThumb(i) {
  const t = thumbs.get(i);
  if (!t || !ed.doc) return;
  const list = ed.doc.boxes[String(i)] || [];
  const size = ed.sizes[i] || (i === ed.page ? ed.size : null);
  const marked = list.length > 0 || !!ed.doc.clozeCards?.[String(i)]?.length;
  t.el.querySelector(".w-dot").classList.toggle("hidden", !marked);
  t.svg.textContent = "";
  if (!size) return;
  t.svg.setAttribute("viewBox", `0 0 ${size[0]} ${size[1]}`);
  t.svg.setAttribute("preserveAspectRatio", "none");
  const fill = rgba(CFG.mask_color, 255);
  for (const b of list) {
    const n = norm(b);
    const attrs = b.angle ? { transform: `rotate(${b.angle} ${n.x + n.w / 2} ${n.y + n.h / 2})`, fill } : { fill };
    if (b.shape === "ellipse") svgAdd(t.svg, "ellipse", { cx: n.x + n.w / 2, cy: n.y + n.h / 2, rx: Math.max(1, n.w) / 2, ry: Math.max(1, n.h) / 2, ...attrs });
    else svgAdd(t.svg, "rect", { x: n.x, y: n.y, width: Math.max(1, n.w), height: Math.max(1, n.h), ...attrs });
  }
}

function railSelect() {
  for (const [i, t] of thumbs) t.el.classList.toggle("on", i === ed.page);
  const t = thumbs.get(ed.page);
  if (t && !$("w-rail").classList.contains("hidden")) t.el.scrollIntoView({ block: "nearest" });
}

const narrow = () => window.matchMedia("(max-width: 760px)").matches;
// the rail is shown or not as last chosen (the add-on's show_slides); on a
// phone it starts hidden and lies over the slide when opened
function railOn() {
  if (narrow()) return false;
  return localStorage.getItem("po-make-rail") !== "0";
}
function toggleRail(on) {
  if (on === undefined) on = $("w-rail").classList.contains("hidden");
  $("w-rail").classList.toggle("hidden", !on || !ed.doc);
  $("w-rail-btn").classList.toggle("on", !!on && !!ed.doc);
  if (!narrow() && ed.doc) localStorage.setItem("po-make-rail", on ? "1" : "0");
  if (ed.doc && ed.size[0]) { if (ed.fitted) fitView(); else place(); railSelect(); }
}

// ------------------------------------------------------------------ pointer input (mousePress/Move/Release)

const pointers = new Map();
let gesture = null, pinch = null, pressTimer = 0, lastTap = { t: 0, x: 0, y: 0 }, lastClick = { t: 0, x: 0, y: 0 };
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

function onDown(e) {
  if (e.target.closest(".w-float, .cz-words, .w-empty, .w-textbar, .w-editor")) return;
  closePops();
  if (!ed.doc) return;
  // the slide never takes focus away from an editor or the note box being opened
  e.preventDefault();
  const fe = document.activeElement;
  if (fe && fe !== document.body && fe.id !== "w-editor") fe.blur();
  if (e.button === 1) return;
  if (narrow() && !$("w-rail").classList.contains("hidden")) { toggleRail(false); return; }
  const sp = spos(e.clientX, e.clientY);
  // right click (and Ctrl click on a Mac): the context menu, on the slide only
  if (e.button === 2 || (e.button === 0 && e.ctrlKey && isMac && e.pointerType === "mouse")) {
    e.preventDefault();
    if (onPage(sp) && !pointers.size) { commitEdit(); contextMenu(sp, e.clientX, e.clientY); }
    return;
  }
  $("w-stage").setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  clearTimeout(pressTimer);
  if (pointers.size === 2) {
    cancelGesture();
    const [a, b] = [...pointers.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, zoom: ed.zoom, k: ed.k, ox: ed.ox, oy: ed.oy };
    draw();
    return;
  }
  if (pointers.size > 2) return;
  ed.slop = e.pointerType === "mouse" ? 1 : 2.4;
  // a second press soon after the first, in the same spot, is Qt's double click
  // (the browser's dblclick can't be used: the boxes are redrawn under the pointer)
  if (e.pointerType === "mouse" && e.button === 0) {
    const now = Date.now(), dbl = now - lastClick.t < 500 && Math.abs(e.clientX - lastClick.x) <= 4 && Math.abs(e.clientY - lastClick.y) <= 4;
    lastClick = dbl ? { t: 0, x: 0, y: 0 } : { t: now, x: e.clientX, y: e.clientY };
    if (dbl && onPage(sp) && !readOnly() && ed.tool !== "text" && ed.tool !== "words" && !ed.armed && boxAt(sp)) {
      pointers.delete(e.pointerId);
      commitEdit();
      doubleClick(sp);
      return;
    }
  }
  const base = { sx: e.clientX, sy: e.clientY, ox: ed.ox, oy: ed.oy, type: e.pointerType };
  // the grey round the slide is the scroll area's: a finger pans it, a mouse does nothing
  if (!onPage(sp) || readOnly()) {
    commitEdit();
    gesture = e.pointerType === "mouse" && !readOnly() ? null : { ...base, kind: "pan" };
    return;
  }
  press(sp, e.shiftKey, base);
  // touch and hold: the context menu (the add-on's right click)
  if (e.pointerType !== "mouse") {
    pressTimer = setTimeout(() => {
      if (!gesture || gesture.moved) return;
      cancelGesture();
      pointers.clear();
      contextMenu(sp, e.clientX, e.clientY);
    }, LONG_PRESS);
  }
}

function press(sp, shift, base) {
  commitEdit();                           // the canvas takes focus: the editor commits
  const ip = [sp[0] / ed.k, sp[1] / ed.k];
  if (ed.armed) { gesture = { ...base, kind: "scan", start: ip, cur: ip }; draw(); return; }

  if (ed.tool === "words") {
    if (onWords(...ip, base.type === "mouse" ? 0 : 10 / ed.k)) { gesture = { ...base, kind: "wordSlide" }; return; }
    clearWords();
    gesture = { ...base, kind: "words", from: T.nearest(ed.words, ...ip) };
    return;
  }

  if (ed.tool === "text") {
    let [a, corner] = annotHandleAt(sp);
    if (a) { gesture = { ...base, kind: "annotResize", a, corner }; ed.preAnnots = ed.annots.map((x) => ({ ...x })); return; }
    const hit = annotAt(sp);
    if (hit) {
      ed.annotSel = hit.id;
      gesture = { ...base, kind: "annotPress", a: hit, ip, moved: false };
      ed.preAnnots = ed.annots.map((x) => ({ ...x }));
      draw();
      return;
    }
    const box = boxAt(sp);
    if (box) {
      const n = norm(box);
      if (labelFits(n.w, n.h, ed.size[1])) { ed.annotSel = null; beginEdit("label", box.id); }
      else toast("Box too small for a label", 2500);
      draw();
      return;
    }
    ed.annotSel = null;
    gesture = { ...base, kind: "texting", start: ip, cur: ip };
    draw();
    return;
  }

  const g = { ...base, spos: sp, started: false, shiftBox: null };
  let [box, corner] = handleAt(sp);
  if (box) { beginResize(g, box, corner); draw(); return; }
  [box, corner] = edgeAt(sp);
  if (box) { beginResize(g, box, corner); draw(); return; }
  [box, corner] = rotateAt(sp);
  if (box) { beginRotate(g, box, ip); draw(); return; }
  if (ed.tool === "select" && !shift) {
    const hit = annotAt(sp);
    if (hit) {
      ed.sel = new Set();
      gesture = { ...base, kind: "annotPress", a: hit, ip, moved: false };
      ed.preAnnots = ed.annots.map((x) => ({ ...x }));
      draw();
      return;
    }
  }
  box = boxAt(sp);
  if (box) {
    // a Shift click toggles the box in the selection; a Shift drag moves its whole group
    if (shift) g.shiftBox = box;
    else if (!ed.sel.has(box)) ed.sel = new Set([box]);
    ed.preDrag = snapshot();
    const n = norm(box);
    gesture = { ...g, kind: "move", box, off: [ip[0] - n.x, ip[1] - n.y] };
    draw();
    return;
  }
  if (ed.tool === "select") {
    gesture = { ...g, kind: "band", base: shift ? new Set(ed.sel) : new Set(), start: ip, cur: ip };
    if (!shift) ed.sel = new Set();
  } else {
    if (!shift) ed.sel = new Set();
    gesture = { ...g, kind: "draw", shift, start: ip, cur: ip };
  }
  draw();
}

// _begin_resize: the opposite corner stays put and the drag is measured in the box's own frame
function beginResize(g, box, handle) {
  const [anchorName, free] = RESIZE_HANDLES[handle];
  const n = norm(box);
  const sx = anchorName === "tl" || anchorName === "bl" ? 1 : -1;
  const sy = anchorName === "tl" || anchorName === "tr" ? 1 : -1;
  ed.preDrag = snapshot();
  gesture = { ...g, kind: "resize", box, free, angle: box.angle, anchor: toWorld(box, localCorner(box, anchorName)), fixed: [sx * n.w, sy * n.h] };
}

// _begin_rotate: a multi-selection turns together about its centre
function beginRotate(g, box, ip) {
  const targets = ed.sel.has(box) && ed.sel.size > 1 ? [...ed.sel] : [box];
  const xs = [], ys = [];
  for (const b of targets) {
    Object.assign(b, norm(b));
    for (const name of CORNERS) { const w = toWorld(b, localCorner(b, name)); xs.push(w[0]); ys.push(w[1]); }
  }
  const pivot = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  ed.preDrag = snapshot();
  gesture = { ...g, kind: "rotate", pivot, start: (Math.atan2(ip[1] - pivot[1], ip[0] - pivot[0]) * 180) / Math.PI, targets: targets.map((b) => [b, centre(b), b.angle]) };
}
function applyRotate(g, ip, shift) {
  let delta = (Math.atan2(ip[1] - g.pivot[1], ip[0] - g.pivot[0]) * 180) / Math.PI - g.start;
  if (shift) {
    if (g.targets.length === 1) { const a0 = g.targets[0][2]; delta = pyRound((a0 + delta) / ROT_SNAP) * ROT_SNAP - a0; }
    else delta = pyRound(delta / ROT_SNAP) * ROT_SNAP;
  }
  for (const [b, c0, a0] of g.targets) {
    b.angle = (((a0 + delta) % 360) + 360) % 360;
    if (g.targets.length > 1) {
      const v = rotVec([c0[0] - g.pivot[0], c0[1] - g.pivot[1]], delta);
      b.x = g.pivot[0] + v[0] - b.w / 2;
      b.y = g.pivot[1] + v[1] - b.h / 2;
    }
  }
}

function onMove(e) {
  if (!pointers.has(e.pointerId)) {
    if (e.pointerType === "mouse" && !e.buttons && ed.doc) hover(spos(e.clientX, e.clientY));
    return;
  }
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && pointers.size >= 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const st = stageRect();
    const px = (pinch.mx - st.left - pinch.ox) / pinch.k, py = (pinch.my - st.top - pinch.oy) / pinch.k;
    setZoomValue(pinch.zoom * d / pinch.d);
    ed.fitted = false;
    ed.ox = mx - st.left - px * ed.k;
    ed.oy = my - st.top - py * ed.k;
    place();
    return;
  }
  const g = gesture;
  if (!g) return;
  if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) >= DRAG) { g.moved = true; clearTimeout(pressTimer); }
  const sp = spos(e.clientX, e.clientY), ip = [sp[0] / ed.k, sp[1] / ed.k];
  switch (g.kind) {
    case "pan":
      ed.ox = g.ox + e.clientX - g.sx; ed.oy = g.oy + e.clientY - g.sy; ed.fitted = false; place();
      return;
    case "annotResize": {
      const a = g.a, c = g.corner;
      let x0 = a.x, y0 = a.y, x1 = a.x + a.w, y1 = a.y + a.h;
      if (c.includes("l")) x0 = ip[0]; else x1 = ip[0];
      if (c.includes("t")) y0 = ip[1]; else y1 = ip[1];
      a.x = int(Math.min(x0, x1)); a.y = int(Math.min(y0, y1));
      a.w = Math.max(12, int(Math.abs(x1 - x0))); a.h = Math.max(10, int(Math.abs(y1 - y0)));
      if (a.size) {
        a.auto = false;           // dragged to a width: wrap inside it
        if (c.includes("t")) { const bottom = y1; layoutAnnotation(a); a.y = int(bottom - a.h); }
        else { a.y = int(y0); layoutAnnotation(a); }
      }
      break;
    }
    case "annotPress": {
      if (!g.dragged && (Math.abs(ip[0] - g.ip[0]) > 3 || Math.abs(ip[1] - g.ip[1]) > 3)) g.dragged = true;
      if (!g.dragged) return;
      g.a.x = int(g.a.x + ip[0] - g.ip[0]);
      g.a.y = int(g.a.y + ip[1] - g.ip[1]);
      g.ip = ip;
      break;
    }
    case "words":
      if (!g.moved || !g.from) return;
      ed.wordSel = T.between(ed.words, g.from, T.nearest(ed.words, ...ip));
      break;
    case "wordSlide":
      if (g.moved) { setCursor("grabbing"); panels.cloze?.sliding(e.clientX, e.clientY); }
      return;
    case "texting": case "scan": case "draw":
      g.cur = ip;
      break;
    case "band":
      g.cur = ip;
      applyBandSelection(g);
      break;
    case "rotate":
      applyRotate(g, ip, e.shiftKey);
      break;
    case "resize": {
      const a = g.anchor, v = rotVec([ip[0] - a[0], ip[1] - a[1]], -g.angle);
      const vx = g.free.includes("x") ? v[0] : g.fixed[0];
      const vy = g.free.includes("y") ? v[1] : g.fixed[1];
      const off = rotVec([vx / 2, vy / 2], g.angle);
      const c = [a[0] + off[0], a[1] + off[1]];
      Object.assign(g.box, { x: c[0] - vx / 2, y: c[1] - vy / 2, w: vx, h: vy });
      break;
    }
    case "move": {
      if (!g.started) {
        if (Math.abs(sp[0] - g.spos[0]) + Math.abs(sp[1] - g.spos[1]) < DRAG) return;
        g.started = true;
        if (g.shiftBox) ed.sel = groupMembers(g.shiftBox);   // Shift drag: the whole group
      }
      const delta = [ip[0] - g.off[0], ip[1] - g.off[1]];
      if (ed.sel.has(g.box) && ed.sel.size > 1) {
        const n = norm(g.box), dx = delta[0] - n.x, dy = delta[1] - n.y;
        for (const b of ed.sel) { const bn = norm(b); Object.assign(b, { x: bn.x + dx, y: bn.y + dy, w: bn.w, h: bn.h }); }
        const m = norm(g.box);
        g.off = [ip[0] - m.x, ip[1] - m.y];
      } else { g.box.x = delta[0]; g.box.y = delta[1]; }
      break;
    }
    default: return;
  }
  draw();
}

function onUp(e) {
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);
  clearTimeout(pressTimer);
  if (pinch) { if (pointers.size < 2) pinch = null; gesture = null; return; }
  const g = gesture;
  gesture = null;
  if (!g) return;
  if (e.type === "pointercancel") { gesture = g; cancelGesture(); return; }
  release(g, e);
  // a double tap: a box opens its note (the add-on's double click), the slide zooms
  if (g.type !== "mouse" && !g.moved && ed.tool !== "words") {
    const now = Date.now();
    if (now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
      lastTap.t = 0;
      const sp = spos(e.clientX, e.clientY), box = onPage(sp) ? boxAt(sp) : null;
      if (box && ed.tool !== "text" && !readOnly()) doubleClick(sp);
      else if (ed.tool !== "text") { if (ed.fitted) zoomAt(ed.zoom * 2.5, e.clientX, e.clientY); else fitView(); }
    } else lastTap = { t: now, x: e.clientX, y: e.clientY };
  }
  draw();
  syncBar();
}

function release(g, e) {
  switch (g.kind) {
    case "rotate":
      commitDrag(); changed();
      return;
    case "resize":
      Object.assign(g.box, norm(g.box));
      commitDrag(); changed();
      return;
    case "move":
      if (!g.started && g.shiftBox) {
        if (ed.sel.has(g.shiftBox)) ed.sel.delete(g.shiftBox); else ed.sel.add(g.shiftBox);
      }
      commitDrag(); changed();
      return;
    case "annotResize":
      commitAnnots();
      return;
    case "annotPress":
      if (g.dragged) commitAnnots();
      else beginEdit("annot", g.a.id);   // a click types into it, in Select as in Text
      return;
    case "texting": {
      const x = Math.min(g.start[0], g.cur[0]), y = Math.min(g.start[1], g.cur[1]);
      const w = Math.abs(g.cur[0] - g.start[0]);
      const size = Math.max(8, pyRound((ed.size[1] || 600) * 0.034));
      // a click starts a box that grows as you type; a drag sets the width it wraps at
      const auto = w < 24 / Math.max(ed.k, 0.01);
      const a = { id: uuid(), x: int(x), y: int(y - (auto ? size * 0.7 : 0)), w: int(w), h: 0, text: "", size, auto, bold: false, color: ANNOT_COLORS[0], bg: true };
      layoutAnnotation(a);
      ed.annots.push(a);
      ed.annotSel = a.id;
      annotationsChanged();
      beginEdit("annot", a.id);
      return;
    }
    case "words": {
      const sp = spos(e.clientX, e.clientY);
      // a click: the word under it
      if (!g.moved) { const hit = T.wordAt(ed.words, sp[0] / ed.k, sp[1] / ed.k, 6); ed.wordSel = hit ? [hit] : []; }
      draw();
      hover(sp);
      panels.cloze?.wordsSelected();
      return;
    }
    case "wordSlide":
      if (g.moved) panels.cloze?.dropped(e.clientX, e.clientY); else clearWords();
      hover(spos(e.clientX, e.clientY));
      return;
    case "scan": {
      const cropping = ed.armed === "crop";
      ed.armed = false;
      setCursor(restingCursor());
      const x = Math.min(g.start[0], g.cur[0]), y = Math.min(g.start[1], g.cur[1]);
      const w = Math.abs(g.cur[0] - g.start[0]), h = Math.abs(g.cur[1] - g.start[1]);
      syncBar();
      // a click rather than a drag says nothing about where to look
      if (w < 8 || h < 8) return;
      if (cropping) addCrop(x, y, w, h); else onScanRegion(x, y, w, h);
      return;
    }
    case "band":
      applyBandSelection(g);
      return;
    case "draw": {
      const n = norm({ x: g.start[0], y: g.start[1], w: g.cur[0] - g.start[0], h: g.cur[1] - g.start[1] });
      if (n.w > 5 && n.h > 5) {
        pushUndo();
        const box = fromDict({ ...n, group: null, group_uid: null, shape: "rect" });
        here().push(box);
        // Shift draw: the new box joins the selection's group
        if (g.shift && ed.sel.size) {
          const grouped = [...ed.sel].filter((b) => b.group != null);
          if (grouped.length) { box.group = grouped[0].group; box.group_uid = grouped[0].group_uid; }
          else {
            const gid = ed.nextGid++, guid = uuid();
            for (const b of ed.sel) { b.group = gid; b.group_uid = guid; }
            box.group = gid; box.group_uid = guid;
          }
          ed.sel = new Set([...ed.sel, box]);
        } else ed.sel = new Set([box]);
        changed();
      }
      return;
    }
    default:
  }
}

// a second finger, a long press or a cancelled pointer: undo what the gesture had done
function cancelGesture() {
  const g = gesture;
  gesture = null;
  if (!g) return;
  if ((g.kind === "move" || g.kind === "resize" || g.kind === "rotate") && ed.preDrag !== null) {
    const keep = new Set([...ed.sel].map((b) => b.id));
    const list = JSON.parse(ed.preDrag).map(fromDict);
    ed.doc.boxes[String(ed.page)] = list;
    ed.sel = new Set(list.filter((b) => keep.has(b.id)));
    ed.preDrag = null;
  }
  if (g.kind === "words") clearWords();
  if (g.kind === "wordSlide") panels.cloze?.dropped(-1, -1);
  if ((g.kind === "annotPress" || g.kind === "annotResize") && ed.preAnnots) ed.annots = ed.preAnnots;
  draw();
}

// mouseDoubleClickEvent: a box's whole group is selected and its note opened
function doubleClick(sp) {
  const box = boxAt(sp);
  if (!box) return;
  const targets = groupMembers(box);
  ed.sel = new Set(targets);
  draw();
  editNote(targets);
}

function onWheel(e) {
  if (!ed.doc) return;
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) {
    // a trackpad pinch arrives as a Ctrl wheel with small steps; a mouse
    // wheel notch is the add-on's angleDelta / 800
    const pinchy = !Number.isInteger(e.deltaY) || Math.abs(e.deltaY) < 10;
    const delta = pinchy ? -e.deltaY / 100 : (-e.deltaY * (e.deltaMode === 1 ? 40 : 1.2)) / 800;
    zoomAt(ed.zoom * (1 + delta), e.clientX, e.clientY);
    return;
  }
  ed.ox -= e.deltaX; ed.oy -= e.deltaY; ed.fitted = false;
  place();
}

// ------------------------------------------------------------------ editing commands

function groupSelected() {
  if (ed.sel.size < 2 || readOnly()) return;
  // already exactly one whole group: nothing to do (a held G stays harmless)
  const gids = new Set([...ed.sel].map((b) => b.group));
  if (gids.size === 1 && !gids.has(null)) {
    const gid = [...gids][0], whole = boxesHere().filter((b) => b.group === gid);
    if (whole.length === ed.sel.size && whole.every((b) => ed.sel.has(b))) return;
  }
  pushUndo();
  const gid = ed.nextGid++, guid = uuid();
  for (const b of ed.sel) { b.group = gid; b.group_uid = guid; }
  changed(); draw();
}
function ungroupSelected() {
  if (![...ed.sel].some((b) => b.group != null) || readOnly()) return;
  pushUndo();
  for (const b of ed.sel) { b.group = null; b.group_uid = null; }
  changed(); draw();
}
function deleteSelected() {
  if (!ed.sel.size || readOnly()) return;
  pushUndo();
  ed.doc.boxes[String(ed.page)] = boxesHere().filter((b) => !ed.sel.has(b));
  ed.sel = new Set();
  changed(); draw();
}
function selectAll() { ed.sel = new Set(boxesHere()); draw(); syncBar(); }
function selectGroup(gid) { ed.sel = new Set(boxesHere().filter((b) => b.group === gid)); draw(); }
function setModeSelected(mode) {
  const targets = expandToGroups(ed.sel);
  if (!targets.size || readOnly()) return;
  pushUndo();
  for (const b of targets) b.mode = mode;
  changed(); draw();
}
function resetRotationSelected() {
  const turned = [...ed.sel].filter((b) => b.angle);
  if (!turned.length || readOnly()) return;
  pushUndo();
  for (const b of turned) b.angle = 0;
  changed(); draw();
}
function editNoteSelected() { const t = expandToGroups(ed.sel); if (t.size && !readOnly()) editNote(t); }
// _nudge: a run of arrow presses is one undo step
function nudge(dx, dy) {
  if (!ed.sel.size || readOnly()) return;
  if (!ed.nudging) { pushUndo(); ed.nudging = true; }
  for (const b of ed.sel) { const n = norm(b); Object.assign(b, { x: n.x + dx, y: n.y + dy, w: n.w, h: n.h }); }
  changed(); draw();
}
// handle_arrow: nudge the selection, or flip slides when nothing is selected
function handleArrow(key, shift) {
  if (ed.sel.size) {
    const s = shift ? NUDGE_BIG : NUDGE;
    nudge(key === "ArrowLeft" ? -s : key === "ArrowRight" ? s : 0, key === "ArrowUp" ? -s : key === "ArrowDown" ? s : 0);
  } else if (key === "ArrowLeft") goTo(ed.page - 1);
  else if (key === "ArrowRight") goTo(ed.page + 1);
}
function copySelected() { if (ed.sel.size) ed.clip = [...ed.sel].map(toDict); }
function paste() {
  if (!ed.clip.length || readOnly()) return;
  pushUndo();
  // fresh group ids, so pasting never merges with a group already here
  const gidMap = new Map(), guidMap = new Map();
  const existing = new Set(boxesHere().map(toDict).map((d) => `${d.x},${d.y},${d.w},${d.h}`));
  const off = ed.clip.some((d) => existing.has(`${d.x},${d.y},${d.w},${d.h}`)) ? 14 : 0;
  const pasted = [];
  for (const d of ed.clip) {
    let gid = d.group ?? null, guid = d.group_uid ?? null;
    if (gid !== null) {
      if (!gidMap.has(gid)) gidMap.set(gid, ed.nextGid++);
      gid = gidMap.get(gid);
      if (guid !== null) { if (!guidMap.has(guid)) guidMap.set(guid, uuid()); guid = guidMap.get(guid); }
    }
    // a pasted box is a new region: fresh id, and (as in the add-on) no label
    const b = fromDict({ x: d.x + off, y: d.y + off, w: d.w, h: d.h, group: gid, group_uid: guid, shape: d.shape, mode: d.mode, note: d.note, angle: d.angle || 0 });
    here().push(b);
    pasted.push(b);
  }
  ed.sel = new Set(pasted);
  changed(); draw();
}

function setBoxLabel(id, text) {
  const b = boxesHere().find((x) => x.id === id);
  if (!b || b.label === text) return;
  pushUndo();
  b.label = text;
  changed(); draw();
}

// ------------------------------------------------------------------ the note (QInputDialog.getMultiLineText)

function editNote(targets) {
  const list = [...targets];
  const current = list.find((b) => b.note)?.note || "";
  const dlg = $("w-note-dlg"), ta = $("w-note-text");
  ta.value = current;
  dlg.classList.remove("hidden");
  ta.focus();
  ta.select();
  const done = (ok) => {
    dlg.classList.add("hidden");
    $("w-note-ok").onclick = $("w-note-cancel").onclick = null;
    ta.onkeydown = null;
    if (!ok) return;
    pushUndo();
    for (const b of list) b.note = ta.value.trim();
    changed(); draw();
  };
  $("w-note-ok").onclick = () => done(true);
  $("w-note-cancel").onclick = () => done(false);
  ta.onkeydown = (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(false); }
    else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); done(true); }
  };
}

// ------------------------------------------------------------------ inline editing (the canvas's QTextEdit)

function sized(a) {
  if (!a.size) {
    const r = annotationRect(a, 1);
    a.size = Math.max(6, annotationFont(a.text || "X", [r[0] + 4, r[1] + 2, r[2] - 8, r[3] - 4]));
    a.auto = false;
    layoutAnnotation(a);
  }
  return a;
}

function styleEditor(a) {
  const ta = $("w-editor"), [px, py] = annotationPad(a), d = ed.k;
  const fs = textPx(a, d), m = fmetrics(fs, !!a.bold);
  const r = annotationRect(a, d);
  Object.assign(ta.style, {
    left: `${r[0]}px`, top: `${r[1]}px`, width: `${r[2]}px`, height: `${r[3]}px`,
    background: a.bg === undefined || a.bg ? "#ffffff" : "transparent",
    color: a.color || ANNOT_COLORS[0], border: `1px dashed ${rgba(ANNOT_HINT)}`,
    padding: `${Math.max(0, pyRound(py * d) - 1)}px ${Math.max(0, pyRound(px * d) - 1)}px`,
    font: fontOf(fs, !!a.bold), lineHeight: `${m.ls}px`, textAlign: "left",
    whiteSpace: a.auto ? "pre" : "pre-wrap", overflowWrap: a.auto ? "normal" : "anywhere",
  });
}

function beginEdit(kind, id) {
  commitEdit();
  const ta = $("w-editor");
  if (kind === "annot") {
    const a = annotById(id);
    if (!a) return;
    sized(a);
    ed.editOrig = a.text || "";
    ed.editing = { kind, id };
    ta.value = a.text || "";
    styleEditor(a);
    ed.annotSel = id;
  } else {
    const b = boxesHere().find((x) => x.id === id);
    if (!b) return;
    const r = screenRect(norm(b), ed.k);
    const fs = Math.max(7, int(labelFontSize(ed.size[1]) * ed.k));
    Object.assign(ta.style, {
      left: `${r[0]}px`, top: `${r[1]}px`, width: `${r[2]}px`, height: `${r[3]}px`,
      background: "rgba(20,20,20,0.72)", color: "#ffffff", border: "1px solid rgba(255,255,255,0.5)",
      padding: "0", font: fontOf(fs, true), lineHeight: "normal", textAlign: "center", whiteSpace: "pre-wrap", overflowWrap: "anywhere",
    });
    ta.value = b.label;
    ed.editing = { kind, id };
  }
  ta.classList.remove("hidden");
  ta.focus({ preventScroll: true });
  ta.select();
  draw();
}

// _commit_edit: take what was typed; empty text means the text box goes away
function commitEdit() {
  if (!ed.editing) return;
  const { kind, id } = ed.editing, ta = $("w-editor");
  const text = ta.value.trim();
  ed.editing = null;
  ta.classList.add("hidden");
  if (kind === "annot") {
    const a = annotById(id);
    if (a) {
      if (text) {
        a.text = text;
        layoutAnnotation(a);
        if (ed.editOrig !== text) annotationsChanged();
      } else {
        ed.annots = ed.annots.filter((x) => x.id !== id);
        if (ed.annotSel === id) ed.annotSel = null;
        annotationsChanged();
      }
    }
    // typed into from Select: nothing stays selected once you're done
    if (ed.tool !== "text") ed.annotSel = null;
  } else setBoxLabel(id, text);
  draw();
}

function onEditorInput() {
  if (ed.editing?.kind !== "annot") return;
  const a = annotById(ed.editing.id);
  if (!a?.size) return;
  a.text = $("w-editor").value;
  layoutAnnotation(a);
  styleEditor(a);
  syncTextbar();
}

function onEditorKey(e) {
  if (!ed.editing) return;
  const mod = e.metaKey || e.ctrlKey;
  if (ed.editing.kind === "annot" && mod) {
    if (e.key.toLowerCase() === "b") { e.preventDefault(); formatAnnot({ bold: "toggle" }); return; }
    if (e.shiftKey && (e.key === ">" || e.key === "." || e.code === "Period")) { e.preventDefault(); formatAnnot({ step: 1 }); return; }
    if (e.shiftKey && (e.key === "<" || e.key === "," || e.code === "Comma")) { e.preventDefault(); formatAnnot({ step: -1 }); return; }
  }
  if (e.key === "Escape" || (e.key === "Enter" && mod) || (e.key === "Enter" && ed.editing.kind === "label")) {
    e.preventDefault();
    e.stopPropagation();
    commitEdit();
    $("w-editor").blur();
  }
}

function annotationsChanged() {
  if (!ed.doc) return;
  const key = String(ed.page);
  const keep = ed.annots.filter((a) => (a.text || "").trim()).map((a) => ({ ...a }));
  if (keep.length) ed.doc.annotations[key] = keep; else delete ed.doc.annotations[key];
  changed();
}
function commitAnnots() { annotationsChanged(); draw(); }
function deleteAnnot() {
  if (!ed.annotSel) return false;
  ed.annots = ed.annots.filter((a) => a.id !== ed.annotSel);
  ed.annotSel = null;
  commitAnnots();
  return true;
}

// ------------------------------------------------------------------ the format bar (_TextBar)

function buildTextbar() {
  const bar = $("w-textbar");
  bar.innerHTML = `<button type="button" class="w-glyph" data-f="smaller" title="Smaller"><span style="font-size:11px">A</span></button>`
    + `<button type="button" class="w-glyph" data-f="larger" title="Larger"><span style="font-size:16px">A</span></button>`
    + `<button type="button" class="w-glyph" data-f="bold" title="Bold"><span style="font-size:15px;font-weight:700">B</span></button>`
    + `<span class="w-tb-gap"></span>`
    + ANNOT_COLORS.map((c) => `<button type="button" class="w-swatch" data-c="${c}" style="--sw:${c}" aria-label="Colour"><i></i></button>`).join("")
    + `<span class="w-tb-gap"></span>`
    + `<button type="button" class="w-glyph w-bg" data-f="bg" title="Background"><svg viewBox="0 0 30 26" aria-hidden="true"><rect class="w-bg-box" x="7" y="6" width="16" height="14" rx="3"/><path class="w-bg-slash" d="M7 20L23 6"/><text x="15" y="13" text-anchor="middle" dominant-baseline="central">T</text></svg></button>`;
  bar.addEventListener("pointerdown", (e) => { e.preventDefault(); e.stopPropagation(); });
  bar.addEventListener("mousedown", (e) => e.preventDefault());
  bar.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.c) formatAnnot({ color: b.dataset.c });
    else if (b.dataset.f === "smaller") formatAnnot({ step: -1 });
    else if (b.dataset.f === "larger") formatAnnot({ step: 1 });
    else if (b.dataset.f === "bold") formatAnnot({ bold: "toggle" });
    else if (b.dataset.f === "bg") formatAnnot({ bg: "toggle" });
  });
}

// above the selected text box, or below it if there is no room; inside the slide's width
function syncTextbar() {
  const bar = $("w-textbar");
  const typing = ed.editing?.kind === "annot";
  const a = (ed.tool === "text" || typing) && ed.annotSel ? annotById(ed.annotSel) : null;
  if (!a || readOnly()) { bar.classList.add("hidden"); return; }
  bar.classList.remove("hidden");
  const color = (a.color || ANNOT_COLORS[0]).toLowerCase();
  bar.querySelector('[data-f="bold"]').classList.toggle("on", !!a.bold);
  bar.querySelector('[data-f="bg"]').classList.toggle("on", a.bg === undefined || !!a.bg);
  for (const sw of bar.querySelectorAll(".w-swatch")) sw.classList.toggle("on", sw.dataset.c.toLowerCase() === color);
  const r = annotationRect(a, ed.k), [W] = widgetSize();
  const bw = bar.offsetWidth, bh = bar.offsetHeight;
  let x = int(r[0] + (r[2] - 1) / 2) - int(bw / 2);
  let y = r[1] - bh - 10;
  if (y < 4) y = r[1] + r[3] - 1 + 10;
  x = Math.max(4, Math.min(x, W - bw - 4));
  bar.style.left = `${x}px`;
  bar.style.top = `${y}px`;
}

function formatAnnot({ step = 0, bold = null, color = null, bg = null }) {
  const a = ed.annotSel ? annotById(ed.annotSel) : null;
  if (!a) return;
  sized(a);
  if (step) {
    // sizes step by about an eighth, so a few clicks cover title to footnote
    const size = Number(a.size);
    a.size = Math.max(6, pyRound(size * (step > 0 ? 1.125 : 1 / 1.125)));
    if (a.size === pyRound(size)) a.size += step > 0 ? 1 : -1;
  }
  if (bold === "toggle") a.bold = !a.bold;
  if (color) a.color = color;
  if (bg === "toggle") a.bg = !(a.bg === undefined || a.bg);
  if (ed.editing?.kind === "annot" && ed.editing.id === a.id) {
    a.text = $("w-editor").value;
    layoutAnnotation(a);
    styleEditor(a);
    $("w-editor").focus({ preventScroll: true });
  } else layoutAnnotation(a);
  annotationsChanged();
  draw();
}

// ------------------------------------------------------------------ Detect (_arm_detect, _on_scan_region)
//
// Cells if a ruled table is inside the region, lines of text if not, read
// off the slide's picture when the PDF has no text there. The rules are
// pdf_renderer.py's: get_table_cell_rects, get_text_word_rects and
// merge_word_rects, ported line for line; pdfium's path bounds and glyph
// boxes are rebuilt from pdf.js's operator list and the slide's own fonts.

function armDetect() {
  if (!ed.doc || readOnly()) { syncBar(); return; }
  ed.armed = ed.armed !== true;
  gesture = null;
  setCursor(restingCursor());
  draw();
  syncBar();
}
// Parts of the slide that cards are cropped to: a card whose boxes sit inside
// one shows only that part.
const cropsHere = () => ed.doc?.crops[String(ed.page)] || [];
function armCrop() {
  armDetect();
  ed.armed = "crop";
  setCursor(restingCursor());
  syncBar();
}
function addCrop(x, y, w, h) {
  const r = apkg.cropRect({ x, y, w, h }, ...ed.size);
  if (!r) return;
  (ed.doc.crops[String(ed.page)] ||= []).push({ x: r[0], y: r[1], w: r[2], h: r[3] });
  changed();
  draw();
}
function removeCrop(c) {
  const left = cropsHere().filter((k) => k !== c);
  if (left.length) ed.doc.crops[String(ed.page)] = left; else delete ed.doc.crops[String(ed.page)];
  changed();
  draw();
}
function cropAt(sp) {
  const x = sp[0] / ed.k, y = sp[1] / ed.k;
  return cropsHere().filter((c) => x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h).sort((a, b) => a.w * a.h - b.w * b.h)[0];
}
function cancelScan() {
  ed.armed = false;
  if (gesture?.kind === "scan") gesture = null;
  setCursor(restingCursor());
  draw();
  syncBar();
}
function togglePeek() { ed.peek = !ed.peek; draw(); }

const centreIn = (r, reg) => reg[0] <= r[0] + r[2] / 2 && r[0] + r[2] / 2 <= reg[0] + reg[2] && reg[1] <= r[1] + r[3] / 2 && r[1] + r[3] / 2 <= reg[1] + reg[3];

async function onScanRegion(x, y, w, h) {
  if (!ed.doc) return;
  const page = ed.page, region = [x, y, w, h];
  let rects;
  try {
    rects = (await tableCellRects(page)).filter((r) => centreIn(r, region));
    // the region goes in before the merge: a drag over one word of a title gives that word
    if (rects.length < 2) rects = await textWordRects(page, region);
  } catch (e) { toast(`Detection failed: ${e.message || e}`); return; }
  if (!rects.length) {
    try {
      const got = await ocrRegion(page, region);
      if (got) rects = got;
    } catch (e) { toast(`Text recognition failed: ${e.message || e}`); return; }
  }
  if (page !== ed.page || !ed.doc) return;
  const found = rects.length;
  const boxes = boxesHere().map(toDict);
  const already = (r) => boxes.some((b) => Math.abs(b.x - r[0]) <= 3 && Math.abs(b.y - r[1]) <= 3 && Math.abs(b.w - r[2]) <= 3 && Math.abs(b.h - r[3]) <= 3);
  rects = rects.filter((r) => !already(r));
  if (!rects.length) { toast(found ? "Already boxed" : "Nothing found", 2500); return; }
  // add_boxes: one undo step, and the selection cleared
  pushUndo();
  for (const [rx, ry, rw, rh] of rects) here().push(fromDict({ x: int(rx), y: int(ry), w: int(rw), h: int(rh), group: null, shape: "rect", id: uuid() }));
  ed.sel = new Set();
  changed();
  draw();
}

const SPACE_GAP = 0.6, WORD_PAD = 0.15;
function mergeWordRects(words) {
  if (!words.length) return [];
  const lines = [];
  const sorted = words.map((w, i) => [w, i]).sort((a, b) => (a[0][1] + a[0][3] / 2) - (b[0][1] + b[0][3] / 2) || a[0][0] - b[0][0] || a[1] - b[1]).map((x) => x[0]);
  for (const w of sorted) {
    const cy = w[1] + w[3] / 2;
    let placed = false;
    for (const line of lines) {
      const ly = line.reduce((s, r) => s + r[1] + r[3] / 2, 0) / line.length;
      const lh = Math.max(...line.map((r) => r[3]));
      if (Math.abs(cy - ly) < Math.max(lh, w[3]) * 0.5) { line.push(w); placed = true; break; }
    }
    if (!placed) lines.push([w]);
  }
  const merged = [];
  for (const line of lines) {
    line.sort((a, b) => a[0] - b[0]);
    let cur = [...line[0]];
    for (const seg of line.slice(1)) {
      const gap = seg[0] - (cur[0] + cur[2]);
      if (gap <= Math.max(cur[3], seg[3]) * SPACE_GAP) {
        const right = Math.max(cur[0] + cur[2], seg[0] + seg[2]);
        const top = Math.min(cur[1], seg[1]);
        const bottom = Math.max(cur[1] + cur[3], seg[1] + seg[3]);
        cur = [cur[0], top, right - cur[0], bottom - top];
      } else { merged.push(cur); cur = [...seg]; }
    }
    merged.push(cur);
  }
  const out = merged.map(([x, y, w, h]) => { const pad = h * WORD_PAD; return [x - pad, y - pad, w + pad * 2, h + pad * 2]; });
  return out.map((r, i) => [r, i]).sort((a, b) => pyRound(a[0][1]) - pyRound(b[0][1]) || a[0][0] - b[0][0] || a[1] - b[1]).map((x) => x[0]);
}

// get_text_word_rects: pdfium's character boxes, joined into words at
// whitespace. Here every glyph is placed from pdf.js's operator list (the
// same text state pdfium reads: font, size, Tc, Tw, Tz, rise, Tm, CTM) and its
// ink measured in the slide's own font, as pdf.js loaded it to draw the slide.
async function pageGlyphs(page, pageIdx) {
  const { OPS } = await pdfjs();
  const ol = await page.getOperatorList();
  const fonts = new Set();
  for (let i = 0; i < ol.fnArray.length; i++) if (ol.fnArray[i] === OPS.setFont) fonts.add(ol.argsArray[i][0]);
  const loadedFamilies = () => new Set([...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/^"|"$/g, "")));
  let loaded = loadedFamilies();
  if ([...fonts].some((n) => !loaded.has(n))) {
    try { await renderPage(ed.pdf, pageIdx, document.createElement("canvas"), 0.25); } catch {}
    loaded = loadedFamilies();
  }
  const fontInfo = new Map();
  for (const n of fonts) {
    let f = null;
    try { f = page.commonObjs.has(n) ? page.commonObjs.get(n) : null; } catch {}
    const fallback = f?.fallbackName || "sans-serif";
    fontInfo.set(n, { family: loaded.has(n) ? `"${n}", ${fallback}` : fallback, matrix: f?.fontMatrix || [0.001, 0, 0, 0.001, 0, 0], vertical: !!f?.vertical });
  }
  const ink = new Map();
  const measure = (fam, ch) => {
    const key = fam + "\u0000" + ch;
    let m = ink.get(key);
    if (!m) {
      mctx.font = `100px ${fam}`;
      const t = mctx.measureText(ch);
      m = [-t.actualBoundingBoxLeft / 100, t.actualBoundingBoxRight / 100, t.actualBoundingBoxAscent / 100, -t.actualBoundingBoxDescent / 100];
      ink.set(key, m);
    }
    return m;
  };
  const mul = (m, n) => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
  const ap = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const vp = page.getViewport({ scale: SCALE }).transform;
  const fresh = () => ({ font: null, size: 0, tc: 0, tw: 0, th: 1, tl: 0, rise: 0 });
  let ctm = [1, 0, 0, 1, 0, 0], ts = fresh(), tm = [1, 0, 0, 1, 0, 0], x = 0, y = 0, lx = 0, ly = 0;
  const stack = [], glyphs = [];
  const arr = (a) => (a.length === 1 && typeof a[0] === "object" ? Array.from(a[0]) : Array.from(a));
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i], a = ol.argsArray[i];
    switch (fn) {
      case OPS.save: stack.push([ctm, { ...ts }]); break;
      case OPS.restore: if (stack.length) { const s = stack.pop(); ctm = s[0]; ts = s[1]; } break;
      case OPS.transform: ctm = mul(arr(a), ctm); break;
      case OPS.paintFormXObjectBegin: stack.push([ctm, { ...ts }]); if (a?.[0]) ctm = mul(Array.from(a[0]), ctm); break;
      case OPS.paintFormXObjectEnd: if (stack.length) { const s = stack.pop(); ctm = s[0]; ts = s[1]; } break;
      case OPS.beginText: tm = [1, 0, 0, 1, 0, 0]; x = y = lx = ly = 0; break;
      case OPS.setFont: ts.font = a[0]; ts.size = a[1]; break;
      case OPS.setCharSpacing: ts.tc = a[0]; break;
      case OPS.setWordSpacing: ts.tw = a[0]; break;
      case OPS.setHScale: ts.th = a[0] / 100; break;
      case OPS.setLeading: ts.tl = -a[0]; break;
      case OPS.setTextRise: ts.rise = a[0]; break;
      case OPS.setTextMatrix: tm = arr(a); x = y = lx = ly = 0; break;
      case OPS.moveText: x = lx += a[0]; y = ly += a[1]; break;
      case OPS.setLeadingMoveText: ts.tl = a[1]; x = lx += a[0]; y = ly += a[1]; break;
      case OPS.nextLine: x = lx; y = ly += ts.tl; break;
      case OPS.showText: {
        const info = fontInfo.get(ts.font) || { family: "sans-serif", matrix: [0.001, 0, 0, 0.001, 0, 0], vertical: false };
        if (info.vertical) break;            // vertical writing (CJK): not boxed
        const fs = ts.size, th = ts.th, m = mul(tm, ctm);
        let run = 0;
        for (const g of a[0] || []) {
          if (typeof g === "number") { run -= (g * fs) / 1000; continue; }
          const ch = g.unicode || "";
          const space = g.isSpace || /^\s*$/.test(ch);
          const ox = x + run * th;
          const adv = g.width * fs * info.matrix[0] + ts.tc + (g.isSpace ? ts.tw : 0);
          if (space) glyphs.push({ space: true });
          else {
            const [l, r, t, b] = measure(info.family, ch);
            if (r > l && t > b) {
              const pts = [[l, b], [r, b], [l, t], [r, t]].map(([u, v]) => { const q = ap(m, ox + u * fs * th, y + ts.rise + v * fs); return ap(vp, q[0], q[1]); });
              const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
              // where the pen stood and how far it went, in px, for spotting gaps
              const o0 = ap(vp, ...ap(m, ox, y)), o1 = ap(vp, ...ap(m, ox + adv * th, y));
              glyphs.push({ box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], o0, o1, em: fs * SCALE * Math.hypot(m[2], m[3]) });
            }
          }
          run += adv;
        }
        x += run * th;
        break;
      }
      default:
    }
  }
  return glyphs;
}

async function textWordRects(pageIdx, region) {
  const page = await ed.pdf.getPage(pageIdx + 1);
  const glyphs = await pageGlyphs(page, pageIdx);
  page.cleanup();
  const raw = [];
  let cur = null, prev = null;
  for (const g of glyphs) {
    if (g.space) { if (cur) raw.push(cur); cur = null; prev = null; continue; }
    // pdfium also ends a word where the pen jumps with no space glyph (its generated spaces)
    if (cur && prev && Math.hypot(g.o0[0] - prev.o1[0], g.o0[1] - prev.o1[1]) > 0.15 * Math.max(g.em, prev.em)) { raw.push(cur); cur = null; }
    const b = g.box;
    cur = cur ? [Math.min(cur[0], b[0]), Math.min(cur[1], b[1]), Math.max(cur[2], b[2]), Math.max(cur[3], b[3])] : [...b];
    prev = g;
  }
  if (cur) raw.push(cur);
  let rects = raw.map(([x0, y0, x1, y1]) => [x0, y0, x1 - x0, y1 - y0]).filter((r) => r[2] >= SCALE && r[3] >= SCALE);
  if (region) rects = rects.filter((r) => centreIn(r, region));
  return mergeWordRects(rects);
}

// ---- tables: _page_rules, _split_tables, _cells_from_rules

const RULE_PT = 4.0, RULE_RATIO = 0.05, CLUSTER_PT = 3.0, MIN_CELL_PT = 6.0, MAX_CELL_FRAC = 0.8;

// Every painted path on the page with its bounds in page space, as pdfium's
// FPDFPageObj_GetBounds gives them: a stroked path grows by its line width.
async function pagePaths(page) {
  const { OPS, Util } = await pdfjs();   // Util.applyTransform works in place in pdf.js 6
  const ol = await page.getOperatorList();
  const STROKE = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const PAINT = new Set([...STROKE, OPS.fill, OPS.eoFill]);
  const out = [], stack = [];
  let ctm = [1, 0, 0, 1, 0, 0], lw = 1;
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i], args = ol.argsArray[i];
    if (fn === OPS.save) stack.push([ctm, lw]);
    else if (fn === OPS.restore) { if (stack.length) [ctm, lw] = stack.pop(); }
    else if (fn === OPS.transform) ctm = Util.transform(ctm, args);
    else if (fn === OPS.setLineWidth) lw = args[0];
    else if (fn === OPS.setGState) { for (const [k, v] of args[0] || []) if (k === "LW") lw = v; }
    else if (fn === OPS.paintFormXObjectBegin) { stack.push([ctm, lw]); if (args[0]) ctm = Util.transform(ctm, args[0]); }
    else if (fn === OPS.paintFormXObjectEnd) { if (stack.length) [ctm, lw] = stack.pop(); }
    else if (fn === OPS.constructPath) {
      const op = args[0];
      if (!PAINT.has(op)) continue;
      const data = args[1]?.[0];
      if (!data) continue;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      const pt = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
      for (let j = 0; j < data.length;) {
        const c = data[j++];
        const n = c === 0 || c === 1 ? 2 : c === 2 ? 6 : c === 3 ? 4 : 0;
        for (let q = 0; q < n; q += 2) pt(data[j + q], data[j + q + 1]);
        j += n;
      }
      if (!Number.isFinite(x0)) continue;
      const stroke = STROKE.has(op);
      if (stroke && lw) { x0 -= lw; y0 -= lw; x1 += lw; y1 += lw; }
      const corners = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => [x * ctm[0] + y * ctm[2] + ctm[4], x * ctm[1] + y * ctm[3] + ctm[5]]);
      const xs = corners.map((p) => p[0]), ys = corners.map((p) => p[1]);
      let b = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      if (stroke && !lw) b = [b[0] - 0.5, b[1] - 0.5, b[2] + 0.5, b[3] + 0.5];
      out.push(b);
    }
  }
  return out;
}

function cluster(vals, tol) {
  vals = [...vals].sort((a, b) => a - b);
  const out = [];
  let run = [vals[0]];
  for (const v of vals.slice(1)) {
    if (v - run[run.length - 1] <= tol) run.push(v);
    else { out.push(run.reduce((s, x) => s + x, 0) / run.length); run = [v]; }
  }
  out.push(run.reduce((s, x) => s + x, 0) / run.length);
  return out;
}
function spans(rules, coord) {
  const segs = rules.filter(([c]) => Math.abs(c - coord) <= CLUSTER_PT).map(([, lo, hi]) => [lo, hi]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (!segs.length) return [];
  const out = [[...segs[0]]];
  for (const [lo, hi] of segs.slice(1)) {
    if (lo <= out[out.length - 1][1] + CLUSTER_PT) out[out.length - 1][1] = Math.max(out[out.length - 1][1], hi);
    else out.push([lo, hi]);
  }
  return out;
}
function covers(sp, lo, hi) {
  const pad = Math.min(CLUSTER_PT, (hi - lo) * 0.25);
  return sp.some(([a, b]) => a - CLUSTER_PT <= lo + pad && b + CLUSTER_PT >= hi - pad);
}
function splitTables(vrules, hrules) {
  const n = vrules.length, parent = [...Array(n + hrules.length).keys()];
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (i, j) => { const a = find(i), b = find(j); if (a !== b) parent[a] = b; };
  const tol = CLUSTER_PT;
  vrules.forEach(([x, y0, y1], i) => hrules.forEach(([y, x0, x1], j) => { if (x0 - tol <= x && x <= x1 + tol && y0 - tol <= y && y <= y1 + tol) union(i, n + j); }));
  const groups = new Map();
  vrules.forEach((r, i) => { const k = find(i); if (!groups.has(k)) groups.set(k, [[], []]); groups.get(k)[0].push(r); });
  hrules.forEach((r, j) => { const k = find(n + j); if (!groups.has(k)) groups.set(k, [[], []]); groups.get(k)[1].push(r); });
  return [...groups.values()].filter(([vs, hs]) => vs.length >= 2 && hs.length >= 2);
}
function cellsFromRules(vrules, hrules) {
  const xs = cluster(vrules.map((r) => r[0]), CLUSTER_PT), ys = cluster(hrules.map((r) => r[0]), CLUSTER_PT);
  if (xs.length < 3 && ys.length < 3) return [];
  if (xs.length < 2 || ys.length < 2) return [];
  const vspan = xs.map((x) => spans(vrules, x)), hspan = ys.map((y) => spans(hrules, y));
  const hasV = (xi, a, b) => covers(vspan[xi], a, b), hasH = (yi, a, b) => covers(hspan[yi], a, b);
  const cells = [], taken = new Set();
  for (let yi = 0; yi < ys.length - 1; yi++) {
    for (let xi = 0; xi < xs.length - 1; xi++) {
      if (taken.has(`${xi},${yi}`)) continue;
      if (!hasV(xi, ys[yi], ys[yi + 1]) || !hasH(yi, xs[xi], xs[xi + 1])) continue;
      let xj = xi;
      while (xj + 1 < xs.length - 1 && !hasV(xj + 1, ys[yi], ys[yi + 1])) xj++;
      let yj = yi;
      while (yj + 1 < ys.length - 1 && !hasH(yj + 1, xs[xi], xs[xj + 1])) yj++;
      for (let a = xi; a <= xj; a++) for (let b = yi; b <= yj; b++) taken.add(`${a},${b}`);
      cells.push([xs[xi], ys[yi], xs[xj + 1], ys[yj + 1]]);
    }
  }
  return cells;
}

async function tableCellRects(pageIdx) {
  const page = await ed.pdf.getPage(pageIdx + 1);
  const [vx0, vy0, vx1, vy1] = page.view;
  const pageW = vx1 - vx0, pageH = vy1 - vy0, area = Math.max(pageW * pageH, 1);
  const vrules = [], hrules = [];
  for (const [left, bottom, right, top] of await pagePaths(page)) {
    const w = right - left, h = top - bottom;
    if (w <= 0 || h <= 0) continue;
    if (w * h >= area * MAX_CELL_FRAC) continue;      // the slide's own background panel
    const thin = Math.min(w, h), long = Math.max(w, h);
    if (long <= RULE_PT * 2) continue;
    if (thin <= RULE_PT || thin / long <= RULE_RATIO) {
      if (h > w) vrules.push([(left + right) / 2, bottom, top]);
      else hrules.push([(bottom + top) / 2, left, right]);
    } else {
      vrules.push([left, bottom, top], [right, bottom, top]);
      hrules.push([bottom, left, right], [top, left, right]);
    }
  }
  const vp = page.getViewport({ scale: SCALE });
  page.cleanup();
  const out = [];
  for (const [vs, hs] of splitTables(vrules, hrules)) {
    for (const [left, bottom, right, top] of cellsFromRules(vs, hs)) {
      const w = right - left, h = top - bottom;
      if (w < MIN_CELL_PT || h < MIN_CELL_PT) continue;
      if (w * h >= area * MAX_CELL_FRAC) continue;
      const [ax, ay] = vp.convertToViewportPoint(left, top), [bx, by] = vp.convertToViewportPoint(right, bottom);
      out.push([Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay)]);
    }
  }
  return out.map((r, i) => [r, i]).sort((a, b) => pyRound(a[0][1]) - pyRound(b[0][1]) || a[0][0] - b[0][0] || a[1] - b[1]).map((x) => x[0]);
}

// _ocr_region: read the words off the pixels of the region only, merged as
// the PDF's own text is. null when this browser has no recogniser.
async function ocrRegion(pageIdx, region) {
  let mod;
  try { mod = await import("/assets/make/ocr.js"); } catch { return null; }
  if (typeof mod.recognize !== "function") return null;
  if (typeof mod.available === "function" && !(await mod.available())) return null;
  const [x, y, w, h] = region.map(int);
  const full = document.createElement("canvas");
  await pageImage(pageIdx, full);
  const cx = Math.max(0, x), cy = Math.max(0, y);
  const cw = Math.max(0, Math.min(w, full.width, full.width - cx)), ch = Math.max(0, Math.min(h, full.height, full.height - cy));
  if (cw < 4 || ch < 4) return [];
  const crop = document.createElement("canvas");
  crop.width = cw; crop.height = ch;
  crop.getContext("2d").drawImage(full, cx, cy, cw, ch, 0, 0, cw, ch);
  full.width = full.height = 0;
  const words = await mod.recognize(crop);
  const rects = (words || []).map((wd) => (Array.isArray(wd) ? wd.slice(0, 4) : [wd.x, wd.y, wd.w, wd.h])).filter((r) => r.every(Number.isFinite));
  return mergeWordRects(rects).map(([rx, ry, rw, rh]) => [rx + cx, ry + cy, rw, rh]);
}

// _page_image: the slide as it looks, its own pixels plus the text written onto it
async function pageImage(i, canvas) {
  const size = await renderPage(ed.pdf, i, canvas, SCALE);
  const list = i === ed.page ? ed.annots.filter((a) => (a.text || "").trim()) : ed.doc.annotations?.[String(i)] || [];
  if (list.length) {
    const ctx = canvas.getContext("2d");
    for (const a of list) drawAnnotation(ctx, a, annotationRect(a, 1), 1);
  }
  return size;
}

// ------------------------------------------------------------------ tools and modes

// _set_tool: Detect stands down, the tool is raised, the slide repaints
function setTool(t) {
  if (ed.armed) ed.armed = false;
  if (t !== "words") clearWords();
  ed.tool = t;
  setCursor(restingCursor());
  draw();
  syncBar();
}

// ------------------------------------------------------------------ the slide's words
//
// The "words" tool, up while the text card panel is: a drag selects the
// slide's own text as it would in a PDF reader, and a drag that starts on the
// selection slides it out (to the panel). slidetext.js does the choosing.

const onWords = (x, y, pad = 0) => T.highlight(ed.words, ed.wordSel).some(([x0, y0, x1, y1]) => x0 - pad <= x && x <= x1 + pad && y0 - pad <= y && y <= y1 + pad);
function clearWords() {
  if (!ed.wordSel.length) return;
  ed.wordSel = [];
  draw();
  panels.cloze?.wordsSelected();
}
let toolBefore = "draw";
function selectWords(on) {
  if (on && ed.tool !== "words") toolBefore = ed.tool;
  if (on) { setTool("words"); loadWords(); }
  else if (ed.tool === "words") setTool(toolBefore);
}
// The words' boxes are measured with the slide's own fonts, which pdf.js has
// once the slide is drawn, so they are read after that (showWords below).
async function loadWords() {
  if (ed.tool !== "words" || !ed.doc) return;
  const pdf = ed.pdf, page = ed.page;
  let lines = [];
  try {
    const c = document.createElement("canvas");
    await renderPage(pdf, page, c, 0.5);
    c.width = c.height = 0;
    lines = groupLines(await pageWords(pdf, page, SCALE));
  } catch { /* none to select */ }
  if (pdf !== ed.pdf || page !== ed.page) return;
  ed.words = lines;
  if (!lines.length) panels.cloze?.noWords();
}

// _set_page_mode: picking the default again is no override
function setMode(m) {
  if (!ed.doc || readOnly()) return;
  const key = String(ed.page);
  if ((ed.doc.pageModes[key] || CFG.occlusion_mode) === m) return;
  if (m === CFG.occlusion_mode) delete ed.doc.pageModes[key];
  else ed.doc.pageModes[key] = m;
  changed();
}

// ------------------------------------------------------------------ bar state

function syncBar() {
  const doc = ed.doc, ro = readOnly();
  const n = totalCards(doc);
  $("w-title").classList.toggle("hidden", !doc);
  $("w-title-text").textContent = doc ? (doc.title || doc.name) : "";
  $("w-rail-btn").disabled = !doc;
  for (const b of document.querySelectorAll("[data-tool]")) {
    const t = b.dataset.tool;
    b.disabled = !doc || ro;
    b.classList.toggle("on", !!doc && !ro && (t === "detect" ? ed.armed === true : ed.armed !== true && ed.tool === t));
  }
  $("w-zoom").classList.toggle("hidden", !doc);
  $("w-generate").disabled = !doc || ro;
  $("w-generate").classList.toggle("lead", !!doc && !ro && !n);   // the next step until there are cards; then Create is
  for (const b of document.querySelectorAll("[data-cloze]")) { b.disabled = !doc || ro; b.classList.toggle("on", !!doc && !ed.armed && ed.tool === "words"); }
  const create = $("w-create");
  create.disabled = !doc || !n || ro;
  const cloze = clozeCount(doc);
  create.title = doc && cloze ? `${occlusionCount(doc)} occlusion, ${cloze} text` : "";
  $("w-create-text").textContent = ro ? "In Anki" : "Create";
  $("w-badge").textContent = n > 999 ? "999+" : String(n);
  $("w-badge").classList.toggle("hidden", !n || ro);
  for (const id of ["w-modes", "w-pager", "w-tools-low"]) $(id).classList.toggle("hidden", !doc);
  if (doc) {
    $("w-pages").textContent = `${ed.page + 1} of ${doc.pageCount}`;
    $("w-prev").disabled = ed.page <= 0;
    $("w-next").disabled = ed.page >= doc.pageCount - 1;
    const mode = doc.pageModes[String(ed.page)] || CFG.occlusion_mode;
    for (const b of document.querySelectorAll("[data-mode]")) { b.classList.toggle("on", b.dataset.mode === mode); b.disabled = ro; }
  }
  const st = $("w-stage");
  if (!gesture) setCursor(restingCursor());
  st.classList.toggle("ro", ro);
}

// ------------------------------------------------------------------ popovers and menus

let openPop = null;
function closePops() {
  for (const id of ["w-pop-notes", "w-pop-decks", "w-pop-sub"]) $(id)?.classList.add("hidden");
  if (!openPop) return;
  if (openPop.id === "w-pop-title") saveTitle();
  openPop.classList.add("hidden");
  openPop = null;
}
function popUnder(pop, anchor, align = "left") {
  closePops();
  pop.classList.remove("hidden");
  const a = anchor.getBoundingClientRect(), w = pop.offsetWidth, vw = window.innerWidth;
  let left = align === "right" ? a.right - w : align === "center" ? a.left + a.width / 2 - w / 2 : a.left;
  left = Math.max(8, Math.min(vw - w - 8, left));
  pop.style.left = `${left}px`;
  pop.style.top = `${a.bottom + 6}px`;
  openPop = pop;
}

// A menu item: the label, then its shortcut the way the add-on's menus show it
function menuItem(label, { key = "", inline = "", on, disabled = false, check = null, sub = false } = {}) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "w-item" + (check !== null ? " w-checkable" : "");
  const parts = [];
  if (check !== null) parts.push(`<span class="w-check">${check ? '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.5l2.3 2.3 4.7-5.3"/></svg>' : ""}</span>`);
  parts.push(`<span class="w-item-name"></span>`);
  if (key) parts.push(`<span class="w-k w-key"></span>`);
  if (sub) parts.push('<svg class="w-sub-arrow" viewBox="0 0 8 10" aria-hidden="true"><path d="M2 1.5L6 5l-4 3.5"/></svg>');
  b.innerHTML = parts.join("");
  const name = b.querySelector(".w-item-name");
  name.textContent = label;
  if (inline) { const k = document.createElement("span"); k.className = "w-key"; k.textContent = inline; name.append(k); }
  if (key) b.querySelector(".w-k").textContent = key;
  b.disabled = disabled;
  if (on) b.addEventListener("click", () => { closePops(); on(); syncBar(); });
  return b;
}
const sep = () => Object.assign(document.createElement("div"), { className: "w-sep" });
const KEY = (k) => (isMac ? k.replace("Ctrl ", "\u2318") : k.replace("Ctrl ", "Ctrl+"));

// _fill_recent_menu: Open PDF, then the eight most recent PDFs with their box counts
async function showOpenMenu() {
  const menu = $("w-open-menu");
  menu.textContent = "";
  menu.append(menuItem("Open PDF", { key: KEY("Ctrl O"), on: pickFile }));
  const docs = (await idb.all()).sort((a, b) => b.updatedAt - a.updatedAt);
  const mine = new Set(docs.map((d) => d.sent?.id).filter(Boolean));
  const remote = serverDecks.filter((s) => s.status === "waiting" && !mine.has(s.id));
  const count = (d) => {
    const src = ed.doc?.id === d.id ? ed.doc : d;
    return Object.values(src.boxes || {}).reduce((n, l) => n + (l?.length || 0), 0);
  };
  const rows = [
    ...docs.slice(0, 8).map((d) => ({ d, name: d.title || d.name, n: count(d), k: statusOf(ed.doc?.id === d.id ? ed.doc : d), go: () => { if (ed.doc?.id !== d.id) openDoc(d.id); } })),
    ...remote.map((s) => ({ name: s.title, k: "From Another Device", go: () => openRemote(s) })),
  ];
  if (rows.length) menu.append(sep());
  for (const r of rows) {
    const label = r.n === undefined ? r.name : `${r.name}  (${r.n} box${r.n !== 1 ? "es" : ""})`;
    menu.append(menuItem(label, { key: r.k, on: r.go }));
  }
  menu.append(sep());
  menu.append(menuItem("Leave Feedback", { on: () => import("/assets/make/feedback.js").then((m) => m.openFeedback(editor, $("w-open"))).catch(() => toast("Couldn't open the feedback form")) }));
  if (ed.doc) {
    const rm = menuItem("Remove This PDF", {});
    rm.id = "w-remove";
    rm.addEventListener("click", removeDoc);
    menu.append(rm);
  }
  popUnder($("w-pop-open"), $("w-open"));
}

async function removeDoc() {
  const doc = ed.doc, btn = $("w-remove");
  if (!doc) return;
  const name = btn.querySelector(".w-item-name");
  if (!btn.dataset.armed) {
    btn.dataset.armed = "1";
    name.textContent = "Remove This PDF?";
    setTimeout(() => { delete btn.dataset.armed; name.textContent = "Remove This PDF"; }, 3000);
    return;
  }
  closePops();
  try {
    if (doc.sent && user) await api(`/v1/web/decks/${enc(doc.sent.id)}`, { method: "DELETE", user }).catch((e) => { if (e.status !== 404) throw e; });
  } catch (e) { toast(e.message); return; }
  await idb.del(doc.id);
  serverDecks = serverDecks.filter((s) => s.id !== doc.sent?.id);
  closeDoc();
}

function closeDoc() {
  commitEdit();
  if (ed.pdf) closePdf(ed.pdf);
  ed.pdf = null; ed.doc = null; ed.sel.clear(); ed.annots = []; ed.armed = false;
  $("w-page").classList.add("hidden");
  $("w-rail").classList.add("hidden");
  $("w-rail").textContent = "";
  $("w-empty").classList.remove("hidden");
  $("w-textbar").classList.add("hidden");
  document.title = "PDF Occlusion Web";
  history.replaceState(null, "", location.pathname);
  for (const fn of slideHooks) fn();
  syncBar();
}

// The lecture popover: name, deck, notes PDF
function showTitle() {
  const d = ed.doc, ro = readOnly();
  $("w-f-title").value = d.title;
  $("w-f-deck").value = d.deck;
  syncNotesBtn();
  $("w-f-title").disabled = $("w-f-deck").disabled = $("w-deck-caret").disabled = ro;
  popUnder($("w-pop-title"), $("w-title"));
  for (const f of [$("w-f-title"), $("w-f-deck")]) f.setSelectionRange?.(0, 0);   // a long name from its start
}
function syncNotesBtn() {
  const d = ed.doc;
  let name = d?.notesName || "";
  if (name.length > 28) name = name.slice(0, 27) + "\u2026";
  $("w-notes-name").textContent = name || "Choose";
  $("w-notes-btn").disabled = !d || !!d.sent;     // the notes PDF goes up with the first send only
}
const rememberedDecks = () => JSON.parse(localStorage.getItem("po-make-decks") || "[]");
function saveTitle() {
  if (!ed.doc || readOnly()) return;
  const title = $("w-f-title").value.trim() || ed.doc.name.replace(/\.pdf$/i, "");
  const deck = $("w-f-deck").value.split("::").map((s) => s.trim()).filter(Boolean).join("::");
  if (title === ed.doc.title && deck === ed.doc.deck) return;
  ed.doc.title = title;
  ed.doc.deck = deck;
  if (deck) {
    localStorage.setItem("po-make-deck", deck);
    localStorage.setItem("po-make-decks", JSON.stringify([deck, ...rememberedDecks().filter((n) => n !== deck)].slice(0, 30)));
  }
  document.title = title;
  changed({ boxes: false });
}

// the deck field's list: the deck names used here before (there is no deck list in a browser)
function showDeckMenu() {
  const pop = $("w-pop-decks"), menu = $("w-decks-menu");
  if (!pop.classList.contains("hidden")) { pop.classList.add("hidden"); return; }
  menu.textContent = "";
  const names = rememberedDecks();
  for (const n of names.length ? names : ["Default"]) {
    const it = menuItem(n, {});
    it.addEventListener("click", () => { $("w-f-deck").value = n; pop.classList.add("hidden"); $("w-f-deck").focus(); });
    menu.append(it);
  }
  const a = $("w-f-deck").getBoundingClientRect();
  pop.classList.remove("hidden");
  pop.style.left = `${a.left}px`;
  pop.style.top = `${a.bottom + 2}px`;
  pop.style.minWidth = `${a.width}px`;
}

// _fill_notes_pdf_menu: Choose or Replace, Open, Remove
function showNotesMenu() {
  const pop = $("w-pop-notes"), menu = $("w-notes-menu"), d = ed.doc;
  if (!pop.classList.contains("hidden")) { pop.classList.add("hidden"); return; }
  menu.textContent = "";
  const choose = menuItem(d.notes ? "Replace" : "Choose", {});
  choose.addEventListener("click", () => { pop.classList.add("hidden"); $("w-notes-file").click(); });
  const open = menuItem("Open", { disabled: !d.notes });
  open.addEventListener("click", () => { pop.classList.add("hidden"); const url = URL.createObjectURL(d.notes); window.open(url, "_blank"); setTimeout(() => URL.revokeObjectURL(url), 60_000); });
  const remove = menuItem("Remove", { disabled: !d.notes });
  remove.addEventListener("click", () => { pop.classList.add("hidden"); d.notes = null; d.notesName = ""; syncNotesBtn(); changed({ boxes: false }); });
  menu.append(choose, open, remove);
  const a = $("w-notes-btn").getBoundingClientRect();
  pop.classList.remove("hidden");
  pop.style.left = `${a.left}px`;
  pop.style.top = `${a.bottom + 2}px`;
  pop.style.minWidth = `${a.width}px`;
}

function showZoom() {
  $("w-zoom-slider").value = pyRound(ed.zoom * 100);
  sliderFill();
  popUnder($("w-pop-zoom"), $("w-zoom"), "center");
}
function sliderFill() { const s = $("w-zoom-slider"); s.style.setProperty("--p", `${((s.value - s.min) / (s.max - s.min)) * 100}%`); }

// The add-on asks for waiting decks when Anki starts and every 15 minutes
const ON_ITS_WAY = "Your cards will appear in Anki within 15 minutes, or when you restart it.";
// for a deck that is still waiting after that: the add-on fetches decks from this release on
const NEEDS_ADDON = "Needs PDF Occlusion 2026.12.21 or later in Anki. Update it with Tools > Add-ons > Check for Updates, then restart Anki.";

// The signed-in account, and whether an Anki is signed in to it: decks go to
// the Anki of the same account, so sending waits until one is.
let account = null;     // { uid, email, linked }
async function checkAccount() {
  if (!user) { account = null; return null; }
  const me = await api("/v1/me", { user });
  account = { uid: user.uid, email: me.email || user.email || "", linked: (me.devices || []).length > 0 };
  return account;
}
const waitingNote = (sent) => (Date.now() - (sent.at || serverDecks.find((s) => s.id === sent.id)?.created_at || Date.now()) > 30 * 60_000 ? NEEDS_ADDON : ON_ITS_WAY);
const NEEDS_LINK = "Send to Anki needs the PDF Occlusion add-on, signed in with the same Google account. Download Deck works without it.";
const UNLINKED = (email) => `${email || "This account"} isn't linked to Anki yet. In Anki, open PDF Occlusion, click Generate, then Sign In and choose this same Google account.`;

function showCreate() {
  const sent = ed.doc.sent, btn = $("w-send");
  const acct = user && account?.uid === user.uid ? account : null;
  if (user && !acct) checkAccount().then(() => { if (openPop?.id === "w-pop-create") showCreate(); }, () => {});
  btn.disabled = false;
  $("w-switch").classList.toggle("hidden", !user);
  if (!user) btn.innerHTML = `${G_ICON}Sign In to Send to Anki`;
  else if (!acct) { btn.textContent = "Checking Your Account…"; btn.disabled = true; }
  else if (!acct.linked) btn.textContent = "Send to Anki";
  else if (readOnly()) { btn.textContent = "In Anki"; btn.disabled = true; }
  else if (sent?.status === "waiting" && !sent.dirty) { btn.textContent = "Waiting for Anki"; btn.disabled = true; }
  else if (sent?.status === "waiting") btn.textContent = "Send Changes";
  else btn.textContent = "Send to Anki";
  // without a linked Anki, sending can't work yet: say so before sign-in, and put the deck file first
  const fileFirst = !user || (!!acct && !acct.linked);
  btn.parentElement.classList.toggle("file-first", fileFirst);
  btn.className = fileFirst ? "w-secondary" : "w-primary";
  $("w-download").className = fileFirst ? "w-primary" : "w-secondary";
  $("w-get").classList.toggle("hidden", !fileFirst);
  $("w-create-status").textContent = !user ? NEEDS_LINK : !acct ? "" : !acct.linked ? UNLINKED(acct.email)
    : sent?.status === "waiting" ? `${waitingNote(sent)} Signed in as ${acct.email}.` : readOnly() ? IN_ANKI : `Signed in as ${acct.email}`;
  $("w-create-status").classList.toggle("warn", fileFirst);
  $("w-create-status").classList.remove("err");
  $("w-download").disabled = false;
  popUnder($("w-pop-create"), $("w-create"), "right");
}

// _context_menu: the box menu, or Select All and Paste on the slide itself
function contextMenu(sp, cx, cy) {
  const clicked = boxAt(sp), ro = readOnly();
  const menu = $("w-context-menu");
  menu.textContent = "";
  if (clicked) {
    if (!ed.sel.has(clicked)) ed.sel = new Set([clicked]);
    draw();
    const sel = [...ed.sel];
    menu.append(menuItem([...sel].some((b) => b.note) ? "Edit Note" : "Add Note", { inline: "  (N)", on: editNoteSelected, disabled: ro }));
    const region = expandToGroups(ed.sel), modes = new Set([...region].map((b) => b.mode ?? null));
    const modeItem = menuItem("Occlusion Mode", { sub: true, disabled: ro });
    const subItems = [["Slide Default", null], ["Hide All, Show One", "ao"], ["Hide One, Show One", "oa"]].map(([label, value]) =>
      menuItem(label, { check: modes.size === 1 && modes.has(value), on: () => setModeSelected(value) }));
    const openSub = () => {
      const sub = $("w-pop-sub"), sm = $("w-sub-menu");
      sm.textContent = "";
      sm.append(...subItems);
      sub.classList.remove("hidden");
      const a = modeItem.getBoundingClientRect(), w = sub.offsetWidth, h = sub.offsetHeight;
      let left = a.right + 2;
      if (left + w > window.innerWidth - 8) left = a.left - w - 2;
      sub.style.left = `${Math.max(8, left)}px`;
      sub.style.top = `${Math.max(8, Math.min(a.top - 6, window.innerHeight - h - 8))}px`;
      modeItem.classList.add("open");
    };
    modeItem.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") openSub(); });
    modeItem.addEventListener("click", openSub);
    menu.append(modeItem);
    if (sel.some((b) => b.angle)) menu.append(menuItem("Reset Rotation", { on: resetRotationSelected, disabled: ro }));
    menu.append(sep());
    menu.append(menuItem("Copy", { inline: "  (Ctrl+C)", on: copySelected }));
    menu.append(menuItem(`Remove Box${sel.length > 1 ? "es" : ""}`, { inline: "  (Del)", on: deleteSelected, disabled: ro }));
    menu.append(sep());
    menu.append(menuItem("Group Selected", { inline: "  (G)", on: groupSelected, disabled: ro || sel.length < 2 }));
    menu.append(menuItem("Ungroup Selected", { inline: "  (U)", on: ungroupSelected, disabled: ro || !sel.some((b) => b.group != null) }));
    if (clicked.group != null) {
      menu.append(sep());
      const gid = clicked.group;
      menu.append(menuItem(`Select All in Group ${gid + 1}`, { on: () => selectGroup(gid) }));
    }
    for (const el of menu.querySelectorAll(".w-item")) if (el !== modeItem) el.addEventListener("pointerenter", () => { $("w-pop-sub").classList.add("hidden"); modeItem.classList.remove("open"); });
  } else {
    menu.append(menuItem("Select All", { inline: "  (Ctrl+A)", on: selectAll, disabled: !boxesHere().length }));
    menu.append(menuItem("Paste", { inline: "  (Ctrl+V)", on: paste, disabled: ro || !ed.clip.length }));
    menu.append(sep());
    menu.append(menuItem("Crop Cards to Area", { on: armCrop, disabled: ro }));
    const crop = cropAt(sp);
    if (crop) menu.append(menuItem("Remove Crop", { on: () => removeCrop(crop), disabled: ro }));
  }
  const pop = $("w-pop-context");
  closePops();
  pop.classList.remove("hidden");
  pop.style.left = `${Math.max(8, Math.min(cx, window.innerWidth - pop.offsetWidth - 8))}px`;
  pop.style.top = `${Math.max(8, Math.min(cy, window.innerHeight - pop.offsetHeight - 8))}px`;
  openPop = pop;
}

// ------------------------------------------------------------------ send and download

// "Load failed" (Safari), "Failed to fetch" (Chrome): the request never got an answer
const OFFLINE = "Couldn't reach PDF Occlusion. Check your internet connection and try again.";
const plain = (e) => (e instanceof TypeError ? Object.assign(new Error(OFFLINE), { network: true }) : e);

// Safe to repeat (same file, same place), so a dropped connection or a server
// hiccup is tried again: four tries over about 15 seconds.
async function retried(fn) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e0) {
      const e = plain(e0);
      const again = e.network || e.status >= 500 || e.status === 429;
      if (!again || i >= 3) throw e;
      await new Promise((ok) => setTimeout(ok, 1000 * 2 ** i));
    }
  }
}

async function putFile(id, kind, blob) {
  const bytes = await bytesOf(blob);
  return retried(async () => {
    const res = await fetch(`${API}/v1/web/decks/${enc(id)}/file/${kind}`, {
      method: "PUT", body: bytes, headers: { authorization: `Bearer ${await user.getIdToken()}`, "content-type": "application/pdf" },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error || `Upload failed (${res.status})`); e.status = res.status; throw e; }
    return data;
  });
}

// everything the add-on's session would hold for this deck, in its own format
function deckBody(doc) {
  commitEdit();
  const s = serialDoc(doc);
  return { title: doc.title, deck: doc.deck || "Default", boxes: s.boxes, page_modes: doc.pageModes, annotations: s.annotations, cloze_cards: doc.clozeCards || {}, crops: doc.crops || {} };
}

async function send(again = false) {
  const status = $("w-create-status"), btn = $("w-send");
  status.classList.remove("err");
  if (!user) { try { await signIn(); } catch (e) { status.textContent = e.message; status.classList.add("err"); } return; }
  // only to an account an Anki is signed in to (checked fresh each time)
  try { await checkAccount(); } catch (e) { status.textContent = plain(e).message; status.classList.add("err"); return; }
  if (!account.linked) { showCreate(); return; }
  saveTitle();
  const doc = ed.doc;
  btn.disabled = true;
  btn.textContent = "Sending…";
  status.textContent = "";
  try {
    const body = deckBody(doc);
    if (!doc.sent) {
      const r = await api("/v1/web/decks", { method: "POST", user, body: {
        ...body, pdf_name: doc.name, notes_name: doc.notes ? doc.notesName : null, page_count: doc.pageCount,
        render_scale: SCALE, slides_bytes: doc.pdf.size, notes_bytes: doc.notes ? doc.notes.size : 0,
      } });
      doc.sent = { id: r.id, status: "uploading", dirty: false };
      save();
    }
    if (doc.sent.status === "uploading") {
      await putFile(doc.sent.id, "slides", doc.pdf);
      const r = doc.notes ? await putFile(doc.sent.id, "notes", doc.notes) : { status: "waiting" };
      doc.sent.status = r.status;
      doc.sent.at = Date.now();
    } else {
      await retried(() => api(`/v1/web/decks/${enc(doc.sent.id)}`, { method: "PUT", user, body }));
    }
    doc.sent.dirty = false;
    save();
    btn.textContent = "Waiting for Anki";
    status.textContent = `Sent. ${waitingNote(doc.sent)}`;
    syncBar();
  } catch (e0) {
    const e = plain(e0);
    if (e.status === 409 && doc.sent) { doc.sent.status = "in_anki"; save(); syncBar(); draw(); }
    // sent from another account, or cleared on the server: send it afresh, once
    if (e.status === 404 && doc.sent) { doc.sent = null; save(); if (!again) return send(true); }
    status.textContent = e.message;
    status.classList.add("err");
    btn.disabled = readOnly();
    btn.textContent = doc.sent?.status === "waiting" ? "Send Changes" : readOnly() ? "In Anki" : "Send to Anki";
  }
}

let sqlP = null;
function sqljs() {
  if (!sqlP) {
    sqlP = new Promise((ok, no) => {
      const s = document.createElement("script");
      s.src = `${VENDOR}/sqljs/sql-wasm-browser.js`;
      s.onload = () => window.initSqlJs({ locateFile: () => `${VENDOR}/sqljs/sql-wasm-browser.wasm` }).then(ok, no);
      s.onerror = () => { sqlP = null; no(new Error("Couldn't load the deck maker.")); };
      document.head.append(s);
    });
  }
  return sqlP;
}

async function download() {
  const btn = $("w-download"), status = $("w-create-status");
  btn.disabled = true;
  status.textContent = "";
  status.classList.remove("err", "warn");
  saveTitle();
  const doc = ed.doc;
  try {
    const body = deckBody(doc);
    const [SQL, { zipSync }] = await Promise.all([sqljs(), import(`${VENDOR}/fflate/fflate.mjs`)]);
    // the slides that make cards: boxes, or cloze cards, written onto the slide as it looks
    const want = [...new Set([...Object.keys(body.boxes), ...Object.keys(body.cloze_cards).filter((k) => body.cloze_cards[k]?.length)])].map(Number).sort((a, b) => a - b);
    const pages = [];
    const c = document.createElement("canvas");
    for (const [n, i] of want.entries()) {
      status.textContent = `Making Deck ${Math.round((n / want.length) * 100)}%`;
      const [w, h] = await pageImage(i, c);
      const toPng = async (cv) => new Uint8Array(await (await new Promise((ok) => cv.toBlob(ok, "image/png"))).arrayBuffer());
      const png = await toPng(c), crops = body.crops[String(i)] || [];
      // cut now, while this slide is the one on the canvas
      const cut = new Map();
      for (const r of crops.map((k) => apkg.cropRect(k, w, h)).filter(Boolean)) {
        const part = document.createElement("canvas");
        [part.width, part.height] = [r[2], r[3]];
        part.getContext("2d").drawImage(c, -r[0], -r[1]);
        cut.set(String(r), await toPng(part));
        part.width = part.height = 0;
      }
      pages.push({ index: i, width: w, height: h, png, boxes: body.boxes[String(i)] || [], mode: doc.pageModes[String(i)] || CFG.occlusion_mode, annotations: body.annotations[String(i)] || [], crops, cropPng: (r) => cut.get(String(r)) });
    }
    c.width = c.height = 0;
    const { bytes } = await buildApkg({ id: doc.id, title: doc.title, deck: doc.deck || "Default", pageCount: doc.pageCount, clozeCards: body.cloze_cards }, pages, { SQL, zipSync });
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(doc.title || "Deck").replace(/[\\/:*?"<>|]+/g, " ").trim()}.apkg`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    status.textContent = "Downloaded";
    window.poTrack?.("deck_downloaded", { cards: totalCards(doc), pages: doc.pageCount });
  } catch (e) {
    status.textContent = e.message || "Couldn't make the deck.";
    status.classList.add("err");
  }
  btn.disabled = false;
}

// ------------------------------------------------------------------ Cloze and Generate (cloze.js, generate.js)

// What those modules reach the editor through. They keep to this and to
// their own markup; everything else here is the editor's.
const slideHooks = new Set();
export const editor = {
  get doc() { return ed.doc; },
  get pdf() { return ed.pdf; },
  get page() { return ed.page; },        // 0-based slide on show
  get size() { return ed.size; },        // [w, h] of that slide in px at SCALE
  get user() { return user; },
  get readOnly() { return readOnly(); },
  get annotations() { return ed.annots; },   // text written on the slide on show (annotation dicts)
  SCALE, api, API, signIn,
  goTo,                                  // goTo(i) shows slide i
  renderPage: (i, canvas, scale = SCALE) => renderPage(ed.pdf, i, canvas, scale),
  pageImage: (i, canvas) => pageImage(i, canvas),   // the slide at SCALE with its text drawn on (_page_image)
  drawAnnotation, layoutAnnotation,      // the add-on's draw_annotation and layout_annotation
  selectWords, clearWords,               // selecting the slide's own text (while the text card panel is open)
  get selectingWords() { return ed.tool === "words"; },
  words: () => [ed.words, ed.wordSel],   // [lines, selection] for slidetext.js
  wordsRect: () => {                     // the selection, in the slide's place in the stage
    const r = T.highlight(ed.words, ed.wordSel), k = ed.k;
    return { left: ed.ox + Math.min(...r.map((b) => b[0])) * k, top: ed.oy + Math.min(...r.map((b) => b[1])) * k, right: ed.ox + Math.max(...r.map((b) => b[2])) * k, bottom: ed.oy + Math.max(...r.map((b) => b[3])) * k };
  },
  remember: () => pushUndo(),            // call before a change to this slide's boxes, so Ctrl Z undoes it
  changed,                               // call after a change to doc (saves, recounts, repaints the thumb)
  redraw: () => {
    if (ed.doc && ed.page >= 0) {
      const list = ed.doc.boxes[String(ed.page)];
      if (list) ed.doc.boxes[String(ed.page)] = list.map((b) => (b.id && "angle" in b && "label" in b ? b : fromDict(b)));
      const keep = new Set([...ed.sel].map((b) => b.id));
      ed.sel = new Set(boxesHere().filter((b) => keep.has(b.id)));
    }
    draw(); for (let i = 0; i < (ed.doc?.pageCount || 0); i++) paintThumb(i); syncBar();
  },
  refit: () => { if (ed.doc && ed.size[0]) { if (ed.fitted) fitView(); else place(); } },
  toast,
  stage: () => $("w-stage"),
  onSlide: (fn) => slideHooks.add(fn),   // fn() after the slide on show or the PDF changes
  panel: (name) => loadPanel(name),       // the cloze or generate module, the one copy openPanel uses
};

const panels = {};
const loadPanel = async (name) => (panels[name] ||= await import(`/assets/make/${name}.js?v=${document.querySelector('script[src*="make.js"]').src.split("v=")[1] || ""}`));
async function openPanel(name) {
  if (!ed.doc) return;
  closePops();
  try {
    await loadPanel(name);
    panels[name].toggle(editor);
  } catch (e) { toast(e.message || "Couldn't open that."); }
  syncBar();
}

// ------------------------------------------------------------------ wiring

function pickFile() { closePops(); $("w-file").click(); }

function wire() {
  for (const el of document.querySelectorAll("[data-icon]")) el.insertAdjacentHTML("afterbegin", icon(el.dataset.icon));
  for (const el of document.querySelectorAll("[data-mode]")) el.innerHTML = modeIcon(el.dataset.mode);
  buildTextbar();

  // the window's buttons never take focus, so the keys keep reaching the slide (NoFocus)
  for (const b of document.querySelectorAll(".w-top button:not(#w-title), .w-float button")) b.addEventListener("mousedown", (e) => e.preventDefault());

  // Home: the last edit is saved before leaving
  $("w-home").addEventListener("click", (e) => {
    if (!savePending) return;
    e.preventDefault();
    save().finally(() => { location.href = "/"; });
  });
  window.addEventListener("pagehide", () => { if (savePending) save(); });

  const file = $("w-file");
  $("w-empty-open").addEventListener("click", pickFile);
  file.addEventListener("change", () => { addFile(file.files[0]); file.value = ""; });
  $("w-open").addEventListener("click", () => { if (openPop?.id === "w-pop-open") closePops(); else showOpenMenu(); });
  document.addEventListener("dragover", (e) => e.preventDefault());
  document.addEventListener("drop", (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) addFile(f); });

  $("w-rail-btn").addEventListener("click", () => toggleRail());
  // phones have no slides button in the top bar: the page count opens the list
  $("w-pages").addEventListener("click", () => { if (matchMedia("(max-width: 760px)").matches) toggleRail(); });
  $("w-title").addEventListener("click", () => { if (openPop?.id === "w-pop-title") closePops(); else showTitle(); });
  $("w-pop-title").addEventListener("submit", (e) => { e.preventDefault(); closePops(); });
  // the lecture name follows the field as it is typed
  $("w-f-title").addEventListener("input", () => {
    if (!ed.doc || readOnly()) return;
    $("w-title-text").textContent = $("w-f-title").value.trim() || ed.doc.title || ed.doc.name;
  });
  $("w-notes-btn").addEventListener("click", showNotesMenu);
  $("w-deck-caret").addEventListener("click", showDeckMenu);
  const notes = $("w-notes-file");
  notes.addEventListener("change", () => {
    const f = notes.files[0];
    notes.value = "";
    if (!f || !ed.doc) return;
    const d = ed.doc;
    pickedPdf(f).then((b) => {
      d.notes = b; d.notesName = f.name;
      syncNotesBtn();
      changed({ boxes: false });
    }, (e) => toast(e.message));
  });

  for (const b of document.querySelectorAll("[data-tool]")) {
    b.addEventListener("click", () => (b.dataset.tool === "detect" ? armDetect() : setTool(b.dataset.tool)));
  }
  for (const b of document.querySelectorAll("[data-cloze]")) b.addEventListener("click", () => openPanel("cloze"));
  $("w-generate").addEventListener("click", () => openPanel("generate"));
  for (const b of document.querySelectorAll("[data-mode]")) b.addEventListener("click", () => setMode(b.dataset.mode));
  $("w-prev").addEventListener("click", () => goTo(ed.page - 1));
  $("w-next").addEventListener("click", () => goTo(ed.page + 1));
  $("w-zoom").addEventListener("click", () => { if (openPop?.id === "w-pop-zoom") closePops(); else showZoom(); });
  $("w-zoom-slider").addEventListener("input", (e) => { sliderFill(); zoomAt(Number(e.target.value) / 100); });
  $("w-fit").addEventListener("click", () => { closePops(); fitView(); });
  $("w-fit").querySelector(".w-k").textContent = KEY("Ctrl 0");
  $("w-create").addEventListener("click", () => { if (openPop?.id === "w-pop-create") closePops(); else showCreate(); });
  $("w-send").addEventListener("click", () => send());
  $("w-switch").addEventListener("click", async () => {
    const status = $("w-create-status");
    // signing in again is the next click (a sign-in window not opened by a click is blocked)
    try { await signOut(); account = null; } catch (e) { status.textContent = e.message; status.classList.add("err"); }
  });
  $("w-download").addEventListener("click", download);

  const ta = $("w-editor");
  ta.addEventListener("input", onEditorInput);
  ta.addEventListener("keydown", onEditorKey);
  ta.addEventListener("blur", () => { if (ed.editing) commitEdit(); });

  // a press outside an open popover closes it; a press on its button toggles it
  document.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".w-pop")) return;
    if (openPop && e.target.closest("button") && openPop.dataset.for === e.target.closest("button").id) return;
    closePops();
  }, true);

  const stage = $("w-stage");
  stage.addEventListener("pointerdown", onDown);
  stage.addEventListener("pointermove", onMove);
  stage.addEventListener("pointerup", onUp);
  stage.addEventListener("pointercancel", onUp);
  stage.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !pointers.size) setCursor("default"); });
  stage.addEventListener("contextmenu", (e) => e.preventDefault());
  stage.addEventListener("wheel", onWheel, { passive: false });
  for (const t of ["gesturestart", "gesturechange"]) document.addEventListener(t, (e) => e.preventDefault());
  // the stage changes size with the window and with the panels beside it: a
  // fitted slide is fitted again, any other stays where it is (_resize_timer)
  let stageW = 0, stageH = 0;
  new ResizeObserver(() => {
    const r = stageRect();
    if (Math.abs(r.width - stageW) < 1 && Math.abs(r.height - stageH) < 1) return;
    stageW = r.width; stageH = r.height;
    if (!ed.doc || !ed.size[0]) return;
    if (ed.fitted) fitView(); else place();
  }).observe(stage);
  let wasNarrow = narrow();
  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    if (narrow() !== wasNarrow) { wasNarrow = narrow(); toggleRail(railOn()); return; }
    // a fitted slide is fitted again once the window settles (_resize_timer)
    clearTimeout(resizeTimer);
    if (ed.doc && ed.size[0]) { place(); if (ed.fitted) resizeTimer = setTimeout(fitView, 80); }
  });

  // the add-on's shortcuts: the dialog's QShortcuts and the canvas's keyPressEvent
  document.addEventListener("keydown", (e) => {
    const typing = e.target.closest("input, textarea, [contenteditable]");
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    if (e.key === "Escape") {
      if (typing) { if (e.target.closest(".w-pop")) closePops(); return; }
      if (openPop || !$("w-pop-notes").classList.contains("hidden")) { closePops(); return; }
      if (!$("w-note-dlg").classList.contains("hidden")) return;
      if (ed.annotSel) { ed.annotSel = null; draw(); return; }
      if (ed.armed) { cancelScan(); return; }
      if (ed.wordSel.length) { clearWords(); return; }
      if (ed.sel.size) { ed.sel = new Set(); draw(); syncBar(); }
      return;
    }
    if (typing || !$("w-note-dlg").classList.contains("hidden")) return;
    if (mod && k === "o") { e.preventDefault(); pickFile(); return; }
    if (!ed.doc) return;
    if (mod && e.shiftKey && k === "v") { e.preventDefault(); openPanel("cloze"); return; }
    if (mod && k === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
    else if (mod && k === "y") { e.preventDefault(); redo(); }
    else if (mod && k === "c" && ed.wordSel.length) {
      e.preventDefault();
      if (e.shiftKey) panels.cloze?.take("cloze");
      else navigator.clipboard?.writeText(T.selectedText(ed.words, ed.wordSel)).catch(() => {});
    } else if (mod && k === "c") copySelected();
    else if (mod && k === "v") { e.preventDefault(); paste(); }
    else if (mod && k === "a") { e.preventDefault(); selectAll(); }
    else if (mod && k === "0") { e.preventDefault(); fitView(); }
    else if (mod && (k === "=" || k === "+")) { e.preventDefault(); zoomIn(); }
    else if (mod && k === "-") { e.preventDefault(); zoomOut(); }
    else if (mod || e.altKey) return;
    else if (e.key.startsWith("Arrow")) { e.preventDefault(); handleArrow(e.key, e.shiftKey); }
    else if (e.key === "PageDown") { e.preventDefault(); goTo(ed.page + 1); }
    else if (e.key === "PageUp") { e.preventDefault(); goTo(ed.page - 1); }
    else if ((e.key === "Delete" || e.key === "Backspace") && ed.tool === "text" && ed.annotSel) { e.preventDefault(); if (!readOnly()) deleteAnnot(); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); deleteSelected(); }
    else if (k === "g" && ed.sel.size) groupSelected();
    else if (k === "u" && ed.sel.size) ungroupSelected();
    else if (k === "n" && ed.sel.size) editNoteSelected();
    else if (readOnly()) return;
    else if (k === "d") setTool("draw");
    else if (k === "v") setTool("select");
    else if (k === "t") setTool("text");
    else if (k === "f") armDetect();
    else if (k === "p") togglePeek();
    else return;
    syncBar();
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) { commitEdit(); save(); } else checkSent(); });
  setInterval(checkSent, 10_000);
}

wire();
// the add-on's hover cards on the top bar and the stage's controls (hover.js)
if (window.matchMedia("(hover: hover)").matches) import("/assets/make/hover.js").then((m) => m.installAll?.()).catch(() => {});
syncBar();
watchUser(async (u) => {
  user = u;
  await refreshServer();
  if (openPop?.id === "w-pop-create") showCreate();
});
// A PDF picked on the front page, left in this browser's storage (build.py, home).
function takeHandoff() {
  if (location.hash !== "#open") return Promise.resolve(null);
  history.replaceState(null, "", location.pathname + location.search);
  return new Promise((ok) => {
    const r = indexedDB.open("po-handoff", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("file");
    r.onerror = () => ok(null);
    r.onsuccess = () => {
      const tx = r.result.transaction("file", "readwrite"), st = tx.objectStore("file"), got = st.get("pdf");
      st.delete("pdf");
      const done = (v) => { r.result.close(); ok(v); };
      tx.oncomplete = () => done(got.result ? new File([got.result.bytes], got.result.name, { type: "application/pdf" }) : null);
      tx.onerror = tx.onabort = () => done(null);
    };
  });
}
// open that, or what was open last, as the add-on reopens its last session
const start = new URLSearchParams(location.search).get("doc");
const picked = await takeHandoff();
if (picked) addFile(picked);
else (start ? Promise.resolve(start) : idb.all().then((docs) => docs.sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id))
  .then((id) => { if (id && !ed.doc) openDoc(id); })
  .catch(() => {});
