// PDF Occlusion Web's beta notice and feedback form. The notice sits at the
// top right of the slide area until closed; Leave Feedback is also in the
// Open menu. Feedback goes to POST /v1/feedback and shows on the stats page.

const CLOSED = "po-make-beta-closed";       // when the notice was last closed
const AGAIN = 14 * 864e5;                    // it comes back after two weeks

const CSS = `
.bt-note {
  position: fixed; z-index: 40; top: calc(52px + 12px + env(safe-area-inset-top)); right: 16px;
  display: flex; align-items: center; gap: 10px; max-width: calc(100vw - 32px); padding: 8px 8px 8px 14px;
  border: 1px solid var(--w-line); border-radius: 10px; background: var(--w-window); color: var(--w-text);
  box-shadow: 0 6px 22px rgba(0, 0, 0, 0.12); font-size: 13px;
}
.bt-note b { font-weight: 600; }
.bt-small { height: 28px; padding: 0 12px; font-size: 13px; }
.bt-x { width: 26px; height: 26px; }
.bt-x svg.i { width: 16px; height: 16px; }
.bt-pop { width: min(360px, calc(100vw - 24px)); padding: 12px; }
.bt-pop textarea {
  display: block; width: 100%; min-height: 120px; resize: vertical; box-sizing: border-box; padding: 8px 10px;
  border: 1px solid var(--w-btn-line); border-radius: 8px; background: var(--w-btn); color: var(--w-text);
  font: inherit; font-size: 16px; -webkit-user-select: text; user-select: text;
}
@media (pointer: fine) { .bt-pop textarea { font-size: 13px; } }
.bt-pop textarea:focus { outline: none; border-color: var(--w-accent); }
.bt-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 10px; }
.bt-title { margin: 0 0 8px; font-weight: 600; font-size: 14px; }
@media (max-width: 760px) { .bt-note { left: 8px; right: 8px; top: calc(52px + 8px + env(safe-area-inset-top)); } .bt-note span { flex: 1; } }
`;

const X = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>';

let editor = null;

function anonId() {
  // the id the site's page beacon already keeps for this browser
  let id = localStorage.getItem("po-anon");
  if (!id) { id = crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now(); localStorage.setItem("po-anon", id); }
  return id;
}

function el(html) {
  const t = document.createElement("template");
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

function showNote() {
  if (document.querySelector(".bt-note")) return;
  const note = el(`<div class="bt-note" role="status">
    <span>PDF Occlusion Web is in <b>beta</b>. Please leave feedback.</span>
    <button class="w-primary bt-small" type="button">Leave Feedback</button>
    <button class="w-icon bt-x" type="button" aria-label="Close">${X}</button>
  </div>`);
  note.querySelector(".w-primary").addEventListener("click", (e) => openForm(e.currentTarget));
  note.querySelector(".bt-x").addEventListener("click", () => {
    localStorage.setItem(CLOSED, String(Date.now()));
    note.remove();
  });
  document.getElementById("w").append(note);
}

let form = null;
function openForm(anchor) {
  if (!form) {
    form = el(`<form class="w-pop bt-pop hidden" autocomplete="off">
      <div class="bt-title">Feedback</div>
      <textarea aria-label="Feedback" maxlength="1500" spellcheck="true" autocapitalize="sentences"></textarea>
      <div class="bt-row"><span class="w-status" role="status"></span><button class="w-primary" type="submit">Send</button></div>
    </form>`);
    form.addEventListener("pointerdown", (e) => e.stopPropagation());
    form.addEventListener("keydown", (e) => {
      e.stopPropagation();                       // typing here is not an editor shortcut
      if (e.key === "Escape") close();
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); form.requestSubmit(); }
    });
    form.addEventListener("submit", (e) => { e.preventDefault(); send(); });
    document.addEventListener("pointerdown", (e) => { if (!form.contains(e.target) && !e.target.closest(".bt-note")) close(); });
    document.getElementById("w").append(form);
  }
  form.classList.remove("hidden");
  const status = form.querySelector(".w-status");
  status.textContent = ""; status.classList.remove("err");
  form.querySelector("button[type=submit]").disabled = false;
  const a = anchor.getBoundingClientRect(), w = form.offsetWidth;
  form.style.left = `${Math.max(12, Math.min(window.innerWidth - w - 12, a.right - w))}px`;
  form.style.top = `${a.bottom + 6}px`;
  form.querySelector("textarea").focus();
}
function close() { form?.classList.add("hidden"); }

async function send() {
  const text = form.querySelector("textarea").value.trim();
  const status = form.querySelector(".w-status"), btn = form.querySelector("button[type=submit]");
  status.classList.remove("err");
  if (text.length < 2) { form.querySelector("textarea").focus(); return; }
  btn.disabled = true;
  status.textContent = "Sending…";
  try {
    const headers = { "content-type": "application/json" };
    const user = editor?.user;
    if (user) headers.authorization = `Bearer ${await user.getIdToken()}`;
    const res = await fetch(`${editor.API}/v1/feedback`, { method: "POST", headers, body: JSON.stringify({ text, anon: anonId(), page: "make" }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Couldn't send (${res.status})`);
    form.querySelector("textarea").value = "";
    status.textContent = "Thank You";
    localStorage.setItem(CLOSED, String(Date.now()));
    document.querySelector(".bt-note")?.remove();
    setTimeout(close, 1400);
  } catch (e) {
    status.textContent = e.message;
    status.classList.add("err");
    btn.disabled = false;
  }
}

export function install(ed) {
  editor = ed;
  const style = document.createElement("style");
  style.textContent = CSS;
  document.head.append(style);
  // Leave Feedback in the Open menu, above Remove This PDF, for after the notice is closed
  const remove = document.getElementById("w-remove");
  if (remove) {
    const item = el(`<button class="w-item" type="button">Leave Feedback</button>`);
    item.addEventListener("click", (e) => {
      e.stopPropagation();
      document.getElementById("w-pop-open")?.classList.add("hidden");
      openForm(document.getElementById("w-open"));
    });
    remove.before(item);
  }
  const closed = Number(localStorage.getItem(CLOSED) || 0);
  if (Date.now() - closed > AGAIN) showNote();
}
