// Shared by every page: header state, sign-in, and calls to the server.

// Local testing only: on localhost, ?api=<origin> points the pages at a local
// server and ?dev=<uid> signs in as a test account (the local server must allow
// it). Both are kept for the tab. Nothing changes on the real site.
const LOCAL = location.hostname === "localhost" || location.hostname === "127.0.0.1";
function local(key) {
  if (!LOCAL) return "";
  try {
    const v = new URLSearchParams(location.search).get(key);
    if (v) sessionStorage.setItem("po-" + key, v);
    return v || sessionStorage.getItem("po-" + key) || "";
  } catch { return ""; }
}
const DEV_UID = local("dev");
const DEV_USER = DEV_UID ? { uid: DEV_UID, email: `${DEV_UID}@example.test`, getIdToken: async () => `dev:${DEV_UID}` } : null;

export const API = local("api") || "https://pdf-occlusion-api.pdf-occlusion.workers.dev";
export const ANKIWEB = "https://ankiweb.net/shared/info/783821131";

const FIREBASE = {
  apiKey: "AIzaSyCGLpF7okQTqHrGU-AE_6NWp8w1BdlO8T8",
  authDomain: "pdf-occlusion.com",
  projectId: "pdf-occlusion-57036",
  appId: "1:553099909371:web:68c60a14c074a3dc1ff85e",
};
const SDK = "https://www.gstatic.com/firebasejs/10.12.2";

let authPromise = null;
async function auth() {
  if (!authPromise) {
    authPromise = (async () => {
      const { initializeApp } = await import(`${SDK}/firebase-app.js`);
      const a = await import(`${SDK}/firebase-auth.js`);
      const app = initializeApp(FIREBASE);
      return { lib: a, auth: a.getAuth(app) };
    })();
  }
  return authPromise;
}

// Someone who came from a friend's link (/?ref=, kept by the page beacon) has
// signed in: tell the server once. Waited for, so that the page's own first
// call does not make the account at the same moment, but never for long.
async function claimReferral(user) {
  let code = null;
  try { code = localStorage.getItem("po-ref"); } catch {}
  if (!code) return;
  const done = () => { try { localStorage.removeItem("po-ref"); } catch {} };
  const call = api("/v1/referral", { method: "POST", body: { code }, user }).then((r) => {
    done();
    // the page beacon keeps the code again on a reload: remember it was accepted
    claimed = !!r.ok;
    try { if (r.ok) localStorage.setItem("po-ref-ok", user.uid); else claimed = localStorage.getItem("po-ref-ok") === user.uid; } catch {}
  }, (e) => { if (e.status && e.status < 500) done(); });
  await Promise.race([call, new Promise((ok) => setTimeout(ok, 4000))]);
}

// Whether the account signed in here was accepted as a friend's referral. True
// too when the server could not be asked: only its own answer rules it out.
let claimed = null;
export const referralOk = () => claimed !== false;

// Calls back with the signed-in user, or null, now and on every change.
export async function watchUser(cb) {
  if (DEV_USER) { await claimReferral(DEV_USER); cb(DEV_USER); return; }
  const { lib, auth: au } = await auth();
  lib.onAuthStateChanged(au, async (user) => {
    if (user) await claimReferral(user);
    // signed out, or into another account, while waiting: that change calls back itself
    if (au.currentUser === user) cb(user);
  });
}

export async function signIn() {
  const { lib, auth: au } = await auth();
  const provider = new lib.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  // how each attempt ends, for the owner's statistics (no email or name)
  const track = (result, e) => {
    try {
      window.poTrack?.("sign_in_result", {
        page: location.pathname, result,
        code: e ? String(e.code || e.name || "").slice(0, 60) : "",
        message: e && !e.code ? String(e.message || "").slice(0, 120) : "",
      });
    } catch {}
  };
  try {
    await lib.signInWithPopup(au, provider);
    track("ok");
  } catch (e) {
    // popups blocked (some mobile browsers): fall back to a full-page redirect
    if (e && (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment")) {
      track("redirect", e);
      await lib.signInWithRedirect(au, provider);
    } else if (e && (e.code === "auth/popup-closed-by-user" || e.code === "auth/cancelled-popup-request")) {
      track("closed", e);
    } else {
      track("error", e);
      throw e;
    }
  }
}

export async function signOut() {
  if (DEV_USER) { try { sessionStorage.removeItem("po-dev"); } catch {} location.reload(); return; }
  const { lib, auth: au } = await auth();
  await lib.signOut(au);
}

// Sign out even when sign-in never finished loading: try Firebase for a few
// seconds, then clear the session it keeps in this browser, and reload.
export async function forceSignOut() {
  const late = (ms) => new Promise((_, no) => setTimeout(() => no(new Error("timeout")), ms));
  try {
    if (DEV_USER) sessionStorage.removeItem("po-dev");
    else { const { lib, auth: au } = await Promise.race([auth(), late(3000)]); await Promise.race([lib.signOut(au), late(3000)]); }
  } catch {}
  try { for (const k of Object.keys(localStorage)) if (k.startsWith("firebase:")) localStorage.removeItem(k); } catch {}
  try { for (const k of Object.keys(sessionStorage)) if (k.startsWith("firebase:")) sessionStorage.removeItem(k); } catch {}
  try { indexedDB.deleteDatabase("firebaseLocalStorageDb"); } catch {}
  location.reload();
}

// Removes the Google sign-in itself too. Firebase only allows that soon
// after signing in, so a stale session just signs out instead.
export async function deleteSignIn() {
  const { lib, auth: au } = await auth();
  try { if (au.currentUser) await lib.deleteUser(au.currentUser); }
  catch { await lib.signOut(au); }
}

export async function api(path, { method = "GET", body, user } = {}) {
  const headers = { "content-type": "application/json" };
  if (user) {
    headers.authorization = `Bearer ${await user.getIdToken()}`;
    // this browser's visit id (the page beacon's), so the stats know whose browser it is
    try { const anon = localStorage.getItem("po-anon"); if (anon) headers["x-anon"] = anon; } catch {}
  }
  const res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

// One slide image of a quiz, as an object URL for an <img>. The server gives
// each image its `src` (with ?t= for shared links); an owner's own quiz needs
// their sign-in, which a plain <img> cannot send, so it is always fetched.
export async function quizImage(quizId, im, { token, user } = {}) {
  const src = im.src || `${API}/v1/quiz/${encodeURIComponent(quizId)}/image/${encodeURIComponent(im.page)}` + (token ? `?t=${encodeURIComponent(token)}` : "");
  const headers = {};
  if (user) headers.authorization = `Bearer ${await user.getIdToken()}`;
  const res = await fetch(src, { headers });
  if (!res.ok) throw new Error(`Image failed (${res.status})`);
  return URL.createObjectURL(await res.blob());
}

export function when(ms) {
  const d = new Date(ms);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

