// The add-on's Generate (auto_occlude.py: AutoOccludeDialog, _CreditMeter,
// Run; pdf_occlusion_dialog.py: _open_auto_occlude, _auto_page_boxes,
// _auto_page_cards, _auto_finished): what to make from the lecture and how,
// then the run. Slides are prepared here (image, text layer, text recognition
// for pictures, the marked image), sent to the server in batches, and the
// answers placed as ordinary boxes and cloze cards. Nothing reaches Anki
// until the deck is made.
//
// From the website, Generate uses the account's paid credits, after a few free
// slides (the server's trial.js counts those per account, browser and network;
// the add-on's free credits are counted per computer, which a browser lacks).

import { windowBox, message, warn, loadCss } from "/assets/make/modal.js";
import { signOut, ANKIWEB } from "/assets/app.js";
import * as V from "/assets/make/vision.js";
import { pageWords, slideLines, pageLinesText, pageText, openPdf } from "/assets/make/pagetext.js";

const SITE = "";                     // this site: /pricing/, /account/
const SCALE = 2;                     // the add-on's render_dpi_scale

// ------------------------------------------------------------------ the add-on's choices

const DENSITY = ["density", "Cards", [["fewer", "Fewer"], ["balanced", "Balanced"], ["more", "More"]]];
const MORE = [
  ["labels", "Figure Labels", [["auto", "Decide for Each Document"], ["key", "Only the Ones That Matter"], ["all", "Every Label"]]],
  ["text", "Bullet Text", [["key_phrase", "Hide the Key Phrase"], ["whole_point", "Hide the Whole Point"]]],
  ["tables", "Tables", [["per_cell", "One Card per Cell"], ["per_row", "One Card per Row"]]],
];
const DEFAULTS = {
  density: "balanced",
  ...Object.fromEntries(MORE.map(([k, , opts]) => [k, opts[0][0]])),
  skip_admin: true, custom: "", use_notes: true, scope: "empty",
  make: "occlusion", quiz_style: "step1", quiz_count: 20, card_style: "complete",
  show_more: false,
};
const SENT = ["density", "labels", "text", "tables", "skip_admin", "custom"];
const MAKES = [["occlusion", "Boxes"], ["atomic", "Cards"], ["quiz", "Quiz"]];
const CARD_STYLES = [
  ["complete", "Complete", ""],
  ["essentials", "Essentials", "Only what exams test most; skip anything secondary."],
  ["scratch", "From Scratch", "I am new to this topic: start with what each term means and build up; plain words."],
];
const QUIZ_STYLES = [
  ["step1", "Basic Science", "Cases that ask why something happens. Suits Step 1, COMLEX, the MCAT, dental, pharmacy and nursing science, and course exams."],
  ["shelf", "Clinical", "Cases that ask what to do next. Suits Step 2 CK, shelf exams, NCLEX, PANCE and other clinical exams."],
  ["recall", "Quick Recall", "Short questions on one fact each, for any course or exam."],
  ["custom", "Custom", "Your own style. Describe it in Instructions below."],
];
const QUIZ_COUNT = [5, 40];
const MAX_SLIDES = 150;
const TIMING_DEFAULTS = { prep_slide: 0.15, start: 15.0, batch_base: 6.0, box_slide: 4.0, card_slide: 9.0, quiz_question: 4.0 };

// ------------------------------------------------------------------ settings, kept in this browser

const KEY = "po-generate", TKEY = "po-generate-timing";
const load = (k) => { try { return JSON.parse(localStorage.getItem(k) || "{}") || {}; } catch { return {}; } };
function settings() {
  const s = { ...DEFAULTS };
  let saved = load(KEY);
  if (!("skip_admin" in saved)) saved = Object.fromEntries(Object.entries(saved).filter(([k]) => ["custom", "use_notes", "scope"].includes(k)));
  for (const [k, v] of Object.entries(saved)) if (k in DEFAULTS) s[k] = v;
  return s;
}
function saveSettings(s) {
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, s[k]])))); } catch {}
}
function timing() {
  const t = { ...TIMING_DEFAULTS };
  for (const [k, v] of Object.entries(load(TKEY))) if (k in t && typeof v === "number" && v > 0) t[k] = v;
  return t;
}
function learnTiming(key, seconds) {
  const t = timing();
  t[key] = Math.round(Math.min(Math.max(t[key] + (seconds - t[key]) / 3, 0.5), 600) * 100) / 100;
  try { localStorage.setItem(TKEY, JSON.stringify(t)); } catch {}
}

// ------------------------------------------------------------------ server

class ServerError extends Error {
  constructor(status, msg, data = {}) { super(msg); this.status = status; this.data = data; }
}
async function call(ed, path, body) {
  const headers = { "content-type": "application/json" };
  try { const anon = localStorage.getItem("po-anon"); if (anon) headers["x-anon"] = anon; } catch {}
  if (ed.user) headers.authorization = `Bearer ${await ed.user.getIdToken()}`;
  let res;
  try {
    res = await fetch(ed.API + path, { method: body !== undefined ? "POST" : "GET", headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch (e) {
    throw new ServerError(0, `Could not reach the PDF Occlusion server (${e.message || e}).`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ServerError(res.status, data.error || `Server error ${res.status}`, data);
  return data;
}

const fmt = (n) => Number(n).toLocaleString("en-US");
const creditsLeft = (b) => {
  if (!b) return null;
  // what a run from here can spend: paid credits (the server says), else the one balance
  const v = b.web_credits_left ?? b.credits_left ?? b.pages_left;
  return v === undefined || v === null ? null : Math.trunc(v);
};
const pyRound = V.pyRound;
const hex = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");

// ------------------------------------------------------------------ drawings (_preview, _go_icon, _initial_icon)

const INK = "rgb(58,58,60)", SOFT = "rgba(58,58,60,0.431)", MASKC = "rgb(124,124,128)", ACC = "rgb(110,90,168)";
const ln = (x, y, ws, gap = 6, col = SOFT, w = 1.6) => ws.map((ww, k) => `<line x1="${Math.trunc(x)}" y1="${Math.trunc(y + k * gap)}" x2="${Math.trunc(x + ww)}" y2="${Math.trunc(y + k * gap)}" stroke="${col}" stroke-width="${w}"/>`).join("");
const PREVIEW = {
  occlusion: `<rect x="5" y="11" width="46" height="34" rx="3" fill="none" stroke="${INK}" stroke-width="1.6"/>`
    + `<circle cx="18.5" cy="27.5" r="7.5" fill="none" stroke="${SOFT}" stroke-width="1.4"/>`
    + `<rect x="30" y="18" width="18" height="5" fill="${MASKC}"/><rect x="30" y="26" width="14" height="5" fill="${ACC}"/><rect x="30" y="34" width="17" height="5" fill="${MASKC}"/>`,
  atomic: `<rect x="12" y="9" width="36" height="32" rx="4" fill="none" stroke="${SOFT}" stroke-width="1.4"/>`
    + `<rect x="6" y="15" width="36" height="32" rx="4" fill="none" stroke="${INK}" stroke-width="1.6"/>`
    + ln(12, 25, [24]) + ln(12, 33, [6])
    + `<rect x="21" y="29.5" width="16" height="7" rx="2" fill="rgba(110,90,168,0.235)" stroke="${ACC}" stroke-width="1.4"/>`
    + [25.5, 29, 32.5].map((x) => `<circle cx="${x}" cy="33" r="0.9" fill="${ACC}"/>`).join("")
    + ln(40, 33, [2]) + ln(12, 41, [18]),
  quiz: ln(9, 11, [38, 30], 5, INK)
    + [0, 1, 2, 3].map((k) => {
      const y = 25 + k * 7.5;
      return `<circle cx="11.5" cy="${y}" r="2.5" fill="${k === 2 ? ACC : "none"}" stroke="${INK}" stroke-width="1.2"/>` + ln(18, y, [24 - (k % 2) * 6]);
    }).join(""),
};
const preview = (kind) => `<svg viewBox="0 0 56 56" width="52" height="52" aria-hidden="true" stroke-linecap="square">${PREVIEW[kind]}</svg>`;
const GO = '<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M4.4 10h10.8M10.4 5.2l5.2 4.8-5.2 4.8" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// ------------------------------------------------------------------ the window

let open = null;       // the dialog, while it is up
let running = null;    // the run, while it goes

export function toggle(editor) {
  if (running) return;
  if (open) { open.reject(); return; }
  if (!editor.doc || editor.readOnly) return;
  loadCss();
  openDialog(editor);
}

function scopePages(ed, scope, make = "occlusion", first = 0) {
  const n = ed.doc.pageCount;
  if (scope === "current") return [ed.page];
  const all = [...Array(n).keys()];
  if (scope === "all") return all;
  // the free slides: the first ones, passing over those that already have boxes
  if (scope === "free") return (make === "occlusion" ? scopePages(ed, "empty") : all).slice(0, first);
  return all.filter((i) => !(ed.doc.boxes[String(i)] || []).length);
}

function openDialog(ed) {
  const hasNotes = !!ed.doc.notes;
  const counts = { empty: scopePages(ed, "empty").length, current: 1, all: ed.doc.pageCount };
  const s = settings();
  const st = {
    make: MAKES.some(([v]) => v === s.make) ? s.make : "occlusion",
    balance: null, signed: !!ed.user, trial: 0,
  };
  const w = windowBox("Generate", { cls: "g-win", onClose: () => reject() });
  const root = document.createElement("div");
  root.className = "g-dlg";
  root.innerHTML = `
    <div class="g-head">
      <div class="g-side"></div>
      <div class="g-tiles">${MAKES.map(([v, l]) => `<button class="g-tile" type="button" data-make="${v}">${preview(v)}<span>${l}</span></button>`).join("")}</div>
      <div class="g-side g-corner">
        <div class="g-who hidden"><button class="g-acct" type="button" aria-label="Account"></button><span class="g-badge hidden"></span></div>
        <button class="g-signin w-secondary hidden" type="button">Sign In</button>
      </div>
    </div>
    <div class="g-rule"></div>
    <div class="g-grid">
      <label class="g-label" data-row="scope">Slides</label><div class="g-cell" data-row="scope"><div class="g-segwrap"><div class="g-seg" data-seg="scope"></div><span class="g-note"></span></div></div>
      <label class="g-label" data-row="density">Amount</label><div class="g-cell" data-row="density"><div class="g-segwrap"><div class="g-seg" data-seg="density"></div><span class="g-note"></span></div></div>
      <label class="g-label" data-row="card_style">Style</label><div class="g-cell" data-row="card_style"><div class="g-segwrap"><div class="g-seg" data-seg="card_style"></div><span class="g-note"></span></div></div>
      <label class="g-label g-top" data-row="quiz_style">Style</label><div class="g-cell" data-row="quiz_style"><div class="g-segwrap below"><div class="g-seg" data-seg="quiz_style"></div><span class="g-note"></span></div></div>
      <label class="g-label" data-row="quiz_count" for="g-count">Questions</label><div class="g-cell g-countrow" data-row="quiz_count"><input class="g-count" id="g-count" type="number" inputmode="numeric" min="${QUIZ_COUNT[0]}" max="${QUIZ_COUNT[1]}"><span class="g-note g-countnote"></span></div>
      <label class="g-label" data-row="notes"></label><div class="g-cell" data-row="notes"><label class="g-check"><input type="checkbox" class="g-notes"><span>Use the Notes PDF</span></label></div>
      <label class="g-label g-top" data-row="custom" for="g-custom">Instructions</label><div class="g-cell" data-row="custom"><textarea class="g-custom" id="g-custom" spellcheck="true"></textarea></div>
    </div>
    <div class="g-morerow"><button class="g-link" type="button"></button></div>
    <div class="g-more g-grid">
      ${MORE.map(([k, l, opts]) => `<label class="g-label" for="g-${k}">${l}</label><div class="g-cell"><select class="g-select" id="g-${k}" data-key="${k}">${opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select></div>`).join("")}
      <span></span><div class="g-cell"><label class="g-check"><input type="checkbox" class="g-skip"><span>Skip Title, Objective and Reference Slides</span></label></div>
    </div>
    <div class="g-paid hidden"><span class="g-paidtext"></span> <a href="${ANKIWEB}" target="_blank" rel="noopener">Get the Add-on</a></div>
    <div class="g-foot">
      <div class="g-meter"></div>
      <button class="g-topup w-secondary hidden" type="button">Buy Credits</button>
      <button class="g-start w-primary" type="button">${GO}</button>
    </div>`;
  w.body.appendChild(root);
  const $ = (sel) => root.querySelector(sel);
  const segs = {};

  function seg(name, options, current) {
    const box = $(`[data-seg="${name}"]`);
    box.replaceChildren();
    for (const [v, l] of options) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "g-segbtn";
      b.textContent = l;
      b.dataset.value = v;
      b.classList.toggle("on", v === current);
      b.addEventListener("click", () => { for (const x of box.children) x.classList.toggle("on", x === b); refresh(); });
      box.appendChild(b);
    }
    segs[name] = box;
  }
  const picked = (name, dflt) => segs[name]?.querySelector(".on")?.dataset.value ?? dflt;
  const note = (name) => $(`[data-seg="${name}"]`).nextElementSibling;
  const showRow = (key, on) => { for (const el of root.querySelectorAll(`[data-row="${key}"]`)) el.classList.toggle("hidden", !on); };

  seg("density", DENSITY[2], s.density);
  seg("card_style", CARD_STYLES.map(([v, n]) => [v, n]), CARD_STYLES.some(([v]) => v === s.card_style) ? s.card_style : "complete");
  seg("quiz_style", QUIZ_STYLES.map(([v, n]) => [v, n]), QUIZ_STYLES.some(([v]) => v === s.quiz_style) ? s.quiz_style : "step1");
  const count = $(".g-count");
  count.value = String(Math.trunc(Number(s.quiz_count) || 20));
  count.addEventListener("input", refresh);
  count.addEventListener("change", () => { count.value = String(Math.max(QUIZ_COUNT[0], Math.min(QUIZ_COUNT[1], Math.trunc(Number(count.value) || QUIZ_COUNT[0])))); refresh(); });
  const notes = $(".g-notes");
  notes.checked = !!s.use_notes && hasNotes;
  const custom = $(".g-custom");
  custom.value = s.custom || "";
  custom.addEventListener("input", refresh);
  const combos = {};
  for (const sel of root.querySelectorAll(".g-select")) {
    const k = sel.dataset.key;
    const values = [...sel.options].map((o) => o.value);
    sel.value = values.includes(s[k]) ? s[k] : values[0];
    combos[k] = sel;
  }
  const skip = $(".g-skip");
  skip.checked = !!s.skip_admin;
  const more = $(".g-more"), moreBtn = $(".g-link");
  const showMore = (on) => { more.classList.toggle("hidden", !on); moreBtn.textContent = on ? "Fewer Settings" : "More Settings"; };
  moreBtn.addEventListener("click", () => showMore(more.classList.contains("hidden")));

  for (const t of root.querySelectorAll(".g-tile")) t.addEventListener("click", () => setMake(t.dataset.make));

  function setMake(make, scope = null) {
    st.make = make;
    const boxes = make === "occlusion", cards = make === "atomic", quiz = make === "quiz";
    for (const t of root.querySelectorAll(".g-tile")) t.classList.toggle("on", t.dataset.make === make);
    const keep = scope || picked("scope", null);
    const options = boxes ? [["current", "This Slide"], ["empty", "Unboxed"], ["all", "All"]] : [["current", "This Slide"], ["all", "All"]];
    // free slides left, and more slides than that to do: offer exactly the free ones
    const free = quiz ? 0 : scopePages(ed, "free", make, st.trial).length;
    if (free > 1 && free < counts[boxes ? "empty" : "all"]) options.splice(1, 0, ["free", `First ${free}`]);
    counts.free = free;
    const values = options.map(([v]) => v);
    seg("scope", options, values.includes(keep) ? keep : (boxes ? "empty" : "all"));
    showRow("scope", !quiz);
    showRow("density", boxes);
    showRow("card_style", cards);
    showRow("quiz_style", quiz);
    showRow("quiz_count", quiz);
    showRow("notes", hasNotes && !quiz);
    moreBtn.classList.toggle("hidden", !boxes);
    if (!boxes) more.classList.add("hidden");
    if (quiz) {
      // a starting point that fits the lecture: about one question per two slides
      const n = counts.all;
      if (n && Math.trunc(Number(settings().quiz_count) || 0) === DEFAULTS.quiz_count) count.value = String(Math.max(10, Math.min(QUIZ_COUNT[1], pyRound(n / 2))));
    }
    refresh();
  }

  const qCount = () => Math.max(QUIZ_COUNT[0], Math.min(QUIZ_COUNT[1], Math.trunc(Number(count.value) || QUIZ_COUNT[0])));

  function refresh() {
    st.signed = !!ed.user;
    const b = st.balance || {};
    $(".g-who").classList.toggle("hidden", !st.signed);
    $(".g-signin").classList.toggle("hidden", st.signed);
    const bal = st.signed ? creditsLeft(st.balance) : null;
    const badge = $(".g-badge");
    badge.classList.toggle("hidden", bal === null);
    if (bal !== null) { badge.textContent = fmt(bal); badge.title = `${fmt(bal)} credits`; }
    if (st.signed) $(".g-acct").textContent = ((ed.user.email || "?")[0] || "?").toUpperCase();
    const make = st.make;
    const scope = make === "quiz" ? "all" : picked("scope", "all");
    const n = counts[scope] || 0;
    const q = qCount();
    const costs = b.credit_costs || {};
    const need = make === "quiz" ? q * Math.trunc(costs.question ?? 2) : n * Math.trunc(costs.slide ?? 1);
    const left = bal;
    // free slides cover the run when the paid credits don't
    const trial = make !== "quiz" && need > 0 && need <= st.trial && !(left !== null && need <= left);
    const short = st.signed && left !== null && need > left && !trial;
    // the pill: how many this run uses (the add-on shows a new account's free credits when signed out;
    // the website has none to give, so it shows the cost)
    const col = short ? "short" : "";
    $(".g-meter").innerHTML = `<span class="g-pill ${col}">${trial ? `${fmt(need)} Free Slide${need !== 1 ? "s" : ""}` : `${fmt(need)} Credit${need !== 1 ? "s" : ""}`}</span>`;
    $(".g-countnote").textContent = make === "quiz" ? `${fmt(need)} credits` : "";
    captions(make, scope);
    // said before sign-in, and again when the credits don't cover the run
    const slidesN = `${st.trial} slide${st.trial !== 1 ? "s" : ""}`;
    $(".g-paidtext").textContent = !st.trial ? "Generate on the website uses paid credits. Free credits work in the Anki add-on."
      : st.signed ? `You can make ${slidesN} free here. More slides, and quizzes, use paid credits.`
      : `Sign in and make ${slidesN} free here. More slides, and quizzes, use paid credits.`;
    $(".g-paid").classList.toggle("hidden", st.signed && !short);
    $(".g-topup").classList.toggle("hidden", st.signed ? !short : trial);
    const names = { occlusion: "Make Boxes", atomic: "Make Cards", quiz: "Make Quiz" };
    const start = $(".g-start");
    start.title = names[make];
    start.setAttribute("aria-label", names[make]);
    const customMissing = make === "quiz" && picked("quiz_style", "step1") === "custom" && !custom.value.trim();
    start.disabled = !(st.signed && n > 0 && !short && !customMissing);
  }

  function captions(make, scope) {
    const nAll = counts.all, nEmpty = counts.empty;
    const slides = {
      current: "This slide only",
      free: "Free slides",
      empty: `${nEmpty} slide${nEmpty !== 1 ? "s" : ""} without boxes`,
      all: make === "occlusion" ? `All ${nAll} slides, replaces boxes` : `All ${nAll} slides`,
    };
    const amount = { fewer: "Main labels only", balanced: "Recommended", more: "Every label and fact" };
    const styles = { complete: "All key facts", essentials: "High-yield only", scratch: "Starts with definitions" };
    note("scope").textContent = slides[scope] || "";
    note("density").textContent = amount[picked("density", "balanced")] || "";
    note("card_style").textContent = styles[picked("card_style", "complete")] || "";
    note("quiz_style").textContent = Object.fromEntries(QUIZ_STYLES.map(([v, , e]) => [v, e]))[picked("quiz_style", "step1")] || "";
  }

  function gather() {
    const g = Object.fromEntries(Object.entries(combos).map(([k, c]) => [k, c.value]));
    g.density = picked("density", "balanced");
    g.skip_admin = skip.checked;
    g.custom = custom.value.trim().slice(0, 1000);
    g.use_notes = notes.checked;
    g.scope = st.make === "quiz" ? "all" : picked("scope", "all");
    g.show_more = !more.classList.contains("hidden");
    g.make = st.make;
    g.first = counts.free || 0;
    g.card_style = picked("card_style", "complete");
    g.quiz_style = picked("quiz_style", "step1");
    g.quiz_count = qCount();
    return g;
  }

  async function loadBalance() {
    const before = st.trial;
    try {
      // signed out: what this browser could still make free
      const b = await call(ed, ed.user ? "/v1/me" : "/v1/health");
      st.balance = ed.user ? b : null;
      st.trial = Math.trunc(b.web_trial_left || 0);
    } catch { st.balance = null; st.trial = 0; }
    if (!open) return;
    // the slide choices depend on the free slides; start on them unless paid credits cover more
    const useFree = st.trial && !before && !creditsLeft(st.balance) && picked("scope", "") !== "current";
    if (st.trial !== before) setMake(st.make, useFree ? "free" : null);
    else refresh();
  }

  async function sign() {
    if (ed.user) {
      try { await signOut(); } catch {}
      st.balance = null;
      refresh();
      return;
    }
    try { await ed.signIn(); } catch (e) { warn(e.message || String(e)); return; }
    // the editor hears about the sign-in a moment later
    for (let i = 0; i < 100 && !ed.user; i++) await new Promise((r) => setTimeout(r, 100));
    refresh();
    loadBalance();
  }

  function accountMenu() {
    document.getElementById("g-menu")?.remove();
    const b = st.balance || {};
    const parts = [];
    if (b.plan === "monthly" || b.plan === "yearly") parts.push(`${b.plan[0].toUpperCase()}${b.plan.slice(1)} Plan`);
    const left = creditsLeft(b);
    if (left !== null) parts.push(`${fmt(left)} Credits`);
    const pop = document.createElement("div");
    pop.id = "g-menu";
    pop.className = "w-pop g-menu";
    pop.innerHTML = `<div class="w-menu">
      <button class="w-item" type="button" disabled></button>
      ${parts.length ? `<button class="w-item" type="button" disabled>${parts.join(", ")}</button>` : ""}
      <div class="w-sep"></div>
      <button class="w-item" type="button" data-a="buy">Buy Credits</button>
      <button class="w-item" type="button" data-a="account">Account</button>
      <button class="w-item" type="button" data-a="review">Leave a Review</button>
      <div class="w-sep"></div>
      <button class="w-item" type="button" data-a="out">Sign Out</button></div>`;
    pop.querySelector(".w-item").textContent = ed.user?.email || "Signed In";
    w.shade.appendChild(pop);
    const r = $(".g-acct").getBoundingClientRect(), pr = pop.getBoundingClientRect();
    pop.style.left = `${Math.max(4, Math.min(r.left, innerWidth - pr.width - 4))}px`;
    pop.style.top = `${r.bottom + 4}px`;
    pop.addEventListener("click", (e) => {
      const a = e.target.closest("[data-a]")?.dataset.a;
      if (!a) return;
      pop.remove();
      if (a === "buy") window.open(`${SITE}/pricing/`, "_blank");
      else if (a === "account") window.open(`${SITE}/account/`, "_blank");
      else if (a === "review") window.open(ANKIWEB, "_blank");
      else if (a === "out") sign();
    });
    const away = (e) => { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener("pointerdown", away, true); } };
    setTimeout(() => document.addEventListener("pointerdown", away, true), 0);
  }

  $(".g-acct").addEventListener("click", accountMenu);
  $(".g-signin").addEventListener("click", sign);
  $(".g-topup").addEventListener("click", () => window.open(`${SITE}/pricing/`, "_blank"));
  $(".g-start").addEventListener("click", () => {
    if (!ed.user) { sign(); return; }
    const chosen = gather();
    saveSettings({ ...settings(), ...chosen });
    w.dismiss();
    open = null;
    startRun(ed, chosen);
  });
  root.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.target.closest("textarea, button, select") && !$(".g-start").disabled) { e.preventDefault(); $(".g-start").click(); }
  });

  function reject() {
    saveSettings({ ...settings(), ...gather() });
    if (open) { open = null; w.dismiss(); }
  }

  open = { reject };
  showMore(!!s.show_more);
  setMake(st.make, s.scope);
  loadBalance();
  // the window comes back to the front after a trip to the sign-in or pricing page: nothing to do here,
  // a page cannot lose its own window; the balance is read again instead
  const back = () => { if (open && document.visibilityState === "visible") loadBalance(); };
  document.addEventListener("visibilitychange", back);
  const wasDismiss = w.dismiss;
  w.dismiss = () => { document.removeEventListener("visibilitychange", back); wasDismiss(); };
}

// ------------------------------------------------------------------ starting a run (_open_auto_occlude)

async function startRun(ed, s) {
  const idxs = scopePages(ed, s.scope, s.make, s.first);
  if (idxs.length > MAX_SLIDES) {
    warn("Auto-occlude takes up to 150 slides at a time. Split the PDF, or run it on the slides without boxes.");
    return;
  }
  let notes = "";
  if (s.use_notes && ed.doc.notes) notes = await notesText(ed.doc.notes);
  const replace = s.scope === "all" || s.scope === "current";
  new Run(ed, idxs, s, notes, replace).start();
}

// _auto_notes_text: the notes PDF's text, up to 12,000 characters
async function notesText(blob) {
  let pdf;
  try { pdf = await openPdf(blob); } catch { return ""; }
  const parts = [];
  let total = 0;
  try {
    for (let i = 0; i < pdf.numPages; i++) {
      let t = "";
      try { t = (await pageText(pdf, i)).trim(); } catch { continue; }
      if (t) { parts.push(t); total += t.length; }
      if (total > 12000) break;
    }
  } finally { try { pdf.loadingTask?.destroy(); } catch {} }
  return parts.join("\n\n").slice(0, 12000);
}

// ------------------------------------------------------------------ the run

// Does a slide hold any picture? Text recognition only has something to add there
// (or on a slide with no text layer at all).
async function hasPicture(ed, i) {
  const lib = await import("/assets/vendor/pdfjs/pdf.min.mjs");
  const page = await ed.pdf.getPage(i + 1);
  const ops = await page.getOperatorList();
  const O = lib.OPS;
  const pics = new Set([O.paintImageXObject, O.paintInlineImageXObject, O.paintImageMaskXObject, O.paintImageXObjectRepeat,
    O.paintImageMaskXObjectRepeat, O.paintImageMaskXObjectGroup, O.paintInlineImageXObjectGroup, O.paintSolidColorImageMask].filter((x) => x !== undefined));
  return ops.fnArray.some((f) => pics.has(f));
}

class Run {
  constructor(ed, idxs, s, notes, replace) {
    this.ed = ed; this.idxs = idxs; this.notes = notes; this.replace = replace;
    this.atomic = s.make === "atomic";
    if (this.atomic) {
      const style = Object.fromEntries(CARD_STYLES.map(([v, , t]) => [v, t]))[s.card_style] || "";
      if (style) s = { ...s, custom: (style + "\n" + (s.custom || "")).trim().slice(0, 1000) };
    }
    this.s = s;
    this.quiz = s.make === "quiz";
    this.quizUrl = null;
    this.occlude = [];
    this.cancelled = false;
    this.made = this.dropped = this.doneSlides = 0;
    this.prepared = [];
  }

  headline() {
    const n = this.idxs.length;
    const slides = n === 1 ? "this slide" : `${n} slides`;
    if (this.quiz) return `Writing ${Math.trunc(this.s.quiz_count || 20)} questions`;
    if (this.atomic) return `Writing cards for ${slides}`;
    if (this.s._followup) return "Placing boxes on the figure slides";
    return `Placing boxes on ${slides}`;
  }

  // one continuous bar, planned as a timeline of steps weighted by how long each usually takes
  plan() {
    const t = timing(), n = this.idxs.length;
    this.t = t;
    const prep = t.prep_slide * n;
    let work;
    if (this.quiz) work = t.quiz_question * Math.trunc(this.s.quiz_count || 20);
    else {
      const per = this.atomic ? t.card_slide : t.box_slide, size = 6;
      work = 0;
      for (let i = 0; i < n; i += size) work += t.batch_base + per * Math.min(size, n - i);
    }
    this.startS = n <= 3 ? 1.5 : t.start;
    const total = prep + this.startS + work;
    this.span = total > 0 ? 1000 / total : 0;
    this.prepEnd = prep * this.span;
    this.at = 0;
    this.step = null;
  }
  wait(seconds) { this.step = [this.at, Math.min(this.at + seconds * this.span, 1000), performance.now(), Math.max(seconds, 1.0)]; }
  arrived() {
    if (!this.step) return 0;
    const [, b, started] = this.step;
    this.step = null;
    this.at = b;
    this.setValue(b);
    return (performance.now() - started) / 1000;
  }
  tick() {
    if (!this.step) return;
    const [a, b, started, expected] = this.step;
    const x = (performance.now() - started) / 1000 / expected;
    this.setValue(a + (b - a) * (1 - Math.exp(-1.6 * x)) * 0.97);
  }
  setValue(v) { if (this.bar) this.bar.style.width = `${Math.trunc(v) / 10}%`; }

  start() {
    running = this;
    this.plan();
    // QProgressDialog: the headline, the bar, Cancel
    this.win = windowBox("Generate", { cls: "g-progress", onClose: () => this.cancel() });
    this.win.body.innerHTML = `<div class="g-plabel"></div><div class="g-bar"><div class="g-barfill"></div></div><div class="g-pbtns"><button class="w-secondary" type="button">Cancel</button></div>`;
    this.win.body.querySelector(".g-plabel").textContent = this.headline();
    this.bar = this.win.body.querySelector(".g-barfill");
    this.win.body.querySelector("button").addEventListener("click", () => this.cancel());
    this.setValue(0);
    this.ticker = setInterval(() => this.tick(), 100);
    this.prepare().catch((e) => this.fail(String(e?.message || e)));
  }

  // QProgressDialog's Cancel: the window goes at once; the run stops after the step in flight
  cancel() {
    this.cancelled = true;
    this.closeProgress();
  }

  async prepare() {
    const ocr = await import("/assets/make/ocr.js");
    const n = this.idxs.length;
    // slides are rendered one after another; their text recognition runs alongside, a few at once,
    // and slides are finished in order as it comes back
    const reads = [];
    for (let k = 0; k < n; k++) {
      if (this.cancelled) return this.finish();
      const gidx = this.idxs[k];
      const canvas = document.createElement("canvas");
      await this.ed.pageImage(gidx, canvas);
      let words = [];
      try { words = await pageWords(this.ed.pdf, gidx, SCALE); } catch { words = []; }
      const needOcr = !words.length || await hasPicture(this.ed, gidx).catch(() => false);
      const read = needOcr ? ocr.recognize(canvas).catch(() => []) : Promise.resolve([]);
      reads.push(read.then((r) => this.finishSlide(k, gidx, canvas, words, r)));
      // hold no more than a few slides' pixels at once
      if (reads.length - this.prepared.length > 4) await reads[reads.length - 5];
    }
    await Promise.all(reads);
    ocr.release();
    if (this.cancelled) return this.finish();
    this.prepared.sort((a, b) => a.k - b.k);
    return this.startJob();
  }

  finishSlide(k, gidx, canvas, words, read) {
    let lines = [];
    try { lines = slideLines(words, read); } catch { lines = []; }
    const units = V.unitsForSlide(lines);
    const payload = this.atomic || this.quiz ? V.atomicPayload(gidx + 1, canvas, lines) : V.slidePayload(gidx + 1, canvas, units);
    this.prepared.push({ k, gidx, local: gidx, lines, payload, units });
    this.at = (this.prepEnd * this.prepared.length) / this.idxs.length;
    this.setValue(this.at);
  }

  // document_payload: the whole PDF for the server's first read
  async documentPayload() {
    const count = this.ed.doc.pageCount;
    const read = Object.fromEntries(this.prepared.map((p) => [p.local, p.lines.map((ln) => ln.words.map((w) => w.t).join(" ")).join("\n")]));
    const pages = [];
    for (let local = 0; local < Math.min(count, 400); local++) {
      const text = (await pageLinesText(this.ed.pdf, local, SCALE)) || read[local] || "";
      pages.push({ n: local + 1, text: text.slice(0, 3000) });
    }
    const step = Math.max(1, Math.floor(count / 6));
    const thumbs = [];
    for (let i = 0; i < count && thumbs.length < 6; i += step) {
      const c = document.createElement("canvas");
      await this.ed.pageImage(i, c);
      const wd = Math.min(900, c.width), t = document.createElement("canvas");
      t.width = wd;
      t.height = Math.max(1, Math.round((c.height * wd) / c.width));
      const p = t.getContext("2d");
      p.imageSmoothingQuality = "high";
      p.drawImage(c, 0, 0, t.width, t.height);
      thumbs.push({ n: i + 1, media_type: "image/jpeg", image: t.toDataURL("image/jpeg", 0.7).split(",")[1] });
    }
    return { pages, thumbs, notes: (this.notes || "").slice(0, 12000) };
  }

  async startJob() {
    this.wait(this.startS);
    const whole = await this.documentPayload();
    if (this.cancelled) return this.finish();
    const body = {
      slides: this.prepared.length, lecture: this.ed.doc.title || this.ed.doc.name || "",
      doc: { ...whole, notes: this.s.use_notes ? whole.notes : "" },
      settings: Object.fromEntries(SENT.map((k) => [k, this.s[k]])),
    };
    if (this.quiz) { body.kind = "quiz"; body.settings.count = Math.trunc(this.s.quiz_count || 20); }
    let res;
    try { res = await call(this.ed, "/v1/jobs", body); }
    catch (err) {
      this.arrived();
      this.closeProgress();
      if (err.status === 402) {
        await warn(`${err.message}. Get more on the pricing page.`);
        window.open(`${SITE}/pricing/`, "_blank");
      } else if (err.status === 401) {
        await warn("Your sign-in has expired. Sign in again from Generate.");
      } else await warn(err.message);
      return this.done(false);
    }
    const took = this.arrived();
    if (this.idxs.length > 3) learnTiming("start", took);
    this.job = res.job;
    this.trial = !!res.trial;
    this.batch = Math.trunc(res.batch_size || 6);
    if (this.quiz) return this.makeQuiz();
    this.queue = [];
    for (let i = 0; i < this.prepared.length; i += this.batch) this.queue.push(this.prepared.slice(i, i + this.batch));
    return this.next();
  }

  async next(attempt = 0) {
    if (this.cancelled || !this.queue.length) return this.finish();
    const chunk = this.queue[0];
    const strip = (p) => Object.fromEntries(Object.entries(p).filter(([k]) => !k.startsWith("_")));
    const body = { slides: chunk.map((c) => strip(c.payload)), settings: Object.fromEntries(SENT.map((k) => [k, this.s[k]])) };
    if (this.s.use_notes && this.notes) body.notes = this.notes;
    const perKey = this.atomic ? "card_slide" : "box_slide";
    if (attempt === 0) this.wait(this.t.batch_base + this.t[perKey] * chunk.length);
    let res;
    try { res = await call(this.ed, `/v1/jobs/${this.job}/${this.atomic ? "atomic" : "batch"}`, body); }
    catch (err) {
      const retry = [0, 502, 503].includes(err.status) && attempt < 2;
      if (retry && !this.cancelled) {
        await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
        return this.next(attempt + 1);
      }
      this.closeProgress();
      await warn(`Auto-occlude stopped: ${err.message}\n\nBoxes made so far are kept.`);
      return this.done(false);
    }
    const took = this.arrived();
    if (attempt === 0) learnTiming(perKey, (took - this.t.batch_base) / chunk.length);
    this.queue.shift();
    const pages = res.pages || {};
    if (this.atomic) {
      const wanted = new Set((res.occlude || []).filter((n) => /^\d+$/.test(String(n))).map(Number));
      for (const c of chunk) {
        this.pageCards(c.gidx, pages[String(c.local + 1)] || []);
        if (wanted.has(c.local + 1)) this.occlude.push(c.gidx);
      }
    } else {
      for (const c of chunk) {
        const plan = pages[String(c.local + 1)] || pages[`p${c.local + 1}`] || {};
        await this.pageBoxes(c.gidx, c.units, c.payload._scale, plan);
      }
    }
    this.doneSlides += chunk.length;
    this.ed.redraw();
    return this.next();
  }

  // _auto_page_cards: the card writer's cloze cards for one slide, filed like hand-written ones
  pageCards(idx, cards) {
    const add = cards.filter((c) => c && c.text).map((c) => ({ uid: hex(), nid: null, text: c.text, extra: "", slide: true, page: idx }));
    if (!add.length) return;
    (this.ed.doc.clozeCards[String(idx)] ||= []).push(...add);
    this.made += add.length;
    this.ed.changed();
    this.ed.panel("cloze").then((m) => m.attach(this.ed)).catch(() => {});
  }

  // _auto_page_boxes: boxes land the way Detect's do, as ordinary boxes
  async pageBoxes(idx, units, scale, plan) {
    const doc = this.ed.doc, key = String(idx);
    const old = doc.boxes[key] || [];
    const keep = this.replace ? [] : old;
    const groups = keep.map((b) => b.group).filter((g) => g !== null && g !== undefined);
    const nextGroup = Math.max(...groups, 0) + 1;
    // the slide's pixels again (only its gray is needed, so none are held during the run)
    const canvas = document.createElement("canvas");
    await this.ed.pageImage(idx, canvas);
    const gray = new V.Gray(canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height));
    const [boxes, made, dropped] = V.boxesForPage(plan, units, gray, scale, nextGroup, hex);
    this.made += made;
    this.dropped += dropped;
    if (boxes.length || this.replace) {
      // one undo step, on the slide in view (the others have no history in the add-on either)
      if (idx === this.ed.page) this.ed.remember();
      const list = keep.concat(boxes);
      if (list.length) doc.boxes[key] = list;
      else delete doc.boxes[key];
      const top = Math.max(...list.map((b) => b.group).filter((g) => g !== null && g !== undefined), -1);
      if (top + 1 > (doc.nextGroup || 0)) doc.nextGroup = top + 1;
      this.ed.changed();
    }
  }

  async makeQuiz() {
    const count = Math.trunc(this.s.quiz_count || 20);
    this.wait(this.t.quiz_question * count);
    const strip = (p) => Object.fromEntries(Object.entries(p).filter(([k]) => !k.startsWith("_")));
    const body = {
      slides: this.prepared.slice(0, 100).map((c) => strip(c.payload)),
      settings: { style: this.s.quiz_style || "step1", count, custom: this.s.custom || "" },
    };
    let res;
    try { res = await call(this.ed, `/v1/jobs/${this.job}/quiz`, body); }
    catch (err) {
      this.arrived();
      this.closeProgress();
      await warn(`The quiz could not be made: ${err.message}`);
      return this.done(false);
    }
    const took = this.arrived();
    learnTiming("quiz_question", took / count);
    this.quizUrl = res.url || null;
    this.made = Math.trunc(res.n_questions || 0);
    this.doneSlides = this.prepared.length;
    return this.finish();
  }

  closeProgress() {
    clearInterval(this.ticker);
    this.step = null;
    this.win?.dismiss();
  }

  fail(msg) {
    this.closeProgress();
    warn(msg).then(() => this.done(false));
  }

  finish() {
    const complete = !this.cancelled;
    this.closeProgress();
    return this.done(complete);
  }

  // _auto_finished
  async done(complete) {
    running = null;
    const ed = this.ed;
    ed.redraw();
    if (complete && this.quiz && this.quizUrl) {
      const w = window.open(this.quizUrl, "_blank");
      if (w) ed.toast(`Quiz ready: ${this.made} questions, opened in your browser`);
      else if (await message(`Quiz ready: ${this.made} questions`, { title: "Generate", buttons: [["Close", false, "cancel"], ["Open Quiz", true, true]] })) window.open(this.quizUrl, "_blank");
      return;
    }
    // atomic cards first, then the slides they said are better tested by location go straight through occlusion
    // (not on free slides: that second run would need credits of its own)
    if (complete && this.atomic && this.occlude.length && !this.trial) {
      const s = { ...this.s, make: "occlusion", _followup: true };
      new Run(ed, this.occlude, s, this.notes, false).start();
      return;
    }
    if (this.doneSlides) {
      const note = this.dropped ? `, ${this.dropped} skipped` : "";
      ed.toast(`Auto-occlude made ${this.made} card${this.made !== 1 ? "s" : ""} on ${this.doneSlides} slide${this.doneSlides !== 1 ? "s" : ""}${note}`);
    }
  }
}
