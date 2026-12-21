// Make Cards: box a PDF in the browser (iPad, iPhone, any computer), then
// send it to Anki through the add-on or download it as a deck file.
//
// Work is kept in this browser (IndexedDB) until it is deleted. Boxes are in
// the add-on's session format, in pixels at SCALE, so the add-on builds the
// very same cards from them (eval/web-decks-contract.md in the server repo).

import { watchUser, signIn, api, API } from "/assets/app.js";
import { cardCount, buildApkg } from "/assets/make/apkg.js";

const SCALE = 2;                  // one PDF point = 2 px, as the add-on renders
const MIN_BOX = 6;                // px at SCALE; smaller drags are taps
const SLOP = 5;                   // CSS px a finger may wander before a tap is a drag
const HANDLE = 14;                // CSS px around a corner that grabs it
const VENDOR = "/assets/vendor";
const $ = (id) => document.getElementById(id);
const enc = encodeURIComponent;

let user = null;
let serverDecks = [];             // the account's web decks, when signed in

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
  const data = new Uint8Array(await blob.arrayBuffer());
  return lib.getDocument({
    data,
    cMapUrl: `${VENDOR}/pdfjs/cmaps/`, cMapPacked: true,
    standardFontDataUrl: `${VENDOR}/pdfjs/standard_fonts/`,
    wasmUrl: `${VENDOR}/pdfjs/wasm/`, iccUrl: `${VENDOR}/pdfjs/iccs/`,
  }).promise;
}

// pdf.js 6 closes a document through the task that loaded it
function closePdf(pdf) {
  try { (pdf?.destroy ? pdf.destroy() : pdf?.loadingTask?.destroy())?.catch?.(() => {}); } catch {}
}

async function renderPage(pdf, index, canvas) {
  const page = await pdf.getPage(index + 1);
  const vp = page.getViewport({ scale: SCALE });
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  page.cleanup();
  return [canvas.width, canvas.height];
}

// ------------------------------------------------------------------ home

function show(view) {
  document.body.classList.toggle("mk-editing", view === "edit");
  $("mk-home").classList.toggle("hidden", view !== "home");
  $("mk-edit").classList.toggle("hidden", view !== "edit");
}

const STATUS = { uploading: "Not Sent", waiting: "Waiting for Anki", in_anki: "In Anki" };

function statusOf(doc) {
  if (!doc.sent) return "";
  if (doc.sent.status === "waiting" && doc.sent.dirty) return "Changes Not Sent";
  return STATUS[doc.sent.status] || "";
}

async function renderHome() {
  const docs = (await idb.all()).sort((a, b) => b.updatedAt - a.updatedAt);
  const local = new Set(docs.map((d) => d.sent?.id).filter(Boolean));
  const list = $("mk-list");
  list.textContent = "";
  const rows = [
    ...docs.map((d) => ({ doc: d, name: d.title || d.name, cards: cardCount(d.boxes), status: statusOf(d), when: d.updatedAt })),
    ...serverDecks.filter((s) => !local.has(s.id)).map((s) => ({ remote: s, name: s.title, cards: s.cards, status: STATUS[s.status] || "", when: s.updated_at })),
  ].sort((a, b) => b.when - a.when);
  $("mk-decks").classList.toggle("hidden", !rows.length);
  for (const r of rows) {
    const item = document.createElement("div");
    item.className = "h-item mk-item";
    const name = document.createElement("span");
    name.className = "h-item-name";
    name.textContent = r.name;
    const stat = document.createElement("span");
    stat.className = "h-stat";
    stat.innerHTML = `<span>${r.cards} card${r.cards === 1 ? "" : "s"}</span>${r.status ? `<span class="mk-chip${r.status === "In Anki" ? " done" : ""}">${r.status}</span>` : ""}`;
    item.append(name, stat);
    const canOpen = r.doc || r.remote.status === "waiting";
    if (canOpen) {
      item.tabIndex = 0;
      item.setAttribute("role", "button");
      const go = () => (r.doc ? openDoc(r.doc.id) : openRemote(r.remote));
      item.addEventListener("click", (e) => { if (!e.target.closest("button")) go(); });
      item.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    }
    const del = document.createElement("button");
    del.type = "button";
    del.className = "h-small";
    del.textContent = "Delete";
    del.addEventListener("click", async () => {
      if (!del.classList.contains("armed")) {
        del.classList.add("armed");
        del.textContent = "Delete?";
        setTimeout(() => { del.classList.remove("armed"); del.textContent = "Delete"; }, 3000);
        return;
      }
      del.disabled = true;
      const sid = r.doc?.sent?.id || r.remote?.id;
      try {
        if (sid && user) await api(`/v1/web/decks/${enc(sid)}`, { method: "DELETE", user }).catch((e) => { if (e.status !== 404) throw e; });
        if (r.doc) await idb.del(r.doc.id);
        serverDecks = serverDecks.filter((s) => s.id !== sid);
      } catch (e) {
        del.disabled = false;
        flash(e.message);
      }
      renderHome();
    });
    item.append(del);
    list.append(item);
  }
}

async function refreshServer() {
  if (!user) { serverDecks = []; return; }
  try {
    serverDecks = (await api("/v1/web/decks", { user })).decks;
  } catch { return; }
  // what happened to the ones sent from here
  for (const d of await idb.all()) {
    const s = d.sent && serverDecks.find((x) => x.id === d.sent.id);
    if (d.sent && d.sent.status !== "uploading" && !s) { d.sent = null; await idb.put(d); }        // deleted elsewhere
    else if (s && s.status !== d.sent.status && !(d.sent.status === "uploading" && s.status === "uploading")) {
      d.sent.status = s.status;
      await idb.put(d);
    }
  }
}

function flash(msg) {
  const el = $("mk-flash");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(flash.t);
  flash.t = setTimeout(() => el.classList.add("hidden"), 5000);
}

// ------------------------------------------------------------------ opening

async function addFile(file) {
  if (!file) return;
  if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) { flash("That isn't a PDF."); return; }
  let pdf;
  try { pdf = await openPdf(file); } catch { flash("This PDF couldn't be opened."); return; }
  const doc = {
    id: newId("d"), name: file.name, title: file.name.replace(/\.pdf$/i, ""), deck: localStorage.getItem("po-make-deck") || "",
    pdf: file, notes: null, notesName: "", pageCount: pdf.numPages, boxes: {}, nextGroup: 1,
    createdAt: Date.now(), updatedAt: Date.now(), sent: null,
  };
  closePdf(pdf);
  await idb.put(doc);
  openDoc(doc.id);
}

// A deck sent from another device, still waiting for Anki: bring it here.
async function openRemote(s) {
  flash("Opening…");
  try {
    const full = await api(`/v1/web/decks/${enc(s.id)}`, { user });
    const get = async (kind) => {
      const res = await fetch(`${API}/v1/web/decks/${enc(s.id)}/file/${kind}`, { headers: { authorization: `Bearer ${await user.getIdToken()}` } });
      if (!res.ok) throw new Error(`Download failed (${res.status})`);
      return res.blob();
    };
    const pdf = await get("slides");
    const notes = full.notes_name ? await get("notes") : null;
    let next = 1;
    for (const list of Object.values(full.boxes)) for (const b of list) if (b.group !== null) next = Math.max(next, b.group + 1);
    const doc = {
      id: newId("d"), name: full.pdf_name, title: full.title, deck: full.deck, pdf: new Blob([pdf], { type: "application/pdf" }),
      notes, notesName: full.notes_name || "", pageCount: full.page_count, boxes: full.boxes, nextGroup: next,
      createdAt: Date.now(), updatedAt: Date.now(), sent: { id: s.id, status: full.status, dirty: false },
    };
    await idb.put(doc);
    $("mk-flash").classList.add("hidden");
    openDoc(doc.id);
  } catch (e) {
    flash(e.message);
  }
}

// ------------------------------------------------------------------ editor state

const ed = {
  doc: null, pdf: null, page: 0, size: [0, 0],
  sel: null,                 // selected box
  grouping: null,            // {group, uid} while picking group members
  undo: [],
  zoom: 1, ox: 0, oy: 0,     // view: page placed at (ox, oy), scaled by zoom
  renderToken: 0,
};

const readOnly = () => ed.doc?.sent?.status === "in_anki";
const boxesHere = () => (ed.doc.boxes[String(ed.page)] ||= []);

async function openDoc(id) {
  const doc = await idb.get(id);
  if (!doc) { show("home"); renderHome(); return; }
  if (ed.pdf) { closePdf(ed.pdf); ed.pdf = null; }
  ed.doc = doc;
  ed.undo = [];
  ed.sel = null;
  ed.grouping = null;
  try { ed.pdf = await openPdf(doc.pdf); } catch { flash("This PDF couldn't be opened."); return; }
  if (location.search !== `?doc=${id}`) history.pushState({ doc: id }, "", `?doc=${id}`);
  show("edit");
  $("mk-title").textContent = doc.title || doc.name;
  goTo(Math.min(doc.lastPage || 0, doc.pageCount - 1));
  updateBar();
  if (user && doc.sent) {
    refreshServer().then(() => idb.get(id)).then((d) => {
      if (d && ed.doc?.id === id && d.sent?.status !== ed.doc.sent?.status) { ed.doc.sent = d.sent; updateBar(); draw(); }
    });
  }
}

function closeDoc() {
  if (ed.pdf) { closePdf(ed.pdf); ed.pdf = null; }
  ed.doc = null;
  closeSheets();
  show("home");
  renderHome();
}

let saveTimer = 0;
function changed({ boxes = true } = {}) {
  ed.doc.updatedAt = Date.now();
  if (boxes && ed.doc.sent?.status === "waiting") ed.doc.sent.dirty = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 400);
  updateBar();
}
function save() {
  clearTimeout(saveTimer);
  if (ed.doc) idb.put(ed.doc).catch(() => flash("Couldn't save in this browser."));
}

function snapshot() {
  ed.undo.push(JSON.stringify({ boxes: ed.doc.boxes, nextGroup: ed.doc.nextGroup }));
  if (ed.undo.length > 100) ed.undo.shift();
}
function undo() {
  const s = ed.undo.pop();
  if (!s) return;
  const v = JSON.parse(s);
  ed.doc.boxes = v.boxes;
  ed.doc.nextGroup = v.nextGroup;
  ed.sel = null;
  if (ed.grouping) ed.grouping = null;
  changed();
  draw();
}

// ------------------------------------------------------------------ pages and view

async function goTo(i) {
  if (!ed.doc) return;
  i = Math.max(0, Math.min(ed.doc.pageCount - 1, i));
  ed.page = i;
  ed.sel = null;
  if (ed.grouping) ed.grouping = null;
  ed.doc.lastPage = i;
  const token = ++ed.renderToken;
  const off = document.createElement("canvas");
  try {
    ed.size = await renderPage(ed.pdf, i, off);
  } catch { if (token === ed.renderToken) flash("This page couldn't be drawn."); return; }
  if (token !== ed.renderToken) return;
  const c = $("mk-canvas");
  c.width = off.width; c.height = off.height;
  c.getContext("2d").drawImage(off, 0, 0);
  $("mk-svg").setAttribute("viewBox", `0 0 ${ed.size[0]} ${ed.size[1]}`);
  fit();
  draw();
  updateBar();
  save();
}

// The page at its largest that fits the stage, at zoom 1.
function base() {
  const st = $("mk-stage").getBoundingClientRect();
  const pad = 12;
  const s = Math.min((st.width - 2 * pad) / ed.size[0], (st.height - 2 * pad) / ed.size[1]);
  return { st, s, w: ed.size[0] * s, h: ed.size[1] * s };
}

function fit() {
  const b = base();
  ed.zoom = 1;
  ed.ox = (b.st.width - b.w) / 2;
  ed.oy = (b.st.height - b.h) / 2;
  place();
}

function place() {
  const b = base();
  const el = $("mk-page");
  el.style.width = `${b.w}px`;
  el.style.height = `${b.h}px`;
  el.style.transform = `translate(${ed.ox}px, ${ed.oy}px) scale(${ed.zoom})`;
  draw();
}

// stage-relative CSS px -> page px (at SCALE)
function toPage(sx, sy) {
  const b = base();
  const k = b.s * ed.zoom;
  return [(sx - ed.ox) / k, (sy - ed.oy) / k];
}
const pxPerCss = () => 1 / (base().s * ed.zoom);

function zoomAt(sx, sy, z) {
  z = Math.max(1, Math.min(8, z));
  const [px, py] = toPage(sx, sy);
  const b = base();
  ed.zoom = z;
  ed.ox = sx - px * b.s * z;
  ed.oy = sy - py * b.s * z;
  if (z === 1) { fit(); return; }
  place();
}

// ------------------------------------------------------------------ drawing the boxes

const GROUP_TINTS = ["#6e5aa8", "#3a6ea8", "#3f7d5c", "#a8730f", "#b3445a", "#5a8fa8"];
const SVGNS = "http://www.w3.org/2000/svg";

function draw() {
  if (!ed.doc) return;
  const svg = $("mk-svg");
  svg.textContent = "";
  const k = pxPerCss();
  const add = (tag, attrs) => {
    const el = document.createElementNS(SVGNS, tag);
    for (const [a, v] of Object.entries(attrs)) el.setAttribute(a, v);
    svg.append(el);
    return el;
  };
  for (const b of boxesHere()) {
    const g = b.group;
    const tint = g === null ? null : GROUP_TINTS[(g - 1) % GROUP_TINTS.length];
    const inGroupEdit = ed.grouping && g === ed.grouping.group;
    add("rect", {
      x: b.x, y: b.y, width: b.w, height: b.h,
      class: "mk-box" + (b === ed.sel ? " sel" : "") + (inGroupEdit ? " grouping" : ""),
      fill: tint || "rgb(120,120,120)", "fill-opacity": b === ed.sel ? 0.75 : 0.6,
      stroke: b === ed.sel || inGroupEdit ? "#574590" : tint || "none", "stroke-width": (b === ed.sel || inGroupEdit ? 2.5 : 1.5) * k,
    });
  }
  if (ed.sel && !readOnly() && !ed.grouping) {
    const b = ed.sel, r = 7 * k;
    for (const [cx, cy] of corners(b)) add("circle", { cx, cy, r, class: "mk-handle", "stroke-width": 2 * k });
  }
  if (draft) add("rect", { x: draft.x, y: draft.y, width: draft.w, height: draft.h, class: "mk-box draft", "stroke-width": 2 * k });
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
  if (!ed.sel || ed.grouping) return -1;
  const r = HANDLE * pxPerCss();
  return corners(ed.sel).findIndex(([cx, cy]) => Math.abs(cx - x) <= r && Math.abs(cy - y) <= r);
}

// ------------------------------------------------------------------ touch, pen and mouse

const pointers = new Map();   // pointerId -> {x, y} stage CSS px
let gesture = null;           // what one pointer is doing
let pinch = null;             // two fingers: {d, mx, my, zoom, ox, oy}
let draft = null;             // box being drawn
let lastTap = { t: 0, x: 0, y: 0 };

function stageXY(e) {
  const r = $("mk-stage").getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
}

function onDown(e) {
  if (!ed.doc || e.button > 0) return;
  $("mk-stage").setPointerCapture(e.pointerId);
  const [sx, sy] = stageXY(e);
  pointers.set(e.pointerId, { x: sx, y: sy });
  if (pointers.size === 2) {
    // a second finger: zoom and pan, and drop whatever the first one started
    if (gesture?.moved && (gesture.kind === "move" || gesture.kind === "resize")) undo();
    gesture = null; draft = null;
    const [a, b] = [...pointers.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, zoom: ed.zoom, ox: ed.ox, oy: ed.oy };
    draw();
    return;
  }
  if (pointers.size > 2) return;
  const [x, y] = toPage(sx, sy);
  const h = readOnly() ? -1 : hitHandle(x, y);
  const hit = hitBox(x, y);
  if (h >= 0) gesture = { kind: "resize", corner: h, box: ed.sel, start: [x, y], orig: { ...ed.sel }, sx, sy, moved: false };
  else if (hit) gesture = { kind: "box", box: hit, start: [x, y], orig: { ...hit }, sx, sy, moved: false };
  else gesture = { kind: readOnly() ? "pan" : "draw", start: [x, y], sx, sy, ox: ed.ox, oy: ed.oy, moved: false };
}

function onMove(e) {
  if (!pointers.has(e.pointerId)) return;
  const [sx, sy] = stageXY(e);
  pointers.set(e.pointerId, { x: sx, y: sy });
  if (pinch && pointers.size >= 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const z = Math.max(1, Math.min(8, pinch.zoom * d / pinch.d));
    const bs = base().s;
    const px = (pinch.mx - pinch.ox) / (bs * pinch.zoom), py = (pinch.my - pinch.oy) / (bs * pinch.zoom);
    ed.zoom = z;
    ed.ox = mx - px * bs * z;
    ed.oy = my - py * bs * z;
    place();
    return;
  }
  const g = gesture;
  if (!g) return;
  if (!g.moved && Math.hypot(sx - g.sx, sy - g.sy) < SLOP) return;
  if (!g.moved) {
    g.moved = true;
    if (g.kind === "box") {
      if (readOnly() || ed.grouping) { g.kind = "pan"; g.ox = ed.ox; g.oy = ed.oy; }
      else { snapshot(); ed.sel = g.box; g.kind = "move"; }
    } else if (g.kind === "resize") snapshot();
  }
  const [x, y] = toPage(sx, sy);
  const [W, H] = ed.size;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  if (g.kind === "draw") {
    const [x0, y0] = g.start;
    const x1 = clamp(x, 0, W), y1 = clamp(y, 0, H);
    draft = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
  } else if (g.kind === "move") {
    const o = g.orig;
    g.box.x = clamp(o.x + x - g.start[0], 0, W - o.w);
    g.box.y = clamp(o.y + y - g.start[1], 0, H - o.h);
  } else if (g.kind === "resize") {
    const o = g.orig;
    let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h;
    const cx = clamp(x, 0, W), cy = clamp(y, 0, H);
    if (g.corner === 0 || g.corner === 2) x0 = cx; else x1 = cx;
    if (g.corner === 0 || g.corner === 1) y0 = cy; else y1 = cy;
    Object.assign(g.box, { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.max(MIN_BOX, Math.abs(x1 - x0)), h: Math.max(MIN_BOX, Math.abs(y1 - y0)) });
  } else if (g.kind === "pan") {
    if (ed.zoom > 1) { ed.ox = g.ox + sx - g.sx; ed.oy = g.oy + sy - g.sy; place(); return; }
  }
  draw();
}

function onUp(e) {
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);
  if (pinch) {
    if (pointers.size < 2) pinch = null;
    if (!pointers.size && ed.zoom <= 1.02) fit();
    gesture = null;
    return;
  }
  const g = gesture;
  gesture = null;
  if (!g) return;
  const r = (v) => Math.round(v * 10) / 10;
  if (g.kind === "draw" && draft) {
    const d = draft;
    draft = null;
    if (d.w >= MIN_BOX && d.h >= MIN_BOX && e.type !== "pointercancel") {
      snapshot();
      const box = { id: newId("w"), x: r(d.x), y: r(d.y), w: r(d.w), h: r(d.h), shape: "rect", group: null, group_uid: null };
      if (ed.grouping) { box.group = ed.grouping.group; box.group_uid = ed.grouping.uid; }
      boxesHere().push(box);
      ed.sel = ed.grouping ? null : box;
      changed();
    }
    draw();
    return;
  }
  if (g.kind === "move" || g.kind === "resize") {
    Object.assign(g.box, { x: r(g.box.x), y: r(g.box.y), w: r(g.box.w), h: r(g.box.h) });
    changed();
    draw();
    return;
  }
  if (g.moved) return;
  // a tap
  if (g.kind === "box") {
    if (ed.grouping) toggleMember(g.box);
    else ed.sel = ed.sel === g.box ? null : g.box;
  } else {
    const now = Date.now(), [sx, sy] = stageXY(e);
    if (now - lastTap.t < 320 && Math.hypot(sx - lastTap.x, sy - lastTap.y) < 30) {
      if (ed.zoom > 1) fit(); else zoomAt(sx, sy, 2.5);
      lastTap.t = 0;
    } else lastTap = { t: now, x: sx, y: sy };
    ed.sel = null;
  }
  draw();
  updateBar();
}

function onWheel(e) {
  if (!ed.doc) return;
  e.preventDefault();
  const [sx, sy] = stageXY(e);
  if (e.ctrlKey || e.metaKey) zoomAt(sx, sy, ed.zoom * Math.exp(-e.deltaY / 200));
  else if (ed.zoom > 1) { ed.ox -= e.deltaX; ed.oy -= e.deltaY; place(); }
}

// ------------------------------------------------------------------ groups

// Group: the selected box and every box tapped next become one card.
function startGroup() {
  if (readOnly()) return;
  if (ed.grouping) { endGroup(); return; }
  const b = ed.sel;
  snapshot();
  if (b && b.group === null) {
    b.group = ed.doc.nextGroup++;
    b.group_uid = newId("g");
    changed();
  }
  ed.grouping = b ? { group: b.group, uid: b.group_uid } : { group: ed.doc.nextGroup++, uid: newId("g") };
  ed.sel = null;
  draw();
  updateBar();
}

function toggleMember(b) {
  snapshot();
  if (b.group === ed.grouping.group) { b.group = null; b.group_uid = null; }
  else { b.group = ed.grouping.group; b.group_uid = ed.grouping.uid; }
  changed();
}

// A group of one is just a box again.
function endGroup() {
  const g = ed.grouping?.group;
  ed.grouping = null;
  for (const list of Object.values(ed.doc.boxes)) {
    const members = list.filter((b) => b.group === g);
    if (members.length === 1) { members[0].group = null; members[0].group_uid = null; }
  }
  changed();
  draw();
  updateBar();
}

function deleteSel() {
  if (!ed.sel || readOnly()) return;
  snapshot();
  const list = boxesHere();
  list.splice(list.indexOf(ed.sel), 1);
  if (!list.length) delete ed.doc.boxes[String(ed.page)];
  ed.sel = null;
  changed();
  draw();
}

// ------------------------------------------------------------------ bars

function updateBar() {
  if (!ed.doc) return;
  const n = cardCount(ed.doc.boxes);
  $("mk-pages").textContent = `${ed.page + 1} / ${ed.doc.pageCount}`;
  $("mk-prev").disabled = ed.page === 0;
  $("mk-next").disabled = ed.page >= ed.doc.pageCount - 1;
  $("mk-undo").disabled = !ed.undo.length || readOnly();
  $("mk-delete").disabled = !ed.sel || readOnly();
  $("mk-group").disabled = readOnly();
  $("mk-group").classList.toggle("on", !!ed.grouping);
  $("mk-group").textContent = ed.grouping ? "Done" : "Group";
  $("mk-create").disabled = readOnly() || !n;
  $("mk-create-label").textContent = readOnly() ? "In Anki" : "Create";
  $("mk-badge").textContent = n;
  $("mk-badge").classList.toggle("hidden", !n || readOnly());
  $("mk-edit").classList.toggle("ro", readOnly());
}

// ------------------------------------------------------------------ sheets

function closeSheets() {
  for (const id of ["mk-sheet", "mk-info"]) $(id).classList.add("hidden");
  $("mk-scrim").classList.add("hidden");
}
function openSheet(id) {
  closeSheets();
  $(id).classList.remove("hidden");
  $("mk-scrim").classList.remove("hidden");
}

function openInfo() {
  $("mk-f-title").value = ed.doc.title;
  $("mk-f-deck").value = ed.doc.deck;
  $("mk-f-notes").textContent = ed.doc.notesName || "None";
  $("mk-notes-remove").classList.toggle("hidden", !ed.doc.notes);
  for (const id of ["mk-f-title", "mk-f-deck"]) $(id).disabled = readOnly();
  // the notes PDF goes up with the first send only
  for (const id of ["mk-notes-pick", "mk-notes-remove"]) $(id).disabled = !!ed.doc.sent;
  openSheet("mk-info");
}

function saveInfo() {
  if (readOnly()) return;
  const title = $("mk-f-title").value.trim() || ed.doc.name.replace(/\.pdf$/i, "");
  const deck = $("mk-f-deck").value.split("::").map((s) => s.trim()).filter(Boolean).join("::");
  if (title !== ed.doc.title || deck !== ed.doc.deck) {
    ed.doc.title = title;
    ed.doc.deck = deck;
    if (deck) localStorage.setItem("po-make-deck", deck);
    $("mk-title").textContent = title;
    changed();
  }
}

function openCreate() {
  saveInfo();
  const n = cardCount(ed.doc.boxes);
  $("mk-sheet-title").textContent = `${n} Card${n === 1 ? "" : "s"}`;
  $("mk-sheet-deck").textContent = ed.doc.deck || "Default";
  const sent = ed.doc.sent;
  const send = $("mk-send");
  send.disabled = false;
  if (!user) send.innerHTML = `${G_ICON}Sign In to Send to Anki`;
  else if (sent?.status === "waiting") { send.textContent = sent.dirty ? "Send Changes" : "Sent, Waiting for Anki"; send.disabled = !sent.dirty; }
  else send.textContent = "Send to Anki";
  $("mk-sheet-msg").textContent = "";
  openSheet("mk-sheet");
}

const G_ICON = '<svg class="g-icon" viewBox="0 0 18 18" aria-hidden="true"><path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"/><path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z"/><path fill="#FBBC05" d="M3.97 10.72A5.4 5.4 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.05l3.01-2.33z"/><path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"/></svg>';

async function putFile(id, kind, blob) {
  const res = await fetch(`${API}/v1/web/decks/${enc(id)}/file/${kind}`, {
    method: "PUT", body: blob,
    headers: { authorization: `Bearer ${await user.getIdToken()}`, "content-type": "application/pdf" },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `Upload failed (${res.status})`); e.status = res.status; throw e; }
  return data;
}

async function send() {
  const msg = $("mk-sheet-msg"), btn = $("mk-send");
  if (!user) {
    try { await signIn(); } catch (e) { msg.textContent = e.message; }
    return;
  }
  const doc = ed.doc;
  btn.disabled = true;
  btn.textContent = "Sending…";
  msg.textContent = "";
  try {
    if (!doc.sent) {
      const r = await api("/v1/web/decks", {
        method: "POST", user, body: {
          title: doc.title, deck: doc.deck || "Default", pdf_name: doc.name, notes_name: doc.notes ? doc.notesName : null,
          page_count: doc.pageCount, render_scale: SCALE, boxes: doc.boxes, slides_bytes: doc.pdf.size, notes_bytes: doc.notes ? doc.notes.size : 0,
        },
      });
      doc.sent = { id: r.id, status: "uploading", dirty: false };
      save();
    }
    if (doc.sent.status === "uploading") {
      await putFile(doc.sent.id, "slides", doc.pdf);
      const r = doc.notes ? await putFile(doc.sent.id, "notes", doc.notes) : { status: "waiting" };
      doc.sent.status = r.status;
    } else {
      await api(`/v1/web/decks/${enc(doc.sent.id)}`, { method: "PUT", user, body: { title: doc.title, deck: doc.deck || "Default", boxes: doc.boxes } });
    }
    doc.sent.dirty = false;
    save();
    btn.textContent = "Sent, Waiting for Anki";
    updateBar();
  } catch (e) {
    if (e.status === 409) { doc.sent.status = "in_anki"; save(); updateBar(); draw(); }
    if (e.status === 404 && doc.sent) { doc.sent = null; save(); }
    msg.textContent = e.message;
    btn.disabled = false;
    btn.textContent = doc.sent?.status === "waiting" ? "Send Changes" : "Send to Anki";
  }
}

// sql.js for the deck file, loaded the first time it is needed
let sqlP = null;
function sqljs() {
  if (!sqlP) {
    sqlP = new Promise((ok, no) => {
      const s = document.createElement("script");
      s.src = `${VENDOR}/sqljs/sql-wasm-browser.js`;
      s.onload = () => window.initSqlJs({ locateFile: () => `${VENDOR}/sqljs/sql-wasm-browser.wasm` }).then(ok, no);
      s.onerror = () => no(new Error("Couldn't load the deck maker."));
      document.head.append(s);
    });
  }
  return sqlP;
}

async function download() {
  const btn = $("mk-download"), msg = $("mk-sheet-msg");
  btn.disabled = true;
  msg.textContent = "";
  const doc = ed.doc;
  try {
    const [SQL, { zipSync }] = await Promise.all([sqljs(), import(`${VENDOR}/fflate/fflate.mjs`)]);
    const pagesWithBoxes = Object.keys(doc.boxes).map(Number).filter((i) => doc.boxes[i]?.length).sort((a, b) => a - b);
    const pages = [];
    const c = document.createElement("canvas");
    for (const [k, i] of pagesWithBoxes.entries()) {
      btn.textContent = `Making Deck ${Math.round((k / pagesWithBoxes.length) * 100)}%`;
      const [w, h] = await renderPage(ed.pdf, i, c);
      const png = new Uint8Array(await (await new Promise((ok) => c.toBlob(ok, "image/png"))).arrayBuffer());
      pages.push({ index: i, width: w, height: h, png, boxes: doc.boxes[i] });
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
    window.poTrack?.("deck_downloaded", { cards: cardCount(doc.boxes), pages: doc.pageCount });
  } catch (e) {
    msg.textContent = e.message || "Couldn't make the deck.";
  }
  btn.disabled = false;
  btn.textContent = "Download Deck";
}

// ------------------------------------------------------------------ wiring

function wire() {
  const file = $("mk-file");
  $("mk-open").addEventListener("click", () => file.click());
  file.addEventListener("change", () => { addFile(file.files[0]); file.value = ""; });
  // drop a PDF anywhere on the home page
  document.addEventListener("dragover", (e) => { if (!ed.doc) e.preventDefault(); });
  document.addEventListener("drop", (e) => { if (!ed.doc) { e.preventDefault(); addFile(e.dataTransfer.files[0]); } });
  $("mk-sign-in").addEventListener("click", () => signIn().catch((e) => flash(e.message)));

  $("mk-back").addEventListener("click", () => { save(); history.pushState({}, "", location.pathname); closeDoc(); });
  window.addEventListener("popstate", () => {
    const id = new URLSearchParams(location.search).get("doc");
    if (id) openDoc(id); else if (ed.doc) { save(); closeDoc(); }
  });
  $("mk-title-btn").addEventListener("click", openInfo);
  $("mk-prev").addEventListener("click", () => goTo(ed.page - 1));
  $("mk-next").addEventListener("click", () => goTo(ed.page + 1));
  $("mk-undo").addEventListener("click", undo);
  $("mk-delete").addEventListener("click", deleteSel);
  $("mk-group").addEventListener("click", startGroup);
  $("mk-create").addEventListener("click", openCreate);
  $("mk-send").addEventListener("click", send);
  $("mk-download").addEventListener("click", download);
  $("mk-scrim").addEventListener("click", () => { if (!$("mk-info").classList.contains("hidden")) saveInfo(); closeSheets(); });
  for (const b of document.querySelectorAll("[data-close]")) b.addEventListener("click", () => { if (b.closest("#mk-info")) saveInfo(); closeSheets(); });
  $("mk-info-form").addEventListener("submit", (e) => { e.preventDefault(); saveInfo(); closeSheets(); });

  const notes = $("mk-notes-file");
  $("mk-notes-pick").addEventListener("click", () => notes.click());
  notes.addEventListener("change", () => {
    const f = notes.files[0];
    notes.value = "";
    if (!f) return;
    ed.doc.notes = f;
    ed.doc.notesName = f.name;
    changed({ boxes: false });
    openInfo();
  });
  $("mk-notes-remove").addEventListener("click", () => { ed.doc.notes = null; ed.doc.notesName = ""; changed({ boxes: false }); openInfo(); });

  const stage = $("mk-stage");
  stage.addEventListener("pointerdown", onDown);
  stage.addEventListener("pointermove", onMove);
  stage.addEventListener("pointerup", onUp);
  stage.addEventListener("pointercancel", onUp);
  stage.addEventListener("wheel", onWheel, { passive: false });
  // Safari's own pinch would zoom the whole page
  for (const t of ["gesturestart", "gesturechange"]) stage.addEventListener(t, (e) => e.preventDefault());
  window.addEventListener("resize", () => { if (ed.doc) fit(); });

  document.addEventListener("keydown", (e) => {
    if (!ed.doc || e.target.closest("input, textarea") || !$("mk-scrim").classList.contains("hidden")) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); deleteSel(); }
    else if (e.key === "ArrowRight" || e.key === "PageDown") goTo(ed.page + 1);
    else if (e.key === "ArrowLeft" || e.key === "PageUp") goTo(ed.page - 1);
    else if (e.key === "Escape") { if (ed.grouping) endGroup(); ed.sel = null; draw(); updateBar(); }
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) save(); });
}

wire();
show("home");
renderHome();
watchUser(async (u) => {
  user = u;
  $("mk-who").textContent = u?.email || "";
  $("mk-out").classList.toggle("hidden", !!u);
  await refreshServer();
  if (!ed.doc) renderHome();
  if (!$("mk-sheet").classList.contains("hidden")) openCreate();
});
const start = new URLSearchParams(location.search).get("doc");
if (start) openDoc(start);
