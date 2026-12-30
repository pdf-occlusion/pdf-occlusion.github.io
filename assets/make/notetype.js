// Written by tools/notetype_from_addon.py from the add-on and Anki. Do not edit.
export const NOTETYPE = {
 "name": "PDF Occlusion",
 "fields": [
  "Image",
  "Question Mask",
  "Answer Mask",
  "Header",
  "Notes",
  "Slides PDF",
  "Notes PDF"
 ],
 "front": "<div id=\"io-wrapper\">\n  <div id=\"io-original\">{{Image}}</div>\n  <div id=\"io-overlay\">{{Question Mask}}</div>\n</div>\n<div id=\"io-header\">{{Header}}</div>\n<div id=\"io-preload\" aria-hidden=\"true\">{{Answer Mask}}</div>\n<div id=\"io-toggle-bar\">\n  {{#Slides PDF}}<a class=\"io-doc-btn\" onclick=\"\n    if (typeof pycmd !== 'function') return true;\n    pycmd('pdfocc:open:slides'); return false;\n  \">Slides<span class=\"io-doc-src\">{{Slides PDF}}</span></a>{{/Slides PDF}}\n  {{#Notes PDF}}<a class=\"io-doc-btn\" onclick=\"\n    if (typeof pycmd !== 'function') return true;\n    pycmd('pdfocc:open:notes'); return false;\n  \">Notes<span class=\"io-doc-src\">{{Notes PDF}}</span></a>{{/Notes PDF}}\n<script>\n(function(){\n  var links = document.querySelectorAll(\".io-doc-btn\");\n  for (var i = 0; i < links.length; i++) {\n    var src = links[i].querySelector(\".io-doc-src\");\n    var loc = src ? src.textContent.trim() : \"\";\n    if (/^https?:\\/\\//i.test(loc)) links[i].href = loc;\n    else if (typeof pycmd !== \"function\") links[i].style.display = \"none\";\n  }\n})();\n</script>\n</div>\n<script>\n(function(){\n  function norm(id){\n    var b = document.getElementById(id);\n    if(b && !b.querySelector(\"img\")){\n      var n = b.textContent.trim();\n      if(n) b.innerHTML = '<img src=\"'+n+'\">';\n    }\n  }\n  norm(\"io-original\"); norm(\"io-overlay\"); norm(\"io-preload\");\n  var orig = document.getElementById(\"io-original\");\n  var mask = document.querySelector(\"#io-overlay img\");\n  function reveal(){ if (orig) orig.style.visibility = \"visible\"; }\n  if (!mask || mask.complete) {\n    reveal();\n  } else {\n    mask.addEventListener(\"load\", reveal);\n    mask.addEventListener(\"error\", reveal);\n    setTimeout(reveal, 400);\n  }\n})();\n</script>",
 "back": "<div id=\"io-wrapper\">\n  <div id=\"io-original\">{{Image}}</div>\n  <div id=\"io-overlay\">{{Answer Mask}}</div>\n</div>\n<div id=\"io-header\">{{Header}}</div>\n<script>\n(function(){\n  function norm(id){\n    var b = document.getElementById(id);\n    if(b && !b.querySelector(\"img\")){\n      var n = b.textContent.trim();\n      if(n) b.innerHTML = '<img src=\"'+n+'\">';\n    }\n  }\n  norm(\"io-original\"); norm(\"io-overlay\");\n  var img = document.querySelector(\"#io-overlay img\");\n  window._ioAnswerMask = img ? img.getAttribute(\"src\") : \"\";\n  window._ioAllHidden = false;\n  var orig = document.getElementById(\"io-original\");\n  var mask = document.querySelector(\"#io-overlay img\");\n  function reveal(){ if (orig) orig.style.visibility = \"visible\"; }\n  if (!mask || mask.complete) {\n    reveal();\n  } else {\n    mask.addEventListener(\"load\", reveal);\n    mask.addEventListener(\"error\", reveal);\n    setTimeout(reveal, 400);\n  }\n})();\n</script>\n<div id=\"io-extra\">{{Notes}}</div>\n<div id=\"io-toggle-bar\">\n  <button id=\"io-toggle-btn\" onclick=\"\n    var img = document.querySelector('#io-overlay img');\n    if (!img) return;\n    if (window._ioAllHidden) {\n      img.src = window._ioAnswerMask;\n      window._ioAllHidden = false;\n      this.textContent = 'Show All';\n    } else {\n      img.src = 'data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22/>';\n      window._ioAllHidden = true;\n      this.textContent = 'Hide All';\n    }\n  \">Show All</button>\n  {{#Slides PDF}}<a class=\"io-doc-btn\" onclick=\"\n    if (typeof pycmd !== 'function') return true;\n    pycmd('pdfocc:open:slides'); return false;\n  \">Slides<span class=\"io-doc-src\">{{Slides PDF}}</span></a>{{/Slides PDF}}\n  {{#Notes PDF}}<a class=\"io-doc-btn\" onclick=\"\n    if (typeof pycmd !== 'function') return true;\n    pycmd('pdfocc:open:notes'); return false;\n  \">Notes<span class=\"io-doc-src\">{{Notes PDF}}</span></a>{{/Notes PDF}}\n<script>\n(function(){\n  var links = document.querySelectorAll(\".io-doc-btn\");\n  for (var i = 0; i < links.length; i++) {\n    var src = links[i].querySelector(\".io-doc-src\");\n    var loc = src ? src.textContent.trim() : \"\";\n    if (/^https?:\\/\\//i.test(loc)) links[i].href = loc;\n    else if (typeof pycmd !== \"function\") links[i].style.display = \"none\";\n  }\n})();\n</script>\n</div>",
 "css": ".card {\n  font-family: Arial, sans-serif;\n  font-size: 14px;\n  text-align: center;\n  background: #fff;\n  color: #333;\n}\n.card.night_mode {\n  background: #2c2c2e;\n  color: #d6d6d6;\n}\n/* Mask alignment depends on the overlay image occupying exactly the same box\n   as the slide image. Anki desktop leaves the card's own layout alone, but\n   AnkiMobile ships a stylesheet that adds spacing to plain divs and images \u2014\n   enough to push the mask off the slide by a constant offset while leaving it\n   the correct size (masks \"shifted down\" on iPad, fine on Mac). So every box\n   here zeroes margin/padding/border, and the mask is positioned absolutely\n   against the wrapper instead of being laid out in flow, which makes it\n   immune to padding on its own container. Don't drop these resets. */\n#io-wrapper {\n  position: relative;\n  display: inline-block;\n  max-width: 100%;\n  margin: 0; padding: 0; border: 0;\n}\n#io-original {\n  /* Hidden until the overlay mask has loaded (see template JS) so the\n     unmasked slide never flashes on screen. Don't edit. */\n  visibility: hidden;\n  margin: 0; padding: 0; border: 0;\n}\n#io-original img {\n  display: block;\n  max-width: 100%;\n  height: auto;\n  margin: 0; padding: 0; border: 0;\n}\n#io-overlay {\n  position: absolute;\n  top: 0; left: 0; right: 0; bottom: 0;\n  margin: 0; padding: 0; border: 0;\n  pointer-events: none;\n}\n#io-overlay img {\n  /* width/height 100% of the wrapper, not the intrinsic ratio, so the mask\n     tracks the slide even if the client disagrees about the SVG's size.\n     object-fit is spelled out because `fill` is only the *initial* value \u2014 a\n     client stylesheet setting `contain` on images would letterbox the mask\n     inside this box and shift every rect. Same reasoning as the resets above:\n     state it, don't inherit it. The mask SVG carries a viewBox so it can\n     actually be stretched (see _svg).\n\n     max-width/max-height are load-bearing, measured on an iPhone:\n     AnkiMobile's stylesheet clamps a bare <img> to 95% of its container.\n     The slide image never showed it because #io-original img below declares\n     max-width and so outranks that rule; the mask declared none, so it\n     rendered 353.4px inside a 372px box \u2014 vertically correct but squeezed\n     ~5% horizontally, sliding every rect left of the text it covers.\n     Declaring max-width here is what wins: this selector is (1,0,1) and the\n     client's bare `img` is (0,0,1). No !important \u2014 the fact that\n     #io-original img already beats the client rule proves it isn't\n     !important either, and marking width/height !important would only skew\n     the mask the other way if a client ever overrode `width` instead. */\n  position: absolute;\n  top: 0; left: 0;\n  display: block;\n  width: 100%;\n  height: 100%;\n  max-width: none;\n  max-height: none;\n  object-fit: fill;\n  margin: 0; padding: 0; border: 0;\n}\n#io-preload {\n  position: absolute;\n  width: 1px; height: 1px;\n  opacity: 0;\n  overflow: hidden;\n  pointer-events: none;\n}\n#io-header {\n  margin-top: 6px;\n  color: #888;\n  font-size: 11px;\n}\n.night_mode #io-header {\n  color: #9b9b9b;\n}\n#io-extra {\n  margin-top: 10px;\n  font-size: 13px;\n}\n#io-toggle-bar {\n  margin-top: 10px;\n  text-align: center;\n}\n#io-toggle-bar button {\n  margin: 3px;\n}\n#io-toggle-btn {\n  background: #836EAA;\n  color: white;\n  font-weight: bold;\n  font-size: 13px;\n  padding: 6px 20px;\n  border: none;\n  border-radius: 4px;\n  cursor: pointer;\n}\n#io-toggle-btn:hover {\n  background: #75619b;\n}\n.night_mode #io-toggle-btn {\n  background: #836EAA;\n  color: #1a1a1a;\n}\n.night_mode #io-toggle-btn:hover {\n  background: #9885b8;\n}\n/* Quiet secondary buttons \u2014 same hairline/purple-tint treatment the add-on\n   dialog gives its non-primary buttons, so card and dialog read as one.\n   They're links (see _DOC_BTN_TMPL), styled to sit in the bar as buttons. */\n.io-doc-btn {\n  display: inline-block;\n  margin: 3px;\n  background: transparent;\n  color: inherit;\n  font-size: 13px;\n  line-height: normal;\n  text-decoration: none;\n  padding: 6px 16px;\n  border: 1px solid rgba(131, 110, 170, 0.55);\n  border-radius: 4px;\n  cursor: pointer;\n}\n.io-doc-src {\n  display: none;\n}\n.io-doc-btn:hover {\n  background: rgba(131, 110, 170, 0.16);\n}\n.io-doc-btn:active {\n  background: rgba(131, 110, 170, 0.28);\n}\n.night_mode .io-doc-btn {\n  border-color: rgba(182, 172, 209, 0.6);\n}",
 "mask": [
  120,
  120,
  120
 ],
 "highlight": [
  131,
  110,
  170
 ],
 "maskOpacity": 255,
 "mode": "ao",
 "labelFrac": 0.024,
 "labelMinW": 2.6,
 "labelMinH": 1.6,
 "model": {
  "name": "PDF Occlusion",
  "type": 0,
  "sortf": 0,
  "tmpls": [
   {
    "name": "Card",
    "ord": 0,
    "qfmt": "<div id=\"io-wrapper\">\n  <div id=\"io-original\">{{Image}}</div>\n  <div id=\"io-overlay\">{{Question Mask}}</div>\n</div>\n<div id=\"io-header\">{{Header}}</div>\n<div id=\"io-preload\" aria-hidden=\"true\">{{Answer Mask}}</div>\n<div id=\"io-toggle-bar\">\n  {{#Slides PDF}}<a class=\"io-doc-btn\" onclick=\"\n    if (typeof pycmd !== 'function') return true;\n    pycmd('pdfocc:open:slides'); return false;\n  \">Slides<span class=\"io-doc-src\">{{Slides PDF}}</span></a>{{/Slides PDF}}\n  {{#Notes PDF}}<a class=\"io-doc-btn\" onclick=\"\n    if (typeof pycmd !== 'function') return true;\n    pycmd('pdfocc:open:notes'); return false;\n  \">Notes<span class=\"io-doc-src\">{{Notes PDF}}</span></a>{{/Notes PDF}}\n<script>\n(function(){\n  var links = document.querySelectorAll(\".io-doc-btn\");\n  for (var i = 0; i < links.length; i++) {\n    var src = links[i].querySelector(\".io-doc-src\");\n    var loc = src ? src.textContent.trim() : \"\";\n    if (/^https?:\\/\\//i.test(loc)) links[i].href = loc;\n    else if (typeof pycmd !== \"function\") links[i].style.display = \"none\";\n  }\n})();\n</script>\n</div>\n<script>\n(function(){\n  function norm(id){\n    var b = document.getElementById(id);\n    if(b && !b.querySelector(\"img\")){\n      var n = b.textContent.trim();\n      if(n) b.innerHTML = '<img src=\"'+n+'\">';\n    }\n  }\n  norm(\"io-original\"); norm(\"io-overlay\"); norm(\"io-preload\");\n  var orig = document.getElementById(\"io-original\");\n  var mask = document.querySelector(\"#io-overlay img\");\n  function reveal(){ if (orig) orig.style.visibility = \"visible\"; }\n  if (!mask || mask.complete) {\n    reveal();\n  } else {\n    mask.addEventListener(\"load\", reveal);\n    mask.addEventListener(\"error\", reveal);\n    setTimeout(reveal, 400);\n  }\n})();\n</script>",
    "afmt": "<div id=\"io-wrapper\">\n  <div id=\"io-original\">{{Image}}</div>\n  <div id=\"io-overlay\">{{Answer Mask}}</div>\n</div>\n<div id=\"io-header\">{{Header}}</div>\n<script>\n(function(){\n  function norm(id){\n    var b = document.getElementById(id);\n    if(b && !b.querySelector(\"img\")){\n      var n = b.textContent.trim();\n      if(n) b.innerHTML = '<img src=\"'+n+'\">';\n    }\n  }\n  norm(\"io-original\"); norm(\"io-overlay\");\n  var img = document.querySelector(\"#io-overlay img\");\n  window._ioAnswerMask = img ? img.getAttribute(\"src\") : \"\";\n  window._ioAllHidden = false;\n  var orig = document.getElementById(\"io-original\");\n  var mask = document.querySelector(\"#io-overlay img\");\n  function reveal(){ if (orig) orig.style.visibility = \"visible\"; }\n  if (!mask || mask.complete) {\n    reveal();\n  } else {\n    mask.addEventListener(\"load\", reveal);\n    mask.addEventListener(\"error\", reveal);\n    setTimeout(reveal, 400);\n  }\n})();\n</script>\n<div id=\"io-extra\">{{Notes}}</div>\n<div id=\"io-toggle-bar\">\n  <button id=\"io-toggle-btn\" onclick=\"\n    var img = document.querySelector('#io-overlay img');\n    if (!img) return;\n    if (window._ioAllHidden) {\n      img.src = window._ioAnswerMask;\n      window._ioAllHidden = false;\n      this.textContent = 'Show All';\n    } else {\n      img.src = 'data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22/>';\n      window._ioAllHidden = true;\n      this.textContent = 'Hide All';\n    }\n  \">Show All</button>\n  {{#Slides PDF}}<a class=\"io-doc-btn\" onclick=\"\n    if (typeof pycmd !== 'function') return true;\n    pycmd('pdfocc:open:slides'); return false;\n  \">Slides<span class=\"io-doc-src\">{{Slides PDF}}</span></a>{{/Slides PDF}}\n  {{#Notes PDF}}<a class=\"io-doc-btn\" onclick=\"\n    if (typeof pycmd !== 'function') return true;\n    pycmd('pdfocc:open:notes'); return false;\n  \">Notes<span class=\"io-doc-src\">{{Notes PDF}}</span></a>{{/Notes PDF}}\n<script>\n(function(){\n  var links = document.querySelectorAll(\".io-doc-btn\");\n  for (var i = 0; i < links.length; i++) {\n    var src = links[i].querySelector(\".io-doc-src\");\n    var loc = src ? src.textContent.trim() : \"\";\n    if (/^https?:\\/\\//i.test(loc)) links[i].href = loc;\n    else if (typeof pycmd !== \"function\") links[i].style.display = \"none\";\n  }\n})();\n</script>\n</div>",
    "bqfmt": "",
    "bafmt": "",
    "did": null,
    "bfont": "",
    "bsize": 0
   }
  ],
  "flds": [
   {
    "name": "Image",
    "ord": 0,
    "sticky": false,
    "rtl": false,
    "font": "Arial",
    "size": 20,
    "description": "",
    "plainText": false,
    "collapsed": false,
    "excludeFromSearch": false,
    "tag": null,
    "preventDeletion": false
   },
   {
    "name": "Question Mask",
    "ord": 1,
    "sticky": false,
    "rtl": false,
    "font": "Arial",
    "size": 20,
    "description": "",
    "plainText": false,
    "collapsed": false,
    "excludeFromSearch": false,
    "tag": null,
    "preventDeletion": false
   },
   {
    "name": "Answer Mask",
    "ord": 2,
    "sticky": false,
    "rtl": false,
    "font": "Arial",
    "size": 20,
    "description": "",
    "plainText": false,
    "collapsed": false,
    "excludeFromSearch": false,
    "tag": null,
    "preventDeletion": false
   },
   {
    "name": "Header",
    "ord": 3,
    "sticky": false,
    "rtl": false,
    "font": "Arial",
    "size": 20,
    "description": "",
    "plainText": false,
    "collapsed": false,
    "excludeFromSearch": false,
    "tag": null,
    "preventDeletion": false
   },
   {
    "name": "Notes",
    "ord": 4,
    "sticky": false,
    "rtl": false,
    "font": "Arial",
    "size": 20,
    "description": "",
    "plainText": false,
    "collapsed": false,
    "excludeFromSearch": false,
    "tag": null,
    "preventDeletion": false
   },
   {
    "name": "Slides PDF",
    "ord": 5,
    "sticky": false,
    "rtl": false,
    "font": "Arial",
    "size": 20,
    "description": "",
    "plainText": false,
    "collapsed": false,
    "excludeFromSearch": false,
    "tag": null,
    "preventDeletion": false
   },
   {
    "name": "Notes PDF",
    "ord": 6,
    "sticky": false,
    "rtl": false,
    "font": "Arial",
    "size": 20,
    "description": "",
    "plainText": false,
    "collapsed": false,
    "excludeFromSearch": false,
    "tag": null,
    "preventDeletion": false
   }
  ],
  "css": ".card {\n  font-family: Arial, sans-serif;\n  font-size: 14px;\n  text-align: center;\n  background: #fff;\n  color: #333;\n}\n.card.night_mode {\n  background: #2c2c2e;\n  color: #d6d6d6;\n}\n/* Mask alignment depends on the overlay image occupying exactly the same box\n   as the slide image. Anki desktop leaves the card's own layout alone, but\n   AnkiMobile ships a stylesheet that adds spacing to plain divs and images \u2014\n   enough to push the mask off the slide by a constant offset while leaving it\n   the correct size (masks \"shifted down\" on iPad, fine on Mac). So every box\n   here zeroes margin/padding/border, and the mask is positioned absolutely\n   against the wrapper instead of being laid out in flow, which makes it\n   immune to padding on its own container. Don't drop these resets. */\n#io-wrapper {\n  position: relative;\n  display: inline-block;\n  max-width: 100%;\n  margin: 0; padding: 0; border: 0;\n}\n#io-original {\n  /* Hidden until the overlay mask has loaded (see template JS) so the\n     unmasked slide never flashes on screen. Don't edit. */\n  visibility: hidden;\n  margin: 0; padding: 0; border: 0;\n}\n#io-original img {\n  display: block;\n  max-width: 100%;\n  height: auto;\n  margin: 0; padding: 0; border: 0;\n}\n#io-overlay {\n  position: absolute;\n  top: 0; left: 0; right: 0; bottom: 0;\n  margin: 0; padding: 0; border: 0;\n  pointer-events: none;\n}\n#io-overlay img {\n  /* width/height 100% of the wrapper, not the intrinsic ratio, so the mask\n     tracks the slide even if the client disagrees about the SVG's size.\n     object-fit is spelled out because `fill` is only the *initial* value \u2014 a\n     client stylesheet setting `contain` on images would letterbox the mask\n     inside this box and shift every rect. Same reasoning as the resets above:\n     state it, don't inherit it. The mask SVG carries a viewBox so it can\n     actually be stretched (see _svg).\n\n     max-width/max-height are load-bearing, measured on an iPhone:\n     AnkiMobile's stylesheet clamps a bare <img> to 95% of its container.\n     The slide image never showed it because #io-original img below declares\n     max-width and so outranks that rule; the mask declared none, so it\n     rendered 353.4px inside a 372px box \u2014 vertically correct but squeezed\n     ~5% horizontally, sliding every rect left of the text it covers.\n     Declaring max-width here is what wins: this selector is (1,0,1) and the\n     client's bare `img` is (0,0,1). No !important \u2014 the fact that\n     #io-original img already beats the client rule proves it isn't\n     !important either, and marking width/height !important would only skew\n     the mask the other way if a client ever overrode `width` instead. */\n  position: absolute;\n  top: 0; left: 0;\n  display: block;\n  width: 100%;\n  height: 100%;\n  max-width: none;\n  max-height: none;\n  object-fit: fill;\n  margin: 0; padding: 0; border: 0;\n}\n#io-preload {\n  position: absolute;\n  width: 1px; height: 1px;\n  opacity: 0;\n  overflow: hidden;\n  pointer-events: none;\n}\n#io-header {\n  margin-top: 6px;\n  color: #888;\n  font-size: 11px;\n}\n.night_mode #io-header {\n  color: #9b9b9b;\n}\n#io-extra {\n  margin-top: 10px;\n  font-size: 13px;\n}\n#io-toggle-bar {\n  margin-top: 10px;\n  text-align: center;\n}\n#io-toggle-bar button {\n  margin: 3px;\n}\n#io-toggle-btn {\n  background: #836EAA;\n  color: white;\n  font-weight: bold;\n  font-size: 13px;\n  padding: 6px 20px;\n  border: none;\n  border-radius: 4px;\n  cursor: pointer;\n}\n#io-toggle-btn:hover {\n  background: #75619b;\n}\n.night_mode #io-toggle-btn {\n  background: #836EAA;\n  color: #1a1a1a;\n}\n.night_mode #io-toggle-btn:hover {\n  background: #9885b8;\n}\n/* Quiet secondary buttons \u2014 same hairline/purple-tint treatment the add-on\n   dialog gives its non-primary buttons, so card and dialog read as one.\n   They're links (see _DOC_BTN_TMPL), styled to sit in the bar as buttons. */\n.io-doc-btn {\n  display: inline-block;\n  margin: 3px;\n  background: transparent;\n  color: inherit;\n  font-size: 13px;\n  line-height: normal;\n  text-decoration: none;\n  padding: 6px 16px;\n  border: 1px solid rgba(131, 110, 170, 0.55);\n  border-radius: 4px;\n  cursor: pointer;\n}\n.io-doc-src {\n  display: none;\n}\n.io-doc-btn:hover {\n  background: rgba(131, 110, 170, 0.16);\n}\n.io-doc-btn:active {\n  background: rgba(131, 110, 170, 0.28);\n}\n.night_mode .io-doc-btn {\n  border-color: rgba(182, 172, 209, 0.6);\n}",
  "latexPre": "\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n",
  "latexPost": "\\end{document}",
  "latexsvg": false,
  "req": [
   [
    0,
    "any",
    [
     0,
     1,
     2,
     3,
     5,
     6
    ]
   ]
  ],
  "originalStockKind": 1
 },
 "cloze": {
  "name": "PDF Occlusion Cloze",
  "type": 1,
  "sortf": 0,
  "tmpls": [
   {
    "name": "Cloze",
    "ord": 0,
    "qfmt": "{{cloze:Text}}",
    "afmt": "{{cloze:Text}}<br>\n{{Back Extra}}",
    "bqfmt": "",
    "bafmt": "",
    "did": null,
    "bfont": "",
    "bsize": 0
   }
  ],
  "flds": [
   {
    "name": "Text",
    "ord": 0,
    "sticky": false,
    "rtl": false,
    "font": "Arial",
    "size": 20,
    "description": "",
    "plainText": false,
    "collapsed": false,
    "excludeFromSearch": false,
    "tag": 0,
    "preventDeletion": true
   },
   {
    "name": "Back Extra",
    "ord": 1,
    "sticky": false,
    "rtl": false,
    "font": "Arial",
    "size": 20,
    "description": "",
    "plainText": false,
    "collapsed": false,
    "excludeFromSearch": false,
    "tag": 1,
    "preventDeletion": false
   }
  ],
  "css": ".card {\n    font-family: arial;\n    font-size: 20px;\n    line-height: 1.5;\n    text-align: center;\n    color: black;\n    background-color: white;\n}\n.cloze {\n    font-weight: bold;\n    color: blue;\n}\n.nightMode .cloze {\n    color: lightblue;\n}\n",
  "latexPre": "\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n",
  "latexPost": "\\end{document}",
  "latexsvg": false,
  "req": [
   [
    0,
    "any",
    [
     0
    ]
   ]
  ],
  "originalStockKind": 5
 },
 "basic": {
  "name": "PDF Occlusion Basic",
  "type": 0,
  "sortf": 0,
  "tmpls": [
   {
    "name": "Card 1",
    "ord": 0,
    "qfmt": "{{Front}}",
    "afmt": "{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}",
    "bqfmt": "",
    "bafmt": "",
    "did": null,
    "bfont": "",
    "bsize": 0
   }
  ],
  "flds": [
   {
    "name": "Front",
    "ord": 0,
    "sticky": false,
    "rtl": false,
    "font": "Arial",
    "size": 20,
    "description": "",
    "plainText": false,
    "collapsed": false,
    "excludeFromSearch": false,
    "tag": null,
    "preventDeletion": false
   },
   {
    "name": "Back",
    "ord": 1,
    "sticky": false,
    "rtl": false,
    "font": "Arial",
    "size": 20,
    "description": "",
    "plainText": false,
    "collapsed": false,
    "excludeFromSearch": false,
    "tag": null,
    "preventDeletion": false
   }
  ],
  "css": ".card {\n    font-family: arial;\n    font-size: 20px;\n    line-height: 1.5;\n    text-align: center;\n    color: black;\n    background-color: white;\n}\n",
  "latexPre": "\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n",
  "latexPost": "\\end{document}",
  "latexsvg": false,
  "req": [
   [
    0,
    "any",
    [
     0
    ]
   ]
  ],
  "originalStockKind": 1
 }
};
