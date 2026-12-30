// Builds .apkg files with assets/make/apkg.js for tools/apkg_parity.py, which
// writes the fixtures and compares the decks with what the add-on makes.
//   node tools/apkg_parity.mjs <fixtures.json> <out dir>
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const vendor = path.join(here, "assets", "vendor");
const initSqlJs = require(path.join(vendor, "sqljs", "sql-wasm-browser.js"));
const { zipSync } = await import(path.join(vendor, "fflate", "fflate.mjs"));
const { buildApkg, totalCards, cleanTitle, cleanDeck } = await import(path.join(here, "assets", "make", "apkg.js"));

const [fixturesPath, outDir] = process.argv.slice(2);
const SQL = await initSqlJs({ wasmBinary: fs.readFileSync(path.join(vendor, "sqljs", "sql-wasm-browser.wasm")) });
const fixtures = JSON.parse(fs.readFileSync(fixturesPath, "utf8"));
const report = {};
for (const f of fixtures) {
  const pages = f.pages.map((p) => ({ ...p, png: new Uint8Array(fs.readFileSync(p.png)),
    cropPng: (r) => new Uint8Array(fs.readFileSync(p.png.replace(/\.png$/, `_${r.join("_")}.png`))) }));
  const { bytes, cards } = await buildApkg(f.doc, pages, { SQL, zipSync });
  fs.writeFileSync(path.join(outDir, `${f.name}.apkg`), bytes);
  const boxes = Object.fromEntries(f.pages.map((p) => [p.index, p.boxes || []]));
  report[f.name] = { cards, counted: totalCards(boxes, f.doc.clozeCards), title: cleanTitle(f.doc.title), deck: cleanDeck(f.doc.deck) };
}
fs.writeFileSync(path.join(outDir, "built.json"), JSON.stringify(report, null, 1));
console.log(JSON.stringify(report));
