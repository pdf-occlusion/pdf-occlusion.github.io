// The add-on's message boxes (aqt.utils.showWarning, askUser) and its small
// windows, for cloze.js and generate.js. Styles in panels.css.

export function loadCss() {
  if (document.getElementById("cz-css")) return;
  const v = (document.querySelector('script[src*="make.js"]')?.src.split("v=")[1]) || "";
  const link = document.createElement("link");
  link.id = "cz-css";
  link.rel = "stylesheet";
  link.href = `/assets/make/panels.css?v=${v}`;
  document.head.appendChild(link);
}

const host = () => document.getElementById("w-panels") || document.body;

// A window over the editor: a title bar and a body. Esc or the close button
// calls onClose. Returns {el, body, close}.
export function windowBox(title, { onClose, cls = "" } = {}) {
  loadCss();
  const shade = document.createElement("div");
  shade.className = "cz-shade";
  shade.innerHTML = `<div class="cz-win ${cls}" role="dialog" aria-modal="true" aria-label="${title}">
    <div class="cz-winbar"><span class="cz-wintitle">${title}</span><button class="cz-winx" type="button" aria-label="Close"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg></button></div>
    <div class="cz-winbody"></div></div>`;
  host().appendChild(shade);
  const el = shade.firstElementChild;
  const done = () => { document.removeEventListener("keydown", key, true); shade.remove(); };
  const close = () => { done(); onClose?.(); };
  // keys stay with the window: none reach the editor's shortcuts underneath
  const key = (e) => {
    if (e.target.closest?.(".cz-win")) return;
    if ([...document.querySelectorAll(".cz-shade")].pop() !== shade) return;   // the box on top has the keys
    e.stopImmediatePropagation();
    if (e.key === "Escape") { e.preventDefault(); close(); }
  };
  document.addEventListener("keydown", key, true);
  el.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); close(); }
  });
  el.querySelector(".cz-winx").addEventListener("click", close);
  return { el, shade, body: el.querySelector(".cz-winbody"), close, dismiss: done };
}

// showWarning / askUser / a message with buttons. Resolves with the button's value.
export function message(text, { title = "PDF Occlusion", buttons = [["OK", true, true]] } = {}) {
  return new Promise((ok) => {
    const w = windowBox(title, { cls: "cz-msg", onClose: () => ok(buttons.find((b) => b[2] === "cancel")?.[1] ?? null) });
    const p = document.createElement("div");
    p.className = "cz-msgtext";
    p.textContent = text;
    const row = document.createElement("div");
    row.className = "cz-msgbtns";
    for (const [label, value, kind] of buttons) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = kind === true ? "w-primary" : "w-secondary";
      b.textContent = label;
      b.addEventListener("click", () => { w.dismiss(); ok(value); });
      row.appendChild(b);
    }
    w.body.append(p, row);
    const def = [...row.children].find((b) => b.classList.contains("w-primary")) || row.lastElementChild;
    w.el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); def.click(); } });
    def.focus();
  });
}

export const warn = (text) => message(text);
export const askUser = (text) => message(text, { buttons: [["No", false, "cancel"], ["Yes", true, true]] });
