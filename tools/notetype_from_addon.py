r"""Write assets/make/notetype.js from the add-on's card_builder, so decks made
on the website use the very templates, CSS and fields the add-on writes.

Run with Anki's Python whenever the add-on's templates change:
  QT_QPA_PLATFORM=offscreen ~/Library/Application\ Support/AnkiProgramFiles/.venv/bin/python3 \
      tools/notetype_from_addon.py ../addon
"""
import importlib, json, os, sys, types

addon = os.path.abspath(sys.argv[1])
pkg = types.ModuleType("pdfocc"); pkg.__path__ = [addon]; sys.modules["pdfocc"] = pkg
cb = importlib.import_module("pdfocc.card_builder")
out = {
    "name": "PDF Occlusion",
    "fields": [*cb.BASE_FIELDS, *cb.DOC_FIELDS],
    "front": cb._front_tmpl(True),
    "back": cb._back_tmpl(True),
    "css": cb._CSS,
    "mask": list(cb._DEFAULT_MASK_COLOR),
    "highlight": list(cb._DEFAULT_HIGHLIGHT_COLOR),
    "labelFrac": cb._LABEL_FRAC,
}
here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
path = os.path.join(here, "assets", "make", "notetype.js")
os.makedirs(os.path.dirname(path), exist_ok=True)
with open(path, "w", encoding="utf-8") as f:
    f.write("// Written by tools/notetype_from_addon.py from the add-on's card_builder. Do not edit.\n")
    f.write("export const NOTETYPE = " + json.dumps(out, indent=1) + ";\n")
print("wrote", path)
