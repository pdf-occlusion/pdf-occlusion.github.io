// PDF Occlusion Web's feedback form, opened from Leave Feedback in the Open
// menu. Feedback goes to POST /v1/feedback and shows on the stats page.

const CSS = `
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
`;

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
    document.addEventListener("pointerdown", (e) => { if (!form.contains(e.target)) close(); });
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
    setTimeout(close, 1400);
  } catch (e) {
    status.textContent = e.message;
    status.classList.add("err");
    btn.disabled = false;
  }
}

export function openFeedback(ed, anchor) {
  if (!editor) {
    const style = document.createElement("style");
    style.textContent = CSS;
    document.head.append(style);
  }
  editor = ed;
  openForm(anchor);
}
