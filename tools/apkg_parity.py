r"""Check that a deck downloaded from the website (assets/make/apkg.js) holds
exactly the cards the add-on makes from the same boxes and cloze cards.

For each fixture: apkg.js builds an .apkg (tools/apkg_parity.mjs, Node), which
is imported into one scratch collection; the add-on's own web_inbox build
(create_occlusion_notes + create_cloze_notes, as Create All Cards calls them)
makes the cards from the same input in another. Then every note is compared
field by field: mask SVGs byte for byte, slide images pixel for pixel, all
other fields as text, plus card ordinals, decks, tags and note types.

  QT_QPA_PLATFORM=offscreen ~/Library/Application\ Support/AnkiProgramFiles/.venv/bin/python3 \
      tools/apkg_parity.py ../addon [scratch dir]

Exits non-zero on any difference.
"""
import hashlib, importlib, json, os, re, shutil, subprocess, sys, tempfile, types

addon = os.path.abspath(sys.argv[1])
work = os.path.abspath(sys.argv[2]) if len(sys.argv) > 2 else tempfile.mkdtemp()
shutil.rmtree(work, ignore_errors=True)
os.makedirs(work)
here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

from aqt.qt import QApplication, QImage, QPainter, QColor, QFont, Qt, QRect
app = QApplication.instance() or QApplication([])
import aqt
from anki.collection import Collection, ImportAnkiPackageRequest, ImportAnkiPackageOptions

pkg = types.ModuleType("pdfocc"); pkg.__path__ = [addon]; sys.modules["pdfocc"] = pkg
cb = importlib.import_module("pdfocc.card_builder")
oc = importlib.import_module("pdfocc.occlusion_canvas")
wi = importlib.import_module("pdfocc.web_inbox")
with open(os.path.join(addon, "config.json"), encoding="utf-8") as f:
    CFG = json.load(f)


# ------------------------------------------------------------------ fixtures

def slide_png(name, w, h, words, annots=()):
    img = QImage(w, h, QImage.Format.Format_RGB32)
    img.fill(QColor(255, 255, 255))
    p = QPainter(img)
    f = QFont("Helvetica"); f.setPixelSize(max(12, h // 18)); p.setFont(f)
    p.setPen(QColor(30, 30, 30))
    for i, t in enumerate(words):
        p.drawText(QRect(60, 60 + i * (h // 8), w - 120, h // 8), int(Qt.AlignmentFlag.AlignLeft), t)
    p.end()
    # the website hands apkg.js the slide with its text already written on
    img = oc.with_annotations(img, list(annots))
    path = os.path.join(work, name)
    img.save(path, "PNG")
    return path


ANNOTS = [{"id": "t1", "x": 900, "y": 600, "w": 300, "h": 60, "text": "written on", "size": 40,
           "auto": True, "bold": True, "color": "#d93025", "bg": True}]

FIXTURES = [
    {"name": "mixed", "doc": {
        "id": "d-mixed", "title": "  Kidney & <Cell>   Biology ", "deck": "MSK:: WK3 ::Renal", "pageCount": 5,
        "clozeCards": {
            "0": [{"uid": "c-a", "nid": None, "text": "The {{c1::glomerulus}} filters {{c2::plasma}}, and {{c1::Bowman's}} space", "extra": "", "slide": True, "page": 0}],
            "2": [{"uid": "c-b", "nid": None, "text": "{{c1::ADH::hormone}} acts on\nthe <collecting> duct & \"more\"", "extra": "  see 'slide' & <notes>\nline 2 ", "slide": True, "page": 2},
                  {"uid": "c-c", "nid": None, "text": "No slide: {{c3::three}} {{c1::one}}", "extra": "x", "slide": False, "page": 2},
                  {"uid": "c-d", "nid": None, "text": "zero {{c0::nought}} and {{c1::one}}", "extra": "", "slide": True, "page": 2}],
            "4": [{"uid": "b-a", "nid": None, "text": "What does <ADH> do?\n(collecting duct)", "back": " Inserts & opens 'aquaporin 2'\n{{c1::literal}} ", "extra": "ignored", "slide": True, "page": 4},
                  {"uid": "b-b", "nid": None, "text": "Front {{c1::x}}", "back": "", "extra": "", "slide": False, "page": 4},
                  {"uid": "c-e", "nid": None, "text": "{{c1::Only}} cloze slide", "extra": "", "slide": True, "page": 4}],
        }},
     "pages": [
        {"index": 0, "width": 1440, "height": 810, "words": ["Kidney", "Nephron", "Glomerulus", "Loop"], "mode": None, "boxes": [
            {"id": "plain", "x": 120, "y": 200, "w": 260, "h": 60, "group": None, "group_uid": None, "shape": "rect"},
            {"id": "frac", "x": 120.7, "y": 300.2, "w": 99.9, "h": 40.5, "group": None, "group_uid": None, "shape": "rect"},
            {"id": "ell", "x": 500, "y": 200, "w": 201, "h": 81, "group": None, "group_uid": None, "shape": "ellipse"},
            {"id": "rot", "x": 800, "y": 200, "w": 240, "h": 70, "group": None, "group_uid": None, "shape": "rect", "angle": 17.25},
            {"id": "rotell", "x": 800, "y": 350, "w": 240, "h": 70, "group": None, "group_uid": None, "shape": "ellipse", "angle": -33.33333},
            {"id": "lab", "x": 120, "y": 420, "w": 300, "h": 70, "group": None, "group_uid": None, "shape": "rect", "label": "enzyme & <co> 'x'"},
            {"id": "labsmall", "x": 450, "y": 420, "w": 40, "h": 20, "group": None, "group_uid": None, "shape": "rect", "label": "too small"},
            {"id": "labrot", "x": 520, "y": 420, "w": 260, "h": 80, "group": None, "group_uid": None, "shape": "ellipse", "angle": 0.0625, "label": "  artery  "},
            {"id": "noted", "x": 120, "y": 520, "w": 200, "h": 50, "group": None, "group_uid": None, "shape": "rect", "note": "line 1\nline 2 & 'quoted' <b>"},
            {"id": "oa", "x": 400, "y": 520, "w": 200, "h": 50, "group": None, "group_uid": None, "shape": "rect", "mode": "oa"},
            {"id": "g1a", "x": 2, "y": 2, "w": 150, "h": 40, "group": 3, "group_uid": "grp-a", "shape": "rect"},
            {"id": "g1b", "x": 2, "y": 46, "w": 150, "h": 40, "group": 3, "group_uid": "grp-a", "shape": "ellipse", "angle": 12, "label": "pair", "note": "group note"},
            {"id": "g1c", "x": 160, "y": 2, "w": 90, "h": 84, "group": 3, "group_uid": "grp-a", "shape": "rect", "mode": "ao"},
            {"id": "g2a", "x": 1100, "y": 600, "w": 200, "h": 60, "group": 7, "group_uid": None, "shape": "rect"},
            {"id": "g2b", "x": 1100, "y": 680, "w": 200, "h": 60, "group": 7, "group_uid": None, "shape": "rect", "label": "group label"},
        ]},
        {"index": 1, "width": 1440, "height": 810, "words": ["Heart", "Atrium", "Ventricle"], "mode": "oa",
         "crops": [{"x": 480, "y": 80, "w": 400, "h": 260}, {"x": 60, "y": 60.5, "w": 900, "h": 400}, {"x": 1300, "y": -20, "w": 400, "h": 100}], "boxes": [
            {"id": "h1", "x": 100, "y": 100, "w": 300, "h": 80, "group": None, "group_uid": None, "shape": "rect", "label": "chamber"},
            {"id": "h2", "x": 100, "y": 250, "w": 300, "h": 80, "group": None, "group_uid": None, "shape": "ellipse", "angle": 45},
            {"id": "h3", "x": 500, "y": 100, "w": 300, "h": 80, "group": None, "group_uid": None, "shape": "rect", "mode": "ao"},
            {"id": "h4", "x": 500, "y": 250, "w": 120, "h": 50, "group": 0, "group_uid": "g-zero", "shape": "rect"},
            {"id": "h5", "x": 640, "y": 250, "w": 120, "h": 50, "group": 0, "group_uid": "g-zero", "shape": "rect", "angle": -5.5},
        ]},
        {"index": 2, "width": 1440, "height": 810, "words": ["Cloze only slide"], "mode": None, "boxes": []},
        {"index": 3, "width": 1000, "height": 1300, "words": ["Portrait", "slide", "with text"], "mode": None, "annots": ANNOTS, "boxes": [
            {"id": "p1", "x": 60, "y": 60, "w": 400, "h": 120, "group": None, "group_uid": None, "shape": "rect", "label": "portrait label"},
            {"id": "p2", "x": 880, "y": 580, "w": 360, "h": 100, "group": None, "group_uid": None, "shape": "rect", "note": "over the written text"},
        ]},
        {"index": 4, "width": 1440, "height": 810, "words": ["Last"], "mode": None, "boxes": []},
     ]},
    {"name": "oa_untitled", "doc": {"id": "d-oa", "title": "", "deck": "", "pageCount": 1},
     "pages": [
        {"index": 0, "width": 1440, "height": 810, "words": ["One", "Two"], "mode": "oa", "boxes": [
            {"id": "u1", "x": 100, "y": 100, "w": 300, "h": 80, "group": None, "group_uid": None, "shape": "rect"},
            {"id": "u2", "x": 100, "y": 250, "w": 300, "h": 80, "group": None, "group_uid": None, "shape": "rect", "note": "n"},
        ]}]},
]

fixtures_json = []
for fx in FIXTURES:
    pages = []
    for p in fx["pages"]:
        png = slide_png(f'{fx["name"]}_{p["index"]}.png', p["width"], p["height"], p["words"], p.get("annots") or ())
        for c in p.get("crops") or []:                  # as the website cuts them
            r = cb.crop_rect(c, p["width"], p["height"])
            QImage(png).copy(*r).save(png[:-4] + "_%d_%d_%d_%d.png" % r, "PNG")
        pages.append({"index": p["index"], "crops": p.get("crops") or [], "width": p["width"], "height": p["height"], "png": png,
                      "boxes": p["boxes"], "mode": p["mode"], "annotations": p.get("annots") or []})
    fixtures_json.append({"name": fx["name"], "doc": fx["doc"], "pages": pages})
with open(os.path.join(work, "fixtures.json"), "w") as f:
    json.dump(fixtures_json, f)

subprocess.run(["node", os.path.join(here, "tools", "apkg_parity.mjs"),
                os.path.join(work, "fixtures.json"), work], check=True, stdout=subprocess.DEVNULL)
with open(os.path.join(work, "built.json")) as f:
    BUILT = json.load(f)


# ------------------------------------------------------------------ compare

IMG_RE = re.compile(r'<img src="([^"]+)">')


def media_token(col, name):
    path = os.path.join(col.media.dir(), name)
    if name.endswith(".svg"):
        with open(path, "rb") as f:
            return "SVG:" + hashlib.sha1(f.read()).hexdigest()[:12]
    img = QImage(path).convertToFormat(QImage.Format.Format_ARGB32)
    bits = img.constBits(); bits.setsize(img.sizeInBytes())
    return f"PNG{img.width()}x{img.height()}:" + hashlib.sha1(bytes(bits)).hexdigest()[:12]


def snapshot(col):
    out = []
    for nid in sorted(col.find_notes("")):
        n = col.get_note(nid)
        nt = n.note_type()
        fields = {k: IMG_RE.sub(lambda m: f'<img src="{media_token(col, m.group(1))}">', v) for k, v in n.items()}
        cards = sorted((c.ord, col.decks.name(c.did)) for c in n.cards())
        out.append({"type": nt["name"], "kind": nt["type"], "fields": fields, "cards": cards, "tags": n.tags})
    return out


def notetype_view(nt):
    return {"name": nt["name"], "type": nt["type"], "sortf": nt["sortf"], "css": nt["css"],
            "flds": [f["name"] for f in nt["flds"]],
            "tmpls": [(t["name"], t["qfmt"], t["afmt"]) for t in nt["tmpls"]]}


class FakeSlides:
    """web_inbox._Slides, from the fixture's PNGs instead of a PDF."""
    def __init__(self, pages, count):
        self._imgs = {p["index"]: QImage(p["png"]) for p in pages}
        self._n = count
    def __len__(self): return self._n
    def image(self, i): return self._imgs[i]
    def get(self, i, default=None): return self._imgs.get(i, default)


class Prog:
    def start(self, **k): pass
    def update(self, **k): pass
    def finish(self): pass


def addon_build(col, fx, built):
    """web_inbox's own build of the deck as the server would hand it over."""
    doc = fx["doc"]
    n = doc["pageCount"]
    raw_boxes = {str(p["index"]): p["boxes"] for p in fx["pages"] if p["boxes"]}
    boxes = wi._clean_boxes(raw_boxes, n)
    # the session format is the window's own: a canvas round trip changes nothing
    for lst in boxes.values():
        for b in lst:
            assert oc._Box.from_dict(b).to_dict() == b, ("not canvas format", b)
    modes = wi._clean_modes({str(p["index"]): p["mode"] for p in fx["pages"]}, n)
    cloze = wi._clean_cloze(doc.get("clozeCards") or {}, n)
    wi.mw = types.SimpleNamespace(col=col, progress=Prog())
    title = built["title"].strip()[:200]                    # as _build reads the server's copy
    deck = (built["deck"].strip() or title or "PDF Occlusion")[:200]
    res = wi._make_cards(CFG, deck, title, "", "", FakeSlides(fx["pages"], n), boxes, modes, cloze,
                         wi._clean_crops({str(p["index"]): p["crops"] for p in fx["pages"]}, n))
    assert not res["failed"], res["failed"]
    return res


def main():
    failures = 0
    for fx in fixtures_json:
        name, built = fx["name"], BUILT[fx["name"]]
        a_dir, b_dir = os.path.join(work, name + "_apkg"), os.path.join(work, name + "_addon")
        os.makedirs(a_dir); os.makedirs(b_dir)
        col_a = Collection(os.path.join(a_dir, "collection.anki2"))
        col_a.import_anki_package(ImportAnkiPackageRequest(
            package_path=os.path.join(work, name + ".apkg"),
            options=ImportAnkiPackageOptions(with_scheduling=False, with_deck_configs=False, merge_notetypes=False)))
        col_b = Collection(os.path.join(b_dir, "collection.anki2"))
        res = addon_build(col_b, fx, built)
        sa, sb = snapshot(col_a), snapshot(col_b)
        problems = []
        if len(sa) != len(sb):
            problems.append(f"notes: apkg {len(sa)}, add-on {len(sb)}")
        for i, (x, y) in enumerate(zip(sa, sb)):
            for k in sorted(set(x["fields"]) | set(y["fields"])):
                if x["fields"].get(k) != y["fields"].get(k):
                    problems.append(f"note {i} field {k!r}:\n    apkg  {x['fields'].get(k)!r}\n    addon {y['fields'].get(k)!r}")
            for k in ("kind", "cards", "tags") + (() if y["type"] in ("Cloze", "Basic") else ("type",)):
                if x[k] != y[k]:
                    problems.append(f"note {i} {k}: apkg {x[k]!r}, add-on {y[k]!r}")
        # Each note's type, compared by content. An imported type whose name is
        # taken gets Anki's "+" suffix (the stock Cloze always is), so the
        # name is compared without it.
        for i, (x, y) in enumerate(zip(sa, sb)):
            ta = notetype_view(col_a.get_note(sorted(col_a.find_notes(""))[i]).note_type())
            tb = notetype_view(col_b.get_note(sorted(col_b.find_notes(""))[i]).note_type())
            ta["name"] = ta["name"].rstrip("+").replace("PDF Occlusion Cloze", "Cloze").replace("PDF Occlusion Basic", "Basic")
            if ta != tb:
                problems.append(f"note {i} note type differs: {ta['name']!r} vs {tb['name']!r}")
        cards_b = sum(len(s["cards"]) for s in sb)
        if not (built["cards"] == cards_b == col_a.card_count()):
            problems.append(f"cards: apkg.js {built['cards']}, add-on {cards_b}, imported {col_a.card_count()}")
        # the count the add-on's Create button shows (cloze_card_count per record)
        shown = (sum(1 for s in sb if s["type"].startswith("PDF Occlusion"))
                 + sum(cb.text_card_count(c) for lst in res["cloze_cards"].values() for c in lst))
        if built["counted"] != shown:
            problems.append(f"card count shown: totalCards {built['counted']}, add-on {shown}")
        masks = sum(1 for s in sb for v in s["fields"].values() if "SVG:" in v)
        pngs = sum(1 for s in sb for v in s["fields"].values() if "PNG" in v)
        print(f"{name}: {len(sb)} notes, {cards_b} cards, {masks} mask fields, {pngs} slide images "
              f"-> {'SAME' if not problems else f'{len(problems)} DIFFERENCES'}")
        for p in problems:
            print("  " + p)
        failures += len(problems)
        col_a.close(); col_b.close()
        # where the notes land in a collection that already has the add-on's
        # note type and Anki's stock Cloze (informational)
        c_dir = os.path.join(work, name + "_existing")
        os.makedirs(c_dir)
        col_c = Collection(os.path.join(c_dir, "collection.anki2"))
        cb.ensure_note_type(col_c, CFG.get("note_type_name", "PDF Occlusion"))
        col_c.import_anki_package(ImportAnkiPackageRequest(
            package_path=os.path.join(work, name + ".apkg"),
            options=ImportAnkiPackageOptions(with_scheduling=False, with_deck_configs=False, merge_notetypes=False)))
        used = sorted({col_c.get_note(i).note_type()["name"] for i in col_c.find_notes("")})
        print(f"  into a collection with the add-on's note type and stock Cloze: notes use {used}; "
              f"note types now {sorted(m.name for m in col_c.models.all_names_and_ids())}")
        col_c.close()
    print("work dir:", work)
    sys.exit(1 if failures else 0)


main()
