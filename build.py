"""Write every page of the site from one template.

  python3 build.py
"""
import os

HERE = os.path.dirname(os.path.abspath(__file__))
SITE = "https://pdf-occlusion.com"
SITEMAP = []
ANKIWEB = "https://ankiweb.net/shared/info/783821131"
GITHUB = "https://github.com/pdf-occlusion/anki-pdf-occlusion"
HELP = "mailto:support@pdf-occlusion.com"

HEAD = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="description" content="{desc}">
<meta property="og:title" content="PDF Occlusion for Anki">
<meta property="og:description" content="An Anki add-on that turns lecture PDFs into flashcards and quizzes.">
<meta property="og:image" content="https://pdf-occlusion.com/assets/og.png">
<meta property="og:url" content="{url}">
<link rel="canonical" href="{url}">{robots}
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Klee+One:wght@400;600&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/assets/site.css?v=CSSVER">
</head>
<body>
<!--bar--><main>
"""

NAV = [("PDF Occlusion Web", "/make/", "make"), ("Pricing", "/pricing/", "pricing"), ("Quizzes", "/quiz/", "quiz"), ("Account", "/account/", "account")]

# Page views and clicks, for the owner's statistics: a random id kept in this
# browser, the page's path and where the visitor came from. No query string,
# so codes in links (/link/?code=) are never sent.
BEACON = """<script>
(function () {
  try {
    var k = "po-anon", id = localStorage.getItem(k);
    if (!id) { id = crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now(); localStorage.setItem(k, id); }
    var api = "https://pdf-occlusion-api.pdf-occlusion.workers.dev/v1/events";
    var send = function (name, props) {
      try { navigator.sendBeacon(api, new Blob([JSON.stringify({ anon: id, events: [{ name: name, at: Date.now(), props: props }] })], { type: "text/plain" })); } catch (e) {}
    };
    window.poTrack = send;
    // a friend's link (/?ref=CODE): kept until this visitor signs in (app.js)
    var from = new URLSearchParams(location.search).get("ref") || "";
    if (/^[A-Z2-9]{4}-[A-Z2-9]{4}$/i.test(from)) localStorage.setItem("po-ref", from.toUpperCase());
    var ref = document.referrer ? new URL(document.referrer).hostname : "";
    var utm = new URLSearchParams(location.search).get("utm_source") || "";
    send("page_view", { path: location.pathname, ref: ref === location.hostname ? "" : ref, utm: utm.slice(0, 40) });
    document.addEventListener("click", function (e) {
      var a = e.target.closest && e.target.closest("a, button");
      if (a) send("click", { window: "web", page: location.pathname, button: (a.textContent || a.getAttribute("aria-label") || "").trim().slice(0, 60), href: (a.getAttribute("href") || "").split("?")[0] });
    }, true);
  } catch (e) {}
})();
</script>"""

FOOT = f"""</main>
<footer>
  <nav aria-label="Footer">
    <a href="/privacy/">Privacy</a>
    <a href="/terms/">Terms</a>
    <a href="{HELP}">Help</a>
  </nav>
</footer>
{{script}}
</body>
</html>
"""


# The bar across the top of every page but the editor and the quiz player.
def nav_links(current=None):
    return "\n    ".join(
        f'<a href="{href}"{" aria-current=\"page\"" if key == current else ""}>{label.replace("PDF Occlusion ", '<span class="bar-long">PDF Occlusion&nbsp;</span>')}</a>' for label, href, key in NAV)


def bar(current, cls=""):
    links = nav_links(current)
    return f"""<header class="bar{cls}">
  <a class="bar-home" href="/" aria-label="PDF Occlusion Home"><img src="/assets/logo.svg" alt=""><span>PDF Occlusion</span></a>
  <nav class="links" aria-label="Main">
    {links}
  </nav>
</header>
"""


def top(name):
    return f'<div class="top"><h1>{name}</h1></div>\n'


def version(name):
    import hashlib
    return hashlib.sha1(open(os.path.join(HERE, "assets", name), "rb").read()).hexdigest()[:8]


def page(path, title, desc, body, script="", wide=False, index=True, app=False, css="", nav="", navcls=""):
    body = body.replace("{G_ICON}", G_ICON).replace("GIFVER", version("demo.gif"))
    url = SITE + "/" + path.removesuffix("index.html")
    if index:
        SITEMAP.append(url)
    robots = "" if index else '\n<meta name="robots" content="noindex">'
    head = HEAD.format(title=title, desc=desc, url=url, robots=robots).replace("CSSVER", version("site.css"))
    if wide or app:
        head = head.replace("<main>", '<main class="wide">')
    if app:
        head = head.replace('<html lang="en">', '<html lang="en" class="is-home">').replace("<body>", '<body class="qh">')
    head = head.replace("<!--bar-->", "" if nav is None else bar(nav, navcls))
    if css:
        head = head.replace("</head>", f'<link rel="stylesheet" href="/assets/{css}?v={version(css)}">\n</head>').replace('class="is-home"', 'class="is-home mk-html"')
    script = script.replace("JSVER", version("quiz.js")).replace("HOMEVER", version("home.js")).replace("MAKEVER", version("make/make.js"))
    html = head + body + FOOT.format(script=(script + "\n" + BEACON).strip())
    out = os.path.join(HERE, path)
    os.makedirs(os.path.dirname(out) or HERE, exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        f.write(html)
    print("wrote", path)


G_ICON = ('<svg class="g-icon" viewBox="0 0 18 18" aria-hidden="true"><path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"/>'
          '<path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z"/>'
          '<path fill="#FBBC05" d="M3.97 10.72A5.4 5.4 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.05l3.01-2.33z"/>'
          '<path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"/></svg>')

# ------------------------------------------------------------------ home
page("index.html", "PDF Occlusion for Anki",
     "PDF Occlusion is an Anki add-on that turns lecture PDFs into image occlusion cards. Generate places the boxes, writes text cards or makes a practice quiz.",
     nav=None, wide=True, body=f"""<div class="top hero">
  <img class="mark" src="/assets/logo.svg" alt="">
  <h1>PDF Occlusion for Anki</h1>
</div>
<nav class="links on-home" aria-label="Main">
    {nav_links()}
</nav>

<div class="panel gift hidden" id="from-friend">
  <div class="gift-top">
    <div class="gift-n">50</div>
    <div><div class="gift-t">Free Credits from a Friend</div><div class="gift-how" id="gift-how">Follow these steps to get them.</div></div>
  </div>
  <ol class="gift-steps" id="gift-steps">
    <li><span>Sign in here.</span><button class="primary" id="gift-in" type="button">{{G_ICON}}Sign In with Google</button></li>
    <li><span>In Anki, open <b>Tools &gt; Add-ons &gt; Get Add-ons</b>, paste <b>783821131</b>, then restart Anki.</span><button id="gift-code" type="button">Copy Code</button></li>
    <li><span>In Anki, open <b>Tools &gt; PDF Occlusion</b> and choose a PDF.</span></li>
    <li><span>Click <b>Generate</b>, sign in with the same Google account, and make your first cards.</span></li>
  </ol>
</div>
<p class="lede">Turn any PDF into Anki cards by covering the parts you want to remember.</p>

<div class="start">
  <div class="get">
    <a class="btn primary" id="get" href="{ANKIWEB}"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3v10m0 0-4-4m4 4 4-4M4 16h12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>Get the Add-on</a>
    <div class="get-code"><button type="button" id="copy-code"><b>783821131</b><span id="copy-word">Copy Code</span></button></div>
  </div>
  <button id="start" type="button">Open a PDF</button>
  <input type="file" id="start-file" accept="application/pdf,.pdf" hidden>
  <p class="error hidden" id="start-error" role="alert"></p>
</div>

<div class="panel demo" id="demo">
  <img src="/assets/demo.gif?v=GIFVER" width="1120" height="700" alt="PDF Occlusion open in Anki, placing boxes over the labels of a physiology slide">
</div>
""", script="""<script type="module">
const byId = (id) => document.getElementById(id);
// The PDF goes to the editor through this browser's own storage: nothing is
// uploaded, and the editor (make.js, takeHandoff) opens it and clears it.
const hand = (file, bytes) => new Promise((ok, no) => {
  const r = indexedDB.open("po-handoff", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("file");
  r.onerror = () => no(r.error);
  r.onsuccess = () => {
    const tx = r.result.transaction("file", "readwrite");
    tx.objectStore("file").put({ name: file.name, bytes }, "pdf");
    tx.oncomplete = () => { r.result.close(); ok(); };
    tx.onerror = tx.onabort = () => no(tx.error);
  };
});
async function openPdf(file) {
  if (!file) return;
  const say = (m) => { byId("start-error").textContent = m; byId("start-error").classList.toggle("hidden", !m); };
  if (!/pdf$/i.test(file.type) && !/\\.pdf$/i.test(file.name)) { say("That isn't a PDF."); return; }
  say("");
  byId("start").disabled = true;
  try { await hand(file, await file.arrayBuffer()); location.href = "/make/#open"; }
  // storage is off in this browser: the editor asks for the file itself
  catch { location.href = "/make/"; }
}
byId("start").addEventListener("click", () => byId("start-file").click());
byId("start-file").addEventListener("change", (e) => { openPdf(e.target.files[0]); e.target.value = ""; });
// back from the editor: the page may come from the browser's memory as it was left
addEventListener("pageshow", () => { byId("start").disabled = false; });
// a PDF can be dropped anywhere on the page
let over = 0;
const dropping = (on) => byId("demo").classList.toggle("dropping", on);
addEventListener("dragenter", (e) => { e.preventDefault(); over++; dropping(true); });
addEventListener("dragleave", () => { if (--over <= 0) { over = 0; dropping(false); } });
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => { e.preventDefault(); over = 0; dropping(false); openPdf(e.dataTransfer.files[0]); });

byId("copy-code").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText("783821131"); byId("copy-word").textContent = "Copied"; setTimeout(() => { byId("copy-word").textContent = "Copy Code"; }, 2000); } catch {}
});
// opened from a friend's link: what to do to get the credits. Signing in here,
// not only in Anki, is what ties the new account to the link (app.js).
if (/[?&]ref=[A-Z2-9]{4}-[A-Z2-9]{4}(&|$)/i.test(location.search)) {
  const $ = (id) => document.getElementById(id);
  $("from-friend").classList.remove("hidden");
  const { watchUser, signIn, referralOk } = await import("/assets/app.js");
  $("gift-in").addEventListener("click", () => signIn().catch((e) => { $("gift-how").textContent = e.message; }));
  $("gift-code").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText("783821131"); $("gift-code").textContent = "Copied"; setTimeout(() => { $("gift-code").textContent = "Copy Code"; }, 2000); } catch {}
  });
  watchUser((u) => {
    if (!u) return;
    if (!referralOk()) {
      $("gift-how").textContent = "This offer is only for new accounts, or this link has reached its limit.";
      $("gift-steps").classList.add("hidden");
      return;
    }
    const li = $("gift-in").closest("li");
    li.classList.add("done");
    li.firstElementChild.textContent = `Signed in as ${u.email}.`;
    $("gift-in").remove();
  });
}
</script>""")

# ------------------------------------------------------------------ pricing
page("pricing/index.html", "Pricing", wide=True, nav="pricing", desc=
     "Start with 60 free credits. Buy 100 credits for $4.99, 400 for $9.99 or 1,200 for $24.99, one time. Boxes and cards use 1 credit per slide; quizzes use 2 credits per question.",
     body=top("Pricing") + f"""
<p class="lede">Generate, which makes the boxes, cards and quizzes for you, uses credits. Every new account starts with 60 free.</p>

<div class="plans">
  <div class="panel plan" data-credits="100">
    <h2>Starter</h2>
    <div class="price"><span class="amount">$4.99</span><span class="per">one time</span></div>
    <div class="bill">Credits never expire</div>
    <div class="credits">100 credits</div>
    <div class="gets">100 slides, or 50 quiz questions</div>
    <button data-buy="pack_small">Buy Credits</button>
  </div>

  <div class="panel plan main-plan" data-credits="400">
    <h2>Standard</h2>
    <div class="price"><span class="amount">$9.99</span><span class="per">one time</span></div>
    <div class="bill">Credits never expire</div>
    <div class="credits">400 credits</div>
    <div class="gets">400 slides, or 200 quiz questions</div>
    <button class="primary" data-buy="pack">Buy Credits</button>
  </div>

  <div class="panel plan" data-credits="1200">
    <h2>Bulk</h2>
    <div class="price"><span class="amount">$24.99</span><span class="per">one time</span></div>
    <div class="bill">Credits never expire</div>
    <div class="credits">1,200 credits</div>
    <div class="gets">1,200 slides, or 600 quiz questions</div>
    <button data-buy="pack_large">Buy Credits</button>
  </div>
</div>
<p class="error hidden center" id="buy-error" role="alert"></p>
<p class="center refer"><a class="btn" href="/account/#refer">Refer a friend and you each get 50 credits</a></p>

<div class="narrow">
<section>
  <h2>What Uses Credits</h2>
  <div class="panel">
    <ul class="plain cost-list">
      <li><span>Boxes for one slide</span><span>1 credit</span></li>
      <li><span>Text cards for one slide</span><span>1 credit</span></li>
      <li><span>One quiz question</span><span>2 credits</span></li>
      <li><span>Placing boxes by hand</span><span>Free</span></li>
    </ul>
  </div>
</section>
</div>
""", script="""<script type="module">
import { watchUser, signIn, api } from "/assets/app.js";
let user = null;
watchUser((u) => { user = u; });
const err = document.getElementById("buy-error");
// from Generate, with how many credits are missing: say which packs cover them; 400 stays the suggestion
// unless only 1,200 does
const need = Number(new URLSearchParams(location.search).get("need")) || 0;
if (need > 0) {
  const cards = [...document.querySelectorAll("[data-credits]")];
  const covers = (c) => Number(c.dataset.credits) >= need;
  const best = cards.slice(1).find(covers) || cards.at(-1);
  for (const c of cards) {
    c.classList.toggle("main-plan", c === best);
    c.querySelector("button").classList.toggle("primary", c === best);
    if (covers(c)) c.querySelector(".bill").textContent = `Covers the ${need.toLocaleString()} credits you need`;
  }
}
for (const b of document.querySelectorAll("[data-buy]")) {
  b.addEventListener("click", async () => {
    err.classList.add("hidden");
    b.disabled = true;
    try {
      if (!user) await signIn();
      if (!user) { b.disabled = false; return; }
      const { url } = await api("/v1/checkout", { method: "POST", body: { product: b.dataset.buy }, user });
      location.href = url;
    } catch (e) {
      err.textContent = e.message || "Checkout could not start.";
      err.classList.remove("hidden");
      b.disabled = false;
    }
  });
}
</script>""")

# ------------------------------------------------------------------ account
# Account matters: credits, plan, billing, installs, history, sign out and
# delete. Quizzes have their own home at /quiz/.
page("account/index.html", "Account", "Your credits and linked Anki installs.", index=False, app=True, nav="account",
     body=f"""<div class="qh-wrap">
<div class="h-content">
  <div class="h-desk">
    <div class="h-head">
      <h1>Account</h1>
      <div class="h-me hidden" id="me"><span class="h-who" id="who"></span><button class="h-small" id="top-sign-out" type="button">Sign Out</button></div>
    </div>
    <div class="h-card hidden" id="signed-out">
      <div class="h-row">
        <div class="h-left"><div class="h-name">Sign In to See Your Credits</div></div>
        <div class="h-actions"><button class="h-btn" id="sign-in" type="button">{{G_ICON}}Sign In with Google</button></div>
      </div>
    </div>

    <div class="hidden a-stack" id="signed-in">
      <p class="h-note hidden" id="paid"></p>
      <div class="h-card hidden" id="outside">
        <div class="h-row">
          <div class="h-left"><div class="h-name">You Were Not Charged</div></div>
          <div class="h-actions"><button class="h-btn" id="outside-go" type="button">Continue to Checkout</button></div>
        </div>
        <p class="h-text">Your billing address is outside the US, so your purchase needs our international checkout. If your bank shows a pending payment, it will disappear on its own.</p>
      </div>

      <div class="h-card">
        <div class="h-row">
          <div class="h-left"><div class="h-name">Credits</div></div>
          <div class="h-actions">
            <a class="h-btn" href="/pricing/" id="upgrade">Buy Credits</a>
          </div>
        </div>
        <div class="h-list a-credits">
          <div class="a-left"><span id="left">0</span> <span class="a-left-note" id="left-note">credits remaining</span></div>
          <dl class="a-kv">
            <dt class="hidden" id="plan-k">Plan</dt><dd class="hidden" id="plan"></dd>
            <dt class="hidden" id="month-k">This month</dt><dd class="hidden" id="month"></dd>
            <dt class="hidden" id="free-k">Free Credits</dt><dd class="hidden" id="free"></dd>
          </dl>
        </div>
      </div>

      <div class="h-card hidden" id="purchases-panel">
        <div class="h-row keep"><div class="h-left"><div class="h-name">Purchases</div></div></div>
        <div class="h-list" id="purchases"></div>
      </div>

      <div class="h-card" id="devices-panel">
        <div class="h-row keep">
          <div class="h-left"><div class="h-name">Anki Installs</div></div>
          <div class="h-actions"><button class="h-small hidden" id="unlink" type="button">Sign Out of All Installs</button><a class="h-btn outline hidden" id="get-addon" href="{ANKIWEB}">Get the Add-on</a></div>
        </div>
        <div class="h-list" id="devices"></div>
      </div>

      <div class="h-card hidden" id="refer">
        <div class="h-row">
          <div class="h-left"><div class="h-name">Refer a Friend</div><div class="h-count" id="refer-count"></div></div>
          <div class="h-actions"><a class="h-btn outline" id="refer-email" href="/account/">Send Email</a><button class="h-btn outline" id="refer-copy" type="button">Copy Link</button></div>
        </div>
        <div class="h-list"><div class="h-empty" id="refer-how"></div></div>
      </div>

      <div class="h-card hidden" id="jobs-panel">
        <div class="h-row keep">
          <div class="h-left"><div class="h-name">History</div></div>
          <div class="h-actions"><button class="h-small" id="clear-history" type="button">Clear History</button></div>
        </div>
        <div class="h-list" id="jobs"></div>
        <button class="h-more hidden" id="jobs-more" type="button"></button>
      </div>

      <div class="a-end">
        <button class="h-btn outline" id="delete" type="button">Delete Account</button>
        <button class="h-btn danger hidden" id="delete-yes" type="button">Delete My Account and History</button>
        <button class="h-btn outline hidden" id="delete-no" type="button">Cancel</button>
      </div>
    </div>
    <p class="h-error hidden" id="acct-error" role="alert"></p>
  </div>
</div>
</div>
""", script="""<script type="module">
import { watchUser, signIn, forceSignOut, deleteSignIn, api, when } from "/assets/app.js";
const $ = (id) => document.getElementById(id);
let user = null;
const err = (m) => { $("acct-error").textContent = m; $("acct-error").classList.remove("hidden"); };
const n = (x) => Number(x || 0).toLocaleString();
$("sign-in").addEventListener("click", () => signIn().catch((e) => err(e.message)));
$("top-sign-out").addEventListener("click", (e) => { e.currentTarget.disabled = true; forceSignOut(); });
// if sign-in never loads, offer it again rather than an empty page
let known = false;
setTimeout(() => { if (!known) $("signed-out").classList.remove("hidden"); }, 8000);
const paid = new URLSearchParams(location.search).get("paid");
if (paid) {
  $("paid").textContent = `Thank you. ${{ pack_small: "100", pack_large: "1,200" }[paid] || "400"} credits were added to your account.`;
  $("paid").classList.remove("hidden");
}
// paid in the US checkout from an address abroad: the payment was let go
const outside = new URLSearchParams(location.search).get("outside");
if (outside) $("outside").classList.remove("hidden");
$("outside-go").addEventListener("click", async (e) => {
  e.currentTarget.disabled = true;
  await go("/v1/checkout", { product: outside, outside: true });
  $("outside-go").disabled = false;
});
// credits from the server, or pages from a server that does not count credits yet
function credits(me) {
  const c = me.credits || {};
  return {
    left: me.credits_left ?? me.pages_left ?? 0,
    free: c.free ?? me.free_left ?? 0,
    used: c.plan_used ?? me.plan_used ?? 0,
    allowance: c.plan_allowance ?? me.plan_allowance ?? 0,
    pack: c.pack ?? me.pack_pages ?? 0,
  };
}
function item(name, stat, button) {
  const d = document.createElement("div");
  d.className = "h-item";
  d.innerHTML = '<span class="h-item-name"></span><span class="h-stat"></span>';
  d.children[0].textContent = name;
  d.children[1].textContent = stat;
  if (button) d.append(button);
  return d;
}
// first click asks, second does it
function confirmed(b, ask) {
  if (b.classList.contains("armed")) return true;
  b.dataset.label = b.textContent;
  b.classList.add("armed");
  b.textContent = ask;
  setTimeout(() => { if (b.isConnected && b.classList.contains("armed")) { b.classList.remove("armed"); b.textContent = b.dataset.label; } }, 4000);
  return false;
}
function signOutOne(d) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "h-small";
  b.textContent = "Sign Out";
  b.addEventListener("click", async () => {
    if (!confirmed(b, "Confirm Sign Out")) return;
    b.disabled = true;
    try { await api("/v1/devices/sign-out", { method: "POST", body: { id: d.id }, user }); await load(); }
    catch (e) { err(e.message); b.disabled = false; }
  });
  return b;
}
let link = "";
$("refer-copy").addEventListener("click", async () => {
  const b = $("refer-copy");
  try { await navigator.clipboard.writeText(link); b.textContent = "Copied"; setTimeout(() => { b.textContent = "Copy Link"; }, 2000); }
  catch { $("refer-how").textContent = link; }
});
const row = (id, text) => { $(id).textContent = text || ""; $(id).classList.toggle("hidden", !text); $(id + "-k").classList.toggle("hidden", !text); };
// the packs bought; if Stripe does not answer, the page does without the list
async function loadPurchases() {
  const { purchases = [] } = await api("/v1/purchases", { user }).catch(() => ({}));
  $("purchases").replaceChildren(...purchases.map((p) => {
    const money = (x) => new Intl.NumberFormat("en-US", { style: "currency", currency: p.currency }).format(x);
    const day = new Date(p.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    let a = null;
    if (p.receipt) {
      a = document.createElement("a");
      a.className = "h-small"; a.href = p.receipt; a.target = "_blank"; a.rel = "noopener"; a.textContent = "Receipt";
    }
    const back = !p.refunded ? "" : p.refunded >= p.amount ? ", refunded" : `, ${money(p.refunded)} refunded`;
    return item(p.credits ? `${n(p.credits)} Credits` : "Credits", `${day}, ${money(p.amount)}${back}`, a);
  }));
  $("purchases-panel").classList.toggle("hidden", !purchases.length);
}
let allJobs = false;      // the list starts with the newest ten
async function load() {
  const me = await api("/v1/me", { user });
  bought = credits(me).pack;
  const c = credits(me);
  $("who").textContent = me.email || "";
  // everything the account has, free credits included; the row under it says
  // where the free ones can be used
  $("left").textContent = n(c.left);
  $("left-note").textContent = c.left === 1 ? "credit remaining" : "credits remaining";
  row("free", me.web_credits_left != null && c.free ? `${n(c.free)} in the Anki add-on${me.web_trial_left ? `, up to ${n(me.web_trial_left)} of them on the website` : ""}` : "");
  row("plan", me.plan === "yearly" ? "Yearly" : me.plan === "monthly" ? "Monthly" : "");
  row("month", me.plan ? `${n(c.used)} of ${n(c.allowance)} used` : "");
  if (me.billing) loadPurchases();
  const f = me.referral;
  $("refer").classList.toggle("hidden", !f);
  if (f) {
    link = f.url;
    // opens in their own mail app, so the invite comes from someone the friend knows
    $("refer-email").href = `mailto:?subject=${encodeURIComponent(`${n(f.credits)} free credits for PDF Occlusion`)}&body=${encodeURIComponent(
      `Hi,\n\nI've been using PDF Occlusion to turn PDFs into Anki cards. It covers the labels on a slide, writes text cards and makes practice quizzes.\n\nSign up with my link and run Generate in Anki, and we each get ${n(f.credits)} extra credits:\n\n${f.url}\n`)}`;
    $("refer-email").classList.toggle("hidden", f.friends >= f.friends_max);
    $("refer-how").textContent = `You each get ${n(f.credits)} credits when a friend signs up with your link and runs Generate in Anki.`;
    $("refer-count").textContent = f.friends ? `${f.friends} of ${f.friends_max} friends` : "";
    $("refer-copy").disabled = f.friends >= f.friends_max;
    // sent here by a Refer a Friend button elsewhere
    if (location.hash === "#refer") { $("refer").scrollIntoView({ block: "center" }); $("refer").style.borderColor = "var(--accent)"; }
  }
  const dev = $("devices"); dev.replaceChildren();
  for (const d of me.devices) dev.append(item(d.label || "Anki", d.last_used ? `Last used ${when(d.last_used)}` : `Linked ${when(d.created_at)}`, d.id ? signOutOne(d) : null));
  dev.classList.toggle("hidden", me.devices.length === 0);
  $("get-addon").classList.toggle("hidden", me.devices.length > 0);
  $("unlink").classList.toggle("hidden", me.devices.length < 2);
  const jobs = $("jobs"); jobs.replaceChildren();
  const shown = allJobs ? me.jobs : me.jobs.slice(0, 10);
  $("jobs-more").textContent = `Show All ${n(me.jobs.length)}`;
  $("jobs-more").classList.toggle("hidden", shown.length === me.jobs.length);
  $("jobs-more").onclick = () => { allJobs = true; load().catch((e) => err(e.message)); };
  for (const j of shown) jobs.append(item(j.lecture || "Untitled PDF", `${j.slides_total} ${j.slides_total === 1 ? "slide" : "slides"}, ${when(j.created_at)}`));
  $("jobs-panel").classList.toggle("hidden", me.jobs.length === 0);
}
watchUser(async (u) => {
  user = u;
  known = true;
  $("me").classList.toggle("hidden", !u);
  $("signed-out").classList.toggle("hidden", !!u);
  $("signed-in").classList.toggle("hidden", !u);
  if (u) load().catch((e) => err(e.message));
});
async function go(path, body) {
  try { const { url } = await api(path, { method: "POST", body, user }); location.href = url; }
  catch (e) { err(e.message); }
}
let bought = 0;     // paid credits left
const asking = (on) => {
  // bought credits go with the account and cannot come back, so the button says so
  $("delete-yes").textContent = bought ? `Delete My Account, History and ${n(bought)} Paid Credit${bought === 1 ? "" : "s"}` : "Delete My Account and History";
  $("delete").classList.toggle("hidden", on);
  $("delete-yes").classList.toggle("hidden", !on);
  $("delete-no").classList.toggle("hidden", !on);
};
$("delete").addEventListener("click", () => asking(true));
$("delete-no").addEventListener("click", () => asking(false));
$("delete-yes").addEventListener("click", async () => {
  try { await api("/v1/me/delete", { method: "POST", user }); asking(false); await deleteSignIn(); }
  catch (e) { err(e.message); }
});
$("clear-history").addEventListener("click", async () => {
  const b = $("clear-history");
  if (!confirmed(b, "Confirm Clear")) return;
  b.disabled = true;
  try { await api("/v1/history/clear", { method: "POST", user }); b.classList.remove("armed"); b.textContent = "Clear History"; await load(); }
  catch (e) { err(e.message); }
  b.disabled = false;
});
$("unlink").addEventListener("click", async () => {
  const b = $("unlink");
  if (!confirmed(b, "Confirm Sign Out")) return;
  b.disabled = true;
  try { await api("/v1/devices/sign-out", { method: "POST", user }); b.classList.remove("armed"); b.textContent = "Sign Out of All Installs"; await load(); }
  catch (e) { err(e.message); }
  b.disabled = false;
});
</script>""")

# ------------------------------------------------------------------ quiz
# /quiz/?id=...(&t=share token) plays one quiz, signed in or not; ?set= and
# ?q= play several (quiz.js). Without any of them, /quiz/ is the quiz home:
# your quizzes, practice sets, questions by ID and practice history (home.js),
# laid out like the jeff front page.
QUIZ_HOME = f"""<div class="home-only qh-wrap">
<div class="h-content">
  <div class="h-desk">
    <div class="h-head">
      <h1>Quizzes</h1>
      <div class="h-tabs" role="tablist" aria-label="Quizzes">
        <button type="button" role="tab" id="h-tab-quizzes" aria-controls="h-quizzes" aria-selected="true">Quizzes</button>
        <button type="button" role="tab" id="h-tab-history" aria-controls="h-history" aria-selected="false" tabindex="-1">History</button>
      </div>
    </div>
    <div class="a-stack" id="h-quizzes" role="tabpanel" aria-labelledby="h-tab-quizzes">
    <div class="h-card hidden" id="h-out">
      <div class="h-row">
        <div class="h-left"><div class="h-name">Sign In to See Your Quizzes</div></div>
        <div class="h-actions"><button class="h-btn" id="h-sign-in" type="button">{{G_ICON}}Sign In with Google</button></div>
      </div>
    </div>
    <div class="h-card hidden" id="h-resume">
      <div class="h-row keep"><div class="h-left"><div class="h-name">In Progress</div></div></div>
      <div class="h-list" id="h-resume-list"></div>
    </div>
    <div class="h-card hidden" id="h-mine">
      <div class="h-row">
        <div class="h-left"><div class="h-name">Your Quizzes</div></div>
        <div class="h-actions">
          <button class="h-btn outline" id="h-new-group" type="button">New Group</button>
          <button class="h-btn" id="h-shuffle-all" type="button">Shuffle All</button>
        </div>
      </div>
      <form class="h-name-form hidden" id="h-new-form">
        <input id="h-new-name" type="text" placeholder="Group name" aria-label="Group name" maxlength="60" autocomplete="off">
        <button class="h-btn" type="submit" id="h-new-go" disabled>Create</button>
        <button class="h-btn outline" type="button" id="h-new-cancel">Cancel</button>
      </form>
      <div class="h-list" id="h-mine-list"></div>
    </div>
    <div class="h-card hidden" id="h-shared">
      <div class="h-row"><div class="h-left"><div class="h-name">Shared With You</div><div class="h-count" id="h-shared-count"></div></div></div>
      <div class="h-list" id="h-shared-list"></div>
    </div>
    <form class="h-card h-ids hidden" id="h-ids">
      <input id="h-ids-input" type="text" placeholder="Question IDs" aria-label="Question IDs" autocomplete="off" autocapitalize="none" spellcheck="false">
      <button class="h-btn" type="submit" id="h-ids-go" disabled>Start</button>
    </form>
    </div>
    <div class="a-stack hidden" id="h-history" role="tabpanel" aria-labelledby="h-tab-history"></div>
    <p class="h-error hidden" id="h-error" role="alert"></p>
  </div>
</div>
<div class="h-pickbar" id="h-pickbar">
  <span class="h-pick-count" id="h-pick-count"></span>
  <div class="h-seg" id="h-pick-only">
    <button type="button" data-only="all"></button>
    <button type="button" data-only="missed"></button>
    <button type="button" data-only="unseen"></button>
    <button type="button" data-only="flagged"></button>
  </div>
  <button class="h-btn" type="button" id="h-pick-go">Start</button>
  <select class="h-select" id="h-pick-move" aria-label="Move to group"></select>
  <form class="h-name-form hidden" id="h-move-form">
    <input id="h-move-name" type="text" placeholder="Group name" aria-label="New group name" maxlength="60" autocomplete="off">
    <button class="h-btn" type="submit" id="h-move-go" disabled>Move</button>
  </form>
  <button class="h-btn outline" type="button" id="h-pick-clear">Clear</button>
</div>
</div>
"""
page("quiz/index.html", "Quiz", "Quizzes made from your lecture slides.", wide=True, nav="quiz", navcls=" home-only",
     body="""<script>(function () { var p = new URLSearchParams(location.search), home = !p.get("id") && !p.get("set") && !p.get("q"); document.documentElement.classList.add(home ? "is-home" : "is-play"); if (home) { document.title = "Quizzes"; document.body.classList.add("qh"); } })();</script>
""" + QUIZ_HOME + '<div class="play-only">\n' + f"""<div class="p-top">
  <div class="p-top-left">
    <a class="p-back" href="/quiz/">&larr; Quizzes</a>
    <div class="p-titles">
      <div class="p-title" id="q-title">Quiz</div>
      <div class="p-sub hidden" id="q-sub"></div>
    </div>
  </div>
  <div class="p-top-right">
    <div class="p-timer-wrap">
      <button type="button" class="p-whole hidden" id="q-whole" aria-pressed="false"></button>
      <button type="button" class="p-timer-btn" id="q-timer-btn" aria-expanded="false" aria-controls="q-timer-panel">Timer</button>
      <div class="p-timer-panel hidden" id="q-timer-panel" role="group" aria-label="Timer">
        <div class="p-tp-row">
          <span class="p-tp-k">Per Question</span>
          <div class="p-tp-v">
            <select id="q-time" aria-label="Time per question">
              <option value="0">Off</option>
              <option value="60">1:00</option>
              <option value="90">1:30</option>
              <option value="120">2:00</option>
              <option value="180">3:00</option>
              <option value="custom">Custom</option>
            </select>
            <input id="q-time-custom" class="hidden" type="text" inputmode="numeric" placeholder="m:ss" aria-label="Custom time per question" maxlength="5">
          </div>
        </div>
        <div class="p-tp-row">
          <span class="p-tp-k">At Zero</span>
          <div class="p-seg" id="q-time-zero">
            <button type="button" data-v="keep">Keep Going</button>
            <button type="button" data-v="skip">Skip Question</button>
          </div>
        </div>
        <div class="p-tp-rule"></div>
        <div class="p-tp-row">
          <span class="p-tp-k">Whole Test</span>
          <div class="p-tp-v">
            <select id="q-test-time" aria-label="Time for the whole test">
              <option value="0">Off</option>
              <option value="900">15:00</option>
              <option value="1800">30:00</option>
              <option value="2700">45:00</option>
              <option value="3600">60:00</option>
              <option value="custom">Custom</option>
            </select>
            <input id="q-test-time-custom" class="hidden" type="text" inputmode="numeric" placeholder="mm:ss" aria-label="Custom time for the whole test" maxlength="6">
          </div>
        </div>
        <div class="p-tp-row">
          <span class="p-tp-k">At Zero</span>
          <div class="p-seg" id="q-test-zero">
            <button type="button" data-v="keep">Keep Going</button>
            <button type="button" data-v="end">End Test</button>
          </div>
        </div>
      </div>
    </div>
    <div class="p-progress">
      <div class="p-progress-label" id="q-progress-label"></div>
      <div class="p-progress-bg"><div id="q-fill"></div></div>
    </div>
    <button type="button" class="p-reset" id="q-reset-test" title="Reset Test" aria-label="Reset Test" disabled>&#10227;</button>
  </div>
</div>
""" + f"""
<div id="q-loading" class="muted center" style="margin-top:22px">Loading</div>

<div id="q-out" class="hidden">
  <p class="lede">Sign in to see this quiz.</p>
  <div class="row center" style="margin-top:22px"><button id="sign-in">{{G_ICON}}Sign In with Google</button></div>
</div>

<div id="q-play" class="hidden">
  <div class="q-layout">
    <aside class="q-rail" aria-label="Questions">
      <div class="q-rail-title">Questions</div>
      <div class="q-scope hidden" id="q-scope"><button type="button" id="q-scope-redo"></button><button type="button" id="q-scope-all"></button></div>
      <div class="q-counts hidden" id="q-counts"></div>
      <div class="q-grid" id="q-grid"></div>
      <div class="q-legend">
        <span><i class="q-sw right"></i>Correct</span>
        <span><i class="q-sw wrong"></i>Incorrect</span>
        <span><i class="q-sw skipped"></i>Skipped</span>
        <span><i class="q-flag-key">&#9873;</i>Flagged</span>
      </div>
    </aside>

    <div class="q-main">
      <div class="panel q-card" id="q-card">
        <div class="q-top">
          <span class="q-meta" id="q-meta"></span>
          <span class="q-tools">
            <button type="button" class="q-tool q-timer" id="q-timer" aria-pressed="false">1:30</button>
            <button type="button" class="q-tool q-id" id="q-id" title="Copy this question's ID"></button>
          </span>
        </div>
        <div class="q-hist" id="q-hist"></div>
        <p class="q-stem" id="q-stem"></p>
        <div id="q-table"></div>
        <div id="q-img"></div>
        <div class="q-choices" id="q-choices"></div>
        <div class="q-exp hidden" id="q-exp">
          <h3>Explanations</h3>
          <div id="q-exp-items"></div>
        </div>
        <div class="q-actions">
          <span class="q-score" id="q-score"></span>
          <span class="q-buttons">
            <button type="button" class="p-nav flag" id="q-flag" aria-pressed="false">&#9873;</button>
            <button type="button" class="p-nav outline reset-q" id="q-reset" title="Reset This Question" aria-label="Reset This Question">&#8634;</button>
            <button type="button" class="p-nav outline" id="q-back" title="Previous Question (Left Arrow)" aria-label="Previous Question">&#8592;</button>
            <button type="button" class="p-nav" id="q-submit" title="Submit (Enter)" aria-label="Submit" disabled>&#10003;</button>
            <button type="button" class="p-nav" id="q-next">&#8594;</button>
          </span>
        </div>
      </div>

      <div class="panel q-result hidden" id="q-result">
        <h2>Quiz Complete</h2>
        <div class="q-donut">
          <svg width="148" height="148" viewBox="0 0 148 148" aria-hidden="true">
            <circle cx="74" cy="74" r="60" fill="none" class="q-donut-track" stroke-width="14"/>
            <circle cx="74" cy="74" r="60" fill="none" class="q-donut-arc" stroke-width="14" stroke-dasharray="376.99" stroke-dashoffset="376.99" stroke-linecap="round" id="r-arc"/>
          </svg>
          <div class="q-donut-label"><div class="q-donut-pct" id="r-pct">0%</div><div class="muted small">Score</div></div>
        </div>
        <div class="q-stats">
          <div><div class="v right" id="r-correct">0</div><div class="l">Correct</div></div>
          <div><div class="v wrong" id="r-wrong">0</div><div class="l">Incorrect</div></div>
          <div><div class="v" id="r-skipped">0</div><div class="l">Skipped</div></div>
          <div><div class="v" id="r-flagged">0</div><div class="l">Flagged</div></div>
          <div><div class="v" id="r-total">0</div><div class="l">Answered</div></div>
        </div>
        <div class="row center">
          <button type="button" id="r-review">Review Answers</button>
          <button type="button" class="hidden" id="r-flagged-btn">Review Flagged</button>
          <button type="button" class="hidden" id="r-skipped-btn">Review Skipped</button>
          <button type="button" class="hidden" id="r-redo">Redo Missed</button>
          <button type="button" class="primary" id="r-again">Start Over</button>
        </div>
      </div>

      <div class="row center" style="margin-top:22px">
        <button class="hidden" id="q-share">Copy Share Link</button>
      </div>
    </div>
  </div>
</div>
<div class="hl-pop" id="hl-pop" role="toolbar" aria-label="Highlight">
  <button type="button" id="hl-add"><i class="dot"></i>Highlight</button>
  <button type="button" id="hl-del">Remove</button>
</div>
<p class="error hidden center" id="q-error" role="alert"></p>
</div>
""", script="""<script type="module">
const p = new URLSearchParams(location.search);
if (p.get("id") || p.get("set") || p.get("q")) import("/assets/quiz.js?v=JSVER"); else import("/assets/home.js?v=HOMEVER");
</script>""")

# ------------------------------------------------------------------ link
page("link/index.html", "Link Anki", "Link the PDF Occlusion add-on to your account.", index=False,
     body=top("Link Anki") + f"""
<div id="step-code">
  <p class="lede">The code shown in Anki</p>
  <p class="code" id="code"></p>
</div>
<div id="link-out" class="hidden">
  <div class="row center" style="margin-top:22px"><button id="sign-in">{{G_ICON}}Sign In with Google</button></div>
  <p class="muted center" style="margin-top:14px">Your first 60 credits are free and need no card. Signing in keeps track of them.</p>
</div>
<div id="link-in" class="hidden">
  <p class="muted center" id="as" style="margin-top:18px"></p>
  <div class="row center">
    <button class="primary" id="approve">Link This Anki</button>
    <button id="switch">Use Another Account</button>
  </div>
</div>
<p class="note center hidden" id="done">Linked. You can close this tab and return to Anki.</p>
<p class="error hidden center" id="link-error" role="alert"></p>
""", script="""<script type="module">
import { watchUser, signIn, signOut, api } from "/assets/app.js";
const $ = (id) => document.getElementById(id);
const code = (new URLSearchParams(location.search).get("code") || "").toUpperCase();
$("code").textContent = code || "No code";
const err = (m) => { $("link-error").textContent = m; $("link-error").classList.remove("hidden"); };
const linked = new URLSearchParams(location.search).has("linked");
if (linked) { $("step-code").classList.add("hidden"); $("done").classList.remove("hidden"); }
else if (!code) err("Open this page from the add-on: Generate, then Sign in.");
let user = null;
watchUser((u) => {
  user = u;
  $("link-out").classList.toggle("hidden", !!u || !code);
  $("link-in").classList.toggle("hidden", !u || !code);
  if (u) $("as").textContent = u.email;
});
// one Google window at a time: a second click would cancel the open one
const google = async () => {
  $("sign-in").disabled = true;
  try { await signIn(); } catch (e) { err(e.message); } finally { $("sign-in").disabled = false; }
};
$("sign-in").addEventListener("click", google);
$("switch").addEventListener("click", async () => { await signOut(); await google(); });
$("approve").addEventListener("click", async () => {
  $("approve").disabled = true;
  try {
    await api("/v1/link/approve", { method: "POST", body: { code }, user });
    window.poTrack?.("link_result", { result: "ok" });
    $("link-in").classList.add("hidden"); $("step-code").classList.add("hidden"); $("done").classList.remove("hidden");
    // each code works once: coming back to this page should not offer it again
    history.replaceState(null, "", "/link/?linked=1");
  } catch (e) {
    window.poTrack?.("link_result", { result: "error", message: String(e.message || "").slice(0, 120) });
    err(e.status === 404 || e.status === 409
      ? "This code has already been used or has expired. If Anki shows you as signed in, you're all set. If not, start again from Anki."
      : e.message);
    $("approve").disabled = false;
  }
});
// how long the page was open and how far it got, each time it is hidden or closed
const opened = Date.now();
let left = false;
const leave = () => {
  if (left) return;
  left = true;
  const stage = linked ? "linked" : !code ? "no_code" : !$("done").classList.contains("hidden") ? "linked" : user ? "signed_in" : "signed_out";
  window.poTrack?.("link_left", { seconds: Math.round((Date.now() - opened) / 1000), stage });
};
document.addEventListener("visibilitychange", () => { if (document.hidden) leave(); else left = false; });
addEventListener("pagehide", leave);
</script>""")

# ------------------------------------------------------------------ privacy
page("privacy/index.html", "Privacy Policy", "Privacy policy for PDF Occlusion.",
     body=top("Privacy Policy") + f"""
<div class="prose">
  <p class="muted center" style="margin-top:14px">Effective December 31, 2026</p>

  <h2>1. Scope</h2>
  <p>This Privacy Policy describes how PDF Occlusion ("we", "us" or "our") collects, uses and discloses information in connection with this website, the PDF Occlusion add-on and the Generate service (together, the "Service"). By using the Service you acknowledge the practices described in this policy.</p>

  <h2>2. Information We Collect</h2>
  <ul>
    <li><b>Account information.</b> When you sign in, we receive your email address and an account identifier from the sign-in provider you choose.</li>
    <li><b>Submitted content.</b> When you use Generate to make boxes, cards or a quiz, the add-on transmits the text of every page of the PDF, a few page images to identify the document, images of the pages you select and the text found on them, the settings and instructions you choose, and any notes you attach ("Submitted Content"). To make them, the Service first works out what the document is and what each page teaches; those notes are part of Submitted Content.</li>
    <li><b>Usage records.</b> For each use of Generate we record the document name, the number of pages, the date and the credits consumed.</li>
    <li><b>Referrals.</b> When you create an account after opening a friend's referral link, we record which account the link belongs to, so both accounts can receive their credits. We do not show either of you the other's email address.</li>
    <li><b>Quizzes.</b> When you make a quiz, we keep its questions, answers and explanations, with the document name, in your account so you can take it later on any device. A quiz may also keep images of the lecture slides used in its questions. If you share a quiz, anyone with its link can view it until you change the link. Your answers to a quiz are kept in your browser and, when you are signed in, saved to your account so your progress follows you across devices.</li>
    <li><b>Decks made on this website.</b> PDFs you open in PDF Occlusion Web, and the boxes you draw on them, stay in your browser. When you choose Send to Anki, the PDF, any notes PDF you attach, the boxes, the title and the deck name are uploaded to your account so the add-on can make the cards. They are deleted from our servers as soon as the add-on has made the cards, or after 30 days if it never does; the title and the number of cards are kept for another 30 days so the website can show that the deck reached Anki. Download Deck makes the deck file in your browser and sends nothing.</li>
    <li><b>Installation identifiers.</b> Linking the add-on to your account creates a key stored on your device. We retain only a one-way fingerprint of that key. The add-on also sends a one-way fingerprint of your computer's hardware identifier, which we use to limit free credits to one allowance per computer; the identifier itself never leaves your computer. When you use free credits on this website, we keep one-way fingerprints of your email address, your browser's identifier and your network address, and when you use Generate in the add-on without signing in, of your network address; we use them only to limit free use. The network fingerprint is deleted within about two months; the others are kept, including after you delete your account, so that free credits are given once.</li>
    <li><b>Usage statistics.</b> The add-on reports which of its buttons and features are used, page and card counts, how many PDF Occlusion cards you review each day, errors, and its own, Anki's and your operating system's versions, tagged with the one-way computer fingerprint described above and, when you are signed in, your account. It does not report page images, file names, card text or anything you type. You can turn this off with the <code>usage_stats</code> setting in the add-on's config. This website records the pages you view, the links and buttons you click, whether signing in and linking worked, and the site that referred you, tagged with a random identifier stored in your browser.</li>
    <li><b>Payment information.</b> Payments are processed by a third-party payment processor. We do not receive or store full payment card numbers. We retain the customer and transaction identifiers needed to provide what you purchased.</li>
  </ul>

  <h2>3. How We Use Information</h2>
  <p>We use information to provide, operate and maintain the Service; to understand how the Service is used and improve it; to process transactions and account for credits; to authenticate users and linked installations; to detect and prevent fraud, abuse and security incidents; to communicate with you about your account; and to comply with legal obligations.</p>

  <h2>4. Submitted Content</h2>
  <p>Submitted Content is processed solely to provide the Service to you. It is not retained after your request has been completed (notes about the document are kept only while a run is in progress, at most 6 hours; quizzes made from it are kept as described in section 2), it is not sold, and it is not used to train machine learning models. You remain responsible for ensuring that you have the right to submit it.</p>

  <h2>5. Disclosure of Information</h2>
  <p>We do not sell or rent personal information. We disclose information only (a) to service providers that host, authenticate, process payments or otherwise perform services on our behalf, subject to obligations of confidentiality; (b) where required by law, regulation, legal process or governmental request; (c) to protect the rights, property or safety of the Service, its users or others; (d) in connection with a merger, acquisition or sale of assets; or (e) with your consent.</p>

  <h2>6. Retention</h2>
  <p>Decks sent from this website are retained as described in section 2. Account information, usage records, quizzes and quiz progress are retained for as long as your account is active. When you delete your account, they are deleted, except for the one-way fingerprints that limit free credits, and where retention is required by law or by our payment processor.</p>

  <h2>7. Security</h2>
  <p>We use reasonable administrative, technical and organizational measures to protect information. No method of transmission or storage is completely secure, and we cannot guarantee absolute security.</p>

  <h2>8. Your Choices and Rights</h2>
  <p>You may sign out linked installations or delete your account at any time from the <a href="/account/">account page</a>. Depending on where you live, you may have additional rights to access, correct, port, restrict or object to the processing of your personal information. To exercise them, contact us as described below.</p>

  <h2>9. Children</h2>
  <p>The Service is not directed to children under 13, and we do not knowingly collect personal information from them. If you believe a child has provided us information, contact us and we will delete it.</p>

  <h2>10. International Users</h2>
  <p>The Service is operated from the United States. By using it, you consent to the transfer and processing of your information in the United States, where data protection laws may differ from those of your country.</p>

  <h2>11. Changes</h2>
  <p>We may update this policy from time to time. Changes take effect when posted on this page with a new effective date. Your continued use of the Service after that date constitutes acceptance of the updated policy.</p>

  <h2>12. Contact</h2>
  <p>Questions about this policy may be submitted to <a href="{HELP}">support@pdf-occlusion.com</a>.</p>
</div>
""")

# ------------------------------------------------------------------ terms
page("terms/index.html", "Terms of Service", "Terms of service for PDF Occlusion.",
     body=top("Terms of Service") + f"""
<div class="prose">
  <p class="muted center" style="margin-top:14px">Effective December 31, 2026</p>

  <h2>1. Acceptance</h2>
  <p>These Terms of Service (the "Terms") govern your access to and use of this website, the PDF Occlusion add-on and the Generate service (together, the "Service"). By using the Service you agree to these Terms. If you do not agree, do not use the Service.</p>

  <h2>2. Eligibility</h2>
  <p>You must be at least 13 years old to use the Service, and old enough to form a binding contract where you live to make a purchase.</p>

  <h2>3. Accounts</h2>
  <p>You are responsible for your account, for keeping your sign-in and linked installations secure, and for all activity under your account. Accounts are for one person and may not be shared, sold or transferred.</p>

  <h2>4. The Add-on</h2>
  <p>The add-on's source code is licensed under the MIT License. These Terms govern the online features of the Service, including accounts, credits and Generate.</p>

  <h2>5. Credits</h2>
  <p>Generate is measured in credits. Each slide processed for boxes or cards consumes one credit; slides are counted as they are completed. Each quiz question consumes two credits once the quiz is ready. Credits have no cash value and are not transferable. Purchased credits do not expire while your account remains active.</p>
  <p>Referral credits are added to both accounts when a new user who joined through a referral link first runs Generate in Anki. They are limited to one reward per computer and ten friends per account, and there is a monthly limit across all users. We may change or end the referral offer, and may remove credits obtained by creating accounts to refer yourself.</p>

  <h2>6. Payment</h2>
  <p>Credits are sold in packs for a single payment that does not renew. They are sold to individuals for their own personal study, and may not be bought for, or used in, a business or other organization. Except where required by law, all fees are non-refundable. We may change prices at any time; a change does not affect credits you have already bought. You are responsible for applicable taxes.</p>

  <h2>7. Your Content</h2>
  <p>You retain all rights to the documents and other material you submit. You grant us a limited, non-exclusive license to process that material solely to provide the Service to you. You represent that you have all rights necessary to submit it and that doing so does not violate any law or the rights of any third party.</p>

  <h2>8. Acceptable Use</h2>
  <p>You agree not to: use the Service unlawfully or to infringe the rights of others; submit material you are not entitled to use; interfere with, overload or attempt to gain unauthorized access to the Service; circumvent usage limits or credit accounting; access the Service by automated means other than the add-on and this website; or resell or redistribute the Service.</p>

  <h2>9. Output</h2>
  <p>Boxes, cards and quizzes produced by the Service are generated automatically and may be incomplete or inaccurate. You are responsible for reviewing them before use. Nothing produced by the Service is professional, medical, legal or other advice.</p>

  <h2>10. Intellectual Property</h2>
  <p>Except for the add-on source code and your content, the Service and all related materials are owned by us and protected by law. No rights are granted other than those expressly stated in these Terms.</p>

  <h2>11. Suspension and Termination</h2>
  <p>We may suspend or terminate your access to the Service at any time if you breach these Terms or if required by law. You may stop using the Service and delete your account at any time.</p>

  <h2>12. Disclaimer of Warranties</h2>
  <p>THE SERVICE IS PROVIDED "AS IS" AND "AS AVAILABLE", WITHOUT WARRANTIES OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, ACCURACY AND NON-INFRINGEMENT. WE DO NOT WARRANT THAT THE SERVICE WILL BE UNINTERRUPTED, ERROR-FREE OR SECURE.</p>

  <h2>13. Limitation of Liability</h2>
  <p>TO THE FULLEST EXTENT PERMITTED BY LAW, WE WILL NOT BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL OR PUNITIVE DAMAGES, OR FOR ANY LOSS OF DATA, PROFITS OR GOODWILL, ARISING FROM OR RELATED TO THE SERVICE. OUR TOTAL LIABILITY FOR ANY CLAIM WILL NOT EXCEED THE AMOUNT YOU PAID US IN THE TWELVE MONTHS BEFORE THE CLAIM AROSE.</p>

  <h2>14. Indemnification</h2>
  <p>You agree to indemnify and hold us harmless from any claims, losses and expenses, including reasonable legal fees, arising from your use of the Service, your content or your breach of these Terms.</p>

  <h2>15. General</h2>
  <p>These Terms are governed by the laws of the United States and the applicable state, without regard to conflict-of-law principles. If any provision is found unenforceable, the remainder stays in effect. Our failure to enforce a provision is not a waiver. These Terms, together with the Privacy Policy, are the entire agreement between you and us regarding the Service.</p>

  <h2>16. Changes</h2>
  <p>We may modify these Terms at any time. Changes take effect when posted on this page with a new effective date. Your continued use of the Service after that date constitutes acceptance of the modified Terms.</p>

  <h2>17. Contact</h2>
  <p>Questions about these Terms may be submitted to <a href="{HELP}">support@pdf-occlusion.com</a>.</p>
</div>
""")


# ------------------------------------------------------------------ make cards
# The browser editor (assets/make/make.js): box a PDF on any device, then send
# it to Anki through the add-on or download a deck file.
page("make/index.html", "PDF Occlusion Web", "Make PDF Occlusion cards on a tablet, a phone or any computer and send them to Anki.", app=True, nav=None,
     css="make/make.css",
     script='<script type="module" src="/assets/make/make.js?v=MAKEVER"></script>',
     body="""<div class="w" id="w">
<div class="w-top">
  <div class="w-left">
    <a class="w-icon w-home" id="w-home" href="/" aria-label="PDF Occlusion Home" title="PDF Occlusion Home"><img src="/assets/logo.svg" alt=""></a>
    <button class="w-icon" id="w-open" type="button" data-icon="open" aria-label="Open PDF"></button>
    <button class="w-icon" id="w-rail-btn" type="button" data-icon="rail" aria-label="Slides"></button>
    <button class="w-title hidden" id="w-title" type="button"><span id="w-title-text"></span><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 10l4 4 4-4"/></svg></button>
  </div>
  <div class="w-seg" role="group" aria-label="Tools">
    <button class="w-segbtn" type="button" data-tool="draw" data-icon="draw" aria-label="Draw"></button>
    <button class="w-segbtn" type="button" data-tool="select" data-icon="select" aria-label="Select"></button>
    <button class="w-segbtn" type="button" data-tool="text" data-icon="text" aria-label="Text"></button>
    <button class="w-segbtn" type="button" data-tool="detect" data-icon="detect" aria-label="Detect"></button>
    <button class="w-segbtn" type="button" data-cloze data-icon="cloze" aria-label="Text Cards"></button>
  </div>
  <div class="w-right">
    <button class="w-zoom" id="w-zoom" type="button">100%</button>
    <button class="w-generate" id="w-generate" type="button" data-icon="auto">Generate</button>
    <button class="w-create" id="w-create" type="button"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="7.5" y="4.5" width="12" height="9" rx="1.6"/><path d="M4.5 9v7.9c0 .9.7 1.6 1.6 1.6H15"/></svg><span id="w-create-text">Create</span><span class="w-badge hidden" id="w-badge"></span></button>
  </div>
</div>
<div class="w-body">
  <div class="w-rail hidden" id="w-rail" aria-label="Slides"></div>
  <div class="w-stage" id="w-stage">
    <div class="w-page hidden" id="w-page"><canvas id="w-canvas"></canvas><canvas id="w-annot"></canvas><svg id="w-svg" xmlns="http://www.w3.org/2000/svg"></svg><textarea class="w-editor hidden" id="w-editor" spellcheck="false" autocapitalize="sentences" aria-label="Text"></textarea><div class="w-textbar hidden" id="w-textbar"></div></div>
    <div class="w-empty" id="w-empty"><button class="w-primary" id="w-empty-open" type="button">Open PDF</button></div>
    <div class="w-float w-modes w-seg hidden" id="w-modes" role="group" aria-label="This slide's cards">
      <button class="w-segbtn" type="button" data-mode="ao" aria-label="Hide All"></button>
      <button class="w-segbtn" type="button" data-mode="oa" aria-label="Hide One"></button>
    </div>
    <div class="w-float w-tools-low w-seg hidden" id="w-tools-low" role="group" aria-label="Tools">
      <button class="w-segbtn" type="button" data-tool="draw" data-icon="draw" aria-label="Draw"></button>
      <button class="w-segbtn" type="button" data-tool="select" data-icon="select" aria-label="Select"></button>
      <button class="w-segbtn" type="button" data-tool="text" data-icon="text" aria-label="Text"></button>
      <button class="w-segbtn" type="button" data-tool="detect" data-icon="detect" aria-label="Detect"></button>
      <button class="w-segbtn" type="button" data-cloze data-icon="cloze" aria-label="Text Cards"></button>
    </div>
    <div class="w-float w-pager hidden" id="w-pager">
      <button class="w-icon" id="w-prev" type="button" data-icon="prev" aria-label="Previous slide"></button>
      <button class="w-pages" id="w-pages" type="button"></button>
      <button class="w-icon" id="w-next" type="button" data-icon="next" aria-label="Next slide"></button>
    </div>
  </div>
</div>

<div class="w-pop hidden" id="w-pop-open" data-for="w-open"><div class="w-menu" id="w-open-menu"></div></div>
<form class="w-pop hidden" id="w-pop-title" data-for="w-title" autocomplete="off">
  <div class="w-form">
    <label for="w-f-title">Lecture</label><input id="w-f-title" type="text" maxlength="120" placeholder="Lecture" enterkeyhint="done">
    <label for="w-f-deck">Deck</label><div class="w-combo"><input id="w-f-deck" type="text" maxlength="300" placeholder="Default" autocapitalize="words" enterkeyhint="done"><button class="w-combo-btn" id="w-deck-caret" type="button" aria-label="Decks"><svg viewBox="0 0 8 5" aria-hidden="true"><path d="M1 1l3 3 3-3"/></svg></button></div>
    <label>Notes PDF</label><button class="w-notes" id="w-notes-btn" type="button"><span id="w-notes-name">Choose</span><svg viewBox="0 0 8 5" aria-hidden="true"><path d="M1 1l3 3 3-3"/></svg></button>
  </div>
  <button type="submit" hidden></button>
</form>
<div class="w-pop w-sub hidden" id="w-pop-notes"><div class="w-menu" id="w-notes-menu"></div></div>
<div class="w-pop w-sub hidden" id="w-pop-decks"><div class="w-menu w-scroll" id="w-decks-menu"></div></div>
<div class="w-pop hidden" id="w-pop-zoom" data-for="w-zoom">
  <div class="w-zoompop"><input id="w-zoom-slider" type="range" min="25" max="400" step="1" aria-label="Zoom"></div>
  <div class="w-sep"></div>
  <button class="w-item" id="w-fit" type="button"><span>Fit</span><span class="w-k w-key"></span></button>
</div>
<div class="w-pop hidden" id="w-pop-create" data-for="w-create">
  <div class="w-create-pop">
    <button class="w-primary" id="w-send" type="button">Send to Anki</button>
    <button class="w-secondary" id="w-download" type="button">Download Deck</button>
    <div class="w-status" id="w-create-status" role="status"></div>
    <a class="w-textbtn hidden" id="w-get" href="https://ankiweb.net/shared/info/783821131" target="_blank" rel="noopener">Get the Add-on</a>
    <button class="w-textbtn hidden" id="w-switch" type="button">Use a Different Account</button>
  </div>
</div>
<div class="w-pop hidden" id="w-pop-context"><div class="w-menu" id="w-context-menu"></div></div>
<div class="w-pop w-sub hidden" id="w-pop-sub"><div class="w-menu" id="w-sub-menu"></div></div>
<div class="w-modal hidden" id="w-note-dlg" role="dialog" aria-modal="true" aria-labelledby="w-note-title">
  <div class="w-dlg">
    <div class="w-dlg-title" id="w-note-title">Note</div>
    <label class="w-dlg-label" for="w-note-text">Shown under the answer:</label>
    <textarea id="w-note-text" rows="6"></textarea>
    <div class="w-dlg-btns"><button class="w-secondary" id="w-note-cancel" type="button">Cancel</button><button class="w-primary" id="w-note-ok" type="button">OK</button></div>
  </div>
</div>
<!-- cloze.js and generate.js put their panels and dialogs here -->
<div id="w-panels"></div>
<div class="w-toast hidden" id="w-toast" role="status"></div>
<input type="file" id="w-file" accept="application/pdf,.pdf" hidden>
<input type="file" id="w-notes-file" accept="application/pdf,.pdf" hidden>
</div>
""")



# ------------------------------------------------------------------ search engines
with open(os.path.join(HERE, "sitemap.xml"), "w", encoding="utf-8") as f:
    f.write('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
            + "".join(f"  <url><loc>{u}</loc></url>\n" for u in SITEMAP) + "</urlset>\n")
with open(os.path.join(HERE, "robots.txt"), "w", encoding="utf-8") as f:
    f.write(f"User-agent: *\nAllow: /\n\nSitemap: {SITE}/sitemap.xml\n")
print("wrote sitemap.xml, robots.txt")
