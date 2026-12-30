r"""Write assets/make/notetype.js from the add-on, so decks made on the website
use the very note types, templates, CSS, fields and mask settings the add-on
writes.

The note types are taken from a scratch collection the add-on itself sets up:
ensure_note_type() for PDF Occlusion, and cloze_note_type() (Anki's stock
Cloze, named PDF Occlusion Cloze) and basic_note_type() for text cards, as Create All Cards finds them. Mask colours,
opacity and the default mode are the add-on's config.json defaults.

Run with Anki's Python whenever the add-on's templates change, or Anki's
stock Cloze does:
  QT_QPA_PLATFORM=offscreen ~/Library/Application\ Support/AnkiProgramFiles/.venv/bin/python3 \
      tools/notetype_from_addon.py ../addon
"""
import importlib, json, os, shutil, sys, tempfile, types

addon = os.path.abspath(sys.argv[1])
pkg = types.ModuleType("pdfocc"); pkg.__path__ = [addon]; sys.modules["pdfocc"] = pkg
cb = importlib.import_module("pdfocc.card_builder")
from anki.collection import Collection

with open(os.path.join(addon, "config.json"), encoding="utf-8") as f:
    cfg = json.load(f)

# Per-collection values (ids, mod, usn, the deck last used) are left out; the
# deck file sets its own.
_DROP = ("id", "mod", "usn", "did")


def model(nt: dict) -> dict:
    out = {k: v for k, v in nt.items() if k not in _DROP}
    out["flds"] = [{k: v for k, v in f.items() if k != "id"} for f in nt["flds"]]
    out["tmpls"] = [{k: v for k, v in t.items() if k != "id"} for t in nt["tmpls"]]
    return out


tmp = tempfile.mkdtemp()
try:
    col = Collection(os.path.join(tmp, "collection.anki2"))
    occ = model(cb.ensure_note_type(col, cfg.get("note_type_name", "PDF Occlusion")))
    cloze = model(cb.cloze_note_type(col))
    # Anki matches imported note types by id, and every collection already has
    # its own Cloze, so under that name it would arrive as "Cloze+"
    cloze["name"] = "PDF Occlusion Cloze"
    basic = model(cb.basic_note_type(col))
    basic["name"] = "PDF Occlusion Basic"       # as for Cloze
    assert [f["name"] for f in basic["flds"]] == ["Front", "Back"]
    col.close()
finally:
    shutil.rmtree(tmp, ignore_errors=True)

out = {
    "name": occ["name"],
    "fields": [f["name"] for f in occ["flds"]],
    "front": cb._front_tmpl(True),
    "back": cb._back_tmpl(True),
    "css": cb._CSS,
    "mask": list(cfg.get("mask_color", cb._DEFAULT_MASK_COLOR)),
    "highlight": list(cfg.get("highlight_color", cb._DEFAULT_HIGHLIGHT_COLOR)),
    "maskOpacity": int(cfg.get("mask_opacity", 255)),
    "mode": cfg.get("occlusion_mode", "ao"),
    "labelFrac": cb._LABEL_FRAC,
    "labelMinW": cb._LABEL_MIN_W,
    "labelMinH": cb._LABEL_MIN_H,
    "model": occ,
    "cloze": cloze,
    "basic": basic,
}
assert out["front"] == occ["tmpls"][0]["qfmt"] and out["back"] == occ["tmpls"][0]["afmt"]
here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
path = os.path.join(here, "assets", "make", "notetype.js")
os.makedirs(os.path.dirname(path), exist_ok=True)
with open(path, "w", encoding="utf-8") as f:
    f.write("// Written by tools/notetype_from_addon.py from the add-on and Anki. Do not edit.\n")
    f.write("export const NOTETYPE = " + json.dumps(out, indent=1) + ";\n")
print("wrote", path)
