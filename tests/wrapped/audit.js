// Contrast, overflow, overlap and touch-target audit for the /wrapped story pages.
// Injected into a page by cdp.js; writes JSON into <pre id="audit">.
// Set window.__AUDIT_IMM = true first to audit the open (full-screen) story instead of the page.
(function () {
  function parse(c) {
    var m = c && c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    var p = m[1].split(/[ ,\/]+/).filter(Boolean).map(parseFloat);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }
  function lum(c) {
    function ch(v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
    return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
  }
  function ratio(a, b) { var x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  function bgOf(el) {
    for (var n = el; n && n.nodeType === 1; n = n.parentElement) {
      var c = parse(getComputedStyle(n).backgroundColor);
      if (c && c.a >= 0.5) return c;
    }
    return parse(getComputedStyle(document.body).backgroundColor) || { r: 0, g: 0, b: 0, a: 1 };
  }
  function hidden(el) { return !!el.closest('[aria-hidden="true"]'); }
  function textNodes(root) {
    var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), out = [], n;
    while ((n = w.nextNode())) if (n.textContent.trim() && !hidden(n.parentElement)) out.push(n);
    return out;
  }
  function checkCard(card, label, out) {
    var cr = card.getBoundingClientRect();
    if (card.scrollHeight > card.clientHeight + 1) out.fails.push({ at: label, kind: "overflow-y", by: card.scrollHeight - card.clientHeight });
    if (card.scrollWidth > card.clientWidth + 1) out.fails.push({ at: label, kind: "overflow-x", by: card.scrollWidth - card.clientWidth });
    var seen = new Set(), rects = [];
    textNodes(card).forEach(function (tn) {
      var el = tn.parentElement, cs = getComputedStyle(el);
      if (cs.visibility !== "visible") return;
      var range = document.createRange(); range.selectNodeContents(tn);
      var lines = Array.prototype.slice.call(range.getClientRects()).filter(function (r) { return r.width > 0 && r.height > 0; });
      if (!lines.length) return;
      var lh = parseFloat(cs.lineHeight); if (isNaN(lh)) lh = parseFloat(cs.fontSize) * 1.2;
      lh *= cr.width / (card.offsetWidth || cr.width); // story canvas is scaled with a transform
      var txt = tn.textContent.trim().slice(0, 30);
      lines.forEach(function (r) {
        var h = Math.min(r.height, lh), mid = r.top + r.height / 2;
        var box = { left: r.left, right: r.right, top: mid - h / 2, bottom: mid + h / 2 };
        rects.push({ r: box, node: tn, text: txt });
        if (box.right > cr.right - 1 || box.left < cr.left + 1) out.fails.push({ at: label, kind: "escapes-x", text: txt });
        if (box.bottom > cr.bottom - 2 || box.top < cr.top) out.fails.push({ at: label, kind: "escapes-y", text: txt });
      });
      if (seen.has(el)) return; seen.add(el);
      out.checked++;
      var fg = parse(el instanceof SVGElement ? cs.fill : cs.color);
      if (!fg || fg.a === 0) {
        if (cs.backgroundClip === "text" || cs.webkitBackgroundClip === "text") { out.gradientText++; return; }
        out.fails.push({ at: label, kind: "no-colour", text: txt }); return;
      }
      var rr = ratio(fg, bgOf(el));
      var size = parseFloat(cs.fontSize) * (cr.width / (card.offsetWidth || cr.width)), weight = parseInt(cs.fontWeight, 10);
      var unscaled = parseFloat(cs.fontSize);
      var large = unscaled >= 24 || (unscaled >= 18.66 && weight >= 700);
      var need = large ? 3 : 4.5;
      if (rr < out.min) { out.min = rr; out.minAt = label + " · " + txt; }
      if (rr < need) out.fails.push({ at: label, kind: "contrast", text: txt, ratio: +rr.toFixed(2), need: need });
      // the inline poster is a scaled-down preview; readable sizes are judged in the grid and the open story
      if (size < 11.5 && !el.closest("svg") && label.indexOf("player#") !== 0) out.fails.push({ at: label, kind: "tiny-text", text: txt, px: +size.toFixed(1) });
    });
    for (var i = 0; i < rects.length; i++) for (var j = i + 1; j < rects.length; j++) {
      var a = rects[i], b = rects[j];
      if (a.node === b.node) continue;
      var w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      var h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w > 3 && h > 3) out.fails.push({ at: label, kind: "overlap", a: a.text, b: b.text, w: Math.round(w), h: Math.round(h) });
    }
  }
  function targets(out, label) {
    document.querySelectorAll("button, [role=button]").forEach(function (b) {
      var r = b.getBoundingClientRect(), cs = getComputedStyle(b);
      if (!r.width || !r.height || cs.visibility !== "visible" || b.closest("[hidden]") || hidden(b)) return;
      if (r.width < 47.5 || r.height < 47.5) out.fails.push({ at: label, kind: "small-target", id: b.id || b.textContent.trim().slice(0, 20), w: Math.round(r.width), h: Math.round(r.height) });
    });
  }
  function done(out) {
    out.min = +out.min.toFixed(2);
    var pre = document.createElement("pre"); pre.id = "audit"; pre.textContent = JSON.stringify(out);
    document.body.appendChild(pre);
  }
  var out = { size: [innerWidth, innerHeight], checked: 0, gradientText: 0, min: 99, minAt: "", fails: [] };
  var st = window.__story;
  if (window.__AUDIT_IMM) {
    st.open();
    targets(out, "story");
    var hint = document.querySelector(".rotate-hint");
    if (hint && getComputedStyle(hint).display !== "none") { out.mode = "turn-upright hint"; checkCard(hint, "rotate-hint", out); done(out); return; }
    st.slides.forEach(function (s, i) { st.show(i, true); if (st.reveal) st.reveal(); s.getBoundingClientRect(); checkCard(s, "story#" + st.keys[i], out); });
    done(out); return;
  }
  targets(out, "page");
  document.querySelectorAll("#all .card").forEach(function (c) { checkCard(c, "grid#" + c.id, out); });
  st.slides.forEach(function (s, i) { st.show(i, true); if (st.reveal) st.reveal(); s.getBoundingClientRect(); checkCard(s, "player#" + st.keys[i], out); });
  st.show(0, true);
  done(out);
})();
