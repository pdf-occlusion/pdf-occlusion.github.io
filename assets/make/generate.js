// The add-on's Generate (auto_occlude.py: GeneratePanel, Run; pdf_occlusion_dialog.py: _open_auto_occlude, _auto_page_boxes,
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
const MAKES = [
  ["occlusion", "Boxes", "Hide the labels on each slide"],
  ["atomic", "Cards", "Fill in one missing word"],
  ["quiz", "Quiz", "Exam questions with answers"],
];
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

const REFER = `${SITE}/account/#refer`;
const fmt = (n) => Number(n).toLocaleString("en-US");
// the pack to suggest: Medium, or Large when that is what covers what is missing (/pricing/ has all of them)
const packFor = (b, missing) => {
  const packs = (b?.packs || []).filter((p) => p.id !== "pack_small").sort((x, y) => x.credits - y.credits);
  return packs.find((p) => p.credits >= missing) || packs.at(-1) || null;
};
const creditsLeft = (b) => {
  if (!b) return null;
  // what a run from here can spend: paid credits (the server says), else the one balance
  const v = b.web_credits_left ?? b.credits_left ?? b.pages_left;
  return v === undefined || v === null ? null : Math.trunc(v);
};
const pyRound = V.pyRound;
const hex = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");

// ------------------------------------------------------------------ an example of each thing it makes

const EXAMPLE = {
  occlusion: '<img src="/assets/make/example-boxes.png" alt="">',
  atomic: '<span class="g-paper">The <span class="g-cz">[...]</span> is where ribosomes begin to be built.</span>',
  quiz: '<span class="g-paper">A cell cannot make ribosomes. Which part has failed?<span class="g-opt">Golgi apparatus</span><span class="g-opt on">Nucleolus</span></span>',
};

// ------------------------------------------------------------------ the panel

let open = null;       // the panel, while it is up
let running = null;    // the run, while it goes
let hooked = false;

export function toggle(editor) {
  if (running) return;
  if (open) { open.close(); return; }
  if (!editor.doc || editor.readOnly) return;
  loadCss();
  if (!hooked) { hooked = true; editor.onSlide(changed); }
  openDialog(editor);
}

// the slide on show, its boxes or the PDF changed (make.js)
export function changed() { open?.changed(); }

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
  const doc = ed.doc, all = doc.pageCount;
  const hasNotes = !!doc.notes;
  const s = settings();
  const st = {
    make: MAKES.some(([v]) => v === s.make) ? s.make : "occlusion",
    balance: null, signed: !!ed.user, trial: 0,
    scope: s.scope, ticked: new Set(),       // ticked: the slides chosen one by one (scope "picked")
  };
  const root = document.createElement("div");
  root.className = "g-panel";
  root.setAttribute("role", "region");
  root.setAttribute("aria-label", "Generate");
  root.innerHTML = `
    <div class="g-head">
      <span class="g-title">Generate</span>
      <button class="g-who hidden" type="button" aria-label="Account"><span class="g-badge hidden"></span><span class="g-acct"></span></button>
      <button class="g-x" type="button" aria-label="Close"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg></button>
    </div>
    <div class="g-scroll">
      <div class="g-tiles" role="group" aria-label="What to make">${MAKES.map(([v, l, d]) => `<button class="g-tile" type="button" data-make="${v}"><span class="g-ex" aria-hidden="true">${EXAMPLE[v]}</span><span class="g-what"><b>${l}</b><span>${d}</span></span></button>`).join("")}</div>
      <div class="g-row" data-row="scope"><div class="g-line"><span>Slides</span><span class="g-note" data-note="scope"></span></div><div class="g-seg" data-seg="scope"></div><div class="g-strip hidden"></div></div>
      <div class="g-row" data-row="density"><div class="g-line"><span>Amount</span><span class="g-note" data-note="density"></span></div><div class="g-seg" data-seg="density"></div></div>
      <div class="g-row" data-row="card_style"><div class="g-line"><span>Style</span><span class="g-note" data-note="card_style"></span></div><div class="g-seg" data-seg="card_style"></div></div>
      <div class="g-row" data-row="quiz_style"><label class="g-line" for="g-quizstyle"><span>Style</span></label><select class="g-select" id="g-quizstyle">${QUIZ_STYLES.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select><div class="g-note" data-note="quiz_style"></div></div>
      <div class="g-row g-inline" data-row="quiz_count"><label for="g-count">Questions</label><input class="g-count" id="g-count" type="number" inputmode="numeric" min="${QUIZ_COUNT[0]}" max="${QUIZ_COUNT[1]}"></div>
      <label class="g-check" data-row="notes"><input type="checkbox" class="g-notes"><span>Use the Notes PDF</span></label>
      <button class="g-link" type="button"></button>
      <div class="g-more">
        ${MORE.map(([k, l, opts]) => `<div class="g-row"><label class="g-line" for="g-${k}"><span>${l}</span></label><select class="g-select" id="g-${k}" data-key="${k}">${opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select></div>`).join("")}
        <label class="g-check"><input type="checkbox" class="g-skip"><span>Skip Title, Objective and Reference Slides</span></label>
      </div>
      <textarea class="g-custom" rows="1" spellcheck="true"></textarea>
    </div>
    <div class="g-foot">
      <div class="g-paid hidden"><span class="g-paidtext"></span> <a href="${ANKIWEB}" target="_blank" rel="noopener">Get the Add-on</a></div>
      <button class="g-start w-primary" type="button"></button>
      <button class="w-secondary g-refer hidden" type="button">Refer a Friend</button>
      <div class="g-cost"><span class="g-need"></span><span class="g-left"></span></div>
    </div>`;
  const $ = (sel) => root.querySelector(sel);
  const segs = {};

  function seg(name, options, current, onPick = refresh) {
    const box = $(`[data-seg="${name}"]`);
    box.replaceChildren();
    for (const [v, l] of options) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "g-segbtn";
      b.textContent = l;
      b.dataset.value = v;
      b.classList.toggle("on", v === current);
      b.addEventListener("click", () => { for (const x of box.children) x.classList.toggle("on", x === b); onPick(v); });
      box.appendChild(b);
    }
    segs[name] = box;
  }
  const picked = (name, dflt) => segs[name]?.querySelector(".on")?.dataset.value ?? dflt;
  const note = (name, text) => { $(`[data-note="${name}"]`).textContent = text; };
  const showRow = (key, on) => $(`[data-row="${key}"]`).classList.toggle("hidden", !on);

  seg("density", DENSITY[2], s.density);
  seg("card_style", CARD_STYLES.map(([v, n]) => [v, n]), CARD_STYLES.some(([v]) => v === s.card_style) ? s.card_style : "complete");
  const quizStyle = $("#g-quizstyle");
  quizStyle.value = QUIZ_STYLES.some(([v]) => v === s.quiz_style) ? s.quiz_style : "step1";
  quizStyle.addEventListener("change", refresh);
  const count = $(".g-count");
  count.value = String(Math.trunc(Number(s.quiz_count) || 20));
  count.addEventListener("input", refresh);
  count.addEventListener("change", () => { count.value = String(qCount()); refresh(); });
  const notes = $(".g-notes");
  notes.checked = !!s.use_notes && hasNotes;
  // one line until there is more to show: the settings above do the work, this only adds to them
  const custom = $(".g-custom");
  custom.value = s.custom || "";
  const grow = () => { custom.style.height = "auto"; custom.style.height = `${Math.min(custom.scrollHeight + 2, 120)}px`; };
  custom.addEventListener("input", () => { grow(); refresh(); });
  const combos = {};
  for (const sel of root.querySelectorAll(".g-select[data-key]")) {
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

  // -------------------------------------------------------------- the slides

  const boxed = (i) => (doc.boxes[String(i)] || []).length > 0;
  // the slides this run would use, as chosen by the buttons or by the ticks
  function slides() {
    if (st.make === "quiz") return scopePages(ed, "all");
    if (st.scope === "picked") return [...st.ticked].sort((a, b) => a - b);
    return scopePages(ed, st.scope, st.make, st.trial);
  }
  function scopeRow() {
    const boxes = st.make === "occlusion";
    const options = boxes ? [["current", "This Slide"], ["empty", "Unboxed"], ["all", "All"]] : [["current", "This Slide"], ["all", "All"]];
    // free slides left, and more slides than that to do: offer exactly the free ones
    const free = st.make === "quiz" || creditsLeft(st.balance) ? 0 : scopePages(ed, "free", st.make, st.trial).length;
    if (free && free < scopePages(ed, boxes ? "empty" : "all").length) options.splice(1, 0, ["free", `${free} Free`]);
    if (st.scope !== "picked" && !options.some(([v]) => v === st.scope)) st.scope = boxes ? "empty" : "all";
    seg("scope", options, st.scope, (v) => { st.scope = v; refresh(); });
  }
  function tick(i) {
    st.ticked = new Set(slides());
    if (!st.ticked.delete(i)) st.ticked.add(i);
    st.scope = "picked";
    scopeRow();
    refresh();
  }

  // a tick on each slide in the list at the left; without the list (a phone, or it is hidden), a row of slides here
  const rail = document.getElementById("w-rail"), strip = $(".g-strip");
  const ticks = [];
  function tickMark(i) {
    const t = document.createElement("span");
    t.className = "g-tick";
    t.setAttribute("role", "checkbox");
    t.setAttribute("aria-label", `Use slide ${i + 1}`);
    t.innerHTML = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.5l2.3 2.3 4.7-5.3"/></svg>';
    ticks.push([i, t]);
    return t;
  }
  for (const b of rail.querySelectorAll(".w-thumb")) {
    const i = Number(b.dataset.page), t = tickMark(i);
    t.addEventListener("click", (e) => { e.stopPropagation(); tick(i); });
    b.firstElementChild.appendChild(t);
  }
  let seen = null;
  function buildStrip() {
    if (seen) return;
    seen = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) {
        seen.unobserve(e.target);
        const c = e.target.querySelector("canvas");
        // at the size it is shown, not the slide's own
        ed.pdf.getPage(Number(e.target.dataset.page) + 1).then((p) => {
          const w = p.getViewport({ scale: 1 }).width, vp = p.getViewport({ scale: 200 / w });
          c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
          return p.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
        }).catch(() => {});
      }
    }, { root: strip, rootMargin: "0px 300px" });
    for (let i = 0; i < all; i++) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "g-mini";
      b.dataset.page = i;
      b.innerHTML = "<canvas></canvas>";
      b.appendChild(tickMark(i));
      b.addEventListener("click", () => tick(i));
      strip.appendChild(b);
      seen.observe(b);
    }
  }
  function placeTicks() {
    const need = innerWidth <= 760 || rail.classList.contains("hidden");
    if (need) buildStrip();
    strip.classList.toggle("hidden", !need);
    refresh();
  }
  const railSeen = new MutationObserver(placeTicks);

  // -------------------------------------------------------------- state

  for (const t of root.querySelectorAll(".g-tile")) t.addEventListener("click", () => setMake(t.dataset.make));

  function setMake(make) {
    st.make = make;
    const boxes = make === "occlusion", cards = make === "atomic", quiz = make === "quiz";
    for (const t of root.querySelectorAll(".g-tile")) { t.classList.toggle("on", t.dataset.make === make); t.setAttribute("aria-pressed", String(t.dataset.make === make)); }
    scopeRow();
    showRow("scope", !quiz);     // a quiz is always made from the whole lecture
    showRow("density", boxes);
    showRow("card_style", cards);
    showRow("quiz_style", quiz);
    showRow("quiz_count", quiz);
    showRow("notes", hasNotes && !quiz);
    moreBtn.classList.toggle("hidden", !boxes);
    if (!boxes) showMore(false);
    if (quiz && Math.trunc(Number(settings().quiz_count) || 0) === DEFAULTS.quiz_count) {
      // a starting point that fits the lecture: about one question per two slides
      count.value = String(Math.max(10, Math.min(QUIZ_COUNT[1], pyRound(all / 2))));
    }
    refresh();
  }

  function qCount() { return Math.max(QUIZ_COUNT[0], Math.min(QUIZ_COUNT[1], Math.trunc(Number(count.value) || QUIZ_COUNT[0]))); }

  function refresh() {
    st.signed = !!ed.user;
    const b = st.balance || {}, make = st.make, quiz = make === "quiz";
    const left = st.signed ? creditsLeft(st.balance) : null;
    $(".g-who").classList.toggle("hidden", !st.signed);
    $(".g-badge").classList.toggle("hidden", left === null);
    // what can be spent here: paid credits and the free slides
    if (left !== null) { $(".g-badge").textContent = fmt(left + st.trial); $(".g-badge").title = `${fmt(left + st.trial)} credits`; }
    if (st.signed) $(".g-acct").textContent = ((ed.user.email || "?")[0] || "?").toUpperCase();

    const list = slides(), n = list.length, q = qCount(), costs = b.credit_costs || {};
    const on = new Set(quiz ? [] : list);
    for (const [i, t] of ticks) {
      t.classList.toggle("hidden", quiz);
      t.classList.toggle("on", on.has(i));
      t.setAttribute("aria-checked", String(on.has(i)));
    }
    const need = quiz ? q * Math.trunc(costs.question ?? 2) : n * Math.trunc(costs.slide ?? 1);
    // free slides cover the run when the paid credits don't
    const trial = !quiz && need > 0 && need <= st.trial && !(left !== null && need <= left);
    st.short = st.signed && left !== null && need > left && !trial;
    st.missing = st.short ? need - left : 0;
    const tooMany = !quiz && n > MAX_SLIDES;
    const pack = st.short ? packFor(b, st.missing) : null;

    // a few words beside each choice saying what it does
    const old = make === "occlusion" ? list.filter(boxed).length : 0;
    note("scope", `${fmt(n)} of ${fmt(all)}${old ? `, replaces boxes${old < n ? ` on ${fmt(old)}` : ""}` : ""}`);
    note("density", { fewer: "Main labels only", balanced: "Recommended", more: "Every label and fact" }[picked("density", "balanced")] || "");
    note("card_style", { complete: "All key facts", essentials: "High-yield only", scratch: "Starts with definitions" }[picked("card_style", "complete")] || "");
    note("quiz_style", QUIZ_STYLES.find(([v]) => v === quizStyle.value)?.[2] || "");
    const own = quiz && quizStyle.value === "custom";       // the one style that is nothing without them
    custom.placeholder = own ? "Instructions" : "Instructions (Optional)";
    custom.setAttribute("aria-label", custom.placeholder);

    // said before sign-in, and again when the credits don't cover the run
    const freeN = `${st.trial} slide${st.trial !== 1 ? "s" : ""}`;
    $(".g-paidtext").textContent = !st.trial ? "Generate on the website uses paid credits. Free credits work in the Anki add-on."
      : `${st.signed ? "You can" : "Sign in and"} make ${freeN} free here. More slides, and quizzes, use paid credits.`;
    $(".g-paid").classList.toggle("hidden", st.signed && !st.short && !tooMany);
    if (tooMany) $(".g-paidtext").textContent = `Generate takes up to ${fmt(MAX_SLIDES)} slides at a time. Choose fewer slides.`;
    else if (st.short) $(".g-paidtext").textContent = `${quiz ? "This quiz" : n === all ? "This PDF" : "This"} needs ${fmt(need)} credits. You have ${fmt(left)}.${st.trial ? ` You can make ${freeN} free here.` : ""}`;
    $(".g-paid a").classList.toggle("hidden", tooMany);

    const units = trial ? ["free slide", "free slides"] : ["credit", "credits"];
    $(".g-need").textContent = `${fmt(need)} ${units[need === 1 ? 0 : 1]}`;
    $(".g-need").classList.toggle("short", !!st.short);
    // out of credits: a friend is the other way to get some
    const refer = b.referral && b.referral.friends < b.referral.friends_max;
    $(".g-refer").classList.toggle("hidden", !st.short || !refer || tooMany);
    if (refer) $(".g-refer").title = `${fmt(b.referral.credits)} credits each`;
    $(".g-left").textContent = trial || left === null ? "" : `${fmt(left)} left`;

    // the one button says what pressing it does
    const what = make === "occlusion" ? "Make Boxes" : "Make Cards";
    const start = $(".g-start");
    start.textContent = !st.signed ? "Sign In" : st.short && !tooMany ? (pack ? `Get ${fmt(pack.credits)} Credits for ${pack.amount}` : "Buy Credits")
      : quiz ? `Make ${fmt(q)} Questions` : !n ? what : st.scope === "current" ? `${what} on This Slide` : `${what} on ${fmt(n)} Slide${n !== 1 ? "s" : ""}`;
    start.disabled = st.signed && (tooMany || !st.short) && (tooMany || n === 0 || (own && !custom.value.trim()));
  }

  function gather() {
    const g = Object.fromEntries(Object.entries(combos).map(([k, c]) => [k, c.value]));
    g.density = picked("density", "balanced");
    g.skip_admin = skip.checked;
    g.custom = custom.value.trim().slice(0, 1000);
    g.use_notes = notes.checked;
    g.scope = st.make === "quiz" ? s.scope : st.scope === "picked" || st.scope === "free" ? "empty" : st.scope;   // ticks are for one run
    g.show_more = !more.classList.contains("hidden");
    g.make = st.make;
    g.card_style = picked("card_style", "complete");
    g.quiz_style = quizStyle.value;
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
    if (st.trial && !before && !creditsLeft(st.balance) && ["empty", "all"].includes(st.scope)) st.scope = "free";
    if (st.trial !== before) scopeRow();
    refresh();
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
    if (left !== null) parts.push(`${fmt(left + st.trial)} Credits`);
    // as on the Account page: free credits are for the add-on, a few of them for here
    const free = b.web_credits_left != null ? Math.trunc(b.credits?.free || 0) : 0;
    const pop = document.createElement("div");
    pop.id = "g-menu";
    pop.className = "w-pop g-menu";
    pop.innerHTML = `<div class="w-menu">
      <button class="w-item" type="button" disabled></button>
      ${parts.length ? `<button class="w-item" type="button" disabled>${parts.join(", ")}</button>` : ""}
      ${free ? `<button class="w-item" type="button" disabled>Free Credits: ${fmt(free)} in the Anki add-on${st.trial ? `,<br>up to ${fmt(st.trial)} of them on the website` : ""}</button>` : ""}
      <div class="w-sep"></div>
      <button class="w-item" type="button" data-a="buy">Buy Credits</button>
      ${b.referral ? '<button class="w-item" type="button" data-a="refer">Refer a Friend</button>' : ""}
      <button class="w-item" type="button" data-a="account">Account</button>
      <button class="w-item" type="button" data-a="review">Leave a Review</button>
      <div class="w-sep"></div>
      <button class="w-item" type="button" data-a="out">Sign Out</button></div>`;
    pop.querySelector(".w-item").textContent = ed.user?.email || "Signed In";
    (document.getElementById("w-panels") || document.body).appendChild(pop);
    const r = $(".g-who").getBoundingClientRect(), pr = pop.getBoundingClientRect();
    pop.style.left = `${Math.max(4, Math.min(r.right - pr.width, innerWidth - pr.width - 4))}px`;
    pop.style.top = `${r.bottom + 4}px`;
    pop.addEventListener("click", (e) => {
      const a = e.target.closest("[data-a]")?.dataset.a;
      if (!a) return;
      pop.remove();
      if (a === "buy") window.open(`${SITE}/pricing/`, "_blank");
      else if (a === "refer") window.open(REFER, "_blank");
      else if (a === "account") window.open(`${SITE}/account/`, "_blank");
      else if (a === "review") window.open(ANKIWEB, "_blank");
      else if (a === "out") sign();
    });
    const away = (e) => { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener("pointerdown", away, true); } };
    setTimeout(() => document.addEventListener("pointerdown", away, true), 0);
  }

  $(".g-who").addEventListener("click", accountMenu);
  $(".g-refer").addEventListener("click", () => window.open(REFER, "_blank"));
  $(".g-x").addEventListener("click", () => close());
  $(".g-start").addEventListener("click", () => {
    if (!ed.user) { sign(); return; }
    if (st.short) { window.open(`${SITE}/pricing/?need=${st.missing}`, "_blank"); return; }
    const chosen = gather(), idxs = slides(), scope = st.make === "quiz" ? "all" : st.scope;
    close();
    startRun(ed, { ...chosen, scope }, idxs);
  });
  // typing here never reaches the slide's shortcuts
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.target.closest("input, textarea, select")) e.stopPropagation();
  });

  const back = () => { if (document.visibilityState === "visible") loadBalance(); };
  const button = document.getElementById("w-generate");
  const shade = document.createElement("div");       // phones: the slide behind the sheet, a tap on it closes
  shade.className = "g-shade";
  shade.addEventListener("click", () => close());

  function close() {
    if (!open) return;
    saveSettings({ ...settings(), ...gather() });
    open = null;
    document.removeEventListener("visibilitychange", back);
    window.removeEventListener("resize", placeTicks);
    railSeen.disconnect();
    seen?.disconnect();
    document.getElementById("g-menu")?.remove();
    for (const [, t] of ticks) t.remove();
    root.remove();
    shade.remove();
    rail.classList.remove("g-ticking");
    button.classList.remove("on");
    ed.refit();
  }

  // changed: the slide on show, its boxes or the PDF itself (make.js says so)
  open = { close, changed: () => { if (ed.doc !== doc) close(); else { scopeRow(); refresh(); } } };
  document.querySelector("[data-cloze].on")?.click();       // one panel at the right at a time
  document.querySelector(".w-body").append(shade, root);
  rail.classList.add("g-ticking");
  button.classList.add("on");
  showMore(!!s.show_more);
  setMake(st.make);
  placeTicks();
  railSeen.observe(rail, { attributes: true, attributeFilter: ["class"] });
  window.addEventListener("resize", placeTicks);
  document.addEventListener("visibilitychange", back);
  grow();
  ed.refit();
  loadBalance();
}

// ------------------------------------------------------------------ starting a run (_open_auto_occlude)

async function startRun(ed, s, idxs) {
  if (idxs.length > MAX_SLIDES) {
    warn("Auto-occlude takes up to 150 slides at a time. Split the PDF, or run it on the slides without boxes.");
    return;
  }
  let notes = "";
  if (s.use_notes && ed.doc.notes) notes = await notesText(ed.doc.notes);
  const replace = s.scope !== "empty" && s.scope !== "free";     // slides chosen by hand start over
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
