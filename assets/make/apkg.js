// An Anki deck file (.apkg) made in the browser, so AnkiMobile and AnkiDroid
// can import a deck with no computer. Every card comes out as the add-on's
// Create All Cards makes it: this is a line-by-line port of the add-on's
// card_builder (create_occlusion_notes, _make_masks and friends, and
// create_cloze_notes), down to how Python prints each number in a mask, and
// the note types are the add-on's own and Anki's stock Cloze (notetype.js,
// written from the add-on by tools/notetype_from_addon.py).
//
// Boxes and cloze cards go through the same checks the server and the
// add-on's web_inbox apply to a deck sent to Anki (canonBox, canonCloze), so
// the two routes start from the same data.
//
// Legacy collection format (schema 11, collection.anki2), which every Anki
// client imports. Notes keep a GUID made from the document and the card's
// session key, so downloading again after an edit updates the same notes
// instead of adding new ones.
//
// tools/apkg_parity.mjs + tools/apkg_parity.py check the output against the
// add-on itself.

import { NOTETYPE } from "./notetype.js";

// Fixed so every deck from the website shares one note type of each kind.
export const NOTETYPE_ID = 1766300000000;
export const CLOZE_NOTETYPE_ID = 1766300000001;
export const BASIC_NOTETYPE_ID = 1766300000002;

// ------------------------------------------------------- Python's printing
//
// The masks are text, and the add-on writes their numbers with Python's
// str() and format(x, "g"). JS prints floats differently ("1" for 1.0, more
// digits than %g), so these do it Python's way, exactly.

// The exact decimal value of a double: digits (BigInt) × 10^-scale.
function exactDecimal(x) {
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, Math.abs(x));
  const hi = dv.getUint32(0), lo = dv.getUint32(4);
  const bexp = (hi >>> 20) & 0x7ff;
  let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let e2;
  if (bexp === 0) e2 = -1074;
  else { mant |= 1n << 52n; e2 = bexp - 1075; }
  if (e2 >= 0) return { digits: mant << BigInt(e2), scale: 0 };
  return { digits: mant * 5n ** BigInt(-e2), scale: -e2 };
}

// Round digits × 10^-scale half-to-even so that only `keep` digits remain
// after the decimal point (keep may be negative). Returns {digits, scale: keep}.
function roundHalfEven({ digits, scale }, keep) {
  if (scale <= keep) return { digits: digits * 10n ** BigInt(keep - scale), scale: keep };
  const div = 10n ** BigInt(scale - keep);
  let q = digits / div;
  const r = digits % div, half = div / 2n;
  if (r > half || (r === half && (div % 2n === 0n) && q % 2n === 1n)) q += 1n;
  return { digits: q, scale: keep };
}

// Python str(float) / repr(float): shortest round-trip digits (the same ones
// JS picks), laid out Python's way.
export function pyFloat(x) {
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x > 0 ? "inf" : "-inf";
  if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
  const [m, e] = Math.abs(x).toExponential().split("e");
  const exp = Number(e), digits = m.replace(".", ""), sign = x < 0 ? "-" : "";
  if (exp < -4 || exp >= 16) {
    const mant = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
    return `${sign}${mant}e${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
  }
  if (exp < 0) return `${sign}0.${"0".repeat(-exp - 1)}${digits}`;
  if (digits.length <= exp + 1) return `${sign}${digits}${"0".repeat(exp + 1 - digits.length)}.0`;
  return `${sign}${digits.slice(0, exp + 1)}.${digits.slice(exp + 1)}`;
}

// Python f"{x:g}" (precision 6), correctly rounded like Python's.
export function pyG(x) {
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x > 0 ? "inf" : "-inf";
  if (x === 0) return Object.is(x, -0) ? "-0" : "0";
  const sign = x < 0 ? "-" : "";
  const ex = exactDecimal(x);
  const len = ex.digits.toString().length;
  let exp = len - 1 - ex.scale;                         // decimal exponent of the leading digit
  let r = roundHalfEven(ex, 5 - exp);                   // six significant digits
  if (r.digits.toString().length > 6) { exp += 1; r = roundHalfEven(ex, 5 - exp); }
  const d = r.digits.toString();                        // exactly 6 digits
  if (exp >= -4 && exp < 6) {
    let s;
    if (r.scale <= 0) s = d + "0".repeat(-r.scale);
    else {
      const padded = d.padStart(r.scale + 1, "0");
      s = `${padded.slice(0, padded.length - r.scale)}.${padded.slice(padded.length - r.scale)}`;
      s = s.replace(/0+$/, "").replace(/\.$/, "");
    }
    return sign + s;
  }
  const mant = `${d[0]}.${d.slice(1)}`.replace(/0+$/, "").replace(/\.$/, "");
  return `${sign}${mant}e${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
}

// Python round(x, n) for a float.
export function pyRound(x, n) {
  if (!Number.isFinite(x) || x === 0) return x;
  const r = roundHalfEven(exactDecimal(x), n);
  const s = r.digits.toString().padStart(r.scale + 1, "0");
  const v = Number(r.scale > 0 ? `${s.slice(0, s.length - r.scale)}.${s.slice(s.length - r.scale)}` : s + "0".repeat(-r.scale));
  return x < 0 ? -v : v;
}

// Python html.escape(s) (quote=True).
export const pyEscape = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#x27;");

// Python str.strip() and s[:n] (code points, not UTF-16 units).
const PY_WS = "\\t\\n\\v\\f\\r \\x1c-\\x1f\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const STRIP = new RegExp(`^[${PY_WS}]+|[${PY_WS}]+$`, "g");
export const pyStrip = (s) => String(s).replace(STRIP, "");
const cut = (s, n) => { const a = Array.from(s); return a.length > n ? a.slice(0, n).join("") : s; };

// ------------------------------------------------- the data, as sent to Anki

// Caps shared with the server (cleanBoxes) and web_inbox._clean_boxes.
export const LIMITS = { boxesPerPage: 500, id: 64, note: 5000, label: 200, clozePerPage: 200, clozeText: 20000, clozeExtra: 5000, cropsPerPage: 50 };
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

// One box as the server keeps it and web_inbox then hands to card_builder: the
// add-on canvas's own dict (_Box.to_dict). `i` is its place among the slide's
// kept boxes. Returns null for a box the server would drop.
export function canonBox(b, i) {
  if (!b || typeof b !== "object") return null;
  const { x, y, w, h } = b;
  if (![x, y, w, h].every(isNum) || !(w > 0 && h > 0)) return null;
  if (Math.abs(x) > 1e6 || Math.abs(y) > 1e6 || w > 1e6 || h > 1e6) return null;
  const grouped = Number.isSafeInteger(b.group);
  const out = {
    x: Math.trunc(x), y: Math.trunc(y), w: Math.trunc(w), h: Math.trunc(h),
    group: grouped ? b.group : null,
    group_uid: grouped ? (typeof b.group_uid === "string" && b.group_uid ? cut(b.group_uid, LIMITS.id) : `gid${b.group}`) : null,
    shape: b.shape === "ellipse" ? "ellipse" : "rect",
    mode: b.mode === "ao" || b.mode === "oa" ? b.mode : null,
    note: typeof b.note === "string" ? cut(b.note, LIMITS.note) : "",
    id: (typeof b.id === "string" && b.id ? cut(b.id, LIMITS.id) : "") || `w${i}`,
  };
  if (isNum(b.angle)) {
    const a = pyRound(b.angle, 3);
    if (a) out.angle = a;
  }
  if (typeof b.label === "string" && b.label) out.label = cut(b.label, LIMITS.label);
  return out;
}

export function canonBoxes(list) {
  const out = [];
  for (const b of (Array.isArray(list) ? list : []).slice(0, LIMITS.boxesPerPage)) {
    const c = canonBox(b, out.length);
    if (c) out.push(c);
  }
  return out;
}

// The parts of a slide its cards are cropped to (web_inbox._clean_crops).
export function canonCrops(list) {
  const out = [];
  for (const c of (Array.isArray(list) ? list : []).slice(0, LIMITS.cropsPerPage)) {
    const v = [c?.x, c?.y, c?.w, c?.h];
    if (!v.every(isNum) || !(c.w > 0 && c.h > 0) || v.some((n) => Math.abs(n) > 1e6)) continue;
    const [x, y, w, h] = v.map(Math.trunc);
    out.push({ x, y, w, h });
  }
  return out;
}

// crop_rect: a crop as [x, y, w, h] inside a W x H slide, null if too little of it is
const MIN_CROP = 8;
export function cropRect(c, W, H) {
  const x0 = Math.max(0, Math.trunc(c.x)), y0 = Math.max(0, Math.trunc(c.y));
  const x1 = Math.min(W, Math.trunc(c.x) + Math.trunc(c.w)), y1 = Math.min(H, Math.trunc(c.y) + Math.trunc(c.h));
  return x1 - x0 < MIN_CROP || y1 - y0 < MIN_CROP ? null : [x0, y0, x1 - x0, y1 - y0];
}

// _crop_for: the smallest crop holding the middle of the card's boxes, null for the whole slide
function cropFor(region, crops, W, H) {
  const cx = Math.min(...region.map((b) => b.x)) + Math.max(...region.map((b) => b.x + b.w));
  const cy = Math.min(...region.map((b) => b.y)) + Math.max(...region.map((b) => b.y + b.h));
  let best = null;
  for (const c of crops) {
    const r = cropRect(c, W, H);
    if (r && 2 * r[0] <= cx && cx <= 2 * (r[0] + r[2]) && 2 * r[1] <= cy && cy <= 2 * (r[1] + r[3])
      && (!best || r[2] * r[3] < best[2] * best[3])) best = r;
  }
  return best;
}

// One cloze record (cloze_dialog's dict) as the server keeps it.
export function canonCloze(c, page, i) {
  if (!c || typeof c !== "object" || typeof c.text !== "string" || !pyStrip(c.text)) return null;
  const out = {
    uid: (typeof c.uid === "string" && c.uid ? cut(c.uid, LIMITS.id) : "") || `c${page}-${i}`,
    nid: null,
    text: cut(c.text, LIMITS.clozeText),
    extra: typeof c.extra === "string" ? cut(c.extra, LIMITS.clozeExtra) : "",
    slide: typeof c.slide === "boolean" ? c.slide : true,
    page,
  };
  // a front and back card: text is the front
  if (typeof c.back === "string") out.back = cut(c.back, LIMITS.clozeText);
  return out;
}

export function canonClozeList(list, page) {
  const out = [];
  for (const c of (Array.isArray(list) ? list : []).slice(0, LIMITS.clozePerPage)) {
    const k = canonCloze(c, page, out.length);
    if (k) out.push(k);
  }
  return out;
}

// ------------------------------------------------------------------ masks
//
// card_builder's SVG helpers, one for one. Box x/y/w/h are ints (canonBox),
// printed as Python prints an int; opacities are floats (pyFloat); stroke
// widths are the ints the add-on passes; everything computed goes through :g.

const MASK = NOTETYPE.mask, HIGHLIGHT = NOTETYPE.highlight;
const color = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;

// _rect
function shape(b, fill, fillOpacity, stroke = "none", strokeOpacity = 1.0, strokeWidth = 0) {
  let common = `fill="${fill}" fill-opacity="${pyFloat(fillOpacity)}"`;
  if (stroke !== "none") common += ` stroke="${stroke}" stroke-opacity="${pyFloat(strokeOpacity)}" stroke-width="${strokeWidth}"`;
  const angle = isNum(b.angle) ? b.angle : 0;
  if (angle) common += ` transform="rotate(${pyG(angle)} ${pyG(b.x + b.w / 2)} ${pyG(b.y + b.h / 2)})"`;
  if (b.shape === "ellipse") {
    return `<ellipse cx="${pyG(b.x + b.w / 2)}" cy="${pyG(b.y + b.h / 2)}" rx="${pyG(b.w / 2)}" ry="${pyG(b.h / 2)}" ${common}/>`;
  }
  return `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" ${common}/>`;
}

// _region_shapes: a group is one flat shape (each box a little fatter,
// stroked first and filled over, so only the outside edge shows).
function regionShapes(region, fill, fillOpacity, stroke = "none", strokeOpacity = 1.0, strokeWidth = 0) {
  if (region.length === 1) return shape(region[0], fill, fillOpacity, stroke, strokeOpacity, strokeWidth);
  const pad = 4;
  const fat = region.map((b) => ({ ...b, x: Math.max(0, b.x - pad), y: Math.max(0, b.y - pad), w: b.w + 2 * pad, h: b.h + 2 * pad }));
  const parts = [];
  if (stroke !== "none") for (const b of fat) parts.push(shape(b, fill, 1.0, stroke, strokeOpacity, strokeWidth * 2));
  for (const b of fat) parts.push(shape(b, fill, 1.0));
  return `<g opacity="${pyG(fillOpacity)}">${parts.join("")}</g>`;
}

// Python's `b not in active` compares dicts by value.
function sameBox(a, b) {
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && a[k] === b[k]);
}

// _split_regions: groups stay together (keyed by group_uid, else group), the rest solo.
function splitRegions(boxes) {
  const singles = [], groups = new Map();
  for (const b of boxes) {
    const gid = b.group_uid || b.group;
    if (gid === null || gid === undefined) singles.push([b]);
    else {
      if (!groups.has(gid)) groups.set(gid, []);
      groups.get(gid).push(b);
    }
  }
  return [...singles, ...groups.values()];
}

// _svg
const svg = (W, H, shapes, crop = null) => {
  const body = shapes.filter(Boolean).join("\n  ");
  if (crop) return `<svg xmlns="http://www.w3.org/2000/svg" width="${crop[2]}" height="${crop[3]}" viewBox="${crop.join(" ")}" preserveAspectRatio="none" data-slide="${W} ${H}">\n  ${body}\n</svg>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">\n  ${body}\n</svg>`;
};

// label_font_size / label_fits / _label_shape
const labelFontSize = (imgH) => Math.max(8.0, imgH * NOTETYPE.labelFrac);
export function labelFits(w, h, imgH) {
  const size = labelFontSize(imgH);
  return w >= size * NOTETYPE.labelMinW && h >= size * NOTETYPE.labelMinH;
}

function labelShape(region, imgH) {
  const withLabel = region.find((b) => pyStrip(b.label || ""));
  const text = withLabel ? pyStrip(withLabel.label) : "";
  if (!text) return "";
  const x0 = Math.min(...region.map((b) => b.x)), y0 = Math.min(...region.map((b) => b.y));
  const x1 = Math.max(...region.map((b) => b.x + b.w)), y1 = Math.max(...region.map((b) => b.y + b.h));
  if (!labelFits(x1 - x0, y1 - y0, imgH)) return "";
  const size = labelFontSize(imgH);
  const cx = (x0 + x1) / 2.0, cy = (y0 + y1) / 2.0;
  let transform = "";
  if (region.length === 1 && isNum(region[0].angle) && region[0].angle) {
    transform = ` transform="rotate(${pyG(region[0].angle)} ${pyG(cx)} ${pyG(cy)})"`;
  }
  return `<text x="${pyG(cx)}" y="${pyG(cy + size * 0.35)}" text-anchor="middle"`
    + ` font-size="${pyG(size)}" font-weight="bold" fill="#ffffff"`
    + ` font-family="-apple-system, Helvetica, Arial, sans-serif"`
    + `${transform}>${pyEscape(text)}</text>`;
}

// _make_masks: question and answer SVG text for one card. `active` are the
// card's boxes, `all` every box on the slide (canonBox dicts).
export function masks(W, H, active, all, mode = "ao", opacity = maskOpacity(), maskColor = MASK, highlight = HIGHLIGHT, crop = null) {
  const c = color(maskColor), h = color(highlight);
  const hs = color(highlight.map((v) => Math.trunc(v * 0.6)));
  const nonActive = all.filter((b) => !active.some((a) => sameBox(a, b)));
  const naRegions = splitRegions(nonActive);
  let q, a;
  if (mode === "ao") {
    q = naRegions.map((r) => regionShapes(r, c, opacity));
    q.push(regionShapes(active, h, opacity, hs, 1.0, 3));
    q.push(labelShape(active, H));
    a = naRegions.map((r) => regionShapes(r, c, opacity));
  } else {
    q = naRegions.map((r) => regionShapes(r, c, 0.15, c, 0.5, 2));
    q.push(regionShapes(active, c, opacity, hs, 1.0, 3));
    q.push(labelShape(active, H));
    a = [];
  }
  return { q: svg(W, H, q, crop), a: svg(W, H, a, crop) };
}

function maskOpacity(v = NOTETYPE.maskOpacity) {
  return Math.max(0.0, Math.min(1.0, v / 255));
}

// _resolve_mode: region override > slide override > PDF default.
export function resolveMode(region, pageMode, defaultMode = NOTETYPE.mode) {
  for (const b of region) if (b.mode === "ao" || b.mode === "oa") return b.mode;
  if (pageMode === "ao" || pageMode === "oa") return pageMode;
  return defaultMode === "oa" ? "oa" : "ao";
}

// _region_note
const regionNote = (region) => region.find((b) => b.note)?.note || "";

// _regions_for: a slide's boxes as card regions, each with the key the
// add-on's session uses for it: a lone box by its id, a group by its uid.
export function regions(pageIndex, boxes) {
  const out = [], groups = new Map();
  for (const b of boxes) {
    if (b.group === null || b.group === undefined) out.push({ key: `${pageIndex}:b:${b.id}`, boxes: [b] });
    else {
      const k = b.group_uid || `gid${b.group}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(b);
    }
  }
  for (const [k, members] of groups) out.push({ key: `${pageIndex}:g:${k}`, boxes: members });
  return out;
}

// ------------------------------------------------------------------ counts

// Occlusion cards: one per lone box and one per group.
export function cardCount(boxesByPage) {
  let n = 0;
  for (const [p, list] of Object.entries(boxesByPage || {})) n += regions(p, canonBoxes(list)).length;
  return n;
}

// card_builder.cloze_card_count: one card per distinct c-number.
export function clozeCardCount(text) {
  return new Set([...String(text || "").matchAll(/\{\{c(\d+)::/g)].map((m) => m[1])).size || 1;
}

// card_builder.text_card_count: a front and back is one card.
export const textCardCount = (c) => (typeof c.back === "string" ? 1 : clozeCardCount(c.text));

// Every card Create All Cards would make, occlusion and cloze, as the add-on counts them.
export function totalCards(boxesByPage, clozeCards) {
  let n = cardCount(boxesByPage);
  for (const [p, list] of Object.entries(clozeCards || {})) for (const c of canonClozeList(list, Number(p))) n += textCardCount(c);
  return n;
}

// ------------------------------------------------------------------ deck file

async function sha1hex(bytes) {
  const d = await crypto.subtle.digest("SHA-1", bytes);
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

const enc = new TextEncoder();

// The server's cleanName / cleanDeck, so a downloaded deck is named and
// filed as one sent to Anki would be.
function cleanName(v, fallback, max = 120) {
  const s = String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
  return s || fallback;
}
export function cleanDeck(v) {
  const parts = String(v ?? "").split("::").map((x) => cleanName(x, "", 100)).filter(Boolean);
  return parts.join("::").slice(0, 300) || "Default";
}
export const cleanTitle = (v) => cleanName(v, "Untitled");

const SCHEMA = `
CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null, dconf text not null, tags text not null);
CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null);
CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null);
CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null, type integer not null);
CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null);
CREATE INDEX ix_notes_usn on notes (usn);
CREATE INDEX ix_cards_usn on cards (usn);
CREATE INDEX ix_revlog_usn on revlog (usn);
CREATE INDEX ix_cards_nid on cards (nid);
CREATE INDEX ix_cards_sched on cards (did, queue, due);
CREATE INDEX ix_revlog_cid on revlog (cid);
CREATE INDEX ix_notes_csum on notes (csum);
`;

function deckJson(id, name, mod) {
  return { id, name, mod, desc: "", usn: -1, collapsed: false, browserCollapsed: false, newToday: [0, 0], revToday: [0, 0], lrnToday: [0, 0], timeToday: [0, 0], dyn: 0, extendNew: 0, extendRev: 0, conf: 1 };
}

// The note types exactly as the add-on finds them in a collection
// (notetype.js), with this file's fixed ids.
function modelJson(model, id, deckId, mod) {
  return { ...model, id, did: deckId, mod, usn: -1 };
}

const DCONF = {
  1: {
    id: 1, name: "Default", mod: 0, usn: 0, maxTaken: 60, autoplay: true, timer: 0, replayq: true, dyn: false,
    new: { bury: false, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 0], order: 1, perDay: 20 },
    lapse: { delays: [10], leechAction: 1, leechFails: 8, minInt: 1, mult: 0 },
    rev: { bury: false, ease4: 1.3, ivlFct: 1, maxIvl: 36500, perDay: 200, hardFactor: 1.2 },
  },
};

// A stable id from text: the first 13 hex digits of its SHA-1, as a number.
async function stableId(text) {
  return parseInt((await sha1hex(enc.encode(text))).slice(0, 13), 16);
}

// Anki's sort field and checksum (strip_html_preserving_media_filenames). The
// importer works these out again; they are set so the file is sound by itself.
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#x27": "'", "#39": "'", nbsp: " " };
function sortText(html) {
  return html.replace(/<img[^>]*src=["']?([^"'>]+)["']?[^>]*>/gi, " $1 ").replace(/<[^>]*>/g, "")
    .replace(/&(amp|lt|gt|quot|#x27|#39|nbsp);/g, (_, e) => ENTITIES[e]).trim();
}
async function checksum(text) {
  return parseInt((await sha1hex(enc.encode(text))).slice(0, 8), 16);
}

/**
 * doc: {id, title, deck, pageCount, clozeCards}
 *   clozeCards: {page: [cloze_dialog records {uid, text, extra, slide}]} (optional)
 * pages: [{index, width, height, png: Uint8Array, boxes, mode, annotations, crops, cropPng}]
 *   every slide with boxes or cloze cards; png is the slide as Anki should
 *   show it (annotations already drawn on); mode is the slide's own mode
 *   ("ao" | "oa"), or anything else to follow the default.
 *   crops: the parts of the slide its cards are cropped to; cropPng([x, y, w, h])
 *   gives the slide's picture cut to one (both optional)
 * libs: {SQL (initialised sql.js), zipSync (fflate)}
 * Returns {bytes: Uint8Array, cards}
 */
export async function buildApkg(doc, pages, { SQL, zipSync }) {
  const now = Date.now(), sec = Math.floor(now / 1000);
  // as the server keeps them and web_inbox reads them
  const lecture = pyStrip(cleanTitle(doc.title)).slice(0, 200);
  const deckName = cleanDeck(doc.deck);
  const pageCount = doc.pageCount;
  const byIndex = new Map(pages.map((p) => [p.index, p]));

  // every level of the deck path, so the importer can place it
  const parts = deckName.split("::");
  const decks = { 1: deckJson(1, "Default", sec) };
  let deckId = 1;
  for (let i = 0; i < parts.length; i++) {
    const name = parts.slice(0, i + 1).join("::");
    const id = name === "Default" ? 1 : (await stableId("deck:" + name)) % 1e12 + 1e12;
    decks[id] = deckJson(id, name, sec);
    deckId = id;
  }

  const clozeByPage = Object.entries(doc.clozeCards || {})
    .map(([k, list]) => [Number(k), canonClozeList(list, Number(k))])
    .filter(([k, list]) => Number.isInteger(k) && k >= 0 && k < pageCount && list.length)
    .sort((a, b) => a[0] - b[0]);
  const hasCloze = clozeByPage.length > 0;

  const db = new SQL.Database();
  db.run(SCHEMA);
  const models = { [NOTETYPE_ID]: modelJson(NOTETYPE.model, NOTETYPE_ID, deckId, sec) };
  const all = clozeByPage.flatMap(([, list]) => list);
  if (all.some((c) => c.back !== undefined)) models[BASIC_NOTETYPE_ID] = modelJson(NOTETYPE.basic, BASIC_NOTETYPE_ID, deckId, sec);
  if (all.some((c) => c.back === undefined)) models[CLOZE_NOTETYPE_ID] = modelJson(NOTETYPE.cloze, CLOZE_NOTETYPE_ID, deckId, sec);
  const conf = { activeDecks: [deckId], curDeck: deckId, newSpread: 0, collapseTime: 1200, timeLim: 0, estTimes: true, dueCounts: true, curModel: NOTETYPE_ID, nextPos: 1, sortType: "noteFld", sortBackwards: false, addToCur: true };
  db.run("INSERT INTO col VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, '{}')", [
    sec, now, now, JSON.stringify(conf), JSON.stringify(models), JSON.stringify(decks), JSON.stringify(DCONF),
  ]);

  const files = {};            // zip entries: "0", "1", ...
  const media = {};            // "0" -> file name
  const named = new Map();     // file name -> zip key (same file only once)
  const addMedia = async (bytes, ext) => {
    const name = `pdf_occ_${await sha1hex(bytes)}${ext}`;
    if (!named.has(name)) {
      const k = String(named.size);
      named.set(name, k);
      media[k] = name;
      files[k] = bytes;
    }
    return name;
  };

  const noteStmt = db.prepare("INSERT INTO notes VALUES (?, ?, ?, ?, -1, '', ?, ?, ?, 0, '')");
  const cardStmt = db.prepare("INSERT INTO cards VALUES (?, ?, ?, ?, ?, -1, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, '')");
  let notes = 0, cards = 0;
  const addNote = async (mid, fieldNames, fields, key, ords) => {
    const flds = fieldNames.map((f) => fields[f] ?? "").join("\x1f");
    const guid = "po" + (await sha1hex(enc.encode(`${doc.id}|${key}`))).slice(0, 16);
    const sfld = sortText(fields[fieldNames[0]] ?? "");
    notes++;
    const nid = now + notes;
    noteStmt.run([nid, guid, mid, sec, flds, sfld, await checksum(sfld)]);
    for (const ord of ords) {
      cards++;
      cardStmt.run([now + cards, nid, deckId, ord, sec, notes]);
    }
  };

  // create_occlusion_notes: slides in order, each slide's regions in order
  const opacity = maskOpacity();
  for (const page of [...pages].sort((a, b) => a.index - b.index)) {
    const boxes = canonBoxes(page.boxes);
    if (!boxes.length) continue;
    const W = page.width, H = page.height;
    const crops = canonCrops(page.crops), pictures = new Map();   // the whole slide, or a crop of it, once each
    const slideLabel = pageCount ? `Slide ${page.index + 1}/${pageCount}` : `Slide ${page.index + 1}`;
    const header = lecture ? `${lecture} · ${slideLabel}` : slideLabel;
    for (const r of regions(page.index, boxes)) {
      const mode = resolveMode(r.boxes, page.mode);
      const crop = cropFor(r.boxes, crops, W, H), at = String(crop);
      if (!pictures.has(at)) pictures.set(at, await addMedia(crop ? await page.cropPng(crop) : page.png, ".png"));
      const { q, a } = masks(W, H, r.boxes, boxes, mode, opacity, MASK, HIGHLIGHT, crop);
      const remarks = regionNote(r.boxes);
      await addNote(NOTETYPE_ID, NOTETYPE.fields, {
        "Image": `<img src="${pictures.get(at)}">`,
        "Question Mask": `<img src="${await addMedia(enc.encode(q), ".svg")}">`,
        "Answer Mask": `<img src="${await addMedia(enc.encode(a), ".svg")}">`,
        "Header": header,
        "Notes": remarks ? pyEscape(remarks).replace(/\n/g, "<br>") : "",
        // the add-on fills these with where the PDF is on that computer; a
        // downloaded deck has no copy of the PDF anywhere to point at
        "Slides PDF": "", "Notes PDF": "",
      }, r.key, [0]);
    }
  }

  // create_cloze_notes: after the occlusion notes, slide by slide
  if (hasCloze) {
    const names = NOTETYPE.cloze.flds.map((f) => f.name);
    const textField = names.includes("Text") ? "Text" : names[0];
    const extraField = ["Back Extra", "Extra", "Back"].find((n) => names.includes(n)) ?? names.find((n) => n !== textField);
    const toHtml = (s) => pyEscape(s || "").replace(/\n/g, "<br>");
    for (const [p, list] of clozeByPage) {
      for (const c of list) {
        const extras = [];
        const under = pyStrip(c.back ?? c.extra);
        if (under) extras.push(toHtml(under));
        const page = byIndex.get(p);
        if (c.slide && page) {
          extras.push(`<img src="${await addMedia(page.png, ".png")}">`);
          const label = `Slide ${p + 1}/${pageCount}`;
          const caption = lecture ? `${lecture} · ${label}` : label;
          extras.push(`<div style="font-size:12px;opacity:0.6;margin-top:4px;">${pyEscape(caption)}</div>`);
        }
        if (c.back !== undefined) {
          await addNote(BASIC_NOTETYPE_ID, ["Front", "Back"], { Front: toHtml(c.text), Back: extras.join("<br>") }, `${p}:c:${c.uid}`, [0]);
          continue;
        }
        const ords = [...new Set([...c.text.matchAll(/\{\{c(\d+)::/g)].map((m) => Math.max(1, Number(m[1])) - 1))].sort((a, b) => a - b);
        await addNote(CLOZE_NOTETYPE_ID, names, { [textField]: toHtml(c.text), ...(extraField ? { [extraField]: extras.join("<br>") } : {}) },
          `${p}:c:${c.uid}`, ords.length ? ords : [0]);
      }
    }
  }

  noteStmt.free(); cardStmt.free();
  const col = db.export();
  db.close();
  const zip = zipSync({ "collection.anki2": [col, { level: 0 }], media: enc.encode(JSON.stringify(media)), ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, [v, { level: 0 }]])) });
  return { bytes: zip, cards };
}
