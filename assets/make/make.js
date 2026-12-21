// Make Cards: the add-on's PDF Occlusion window in the browser, for an iPad,
// a phone or any computer. Boxes are drawn as in the add-on and kept in its
// session format (whole pixels at SCALE), so the add-on builds the same cards
// from them. Send to Anki hands the deck to the add-on through the account
// (eval/web-decks-contract.md); Download Deck makes an .apkg here.
//
// Work is kept in this browser (IndexedDB) until it is removed.

import { watchUser, signIn, api, API } from "/assets/app.js";
import { cardCount, buildApkg } from "/assets/make/apkg.js";

const SCALE = 2;                 // one PDF point = 2 px, as the add-on renders
const MIN_BOX = 6;               // px at SCALE
const DRAG = 4;                  // screen px before a press is a drag (add-on: _DRAG_THRESHOLD)
const HANDLE = 5;                // half-size of a corner handle, screen px (add-on: _HANDLE_SIZE)
const FIT_MARGIN = 24;           // add-on: _FIT_MARGIN
const FIT_BOTTOM = 62;           // room for the mode switch and the pager
const LONG_PRESS = 520;
const VENDOR = "/assets/vendor";
const $ = (id) => document.getElementById(id);
const enc = encodeURIComponent;

// add-on colours (occlusion_canvas.py): grey masks, a colour per group, purple = selected
const MASK = [120, 120, 120], EDIT_ALPHA = 150 / 255;
const SEL_BORDER = "rgb(110,90,168)";
const GROUP_PALETTE = [[220, 60, 60], [50, 180, 80], [60, 120, 220], [220, 160, 0], [20, 180, 180], [230, 90, 170], [120, 100, 60], [90, 170, 240]];
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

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
  return {
    all: () => run("readonly", (s) => s.getAll()),
    get: (id) => run("readonly", (s) => s.get(id)),
    put: (doc) => run("readwrite", (s) => s.put(doc)),
    del: (id) => run("readwrite", (s) => s.delete(id)),
  };
})();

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

// The add-on's mode icons: three labels, Hide All (all covered, the tested
// one outlined) or Hide One (only the tested one covered).
function modeIcon(mode) {
  const rows = [3.5, 9, 14.5].map((y, i) => {
    const tested = i === 1;
    if (mode === "ao" || tested) {
      return `<rect x="3" y="${y}" width="16" height="5" rx="1.5" fill="currentColor" fill-opacity="0.67"${tested ? ' stroke="#6e5aa8" stroke-width="1.6"' : ""}/>`;
    }
    return `<path d="M4 ${y + 2.5}H16" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`;
  });
  return `<svg viewBox="0 0 22 22" aria-hidden="true">${rows.join("")}</svg>`;
}

const G_ICON = '<svg class="g-icon" viewBox="0 0 18 18" aria-hidden="true"><path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"/><path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z"/><path fill="#FBBC05" d="M3.97 10.72A5.4 5.4 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.05l3.01-2.33z"/><path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"/></svg>';

// ------------------------------------------------------------------ state

const ed = {
  doc: null, pdf: null, page: 0, size: [0, 0], sizes: [],
  tool: "draw", detect: false,
  sel: new Set(),
  undo: [], redo: [], clip: null,
  k: 1, ox: 0, oy: 0, fitted: true,   // view: CSS px per page px, page placed at (ox, oy)
  token: 0,
};
const readOnly = () => ed.doc?.sent?.status === "in_anki";
// occlusion cards plus the Cloze panel's text cards (doc.clozeCards: {page: [card]}, the add-on's cloze_cards)
const clozeCount = (doc) => Object.values(doc?.clozeCards || {}).reduce((n, list) => n + list.length, 0);
const totalCards = (doc) => (doc ? cardCount(doc.boxes) + clozeCount(doc) : 0);
const boxesHere = () => ed.doc.boxes[String(ed.page)] || [];
const STATUS = { uploading: "Not Sent", waiting: "Waiting for Anki", in_anki: "In Anki" };
function statusOf(doc) {
  if (!doc?.sent) return "";
  if (doc.sent.status === "waiting" && doc.sent.dirty) return "Changes Not Sent";
  return STATUS[doc.sent.status] || "";
}

function toast(msg) {
  const el = $("w-toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.add("hidden"), 4000);
}

// ------------------------------------------------------------------ documents

async function addFile(file) {
  if (!file) return;
  if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) { toast("That isn't a PDF."); return; }
  let pdf;
  try { pdf = await openPdf(file); } catch { toast("This PDF couldn't be opened."); return; }
  const doc = {
    id: newId("d"), name: file.name, title: file.name.replace(/\.pdf$/i, ""), deck: localStorage.getItem("po-make-deck") || "",
    pdf: file, notes: null, notesName: "", pageCount: pdf.numPages, boxes: {}, pageModes: {}, nextGroup: 0,
    createdAt: Date.now(), updatedAt: Date.now(), sent: null,
  };
  closePdf(pdf);
  await idb.put(doc);
  openDoc(doc.id);
}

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
    let next = 0;
    for (const list of Object.values(full.boxes)) for (const b of list) if (b.group !== null && b.group !== undefined) next = Math.max(next, b.group + 1);
    const doc = {
      id: newId("d"), name: full.pdf_name, title: full.title, deck: full.deck, pdf, notes, notesName: full.notes_name || "",
      pageCount: full.page_count, boxes: full.boxes, pageModes: full.page_modes || {}, nextGroup: next,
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

async function openDoc(id) {
  const doc = await idb.get(id);
  if (!doc) return;
  if (ed.pdf) { closePdf(ed.pdf); ed.pdf = null; }
  doc.pageModes ||= {};
  doc.annotations ||= {};
  doc.clozeCards ||= {};
  if (doc.nextGroup === undefined) doc.nextGroup = 0;
  ed.doc = doc;
  ed.undo = []; ed.redo = []; ed.sel.clear(); ed.detect = false;
  try { ed.pdf = await openPdf(doc.pdf); } catch { toast("This PDF couldn't be opened."); ed.doc = null; return; }
  ed.sizes = [];
  ed.page = -1;
  const q = new URLSearchParams(location.search);
  if (q.get("doc") !== id) { q.set("doc", id); history.replaceState(null, "", `${location.pathname}?${q}`); }
  document.title = doc.title || doc.name;
  $("w-empty").classList.add("hidden");
  buildRail();
  toggleRail(railOn());
  await goTo(Math.min(doc.lastPage || 0, doc.pageCount - 1), { fit: true });
  if (user && doc.sent) refreshServer().then(() => { draw(); syncBar(); });
}

let saveTimer = 0;
function changed({ boxes = true } = {}) {
  ed.doc.updatedAt = Date.now();
  if (boxes && ed.doc.sent?.status === "waiting") ed.doc.sent.dirty = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 400);
  syncBar();
  paintThumb(ed.page);
}
function save() {
  clearTimeout(saveTimer);
  if (ed.doc) idb.put(ed.doc).catch(() => toast("Couldn't save in this browser."));
}

// ------------------------------------------------------------------ undo (whole-document snapshots, like the canvas history)

const snap = () => JSON.stringify({ boxes: ed.doc.boxes, modes: ed.doc.pageModes, next: ed.doc.nextGroup });
function remember() {
  ed.undo.push(snap());
  if (ed.undo.length > 100) ed.undo.shift();
  ed.redo = [];
}
function restore(s) {
  const v = JSON.parse(s);
  ed.doc.boxes = v.boxes; ed.doc.pageModes = v.modes || {}; ed.doc.nextGroup = v.next;
  ed.sel.clear();
  changed();
  for (let i = 0; i < ed.doc.pageCount; i++) paintThumb(i);
  draw();
}
function undo() { if (!ed.undo.length || readOnly()) return; ed.redo.push(snap()); restore(ed.undo.pop()); }
function redo() { if (!ed.redo.length || readOnly()) return; ed.undo.push(snap()); restore(ed.redo.pop()); }

// ------------------------------------------------------------------ pages and view

async function goTo(i, { fit = false } = {}) {
  if (!ed.doc) return;
  i = Math.max(0, Math.min(ed.doc.pageCount - 1, i));
  if (i !== ed.page) ed.sel.clear();
  ed.page = i;
  ed.doc.lastPage = i;
  const token = ++ed.token;
  const page = await ed.pdf.getPage(i + 1);
  const vp = page.getViewport({ scale: SCALE });
  if (token !== ed.token) return;
  ed.size = [Math.ceil(vp.width), Math.ceil(vp.height)];
  $("w-svg").setAttribute("viewBox", `0 0 ${ed.size[0]} ${ed.size[1]}`);
  const c = $("w-canvas");
  c._page = -1;
  c.getContext("2d").clearRect(0, 0, c.width, c.height);
  $("w-page").classList.remove("hidden");
  if (fit || ed.fitted) fitView(); else place();
  railSelect();
  syncBar();
  save();
}

function stageRect() { return $("w-stage").getBoundingClientRect(); }

function fitView() {
  const st = stageRect();
  const k = Math.min((st.width - 2 * FIT_MARGIN) / ed.size[0], (st.height - FIT_MARGIN - FIT_BOTTOM) / ed.size[1]);
  ed.k = Math.max(0.05, k);
  ed.fitted = true;
  place();
}

// Keep the page in view: centred along an axis where it fits, else never
// further than the margin from either edge.
function clampView() {
  const st = stageRect(), w = ed.size[0] * ed.k, h = ed.size[1] * ed.k;
  if (w <= st.width - 2 * FIT_MARGIN) ed.ox = (st.width - w) / 2;
  else ed.ox = Math.min(FIT_MARGIN, Math.max(st.width - w - FIT_MARGIN, ed.ox));
  const room = st.height - FIT_MARGIN - FIT_BOTTOM;
  if (h <= room) ed.oy = FIT_MARGIN + (room - h) / 2;
  else ed.oy = Math.min(FIT_MARGIN, Math.max(st.height - h - FIT_BOTTOM, ed.oy));
}

function place() {
  clampView();
  const el = $("w-page");
  el.style.width = `${ed.size[0] * ed.k}px`;
  el.style.height = `${ed.size[1] * ed.k}px`;
  el.style.transform = `translate(${ed.ox}px, ${ed.oy}px)`;
  // percent as the add-on shows it: screen px per PDF point
  $("w-zoom").textContent = `${Math.round(ed.k * SCALE * 100)}%`;
  sharpen();
  draw();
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

// screen (client) px -> page px
function toPage(cx, cy) {
  const st = stageRect();
  return [(cx - st.left - ed.ox) / ed.k, (cy - st.top - ed.oy) / ed.k];
}

function zoomTo(k, cx, cy) {
  const st = stageRect();
  if (cx === undefined) { cx = st.left + st.width / 2; cy = st.top + st.height / 2; }
  const [px, py] = toPage(cx, cy);
  ed.k = Math.max(0.25 / SCALE, Math.min(4 / SCALE, k));
  ed.fitted = false;
  ed.ox = cx - st.left - px * ed.k;
  ed.oy = cy - st.top - py * ed.k;
  place();
}

// ------------------------------------------------------------------ painting boxes

const SVGNS = "http://www.w3.org/2000/svg";

function boxColors(b, sel) {
  if (b.group !== null && b.group !== undefined) {
    const c = GROUP_PALETTE[b.group % GROUP_PALETTE.length];
    const fill = sel ? rgba(c.map((v) => Math.min(v + 40, 255)), Math.min(EDIT_ALPHA + 30 / 255, 1)) : rgba(c, EDIT_ALPHA);
    return { fill, border: sel ? SEL_BORDER : rgba(c, 230 / 255) };
  }
  return sel
    ? { fill: rgba(MASK.map((v) => Math.floor(v * 0.85)), EDIT_ALPHA), border: SEL_BORDER }
    : { fill: rgba(MASK, EDIT_ALPHA), border: rgba(MASK.map((v) => Math.floor(v * 0.6)), 225 / 255) };
}

function draw() {
  if (!ed.doc) return;
  const svg = $("w-svg");
  svg.textContent = "";
  const px = 1 / ed.k;     // one screen px, in page px
  const el = (tag, attrs) => {
    const e = document.createElementNS(SVGNS, tag);
    for (const [a, v] of Object.entries(attrs)) e.setAttribute(a, v);
    svg.append(e);
    return e;
  };
  for (const b of boxesHere()) {
    const sel = ed.sel.has(b);
    const { fill, border } = boxColors(b, sel);
    el("rect", { x: b.x, y: b.y, width: b.w, height: b.h, fill, stroke: border, "stroke-width": (sel ? 2.5 : 1.5) * px });
  }
  if (!readOnly()) {
    for (const b of boxesHere()) {
      if (!ed.sel.has(b)) continue;
      const { border } = boxColors(b, true);
      for (const [hx, hy] of corners(b)) {
        el("rect", { x: hx - HANDLE * px, y: hy - HANDLE * px, width: 2 * HANDLE * px, height: 2 * HANDLE * px, fill: border, stroke: "rgba(255,255,255,0.94)", "stroke-width": px });
      }
    }
  }
  if (gesture?.draft) {
    const d = gesture.draft;
    if (gesture.kind === "draw") el("rect", { x: d.x, y: d.y, width: d.w, height: d.h, fill: rgba(MASK, EDIT_ALPHA), stroke: rgba(MASK.map((v) => Math.floor(v * 0.6)), 225 / 255), "stroke-width": 1.5 * px });
    else el("rect", { x: d.x, y: d.y, width: d.w, height: d.h, class: "w-band", "stroke-width": px });
  }
}

const corners = (b) => [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]];

function hitBox(x, y) {
  const list = boxesHere();
  for (let i = list.length - 1; i >= 0; i--) {
    const b = list[i];
    if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return b;
  }
  return null;
}
function hitHandle(x, y) {
  if (ed.sel.size !== 1 || readOnly()) return null;
  const b = [...ed.sel][0];
  const r = (HANDLE + 4) / ed.k;
  const i = corners(b).findIndex(([cx, cy]) => Math.abs(cx - x) <= r && Math.abs(cy - y) <= r);
  return i < 0 ? null : { box: b, corner: i };
}

// ------------------------------------------------------------------ the slide rail

let railObs = null;
const thumbs = new Map();    // page -> {el, canvas, svg, drawn}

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
    b.setAttribute("aria-label", `Slide ${i + 1}`);
    b.innerHTML = `<div class="w-thumb-in" style="aspect-ratio:16/9"><canvas></canvas><svg xmlns="${SVGNS}"></svg><span class="w-pill">${i + 1}</span><span class="w-dot hidden"></span></div>`;
    b.addEventListener("click", () => { goTo(i); if (narrow()) toggleRail(false); });
    rail.append(b);
    thumbs.set(i, { el: b, canvas: b.querySelector("canvas"), svg: b.querySelector("svg"), drawn: false });
    railObs.observe(b);
    paintThumb(i);
  }
}

async function drawThumb(i) {
  const t = thumbs.get(i);
  if (!t || t.drawn || !ed.pdf) return;
  t.drawn = true;
  const pdf = ed.pdf;
  try {
    const page = await pdf.getPage(i + 1);
    const vp1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: (126 * Math.min(window.devicePixelRatio || 1, 2)) / vp1.width });
    t.canvas.width = Math.ceil(vp.width); t.canvas.height = Math.ceil(vp.height);
    t.el.firstChild.style.aspectRatio = `${vp1.width} / ${vp1.height}`;
    ed.sizes[i] = [Math.ceil(vp1.width * SCALE), Math.ceil(vp1.height * SCALE)];
    await page.render({ canvasContext: t.canvas.getContext("2d"), viewport: vp }).promise;
    page.cleanup();
    paintThumb(i);
  } catch { if (pdf === ed.pdf) t.drawn = false; }
}

// the slide's boxes in mask grey, and the dot for a slide that has cards
function paintThumb(i) {
  const t = thumbs.get(i);
  if (!t || !ed.doc) return;
  const list = ed.doc.boxes[String(i)] || [];
  const size = ed.sizes[i] || (i === ed.page ? ed.size : null);
  t.el.querySelector(".w-dot").classList.toggle("hidden", !list.length);
  t.svg.textContent = "";
  if (!size) return;
  t.svg.setAttribute("viewBox", `0 0 ${size[0]} ${size[1]}`);
  t.svg.setAttribute("preserveAspectRatio", "none");
  for (const b of list) {
    const r = document.createElementNS(SVGNS, "rect");
    for (const [a, v] of Object.entries({ x: b.x, y: b.y, width: b.w, height: b.h, fill: rgba(MASK, 1) })) r.setAttribute(a, v);
    t.svg.append(r);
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

// ------------------------------------------------------------------ pointer input

const pointers = new Map();
let gesture = null, pinch = null, pressTimer = 0, lastTap = { t: 0, x: 0, y: 0 };

function onDown(e) {
  if (e.target.closest(".w-float, .w-empty")) return;     // the stage's own buttons
  closePops();
  if (!ed.doc || e.button === 1) return;
  if (e.button === 2) { e.preventDefault(); contextAt(e.clientX, e.clientY); return; }
  if (narrow() && !$("w-rail").classList.contains("hidden")) { toggleRail(false); return; }
  $("w-stage").setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  clearTimeout(pressTimer);
  if (pointers.size === 2) {
    if (gesture?.moved && (gesture.kind === "move" || gesture.kind === "resize")) undo();
    gesture = null;
    const [a, b] = [...pointers.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, k: ed.k, ox: ed.ox, oy: ed.oy };
    draw();
    return;
  }
  if (pointers.size > 2) return;
  const [x, y] = toPage(e.clientX, e.clientY);
  const base = { sx: e.clientX, sy: e.clientY, start: [x, y], moved: false, shift: e.shiftKey, ox: ed.ox, oy: ed.oy };
  const h = hitHandle(x, y);
  const hit = hitBox(x, y);
  if (ed.detect) gesture = { ...base, kind: "detect" };
  else if (h) gesture = { ...base, kind: "resize", box: h.box, corner: h.corner, orig: { ...h.box } };
  else if (hit) gesture = { ...base, kind: "box", box: hit };
  else if (readOnly()) gesture = { ...base, kind: "pan" };
  else gesture = { ...base, kind: ed.tool === "select" ? "band" : "draw" };
  // touch and hold a box: the box menu (the add-on's right-click menu)
  if (e.pointerType === "touch" && hit) {
    pressTimer = setTimeout(() => {
      if (!gesture || gesture.moved) return;
      gesture = null;
      pointers.clear();
      if (!ed.sel.has(hit)) ed.sel = new Set([hit]);
      contextAt(e.clientX, e.clientY);
    }, LONG_PRESS);
  }
}

function onMove(e) {
  if (!pointers.has(e.pointerId)) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && pointers.size >= 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const st = stageRect();
    const k = Math.max(0.25 / SCALE, Math.min(4 / SCALE, pinch.k * d / pinch.d));
    const px = (pinch.mx - st.left - pinch.ox) / pinch.k, py = (pinch.my - st.top - pinch.oy) / pinch.k;
    ed.k = k; ed.fitted = false;
    ed.ox = mx - st.left - px * k;
    ed.oy = my - st.top - py * k;
    place();
    return;
  }
  const g = gesture;
  if (!g) return;
  if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < DRAG) return;
  if (!g.moved) {
    g.moved = true;
    clearTimeout(pressTimer);
    if (g.kind === "box") {
      if (readOnly()) g.kind = "pan";
      else {
        if (!ed.sel.has(g.box)) ed.sel = new Set([g.box]);
        remember();
        g.kind = "move";
        g.orig = [...ed.sel].map((b) => [b, b.x, b.y]);
      }
    } else if (g.kind === "resize") remember();
  }
  const [x, y] = toPage(e.clientX, e.clientY);
  const [W, H] = ed.size;
  const cl = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  if (g.kind === "draw" || g.kind === "band" || g.kind === "detect") {
    const x0 = cl(g.start[0], 0, W), y0 = cl(g.start[1], 0, H), x1 = cl(x, 0, W), y1 = cl(y, 0, H);
    g.draft = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
  } else if (g.kind === "move") {
    let dx = x - g.start[0], dy = y - g.start[1];
    for (const [b, bx, by] of g.orig) { dx = cl(dx, -bx, W - b.w - bx); dy = cl(dy, -by, H - b.h - by); }
    for (const [b, bx, by] of g.orig) { b.x = Math.round(bx + dx); b.y = Math.round(by + dy); }
  } else if (g.kind === "resize") {
    const o = g.orig;
    let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h;
    const cx = cl(x, 0, W), cy = cl(y, 0, H);
    if (g.corner === 0 || g.corner === 2) x0 = cx; else x1 = cx;
    if (g.corner === 0 || g.corner === 1) y0 = cy; else y1 = cy;
    Object.assign(g.box, { x: Math.round(Math.min(x0, x1)), y: Math.round(Math.min(y0, y1)), w: Math.max(MIN_BOX, Math.round(Math.abs(x1 - x0))), h: Math.max(MIN_BOX, Math.round(Math.abs(y1 - y0))) });
  } else if (g.kind === "pan") {
    ed.ox = g.ox + e.clientX - g.sx; ed.oy = g.oy + e.clientY - g.sy; ed.fitted = false; place(); return;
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
  const cancelled = e.type === "pointercancel";
  if (g.kind === "draw" && g.draft) {
    const d = g.draft;
    if (!cancelled && d.w >= MIN_BOX && d.h >= MIN_BOX) {
      remember();
      const box = { id: newId("w"), x: Math.round(d.x), y: Math.round(d.y), w: Math.round(d.w), h: Math.round(d.h), shape: "rect", group: null, group_uid: null };
      // Shift-draw: the new box joins the selection's group, as in the add-on
      if (g.shift && ed.sel.size) {
        const list = [...ed.sel];
        const has = list.find((b) => b.group !== null && b.group !== undefined);
        const gid = has ? { group: has.group, uid: has.group_uid } : { group: ed.doc.nextGroup++, uid: newId("g") };
        for (const b of [...list, box]) { b.group = gid.group; b.group_uid = gid.uid; }
        ed.sel.add(box);
      } else ed.sel = new Set([box]);
      (ed.doc.boxes[String(ed.page)] ||= []).push(box);
      changed();
    }
  } else if (g.kind === "band" && g.draft) {
    const d = g.draft;
    const inside = boxesHere().filter((b) => b.x < d.x + d.w && b.x + b.w > d.x && b.y < d.y + d.h && b.y + b.h > d.y);
    ed.sel = new Set(g.shift ? [...ed.sel, ...inside] : inside);
  } else if (g.kind === "detect") {
    if (g.draft && g.draft.w > 4 && g.draft.h > 4 && !cancelled) detectIn(g.draft);
    ed.detect = false;
  } else if (g.kind === "move" || g.kind === "resize") {
    changed();
  } else if (!g.moved) {
    if (g.kind === "box") {
      if (g.shift) { if (ed.sel.has(g.box)) ed.sel.delete(g.box); else ed.sel.add(g.box); }
      else ed.sel = new Set([g.box]);
    } else {
      const now = Date.now();
      if (e.pointerType === "touch" && now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
        if (ed.fitted) zoomTo(ed.k * 2.5, e.clientX, e.clientY); else fitView();
        lastTap.t = 0;
      } else lastTap = { t: now, x: e.clientX, y: e.clientY };
      ed.sel.clear();
    }
  }
  draw();
  syncBar();
}

function onWheel(e) {
  if (!ed.doc) return;
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) { zoomTo(ed.k * Math.exp(-e.deltaY / 160), e.clientX, e.clientY); return; }
  const before = [ed.ox, ed.oy];
  ed.ox -= e.deltaX; ed.oy -= e.deltaY; ed.fitted = false;
  place();
  // a slide that can't move: scrolling goes through the slides, as in the add-on
  if (Math.abs(ed.ox - before[0]) < 0.5 && Math.abs(ed.oy - before[1]) < 0.5 && Math.abs(e.deltaY) > 30 && !onWheel.lock) {
    onWheel.lock = true;
    setTimeout(() => { onWheel.lock = false; }, 350);
    goTo(ed.page + (e.deltaY > 0 ? 1 : -1));
  }
}

// ------------------------------------------------------------------ editing commands

function group() {
  const list = [...ed.sel];
  if (list.length < 2 || readOnly()) return;
  remember();
  const gid = { group: ed.doc.nextGroup++, uid: newId("g") };
  for (const b of list) { b.group = gid.group; b.group_uid = gid.uid; }
  changed(); draw();
}
function ungroup() {
  const list = [...ed.sel].filter((b) => b.group !== null && b.group !== undefined);
  if (!list.length || readOnly()) return;
  remember();
  for (const b of list) { b.group = null; b.group_uid = null; }
  changed(); draw();
}
function deleteSel() {
  if (!ed.sel.size || readOnly()) return;
  remember();
  const key = String(ed.page);
  ed.doc.boxes[key] = boxesHere().filter((b) => !ed.sel.has(b));
  if (!ed.doc.boxes[key].length) delete ed.doc.boxes[key];
  ed.sel.clear();
  changed(); draw();
}
function selectAll() { ed.sel = new Set(boxesHere()); draw(); syncBar(); }
function nudge(dx, dy) {
  if (!ed.sel.size || readOnly()) return;
  remember();
  const [W, H] = ed.size;
  for (const b of ed.sel) { b.x = Math.max(0, Math.min(W - b.w, b.x + dx)); b.y = Math.max(0, Math.min(H - b.h, b.y + dy)); }
  changed(); draw();
}
// the clipboard survives page turns, so one layout can be stamped on every slide
function copy() { if (ed.sel.size) ed.clip = JSON.stringify([...ed.sel]); }
function paste() {
  if (!ed.clip || readOnly()) return;
  remember();
  const groups = new Map();
  const here = (ed.doc.boxes[String(ed.page)] ||= []);
  const [W, H] = ed.size;
  ed.sel.clear();
  for (const b of JSON.parse(ed.clip)) {
    const nb = { ...b, id: newId("w"), x: Math.min(b.x, Math.max(0, W - b.w)), y: Math.min(b.y, Math.max(0, H - b.h)) };
    if (b.group !== null && b.group !== undefined) {
      if (!groups.has(b.group_uid)) groups.set(b.group_uid, { group: ed.doc.nextGroup++, uid: newId("g") });
      const g = groups.get(b.group_uid);
      nb.group = g.group; nb.group_uid = g.uid;
    }
    here.push(nb);
    ed.sel.add(nb);
  }
  changed(); draw();
}

// Detect: every line of text inside the region gets a box, from the PDF's
// own text. (The add-on also reads text in pictures; a scanned slide has no
// text here, so Detect finds nothing on one.)
async function detectIn(r) {
  try {
    const lib = await pdfjs();
    const page = await ed.pdf.getPage(ed.page + 1);
    const vp = page.getViewport({ scale: SCALE });
    const { items } = await page.getTextContent();
    const runs = [];
    for (const it of items) {
      if (!it.str || !it.str.trim()) continue;
      const t = lib.Util.transform(vp.transform, it.transform);
      const h = Math.hypot(t[2], t[3]);
      const w = it.width * SCALE;
      const x = t[4], top = t[5] - h * 0.86, bottom = t[5] + h * 0.22;
      const cx = x + w / 2, cy = (top + bottom) / 2;
      if (cx < r.x || cx > r.x + r.w || cy < r.y || cy > r.y + r.h) continue;
      runs.push({ x0: x, x1: x + w, y0: top, y1: bottom, h });
    }
    runs.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
    const lines = [];
    for (const run of runs) {
      const line = lines.find((l) => Math.min(l.y1, run.y1) - Math.max(l.y0, run.y0) > 0.5 * Math.min(l.y1 - l.y0, run.y1 - run.y0)
        && run.x0 - l.x1 < 1.6 * run.h && l.x0 - run.x1 < 1.6 * run.h);
      if (line) { line.x0 = Math.min(line.x0, run.x0); line.x1 = Math.max(line.x1, run.x1); line.y0 = Math.min(line.y0, run.y0); line.y1 = Math.max(line.y1, run.y1); }
      else lines.push({ ...run });
    }
    if (!lines.length) { toast("No text found there."); return; }
    remember();
    const here = (ed.doc.boxes[String(ed.page)] ||= []);
    const [W, H] = ed.size;
    ed.sel.clear();
    for (const l of lines) {
      const pad = (l.y1 - l.y0) * 0.12;
      const x = Math.max(0, Math.round(l.x0 - pad)), y = Math.max(0, Math.round(l.y0 - pad));
      const b = { id: newId("w"), x, y, w: Math.min(W - x, Math.round(l.x1 - l.x0 + 2 * pad)), h: Math.min(H - y, Math.round(l.y1 - l.y0 + 2 * pad)), shape: "rect", group: null, group_uid: null };
      here.push(b);
      ed.sel.add(b);
    }
    changed(); draw();
  } catch { toast("Couldn't read the text on this slide."); }
}

function setTool(t) { ed.tool = t; ed.detect = false; syncBar(); }
function armDetect() { if (!ed.doc || readOnly()) return; ed.detect = !ed.detect; syncBar(); }

function setMode(m) {
  if (!ed.doc || readOnly() || (ed.doc.pageModes[String(ed.page)] || "ao") === m) return;
  remember();
  if (m === "ao") delete ed.doc.pageModes[String(ed.page)];
  else ed.doc.pageModes[String(ed.page)] = m;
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
    b.classList.toggle("on", !!doc && !ro && (t === "detect" ? ed.detect : !ed.detect && ed.tool === t));
  }
  $("w-zoom").disabled = !doc;
  $("w-generate").disabled = !doc || ro;
  for (const b of document.querySelectorAll("[data-cloze]")) b.disabled = !doc || ro;
  if (!doc) $("w-zoom").textContent = "100%";
  const create = $("w-create");
  create.disabled = !doc || !n || ro;
  $("w-create-text").textContent = ro ? "In Anki" : "Create";
  $("w-badge").textContent = n > 999 ? "999+" : String(n);
  $("w-badge").classList.toggle("hidden", !n || ro);
  for (const id of ["w-modes", "w-pager", "w-tools-low"]) $(id).classList.toggle("hidden", !doc);
  if (doc) {
    $("w-pages").textContent = `${ed.page + 1} of ${doc.pageCount}`;
    $("w-prev").disabled = ed.page <= 0;
    $("w-next").disabled = ed.page >= doc.pageCount - 1;
    const mode = doc.pageModes[String(ed.page)] || "ao";
    for (const b of document.querySelectorAll("[data-mode]")) { b.classList.toggle("on", b.dataset.mode === mode); b.disabled = ro; }
  }
  const st = $("w-stage");
  st.classList.toggle("select", ed.tool === "select" && !ed.detect);
  st.classList.toggle("ro", ro);
}

// ------------------------------------------------------------------ popovers

let openPop = null;
function closePops() {
  $("w-pop-notes").classList.add("hidden");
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

async function showOpenMenu() {
  const list = $("w-recent");
  list.textContent = "";
  const docs = (await idb.all()).sort((a, b) => b.updatedAt - a.updatedAt);
  const here = new Set(docs.map((d) => d.sent?.id).filter(Boolean));
  const remote = serverDecks.filter((s) => s.status === "waiting" && !here.has(s.id));
  const rows = [
    ...docs.map((d) => ({ name: d.title || d.name, k: statusOf(d), go: () => openDoc(d.id), on: ed.doc?.id === d.id })),
    ...remote.map((s) => ({ name: s.title, k: "From Another Device", go: () => openRemote(s) })),
  ];
  $("w-recent-head").classList.toggle("hidden", !rows.length);
  for (const r of rows.slice(0, 30)) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "w-item";
    b.innerHTML = `<span class="w-item-name"></span><span class="w-k"></span>`;
    b.firstChild.textContent = r.name;
    b.lastChild.textContent = r.k;
    b.disabled = !!r.on;
    b.addEventListener("click", () => { closePops(); r.go(); });
    list.append(b);
  }
  $("w-remove").disabled = !ed.doc;
  popUnder($("w-pop-open"), $("w-open"));
}

async function removeDoc() {
  const doc = ed.doc, btn = $("w-remove");
  if (!doc) return;
  if (!btn.dataset.armed) {
    btn.dataset.armed = "1";
    btn.textContent = "Remove This PDF?";
    setTimeout(() => { delete btn.dataset.armed; btn.textContent = "Remove This PDF"; }, 3000);
    return;
  }
  delete btn.dataset.armed;
  btn.textContent = "Remove This PDF";
  closePops();
  try {
    if (doc.sent && user) await api(`/v1/web/decks/${enc(doc.sent.id)}`, { method: "DELETE", user }).catch((e) => { if (e.status !== 404) throw e; });
  } catch (e) { toast(e.message); return; }
  await idb.del(doc.id);
  serverDecks = serverDecks.filter((s) => s.id !== doc.sent?.id);
  closeDoc();
}

function closeDoc() {
  if (ed.pdf) closePdf(ed.pdf);
  ed.pdf = null; ed.doc = null; ed.sel.clear();
  $("w-page").classList.add("hidden");
  $("w-rail").classList.add("hidden");
  $("w-rail").textContent = "";
  $("w-empty").classList.remove("hidden");
  document.title = "Make Cards";
  history.replaceState(null, "", location.pathname);
  syncBar();
}

function showTitle() {
  const d = ed.doc, ro = readOnly();
  $("w-f-title").value = d.title;
  $("w-f-deck").value = d.deck;
  $("w-notes-name").textContent = d.notesName || "Choose";
  $("w-f-title").disabled = $("w-f-deck").disabled = ro;
  $("w-notes-btn").disabled = !!d.sent;     // the notes PDF goes up with the first send only
  const decks = JSON.parse(localStorage.getItem("po-make-decks") || "[]");
  const dl = $("w-decks");
  dl.textContent = "";
  for (const n of decks) { const o = document.createElement("option"); o.value = n; dl.append(o); }
  popUnder($("w-pop-title"), $("w-title"));
}
function saveTitle() {
  if (!ed.doc || readOnly()) return;
  const title = $("w-f-title").value.trim() || ed.doc.name.replace(/\.pdf$/i, "");
  const deck = $("w-f-deck").value.split("::").map((s) => s.trim()).filter(Boolean).join("::");
  if (title === ed.doc.title && deck === ed.doc.deck) return;
  ed.doc.title = title;
  ed.doc.deck = deck;
  if (deck) {
    localStorage.setItem("po-make-deck", deck);
    const decks = JSON.parse(localStorage.getItem("po-make-decks") || "[]").filter((n) => n !== deck);
    localStorage.setItem("po-make-decks", JSON.stringify([deck, ...decks].slice(0, 30)));
  }
  document.title = title;
  changed();
}

function showNotesMenu() {
  const pop = $("w-pop-notes");
  $("w-notes-remove").classList.toggle("hidden", !ed.doc.notes);
  pop.classList.remove("hidden");
  const a = $("w-notes-btn").getBoundingClientRect();
  pop.style.left = `${a.left}px`;
  pop.style.top = `${a.bottom + 4}px`;
  pop.style.minWidth = `${a.width}px`;
}

function showZoom() {
  $("w-zoom-slider").value = Math.round(ed.k * SCALE * 100);
  popUnder($("w-pop-zoom"), $("w-zoom"), "center");
}

function showCreate() {
  const sent = ed.doc.sent, btn = $("w-send");
  btn.disabled = false;
  if (!user) btn.innerHTML = `${G_ICON}Sign In to Send to Anki`;
  else if (sent?.status === "waiting" && !sent.dirty) { btn.textContent = "Waiting for Anki"; btn.disabled = true; }
  else if (sent?.status === "waiting") btn.textContent = "Send Changes";
  else btn.textContent = "Send to Anki";
  $("w-create-status").textContent = "";
  $("w-create-status").classList.remove("err");
  $("w-download").disabled = false;
  popUnder($("w-pop-create"), $("w-create"), "right");
}

function contextAt(cx, cy) {
  const [x, y] = toPage(cx, cy);
  const hit = hitBox(x, y);
  if (hit && !ed.sel.has(hit)) ed.sel = new Set([hit]);
  draw();
  const list = [...ed.sel], ro = readOnly();
  $("w-c-group").disabled = ro || list.length < 2;
  $("w-c-ungroup").disabled = ro || !list.some((b) => b.group !== null && b.group !== undefined);
  $("w-c-copy").disabled = !list.length;
  $("w-c-paste").disabled = ro || !ed.clip;
  $("w-c-delete").disabled = ro || !list.length;
  const pop = $("w-pop-context");
  closePops();
  pop.classList.remove("hidden");
  pop.style.left = `${Math.max(8, Math.min(cx, window.innerWidth - pop.offsetWidth - 8))}px`;
  pop.style.top = `${Math.max(8, Math.min(cy, window.innerHeight - pop.offsetHeight - 8))}px`;
  openPop = pop;
}

// ------------------------------------------------------------------ send and download

async function putFile(id, kind, blob) {
  const res = await fetch(`${API}/v1/web/decks/${enc(id)}/file/${kind}`, {
    method: "PUT", body: blob, headers: { authorization: `Bearer ${await user.getIdToken()}`, "content-type": "application/pdf" },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `Upload failed (${res.status})`); e.status = res.status; throw e; }
  return data;
}

async function send() {
  const status = $("w-create-status"), btn = $("w-send");
  status.classList.remove("err");
  if (!user) { try { await signIn(); } catch (e) { status.textContent = e.message; status.classList.add("err"); } return; }
  saveTitle();
  const doc = ed.doc;
  btn.disabled = true;
  btn.textContent = "Sending…";
  status.textContent = "";
  try {
    const body = { title: doc.title, deck: doc.deck || "Default", boxes: doc.boxes, page_modes: doc.pageModes };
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
    } else {
      await api(`/v1/web/decks/${enc(doc.sent.id)}`, { method: "PUT", user, body });
    }
    doc.sent.dirty = false;
    save();
    btn.textContent = "Waiting for Anki";
    status.textContent = "Sent";
    syncBar();
  } catch (e) {
    if (e.status === 409 && doc.sent) { doc.sent.status = "in_anki"; save(); syncBar(); draw(); }
    if (e.status === 404 && doc.sent) { doc.sent = null; save(); }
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
  status.classList.remove("err");
  saveTitle();
  const doc = ed.doc;
  try {
    const [SQL, { zipSync }] = await Promise.all([sqljs(), import(`${VENDOR}/fflate/fflate.mjs`)]);
    const want = Object.keys(doc.boxes).map(Number).filter((i) => doc.boxes[i]?.length).sort((a, b) => a - b);
    const pages = [];
    const c = document.createElement("canvas");
    for (const [n, i] of want.entries()) {
      status.textContent = `Making Deck ${Math.round((n / want.length) * 100)}%`;
      const [w, h] = await renderPage(ed.pdf, i, c);
      const png = new Uint8Array(await (await new Promise((ok) => c.toBlob(ok, "image/png"))).arrayBuffer());
      pages.push({ index: i, width: w, height: h, png, boxes: doc.boxes[i], mode: doc.pageModes[String(i)] || "ao" });
    }
    c.width = c.height = 0;
    const { bytes } = await buildApkg({ id: doc.id, title: doc.title, deck: doc.deck || "Default", pageCount: doc.pageCount }, pages, { SQL, zipSync });
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(doc.title || "Deck").replace(/[\\/:*?"<>|]+/g, " ").trim()}.apkg`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    status.textContent = "Downloaded";
    window.poTrack?.("deck_downloaded", { cards: cardCount(doc.boxes), pages: doc.pageCount });
  } catch (e) {
    status.textContent = e.message || "Couldn't make the deck.";
    status.classList.add("err");
  }
  btn.disabled = false;
}

// ------------------------------------------------------------------ Cloze and Generate (cloze.js, generate.js)

// What those modules reach the editor through. They keep to this and to
// their own markup; everything else here is the editor's.
export const editor = {
  get doc() { return ed.doc; },
  get pdf() { return ed.pdf; },
  get page() { return ed.page; },        // 0-based slide on show
  get size() { return ed.size; },        // [w, h] of that slide in px at SCALE
  get user() { return user; },
  get readOnly() { return readOnly(); },
  SCALE, api, API, signIn,
  goTo,                                  // goTo(i) shows slide i
  renderPage: (i, canvas, scale = SCALE) => renderPage(ed.pdf, i, canvas, scale),
  remember,                              // call before a change, so Ctrl Z undoes it
  changed,                               // call after a change to doc (saves, recounts, repaints the thumb)
  redraw: () => { draw(); for (let i = 0; i < (ed.doc?.pageCount || 0); i++) paintThumb(i); syncBar(); },
  refit: () => { if (ed.doc && ed.size[0]) { if (ed.fitted) fitView(); else place(); } },
  toast,
  stage: () => $("w-stage"),
};

const panels = {};
async function openPanel(name) {
  if (!ed.doc) return;
  closePops();
  try {
    panels[name] ||= await import(`/assets/make/${name}.js?v=${document.querySelector('script[src*="make.js"]').src.split("v=")[1] || ""}`);
    panels[name].toggle(editor);
  } catch (e) { toast(e.message || "Couldn't open that."); }
  syncBar();
}

// ------------------------------------------------------------------ wiring

function wire() {
  for (const el of document.querySelectorAll("[data-icon]")) el.insertAdjacentHTML("afterbegin", icon(el.dataset.icon));
  for (const el of document.querySelectorAll("[data-mode]")) el.innerHTML = modeIcon(el.dataset.mode);

  const file = $("w-file");
  const pick = () => { closePops(); file.click(); };
  $("w-empty-open").addEventListener("click", pick);
  $("w-open-pdf").addEventListener("click", pick);
  file.addEventListener("change", () => { addFile(file.files[0]); file.value = ""; });
  $("w-open").addEventListener("click", () => { if (openPop?.id === "w-pop-open") closePops(); else showOpenMenu(); });
  $("w-remove").addEventListener("click", removeDoc);
  document.addEventListener("dragover", (e) => e.preventDefault());
  document.addEventListener("drop", (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) addFile(f); });

  $("w-rail-btn").addEventListener("click", () => toggleRail());
  $("w-title").addEventListener("click", () => { if (openPop?.id === "w-pop-title") closePops(); else showTitle(); });
  $("w-pop-title").addEventListener("submit", (e) => { e.preventDefault(); closePops(); });
  $("w-notes-btn").addEventListener("click", showNotesMenu);
  const notes = $("w-notes-file");
  $("w-notes-choose").addEventListener("click", () => { $("w-pop-notes").classList.add("hidden"); notes.click(); });
  $("w-notes-remove").addEventListener("click", () => {
    $("w-pop-notes").classList.add("hidden");
    ed.doc.notes = null; ed.doc.notesName = "";
    $("w-notes-name").textContent = "Choose";
    changed({ boxes: false });
  });
  notes.addEventListener("change", () => {
    const f = notes.files[0];
    notes.value = "";
    if (!f || !ed.doc) return;
    ed.doc.notes = f; ed.doc.notesName = f.name;
    $("w-notes-name").textContent = f.name;
    changed({ boxes: false });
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
  $("w-zoom-slider").addEventListener("input", (e) => zoomTo(Number(e.target.value) / 100 / SCALE));
  $("w-fit").addEventListener("click", () => { closePops(); fitView(); });
  $("w-create").addEventListener("click", () => { if (openPop?.id === "w-pop-create") closePops(); else showCreate(); });
  $("w-send").addEventListener("click", send);
  $("w-download").addEventListener("click", download);
  const menu = { "w-c-group": group, "w-c-ungroup": ungroup, "w-c-copy": copy, "w-c-paste": paste, "w-c-delete": deleteSel };
  for (const [id, fn] of Object.entries(menu)) $(id).addEventListener("click", () => { closePops(); fn(); syncBar(); });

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
  stage.addEventListener("contextmenu", (e) => e.preventDefault());
  stage.addEventListener("wheel", onWheel, { passive: false });
  for (const t of ["gesturestart", "gesturechange"]) document.addEventListener(t, (e) => e.preventDefault());
  let wasNarrow = narrow();
  window.addEventListener("resize", () => {
    if (narrow() !== wasNarrow) { wasNarrow = narrow(); toggleRail(railOn()); return; }
    if (ed.doc && ed.size[0]) { if (ed.fitted) fitView(); else place(); }
  });

  // the add-on's shortcuts
  document.addEventListener("keydown", (e) => {
    const typing = e.target.closest("input, textarea");
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    if (e.key === "Escape") { closePops(); ed.detect = false; ed.sel.clear(); draw(); syncBar(); return; }
    if (typing) return;
    if (mod && k === "o") { e.preventDefault(); pick(); return; }
    if (!ed.doc) return;
    if (mod && k === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
    else if (mod && k === "y") { e.preventDefault(); redo(); }
    else if (mod && k === "c") copy();
    else if (mod && k === "v") { e.preventDefault(); paste(); }
    else if (mod && k === "a") { e.preventDefault(); selectAll(); }
    else if (mod && k === "0") { e.preventDefault(); fitView(); }
    else if (mod && (k === "=" || k === "+")) { e.preventDefault(); zoomTo(ed.k * 1.25); }
    else if (mod && k === "-") { e.preventDefault(); zoomTo(ed.k / 1.25); }
    else if (mod) return;
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); deleteSel(); }
    else if (k === "d") setTool("draw");
    else if (k === "v") setTool("select");
    else if (k === "f") armDetect();
    else if (k === "t") setTool("text");
    else if (k === "g") group();
    else if (k === "u") ungroup();
    else if (e.key.startsWith("Arrow") && ed.sel.size) {
      e.preventDefault();
      const s = e.shiftKey ? 10 : 1;
      nudge(e.key === "ArrowLeft" ? -s : e.key === "ArrowRight" ? s : 0, e.key === "ArrowUp" ? -s : e.key === "ArrowDown" ? s : 0);
    }
    else if (e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === "PageDown") { e.preventDefault(); goTo(ed.page + 1); }
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "PageUp") { e.preventDefault(); goTo(ed.page - 1); }
    syncBar();
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) save(); });
}

// shortcut labels as the add-on's menus show them on this computer
if (/Mac|iPhone|iPad/.test(navigator.platform)) for (const k of document.querySelectorAll(".w-key")) k.textContent = k.textContent.replace("Ctrl ", "\u2318");
wire();
syncBar();
watchUser(async (u) => {
  user = u;
  await refreshServer();
  if (openPop?.id === "w-pop-create") showCreate();
});
// open what was open last, as the add-on reopens its last session
const start = new URLSearchParams(location.search).get("doc");
(start ? Promise.resolve(start) : idb.all().then((docs) => docs.sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id))
  .then((id) => { if (id && !ed.doc) openDoc(id); })
  .catch(() => {});
