// A slide's own text, the way the add-on reads it with pdfium
// (auto_occlude._page_words, _group_lines, slide_lines; pdf_renderer.get_page_text),
// from pdf.js. pdfium gives a box per character; pdf.js gives runs of text,
// so each word's box is measured with the font the slide was drawn in (pdf.js
// registers it with the page when it renders) and its ink bounds.

import { pyRound } from "/assets/make/vision.js";

const VENDOR = "/assets/vendor";
let libP = null;
export function pdfjs() {
  if (!libP) {
    libP = import(`${VENDOR}/pdfjs/pdf.min.mjs`).then((m) => {
      if (!m.GlobalWorkerOptions.workerSrc) m.GlobalWorkerOptions.workerSrc = `${VENDOR}/pdfjs/pdf.worker.min.mjs`;
      return m;
    });
  }
  return libP;
}

export async function openPdf(blob) {
  const lib = await pdfjs();
  return lib.getDocument({
    data: new Uint8Array(await blob.arrayBuffer()),
    cMapUrl: `${VENDOR}/pdfjs/cmaps/`, cMapPacked: true,
    standardFontDataUrl: `${VENDOR}/pdfjs/standard_fonts/`,
    wasmUrl: `${VENDOR}/pdfjs/wasm/`, iccUrl: `${VENDOR}/pdfjs/iccs/`,
  }).promise;
}

let measurer = null;
function ctx2d() {
  if (!measurer) measurer = document.createElement("canvas").getContext("2d");
  return measurer;
}

// The page's words: [[text, x0, y0, x1, y1]] in image px at `scale`, top-left
// origin, in the order the PDF draws them (_page_words).
export async function pageWords(pdf, index, scale) {
  return (await readPage(pdf, index, scale)).words;
}

// The page read the way pdfium reads it: its words, and its text as
// get_text_range gives it (the PDF's own spaces, a space pdfium makes for a
// wide gap, a line break where a line ends). The slide's fonts must already be
// loaded (the slide drawn once) for the gaps to measure true.
async function readPage(pdf, index, scale) {
  const lib = await pdfjs();
  const page = await pdf.getPage(index + 1);
  const vp = page.getViewport({ scale });
  const { items, styles } = await page.getTextContent();
  const ctx = ctx2d();
  const words = [];
  let text = "";
  let cur = null, prev = null;   // the word being built, and the last run that drew something
  let eol = false;               // a line ended since that run
  const flush = () => { if (cur) words.push(cur); cur = null; };
  for (const it of items) {
    if (typeof it.str !== "string") continue;
    const str = it.str;
    const t = lib.Util.transform(vp.transform, it.transform);
    const fs = Math.hypot(t[2], t[3]);
    const along = Math.hypot(t[0], t[1]);
    const st = styles[it.fontName] || {};
    // pdfium drops a run that is only spaces, and decides from the gap whether a word ends there
    if (!str.trim() || !(fs > 0) || !(along > 0) || st.vertical) {
      if (it.hasEOL) eol = true;
      if (str.trim() || !(fs > 0) || !(along > 0)) { flush(); prev = null; }
      continue;
    }
    const ux = t[0] / along, uy = t[1] / along;      // along the baseline
    const vx = t[2] / fs, vy = t[3] / fs;            // up from it
    ctx.font = `${fs}px "${it.fontName}", ${st.fontFamily || "sans-serif"}`;
    const full = ctx.measureText(str).width;
    const k = full > 0 ? (it.width * scale) / full : 1;
    const startX = t[4], startY = t[5];
    if (cur && prev) {
      const em = Math.min(fs, prev.fs);
      const gap = (startX - prev.endX) * ux + (startY - prev.endY) * uy;      // along the baseline
      const off = Math.abs((startX - prev.endX) * vx + (startY - prev.endY) * vy);
      const sameLine = !eol && off < em;
      // pdfium's generated space: a gap wider than a quarter of the wider of the two glyphs either side
      const first = ctx.measureText(str.trimStart()[0]).width * k;
      if (sameLine && !prev.endsWs && !/^\s/.test(str) && gap > -0.5 * em && gap <= Math.max(prev.lastW, first) / 4) {
        // carries straight on: the same word
      } else if (!sameLine && /[A-Za-z][-\u00ad]$/.test(cur[0]) && /^[A-Za-z]/.test(str)) {
        // a word broken over two lines with a hyphen is one word, the hyphen marked U+FFFE (pdfium)
        cur[0] = cur[0].slice(0, -1) + "\ufffe";
        text = text.replace(/\s*$/, "").slice(0, -1) + "\ufffe";
      } else {
        flush();
        if (!sameLine) text += "\r\n";
        else if (!prev.endsWs && !/^\s/.test(str)) text += " ";
      }
    } else {
      flush();
      if (prev || text) text += eol || !prev ? "\r\n" : " ";
    }
    text += str;
    eol = false;
    let i = 0;
    const chars = str;
    while (i < chars.length) {
      if (/\s/.test(chars[i])) {
        if (!chars.slice(i).trim()) break;       // trailing spaces: the next run decides
        flush(); i++; continue;
      }
      let j = i;
      while (j < chars.length && !/\s/.test(chars[j])) j++;
      const word = chars.slice(i, j);
      const before = ctx.measureText(chars.slice(0, i)).width * k;
      const m = ctx.measureText(word);
      const s0 = before - m.actualBoundingBoxLeft * k, s1 = before + m.actualBoundingBoxRight * k;
      const h0 = -m.actualBoundingBoxDescent, h1 = m.actualBoundingBoxAscent;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const s of [s0, s1]) for (const h of [h0, h1]) {
        const x = startX + s * ux + h * vx, y = startY + s * uy + h * vy;
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      }
      if (cur && i === 0) cur = [cur[0] + word, Math.min(cur[1], x0), Math.min(cur[2], y0), Math.max(cur[3], x1), Math.max(cur[4], y1)];
      else { flush(); cur = [word, x0, y0, x1, y1]; }
      i = j;
    }
    const lastCh = str.trimEnd().slice(-1);
    prev = { endsWs: /\s$/.test(str), fs, lastW: ctx.measureText(lastCh).width * k, endX: startX + it.width * scale * ux, endY: startY + it.width * scale * uy };
    if (it.hasEOL) eol = true;
  }
  flush();
  page.cleanup();
  const min = 0.5 * scale;   // pdfium's 0.5 pt
  return { words: words.filter((w) => w[3] - w[1] > min && w[4] - w[2] > min), text };
}

// Words in reading order -> lines (_group_lines)
export function groupLines(words) {
  const lines = [];
  for (const w of words) {
    const mid = (w[2] + w[4]) / 2;
    const last = lines.length ? lines[lines.length - 1][lines[lines.length - 1].length - 1] : null;
    if (last && last[2] <= mid && mid <= last[4] && w[1] >= last[1] && w[1] - last[3] < 3 * (last[4] - last[2])) lines[lines.length - 1].push(w);
    else lines.push([w]);
  }
  return lines;
}

// Every line of text on a slide (slide_lines): the text layer, then the
// recognised words it does not already have. `read` is [[x, y, w, h, t]].
export function slideLines(words, read) {
  const out = [];
  for (const ln of groupLines(words)) {
    out.push({ id: `L${out.length}`, src: "text", words: ln.map(([t, x0, y0, x1, y1]) => ({ t, x: x0, y: y0, w: x1 - x0, h: y1 - y0 })) });
  }
  if (read) {
    const known = out.flatMap((ln) => ln.words);
    const extra = [];
    for (const [x, y, w, h, t] of read) {
      const cx = x + w / 2, cy = y + h / 2;
      if (known.some((k) => k.x - 2 <= cx && cx <= k.x + k.w + 2 && k.y - 2 <= cy && cy <= k.y + k.h + 2)) continue;
      extra.push([t, x, y, x + w, y + h]);
    }
    extra.sort((a, b) => pyRound(a[2] / 10) - pyRound(b[2] / 10) || a[1] - b[1]);
    for (const ln of groupLines(extra)) {
      out.push({ id: `L${out.length}`, src: "ocr", words: ln.map(([t, x0, y0, x1, y1]) => ({ t, x: x0, y: y0, w: x1 - x0, h: y1 - y0 })) });
    }
  }
  let wid = 0;
  for (const ln of out) for (const w of ln.words) w.id = `w${wid++}`;
  return out;
}

// _page_text: the text layer's lines, for the server's read of the whole PDF
export async function pageLinesText(pdf, index, scale) {
  try {
    return groupLines(await pageWords(pdf, index, scale)).map((ln) => ln.map((w) => w[0]).join(" ")).join("\n");
  } catch { return ""; }
}

// get_page_text: the page's text as it reads, for pasting into a cloze
export async function pageText(pdf, index) {
  return tidyPageText((await readPage(pdf, index, 1)).text);
}

export function tidyPageText(raw) {
  const lines = [];
  for (let line of (raw || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n")) {
    line = line.replace(/\u00a0/g, " ").trim();
    if (line) lines.push(line);
  }
  const out = [];
  for (const line of lines) {
    // a word broken across a line by a hyphen belongs back together
    if (out.length && out[out.length - 1].endsWith("-") && !out[out.length - 1].endsWith("--")) out[out.length - 1] = out[out.length - 1].slice(0, -1) + line;
    else out.push(line);
  }
  return out.join("\n");
}
