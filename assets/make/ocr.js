// Text recognition for slides that are pictures (the add-on's ocr.py, which
// asks macOS Vision or Windows OCR). Here it is tesseract.js, served from this
// site (assets/vendor/tesseract) and loaded the first time it is needed.
//
// recognize(canvas) -> [[x, y, w, h, text], ...] per word, image px of the
// canvas, top-left origin, sorted like ocr.recognize: by (round(y), x).
// Up to a few recognisers run side by side; calls beyond that wait their turn.

const BASE = "/assets/vendor/tesseract";
// ocr.py drops Vision's words under 0.3 confidence. Tesseract (0 to 100) is
// sure of the lines of a drawing too ("\\", "|", "yy"), so it needs more: on
// labelled anatomy slides this keeps the words Vision finds (94% of them) and
// little else (93% of what is kept is a word Vision found too).
const MIN_CONF = 70;
const WORDY = /[\p{L}\p{N}]/u;

// Python's round(): halves to even
function pyRound(x) {
  const f = Math.floor(x), d = x - f;
  return d > 0.5 ? f + 1 : d < 0.5 ? f : f % 2 === 0 ? f : f + 1;
}

let libP = null;
const lib = () => (libP ||= import(`${BASE}/tesseract.esm.min.js`).then((m) => m.default || m));

// four, as the add-on runs; fewer where cores or memory are short
const POOL = /iPhone|iPod|Android/.test(navigator.userAgent) ? 1 : Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2)));
const workers = [];      // {w: Promise<worker>, busy}
const waiting = [];

async function makeWorker() {
  const T = await lib();
  return T.createWorker("eng", 1, {
    workerPath: `${BASE}/worker.min.js`,
    corePath: `${BASE}/core`,
    langPath: `${BASE}/lang`,
    gzip: true,
    workerBlobURL: false,
    logger: () => {},
    errorHandler: () => {},
  });
}

function take() {
  const free = workers.find((x) => !x.busy);
  if (free) { free.busy = true; return Promise.resolve(free); }
  if (workers.length < POOL) {
    const x = { w: makeWorker(), busy: true };
    workers.push(x);
    x.w.catch(() => { workers.splice(workers.indexOf(x), 1); });
    return Promise.resolve(x);
  }
  return new Promise((ok) => waiting.push(ok));
}
function give(x) {
  const next = waiting.shift();
  if (next) next(x);
  else x.busy = false;
}

export async function recognize(canvas) {
  if (!canvas || canvas.width < 4 || canvas.height < 4) return [];
  const x = await take();
  let data;
  try {
    const worker = await x.w;
    ({ data } = await worker.recognize(canvas, {}, { blocks: true, text: false }));
  } finally { give(x); }
  const out = [];
  for (const block of data.blocks || []) {
    for (const para of block.paragraphs || []) {
      for (const line of para.lines || []) {
        for (const w of line.words || []) {
          const t = (w.text || "").trim();
          if (!t || w.confidence < MIN_CONF || !WORDY.test(t)) continue;
          const b = w.bbox;
          if (!(b.x1 > b.x0 && b.y1 > b.y0)) continue;
          out.push([b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0, t]);
        }
      }
    }
  }
  out.sort((a, b) => pyRound(a[1]) - pyRound(b[1]) || a[0] - b[0]);
  return out;
}

// Frees the idle recognisers (a few tens of MB each) once a run is over.
export async function release() {
  for (const x of workers.filter((y) => !y.busy)) {
    workers.splice(workers.indexOf(x), 1);
    try { (await x.w).terminate(); } catch {}
  }
}
