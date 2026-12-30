// The add-on's Cloze composer (cloze_dialog.py and the _open_cloze,
// _refresh_cloze_column and _on_cloze_* parts of pdf_occlusion_dialog.py):
// a panel to the right of the slide for writing a cloze card, and the column
// of cards this slide has already made, to the left of it. Cards are only
// records (editor.doc.clozeCards, the add-on's cloze_cards) until the deck is
// made. Ctrl Shift V shows and hides the panel; Ctrl Return adds the card.
//
// A card is a cloze, or a front and a back (a record with a "back"). While
// the panel is open the slide's own words can be selected: slide them into
// the panel, or use the buttons beside the selection.

import { loadCss, askUser } from "/assets/make/modal.js";
import { pageText } from "/assets/make/pagetext.js";
import * as T from "/assets/make/slidetext.js";
import { textCardCount } from "/assets/make/apkg.js";

const PANEL_W = 306;
const CHIP_CHARS = 78;

const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
// QKeySequence's NativeText for the add-on's shortcuts
const KEYS = MAC ? { wrap: "\u21e7\u2318C", add: "\u2318\u21a9" } : { wrap: "Ctrl+Shift+C", add: "Ctrl+Return" };

let ed = null;
let els = null;
let editing = null;     // the stored card being rewritten, or null
let kind = "cloze";      // or "basic": a front and a back
let added = 0;          // cards added since the page opened ("this session")
let lastDoc = null;
let statusTimer = 0;

// ------------------------------------------------------------------ card_builder's cloze helpers

const hasCloze = (text) => /\{\{c\d+::/.test(text || "");
function nextClozeNumber(text) {
  const nums = [...(text || "").matchAll(/\{\{c(\d+)::/g)].map((m) => Number(m[1]));
  return nums.length ? Math.max(...nums) + 1 : 1;
}
// a cloze's text as it reads, for the chip: markers out, spacing tidied
const plain = (text) => (text || "").replace(/\{\{c\d+::([\s\S]*?)(?:::[^}]*)?\}\}/g, "$1").replace(/\s+/g, " ").trim();
const uid = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");

// ------------------------------------------------------------------ building

function build() {
  if (els) return;
  loadCss();
  const stage = ed.stage();
  const work = document.createElement("div");
  work.className = "cz-work";
  stage.replaceWith(work);

  const colWrap = document.createElement("div");
  colWrap.className = "cz-colwrap hidden";
  colWrap.innerHTML = '<div class="cz-col"><div class="cz-count"></div><div class="cz-list"></div></div>';

  const side = document.createElement("div");
  side.className = "cz-side hidden";
  side.innerHTML = `<div class="cz-panel">
    <div class="cz-head"><span class="cz-title hidden">Editing Card</span><div class="g-seg cz-kinds"><button type="button" data-kind="cloze">Cloze</button><button type="button" data-kind="basic">Front and Back</button></div><span class="cz-slide"></span></div>
    <textarea class="cz-text" spellcheck="true" autocapitalize="sentences" placeholder="Drag Words Here From the Slide" aria-label="Cloze text"></textarea>
    <textarea class="cz-text cz-front" spellcheck="true" autocapitalize="sentences" placeholder="Front" aria-label="Front"></textarea>
    <textarea class="cz-text cz-back" spellcheck="true" autocapitalize="sentences" placeholder="Back" aria-label="Back"></textarea>
    <div class="cz-hintrow"><span class="cz-hint">Select text, then <b>${KEYS.wrap}</b></span><button class="cz-link cz-wrapbtn" type="button">Cloze</button><span class="cz-grow"></span><button class="cz-link cz-slidetext" type="button" title="Paste this slide's text">Add All Text</button></div>
    <input class="cz-extra" type="text" placeholder="Extra" enterkeyhint="done" aria-label="Extra">
    <label class="cz-check" title="Slide goes under the answer"><input type="checkbox" checked><span>Add Slide as Extra</span></label>
    <div class="cz-foot"><span class="cz-status" role="status"></span><button class="cz-cancel hidden" type="button">Cancel</button><button class="cz-add" type="button"></button></div>
  </div>`;
  work.append(colWrap, stage, side);
  // what to make of a selection on the slide, beside it
  const bar = document.createElement("div");
  bar.className = "cz-words hidden";
  bar.innerHTML = '<span class="cz-grip"><svg viewBox="0 0 8 14" aria-hidden="true"><path d="M2 2h0M6 2h0M2 7h0M6 7h0M2 12h0M6 12h0"/></svg>Drag</span><button type="button" data-take="cloze">Cloze</button><button type="button" data-take="front">Front</button><button type="button" data-take="back">Back</button>';
  bar.addEventListener("pointerdown", (e) => e.preventDefault());
  bar.addEventListener("click", (e) => { const b = e.target.closest("[data-take]"); if (b) take(b.dataset.take); });
  stage.append(bar);
  gripDrags(bar.firstElementChild);

  const q = (s) => side.querySelector(s);
  els = {
    work, stage, colWrap, side, list: colWrap.querySelector(".cz-list"), count: colWrap.querySelector(".cz-count"),
    panel: q(".cz-panel"), title: q(".cz-title"), slide: q(".cz-slide"), text: q(".cz-text"), front: q(".cz-front"), back: q(".cz-back"), hintrow: q(".cz-hintrow"), kinds: q(".cz-kinds"), checkText: q(".cz-check span"), bar, extra: q(".cz-extra"),
    check: q(".cz-check input"), status: q(".cz-status"), cancel: q(".cz-cancel"), add: q(".cz-add"),
  };
  setAddLabel(false);
  setKind("cloze");
  els.kinds.addEventListener("pointerdown", (e) => e.preventDefault());
  els.kinds.addEventListener("click", (e) => { const b = e.target.closest("[data-kind]"); if (b) { setKind(b.dataset.kind); focusField(fields()[0]); } });
  els.add.addEventListener("click", add);
  els.cancel.addEventListener("click", () => resetEditing());
  q(".cz-slidetext").addEventListener("click", pullSlideText);
  // keep the selection: a tap on the button must not take focus from the text
  for (const b of side.querySelectorAll(".cz-link")) b.addEventListener("pointerdown", (e) => e.preventDefault());
  q(".cz-wrapbtn").addEventListener("click", () => wrapCloze(false));
  els.extra.addEventListener("keydown", (e) => {
    if ((e.key === "Enter") && !e.isComposing) { e.preventDefault(); e.stopPropagation(); add(); }
  });
  // shortcuts scoped to the panel, so they never fire from the slide
  side.addEventListener("keydown", (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key === "Enter") { e.preventDefault(); add(); }
    else if (mod && e.shiftKey && e.code === "KeyC") { e.preventDefault(); clozeKey(e.altKey); }
  });

  // the floating mode switch and pager sit over the whole working area, as the add-on's do over its stage
  const wide = matchMedia("(min-width: 761px)");
  const place = () => {
    for (const id of ["w-modes", "w-tools-low", "w-pager"]) {
      const f = document.getElementById(id);
      if (f) (wide.matches ? work : stage).appendChild(f);
    }
    sizePanel();
  };
  wide.addEventListener("change", place);
  place();
  new ResizeObserver(sizePanel).observe(stage);
  ed.onSlide?.(onSlide);
}

function setAddLabel(edit) {
  els.add.innerHTML = `${edit ? "Save" : "Add Card"}<span class="cz-keys">&nbsp;&nbsp;${KEYS.add}</span>`;
}

// The composer takes half the height the slide has (at least 300 px) and is
// pinned to the top, so its Add button never sits beside Create.
function sizePanel() {
  if (!els) return;
  const narrow = !matchMedia("(min-width: 761px)").matches;
  if (narrow) { els.panel.style.height = ""; return; }
  const h = els.stage.getBoundingClientRect().height;
  if (h > 0) els.panel.style.height = `${Math.min(h - 12, Math.max(300, Math.floor(h / 2)))}px`;
}

const fields = () => (kind === "cloze" ? [els.text] : [els.front, els.back]);
// Cloze, or a front and a back. Each keeps what is typed in it.
function setKind(k) {
  kind = k;
  const cloze = k === "cloze";
  for (const b of els.kinds.children) b.classList.toggle("on", b.dataset.kind === k);
  for (const el of [els.text, els.hintrow, els.extra]) el.classList.toggle("hidden", !cloze);
  for (const el of [els.front, els.back]) el.classList.toggle("hidden", cloze);
  els.checkText.textContent = cloze ? "Add Slide as Extra" : "Add Slide to Back";
}
// a finger picked words on the slide: no keyboard over them
function focusField(f) { if (matchMedia("(hover: hover)").matches) f.focus(); }

// ------------------------------------------------------------------ words selected on the slide

// What a selection can become. A card being rewritten stays the kind it is:
// its note already has a type.
const actions = () => (!editing ? ["cloze", "front", "back"] : kind === "cloze" ? ["cloze"] : ["front", "back"]);

// the selection changed, or the slide moved under it
export function wordsSelected() {
  if (!els) return;
  const on = !!ed.words()[1].length && !els.ghost;
  // hidden, the handle would lose the drag it is in the middle of
  if (!gripping) els.bar.classList.toggle("hidden", !on);
  for (const f of [els.text, els.front, els.back]) f.classList.toggle("ready", !!ed.words()[1].length);
  if (!on) return;
  for (const b of els.bar.querySelectorAll("[data-take]")) b.classList.toggle("hidden", !actions().includes(b.dataset.take));
  const r = ed.wordsRect(), w = els.bar.offsetWidth, h = els.bar.offsetHeight, W = els.stage.clientWidth, H = els.stage.clientHeight;
  const gap = matchMedia("(pointer: coarse)").matches ? 24 : 6;   // room for a finger on the selection
  const below = r.bottom + gap;
  els.bar.style.left = `${Math.max(6, Math.min((r.left + r.right) / 2 - w / 2, W - w - 6))}px`;
  els.bar.style.top = `${Math.max(6, below + h > H - 6 ? r.top - gap - h : below)}px`;
}
// The handle that says the selection can be dragged, and drags it.
let gripping = false;
function gripDrags(grip) {
  let from = null;
  grip.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    from = [e.clientX, e.clientY];
    grip.setPointerCapture(e.pointerId);
  });
  grip.addEventListener("pointermove", (e) => {
    if (!from || (!gripping && Math.hypot(e.clientX - from[0], e.clientY - from[1]) < 4)) return;
    gripping = true;
    sliding(e.clientX, e.clientY);
  });
  const end = (e) => {
    const was = gripping;
    from = null;
    gripping = false;
    if (was) dropped(...(e.type === "pointerup" ? [e.clientX, e.clientY] : [-1, -1]));
  };
  grip.addEventListener("pointerup", end);
  grip.addEventListener("pointercancel", end);
}
export function noWords() { if (isOpen()) say("No text to select on this slide.", false); }

// Put the words selected on the slide on the card.
export function take(action) {
  const [lines, sel] = ed.words();
  if (!sel.length || !actions().includes(action)) return;
  setKind(action === "cloze" ? "cloze" : "basic");
  const f = action === "cloze" ? els.text : els[action];
  let next;
  if (action === "cloze") {
    let what;
    [next, what] = T.clozeInto(f.value, ...T.sentence(lines, sel), nextClozeNumber(f.value));
    if (what === "hidden") say("Already hidden", false);
    else if (what === "text") say("Now select what to hide");
  } else next = T.append(f.value, T.selectedText(lines, sel));
  ed.clearWords();
  const had = f.value;
  if (matchMedia("(hover: hover)").matches) { f.focus(); if (next !== had) insert(next, 0, had.length, f); }
  else f.value = next;
}

// where text slid to a point in the window would go
function target(x, y) {
  const r = els.side.getBoundingClientRect();
  if (!isOpen() || x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
  if (kind === "cloze") return "cloze";
  return y < els.back.getBoundingClientRect().top ? "front" : "back";
}
function markTarget(t) {
  for (const [k, f] of [["cloze", els.text], ["front", els.front], ["back", els.back]]) f.classList.toggle("drop", k === t);
}
export function sliding(x, y) {
  if (!els.ghost) {
    const text = T.selectedText(...ed.words()).replace(/\s+/g, " ");
    els.ghost = document.createElement("div");
    els.ghost.className = "cz-slid";
    els.ghost.textContent = text.length > 40 ? `${text.slice(0, 39)}\u2026` : text;
    document.getElementById("w-panels").appendChild(els.ghost);
    wordsSelected();
  }
  els.ghost.style.transform = `translate(${x + 10}px, ${y + 10}px)`;
  markTarget(target(x, y));
}
export function dropped(x, y) {
  els.ghost?.remove();
  els.ghost = null;
  markTarget(null);
  const t = target(x, y);
  if (t) take(t); else wordsSelected();      // still selected: it was dropped nowhere
}

// Ctrl Shift C: what is selected in the text, else on the slide
function clozeKey(same) {
  const picked = kind === "cloze" && els.text.selectionStart !== els.text.selectionEnd;
  if (!picked && ed.words()[1].length) take("cloze");
  else if (kind === "cloze") wrapCloze(same);
}

export const isOpen = () => !!els && !els.side.classList.contains("hidden");

// ------------------------------------------------------------------ panel

// Ctrl Shift V: show or hide the composer
export function toggle(editor) {
  ed = editor;
  build();
  if (!ed.doc) return;
  showOrHide();
}
// with another tool picked while it is open, back to selecting the slide's words
function showOrHide() {
  if (isOpen() && !ed.selectingWords) ed.selectWords(true);
  else setOpen(!isOpen());
}

// make.js calls this when a PDF with cloze cards opens, so its column shows
export function attach(editor) {
  ed = editor;
  build();
  onSlide();
}

function setOpen(on) {
  if (on && (ed.readOnly || !ed.doc)) on = false;
  if (on) document.querySelector(".g-panel .g-x")?.click();     // one panel at the right at a time
  els.side.classList.toggle("hidden", !on);
  sizePanel();
  ed.selectWords(on);
  if (on) { refreshSlide(); focusField(fields()[0]); }
  else if (els.side.contains(document.activeElement)) document.activeElement.blur();
  ed.refit();
}

function slideInfo() {
  const page = editing ? editing.page : null;
  const doc = ed.doc;
  if (!doc) return null;
  let idx = page === null || page === undefined ? ed.page : page;
  if (!(idx >= 0 && idx < doc.pageCount)) idx = ed.page;
  return { page: idx, label: `Slide ${idx + 1}/${doc.pageCount}` };
}

// the panel names the slide only while editing, where the card's slide can differ from the one on screen
function refreshSlide() {
  const info = slideInfo();
  els.slide.textContent = info && editing ? `from ${info.label}` : "";
}

function say(msg, ok = true) {
  els.status.textContent = msg;
  els.status.classList.toggle("err", !ok);
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { if (els.status.textContent === msg) els.status.textContent = ""; }, 2600);
}

function loadCard(entry) {
  editing = { ...entry };
  setKind(typeof entry.back === "string" ? "basic" : "cloze");
  const f = fields()[0];
  f.value = entry.text || "";
  els.back.value = entry.back || "";
  els.extra.value = entry.extra || "";
  els.check.checked = entry.slide === undefined ? true : !!entry.slide;
  els.title.classList.remove("hidden");
  els.kinds.classList.add("hidden");
  setAddLabel(true);
  els.cancel.classList.remove("hidden");
  refreshSlide();
  f.focus();
  f.setSelectionRange(f.value.length, f.value.length);
}

function resetEditing({ focus = true } = {}) {
  editing = null;
  for (const f of fields()) f.value = "";
  els.extra.value = "";
  els.check.checked = true;
  els.title.classList.add("hidden");
  els.kinds.classList.remove("hidden");
  setAddLabel(false);
  els.cancel.classList.add("hidden");
  refreshSlide();
  if (focus && isOpen()) focusField(fields()[0]);
}

// Replace the textarea's selection the way typing would, so Undo in the field takes it back.
function insert(str, start, end, t = els.text) {
  t.focus();
  t.setSelectionRange(start, end);
  if (!document.execCommand?.("insertText", false, str)) t.setRangeText(str, start, end, "end");
}

const WORD = /[\p{L}\p{N}_]/u;
function wrapCloze(same) {
  const t = els.text;
  let a = t.selectionStart, b = t.selectionEnd;
  if (a === b) {
    // no selection: the word under the cursor
    const v = t.value;
    while (a > 0 && WORD.test(v[a - 1])) a--;
    while (b < v.length && WORD.test(v[b])) b++;
  }
  const sel = t.value.slice(a, b);
  if (!sel.trim()) { say("Select the text to hide first.", false); return; }
  let n = nextClozeNumber(t.value);
  if (same) n = Math.max(1, n - 1);
  insert(`{{c${n}::${sel}}}`, a, b);
}

async function pullSlideText() {
  const info = slideInfo();
  let text = "";
  try { text = await pageText(ed.pdf, info ? info.page : ed.page); } catch { text = ""; }
  if (!text) { say("No text to take from this slide.", false); return; }
  const existing = els.text.value;
  const end = existing.length;
  insert(existing.trim() ? (existing.endsWith("\n") ? "" : "\n") + text : text, end, end);
}

function add() {
  if (ed.readOnly) return;
  const text = fields()[0].value.trim();
  const back = kind === "basic" ? els.back.value.trim() : null;
  if (!text && !back) { say("Nothing to add yet.", false); return; }
  if (back !== null && !(text && back)) { say(`${text ? "Back" : "Front"} is empty.`, false); return; }
  if (back === null && !hasCloze(text)) { say(`Wrap something first (${KEYS.wrap}).`, false); return; }
  const info = slideInfo();
  const card = {
    uid: editing ? editing.uid : uid(),
    nid: editing ? editing.nid ?? null : null,
    text,
    extra: back === null ? els.extra.value : "",
    slide: !!els.check.checked,
    page: editing ? editing.page : (info ? info.page : -1),
  };
  if (back !== null) card.back = back;
  if (editing) {
    resetEditing();
    say("Saved");
    cardUpdated(card);
  } else {
    added++;
    const start = fields()[0].getBoundingClientRect();
    for (const f of fields()) f.value = "";
    els.extra.value = "";
    focusField(fields()[0]);
    say(`Added (${added} this session)`);
    cardCreated(card, start);
  }
}

// ------------------------------------------------------------------ the column

function cards() { return (ed.doc?.clozeCards || {})[String(ed.page)] || []; }

function chip(text, entry, n = textCardCount(entry)) {
  const el = document.createElement("div");
  el.className = "cz-chip";
  const full = plain(text);
  const short = full.length <= CHIP_CHARS ? full : full.slice(0, CHIP_CHARS - 1) + "\u2026";
  el.innerHTML = '<div class="cz-chiptext"></div><div class="cz-chipcount"></div>';
  el.firstChild.textContent = short;
  el.lastChild.textContent = `${n} card${n !== 1 ? "s" : ""}`;
  el.title = full;
  if (entry && !ed.readOnly) {
    el.classList.add("live");
    el.addEventListener("click", () => activated(entry));
    el.addEventListener("contextmenu", (e) => { e.preventDefault(); menu(entry, e.clientX, e.clientY); });
    // touch: a long press is the right-click
    let timer = 0, sx = 0, sy = 0;
    el.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse") return;
      sx = e.clientX; sy = e.clientY;
      timer = setTimeout(() => { timer = 0; el._held = true; menu(entry, sx, sy); }, 520);
    });
    const stop = () => { clearTimeout(timer); timer = 0; };
    el.addEventListener("pointermove", (e) => { if (Math.hypot(e.clientX - sx, e.clientY - sy) > 8) stop(); });
    el.addEventListener("pointerup", stop);
    el.addEventListener("pointercancel", stop);
    el.addEventListener("click", (e) => { if (el._held) { el._held = false; e.stopImmediatePropagation(); } }, true);
  }
  return el;
}

function setCount(n) {
  els.count.textContent = `${n} text card${n !== 1 ? "s" : ""}`;
  els.colWrap.classList.toggle("hidden", n === 0);
}

function refreshColumn() {
  const list = cards();
  els.list.replaceChildren(...list.map((c) => chip(c.text, c)));
  setCount(list.length);
  ed.refit();
}

function closeMenu() { document.getElementById("cz-menu")?.remove(); }
function menu(entry, x, y) {
  closeMenu();
  const pop = document.createElement("div");
  pop.id = "cz-menu";
  pop.className = "w-pop";
  pop.innerHTML = `<div class="w-menu">
    <button class="w-item" type="button" data-a="edit">Edit</button>
    <button class="w-item" type="button" data-a="copy">Copy Text</button>
    <div class="w-sep"></div>
    <button class="w-item" type="button" data-a="delete">Delete Card</button></div>`;
  document.getElementById("w-panels").appendChild(pop);
  const r = pop.getBoundingClientRect();
  pop.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
  pop.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
  pop.addEventListener("click", (e) => {
    const a = e.target.closest("[data-a]")?.dataset.a;
    if (!a) return;
    closeMenu();
    if (a === "edit") activated(entry);
    else if (a === "copy") navigator.clipboard?.writeText(entry.text).catch(() => {});
    else if (a === "delete") deleteCard(entry);
  });
  const away = (e) => { if (!pop.contains(e.target)) { closeMenu(); document.removeEventListener("pointerdown", away, true); } };
  setTimeout(() => document.addEventListener("pointerdown", away, true), 0);
}

function find(id) {
  for (const [page, list] of Object.entries(ed.doc.clozeCards || {})) {
    const i = list.findIndex((c) => c.uid === id);
    if (i >= 0) return [page, i];
  }
  return [null, null];
}

// a chip was clicked: put that card back in the panel to edit
function activated(entry) {
  if (!isOpen()) setOpen(true);
  if (isOpen()) loadCard(entry);
}

function cardCreated(card, start) {
  const page = card.page ?? ed.page;
  const entry = { ...card };
  (ed.doc.clozeCards[String(page)] ||= []).push(entry);
  ed.changed();
  if (page !== ed.page) return;
  const el = chip(entry.text, entry);
  el.style.opacity = "0";
  els.list.appendChild(el);
  setCount(els.list.children.length);
  ed.refit();               // the column may have just appeared
  requestAnimationFrame(() => {
    els.list.scrollTop = els.list.scrollHeight;
    fly(entry, start, el);
  });
}

function cardUpdated(card) {
  const [page, i] = find(card.uid);
  if (page === null) return;
  ed.doc.clozeCards[page][i] = { ...card, page: Number(page) };
  ed.changed();
  refreshColumn();
}

async function deleteCard(entry) {
  const n = textCardCount(entry);
  const made = !!entry.nid;
  const yes = await askUser(`Remove this text card (${n} card${n !== 1 ? "s" : ""})?`
    + (made ? "\n\nIts note is deleted the next time you create cards." : ""));
  if (!yes) return;
  const [page, i] = find(entry.uid);
  if (page !== null) {
    ed.doc.clozeCards[page].splice(i, 1);
    if (!ed.doc.clozeCards[page].length) delete ed.doc.clozeCards[page];
  }
  if (made) (ed.doc.clozeStale ||= []).push(Number(entry.nid));
  if (editing && editing.uid === entry.uid) resetEditing();
  ed.changed();
  refreshColumn();
}

// A copy of the new card travels from the editor to its place in the column (fly_to_chip).
function fly(entry, start, target) {
  const end = target.getBoundingClientRect();
  const ghost = chip(entry.text, null, textCardCount(entry));
  ghost.classList.add("cz-ghost");
  Object.assign(ghost.style, { left: `${start.left}px`, top: `${start.top}px`, width: `${start.width}px`, height: `${start.height}px` });
  (document.getElementById("w-panels") || document.body).appendChild(ghost);
  const anim = ghost.animate([
    { left: `${start.left}px`, top: `${start.top}px`, width: `${start.width}px`, height: `${start.height}px` },
    { left: `${end.left}px`, top: `${end.top}px`, width: `${end.width}px`, height: `${end.height}px` },
  ], { duration: 320, easing: "cubic-bezier(0.65, 0, 0.35, 1)", fill: "forwards" });
  anim.onfinish = anim.oncancel = () => { ghost.remove(); target.style.opacity = ""; };
}

// ------------------------------------------------------------------ the slide changed

function onSlide() {
  if (!els) return;
  if (ed.doc !== lastDoc) {
    lastDoc = ed.doc;
    if (editing) resetEditing({ focus: false });
    if (!ed.doc || ed.readOnly) setOpen(false);
  }
  if (isOpen()) refreshSlide();
  refreshColumn();
}

// Ctrl Shift V from anywhere in the window, even while typing, as in the add-on
window.addEventListener("keydown", (e) => {
  if (!ed || !(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey || e.code !== "KeyV") return;
  if (document.querySelector(".cz-shade")) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (ed.doc) showOrHide();
}, true);
