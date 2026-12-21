// An Anki deck file (.apkg) made in the browser: the slides, the masks and a
// note type that is the add-on's own (notetype.js), so AnkiMobile and
// AnkiDroid can import it with no computer. The masks follow the add-on's
// card_builder._make_masks ("Hide All, Show One"), drawn the same way.
//
// Legacy collection format (schema 11, collection.anki2), which every Anki
// client imports. Notes keep a GUID made from the document and the box, so
// downloading again after an edit updates the same notes instead of adding
// new ones.

import { NOTETYPE } from "./notetype.js";

// Fixed so every deck from the website shares one note type in the collection.
export const NOTETYPE_ID = 1766300000000;
const MASK = `rgb(${NOTETYPE.mask.join(",")})`;
const HI = `rgb(${NOTETYPE.highlight.join(",")})`;
const HI_STROKE = `rgb(${NOTETYPE.highlight.map((v) => Math.floor(v * 0.6)).join(",")})`;

// ------------------------------------------------------------------ masks

const num = (v) => String(Math.round(v * 100) / 100);

function rect(b, fill, opacity, stroke = "none", strokeOpacity = 1, strokeWidth = 0) {
  let common = `fill="${fill}" fill-opacity="${num(opacity)}"`;
  if (stroke !== "none") common += ` stroke="${stroke}" stroke-opacity="${num(strokeOpacity)}" stroke-width="${num(strokeWidth)}"`;
  return `<rect x="${num(b.x)}" y="${num(b.y)}" width="${num(b.w)}" height="${num(b.h)}" ${common}/>`;
}

// One card region: a lone box, or a group drawn as one flat shape (each box
// a little fatter, stroked first and filled over, so only the outside edge shows).
function regionShapes(region, fill, opacity, stroke = "none", strokeOpacity = 1, strokeWidth = 0) {
  if (region.length === 1) return rect(region[0], fill, opacity, stroke, strokeOpacity, strokeWidth);
  const pad = 4;
  const fat = region.map((b) => ({ x: Math.max(0, b.x - pad), y: Math.max(0, b.y - pad), w: b.w + 2 * pad, h: b.h + 2 * pad }));
  const parts = [];
  if (stroke !== "none") for (const b of fat) parts.push(rect(b, fill, 1, stroke, strokeOpacity, strokeWidth * 2));
  for (const b of fat) parts.push(rect(b, fill, 1));
  return `<g opacity="${num(opacity)}">${parts.join("")}</g>`;
}

const svg = (W, H, shapes) => {
  const body = shapes.filter(Boolean).join("\n  ");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">\n  ${body}\n</svg>`;
};

// A slide's boxes as card regions, each with a key that stays the same
// across edits: a lone box by its id, a group by its uid.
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

export function cardCount(boxesByPage) {
  let n = 0;
  for (const [p, list] of Object.entries(boxesByPage || {})) n += regions(p, list).length;
  return n;
}

// Question and answer masks for one card, as the add-on draws them.
// "ao" (Hide All, Show One): the others stay covered on both sides.
// "oa" (Hide One): only the tested one is covered; the others show as
// faint outlines on the front and the back is the bare slide.
export function masks(W, H, active, all, mode = "ao") {
  const rest = all.filter((b) => !active.includes(b));
  const others = regions(0, rest).map((r) => r.boxes);
  if (mode === "oa") {
    const q = others.map((r) => regionShapes(r, MASK, 0.15, MASK, 0.5, 2));
    q.push(regionShapes(active, MASK, 1, HI_STROKE, 1, 3));
    return { q: svg(W, H, q), a: svg(W, H, []) };
  }
  const q = others.map((r) => regionShapes(r, MASK, 1));
  q.push(regionShapes(active, HI, 1, HI_STROKE, 1, 3));
  const a = others.map((r) => regionShapes(r, MASK, 1));
  return { q: svg(W, H, q), a: svg(W, H, a) };
}

// ------------------------------------------------------------------ deck file

async function sha1hex(bytes) {
  const d = await crypto.subtle.digest("SHA-1", bytes);
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

const enc = new TextEncoder();
const escHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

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

function modelJson(deckId, mod) {
  return {
    id: NOTETYPE_ID, name: NOTETYPE.name, type: 0, mod, usn: -1, sortf: 0, did: deckId, tags: [], vers: [],
    req: [[0, "any", [0]]],
    flds: NOTETYPE.fields.map((name, ord) => ({ name, ord, sticky: false, rtl: false, font: "Arial", size: 20, media: [] })),
    tmpls: [{ name: "Card", ord: 0, qfmt: NOTETYPE.front, afmt: NOTETYPE.back, did: null, bqfmt: "", bafmt: "" }],
    css: NOTETYPE.css,
    latexPre: "\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n",
    latexPost: "\\end{document}",
  };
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

/**
 * doc: {id, title, deck, pageCount}
 * pages: [{index, width, height, png: Uint8Array, boxes, mode}]  (only pages with boxes; mode "ao" or "oa")
 * libs: {SQL (initialised sql.js), zipSync (fflate)}
 * Returns {bytes: Uint8Array, cards}
 */
export async function buildApkg(doc, pages, { SQL, zipSync }) {
  const now = Date.now(), sec = Math.floor(now / 1000);
  const deckName = doc.deck || "Default";
  // every level of the deck path, so the importer can place it
  const parts = deckName.split("::");
  const decks = { 1: deckJson(1, "Default", sec) };
  let deckId = 1;
  for (let i = 0; i < parts.length; i++) {
    const name = parts.slice(0, i + 1).join("::");
    const id = (await stableId("deck:" + name)) % 1e12 + 1e12;
    decks[id] = deckJson(id, name, sec);
    deckId = id;
  }
  const db = new SQL.Database();
  db.run(SCHEMA);
  const conf = { activeDecks: [deckId], curDeck: deckId, newSpread: 0, collapseTime: 1200, timeLim: 0, estTimes: true, dueCounts: true, curModel: NOTETYPE_ID, nextPos: 1, sortType: "noteFld", sortBackwards: false, addToCur: true };
  db.run("INSERT INTO col VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, '{}')", [
    sec, now, now, JSON.stringify(conf), JSON.stringify({ [NOTETYPE_ID]: modelJson(deckId, sec) }), JSON.stringify(decks), JSON.stringify(DCONF),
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
  const cardStmt = db.prepare("INSERT INTO cards VALUES (?, ?, ?, 0, ?, -1, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, '')");
  let n = 0;
  for (const page of pages) {
    const W = page.width, H = page.height;
    const slide = await addMedia(page.png, ".png");
    const header = `${doc.title ? doc.title + " · " : ""}Slide ${page.index + 1}/${doc.pageCount}`;
    for (const r of regions(page.index, page.boxes)) {
      const { q, a } = masks(W, H, r.boxes, page.boxes, page.mode === "oa" ? "oa" : "ao");
      const qName = await addMedia(enc.encode(q), ".svg");
      const aName = await addMedia(enc.encode(a), ".svg");
      const note = r.boxes.find((b) => b.note)?.note || "";
      const fields = {
        "Image": `<img src="${slide}">`, "Question Mask": `<img src="${qName}">`, "Answer Mask": `<img src="${aName}">`,
        "Header": escHtml(header), "Notes": escHtml(note).replace(/\n/g, "<br>"), "Slides PDF": "", "Notes PDF": "",
      };
      const flds = NOTETYPE.fields.map((f) => fields[f] ?? "").join("\x1f");
      const guid = "po" + (await sha1hex(enc.encode(`${doc.id}|${r.key}`))).slice(0, 16);
      const csum = parseInt((await sha1hex(enc.encode(slide))).slice(0, 8), 16);
      n++;
      noteStmt.run([now + n, guid, NOTETYPE_ID, sec, flds, slide, csum]);
      cardStmt.run([now + n, now + n, deckId, sec, n]);
    }
  }
  noteStmt.free(); cardStmt.free();
  const col = db.export();
  db.close();
  const zip = zipSync({ "collection.anki2": [col, { level: 0 }], media: enc.encode(JSON.stringify(media)), ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, [v, { level: 0 }]])) });
  return { bytes: zip, cards: n };
}
