/*
 * Product Bridge — on-device HTML export sanitiser (Phase 0 spike).
 *
 * Evaluated as (<this file>)(ctx). Works on a CLONE of the rendered DOM and
 * returns { html, report }. The live page is never modified.
 *
 * Approach: allowlist, not blocklist. Anything not needed to study the page
 * structure is dropped:
 *   - all scripts, styles, iframes, meta tags, forms' hidden values, comments
 *   - site header/footer/navigation (account greeting, delivery location,
 *     search box with recent search terms)
 *   - every attribute except a small structural allowlist
 *   - query strings, fragments and /ref= tracking segments from URLs
 *   - long token-like strings, e-mail addresses and delivery-location text
 * Signed-out pages are NOT assumed to be clean.
 */
(function (ctx) {
  'use strict';
  ctx = ctx || {};
  var report = { removedElements: 0, removedAttributes: 0, clearedInputs: 0, rewrittenUrls: 0, redactedStrings: 0, removedComments: 0, bytesBefore: 0, bytesAfter: 0 };
  var root = document.documentElement.cloneNode(true);
  report.bytesBefore = root.outerHTML.length;

  function removeAll(sel) {
    var els;
    try { els = root.querySelectorAll(sel); } catch (e) { return; }
    for (var i = 0; i < els.length; i++) {
      if (els[i].parentNode) { els[i].parentNode.removeChild(els[i]); report.removedElements++; }
    }
  }

  // 1. Elements that are never needed and may carry tokens or personal data.
  removeAll('script, noscript, style, iframe, frame, frameset, object, embed, applet, template, canvas, video, audio, source, track, svg, base, meta, link:not([rel="canonical"])');
  // Site chrome: greeting, account, cart, location, search box, footer.
  removeAll('header, footer, nav, #navbar, #navbar-main, #nav-main, #nav-belt, #nav-subnav, #navFooter, #nav-ftr, [id^="nav-"], [id^="navbar"], [id^="glow"], [id*="glow-ingress"], [id*="contextualIngress"], [id*="locationBlock"], [id*="LocationBlock"], #skiplink, [id*="sign-in"], [id*="signin"], [id*="SignIn"], [id*="cookie"], [id*="Cookie"], #hmenu-container, #hmenu-canvas, [id^="hmenu"], #a-popover-root, .a-popover-preload, [id*="a-popover-content"]');
  // Forms that post account/session actions.
  removeAll('form[action*="signin"], form[action*="/ap/"], form[action*="logout"]');

  // 2. Comments.
  var walker = document.createTreeWalker(root, 128 /* SHOW_COMMENT */, null, false);
  var comments = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  comments.forEach(function (c) { c.parentNode.removeChild(c); report.removedComments++; });

  // 3. Text redaction helpers.
  var TOKEN = /[A-Za-z0-9+\/_=%\-]{32,}/g;
  var CITY_ZIP = /^(\s*)[A-Z][A-Za-z .'\-]{1,40},?\s+(?:[A-Z]{2}\s+)?\d{5}(?:-\d{4})?(\s*)$/;
  var EMAIL = /[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g;
  var LOCATION_LINE = /(Deliver(?:ing)?\s+to|Ship(?:ping)?\s+to|Delivering\s+to|Your\s+location|Update\s+location)\b[^\n]*/gi;
  function redactText(s) {
    if (!s) return s;
    var out = s.replace(EMAIL, function () { report.redactedStrings++; return '[redacted-email]'; })
      .replace(TOKEN, function (m) {
        // Only mixed letter+digit runs look like tokens; hyphenated words do not.
        if (!/\d/.test(m) || !/[A-Za-z]/.test(m) || /^[A-Za-z]+(-[A-Za-z0-9]+)+$/.test(m)) return m;
        report.redactedStrings++; return '[redacted-token]';
      })
      .replace(CITY_ZIP, function (m, a, b) { report.redactedStrings++; return a + '[redacted-location]' + b; })
      .replace(LOCATION_LINE, function (m, p1) { report.redactedStrings++; return p1 + ' [redacted-location]'; });
    return out;
  }
  var tw = document.createTreeWalker(root, 4 /* SHOW_TEXT */, null, false);
  var texts = [];
  while (tw.nextNode()) texts.push(tw.currentNode);
  texts.forEach(function (n) {
    var r = redactText(n.nodeValue);
    if (r !== n.nodeValue) n.nodeValue = r;
  });

  // 4. Attributes: allowlist only.
  var KEEP_ATTR = /^(id|class|name|type|role|rel|alt|title|href|src|colspan|rowspan|hidden|disabled|selected|checked|for|lang|dir|data-asin|data-defaultasin|data-hook|data-feature-name|data-a-strike|data-a-size|data-a-color|aria-label|aria-hidden|aria-checked|aria-selected|aria-expanded)$/i;
  var KEEP_INPUT_VALUE = /^(asin|parentasin|merchantid|isMerchantExclusive)$/i;

  function cleanUrl(v) {
    if (!v) return v;
    var raw = v.trim();
    if (/^(javascript|data|blob|intent|market):/i.test(raw)) return '#';
    var u;
    try { u = new URL(raw, 'https://www.amazon.com/'); } catch (e) { return '#'; }
    var amazonish = /(^|\.)(amazon\.com|media-amazon\.com|ssl-images-amazon\.com|a\.co|amzn\.to)$/i.test(u.hostname);
    var path = u.pathname.replace(/\/ref=[^\/]*/gi, '').replace(/;[^\/]*/g, '');
    var out = amazonish ? u.protocol + '//' + u.hostname + path : u.protocol + '//' + u.hostname + '/';
    // Long opaque path segments (session/tracking ids) are dropped; slugs and image names stay.
    out = out.replace(/\/[A-Za-z0-9+_=%]{40,}(?=\/|$)/g, function () { report.redactedStrings++; return '/[redacted]'; });
    if (out !== raw) report.rewrittenUrls++;
    return out;
  }

  var all = root.querySelectorAll('*');
  for (var i = 0; i < all.length; i++) {
    var el = all[i];
    var attrs = Array.prototype.slice.call(el.attributes);
    for (var j = 0; j < attrs.length; j++) {
      var a = attrs[j];
      if (!KEEP_ATTR.test(a.name)) { el.removeAttribute(a.name); report.removedAttributes++; continue; }
      if (a.name === 'href' || a.name === 'src') { el.setAttribute(a.name, cleanUrl(a.value)); continue; }
      var r = redactText(a.value);
      if (r !== a.value) el.setAttribute(a.name, r);
    }
    var tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'option') {
      var nm = el.getAttribute('name') || el.getAttribute('id') || '';
      // value attributes were already removed by the allowlist; restore only safe product identifiers
      if (tag === 'input' && KEEP_INPUT_VALUE.test(nm)) {
        var live = document.querySelector('input[name="' + nm.replace(/"/g, '') + '"]');
        if (live && /^[A-Z0-9]{10}$/i.test(live.value || '')) el.setAttribute('value', live.value);
      } else if (tag === 'input') {
        report.clearedInputs++;
      }
    }
    if (tag === 'textarea') { el.textContent = ''; report.clearedInputs++; }
  }

  // 5. Head: keep only <title> and canonical link.
  var head = root.querySelector('head');
  if (head) {
    Array.prototype.slice.call(head.children).forEach(function (c) {
      var t = c.tagName.toLowerCase();
      if (!(t === 'title' || (t === 'link' && c.getAttribute('rel') === 'canonical'))) { head.removeChild(c); report.removedElements++; }
    });
  }

  var html = '<!DOCTYPE html>\n<!-- Product Bridge sanitised export | mode=' + String(ctx.mode || '').replace(/[^a-z]/gi, '') +
    ' | captured=' + String(ctx.capturedAt || '').replace(/[^0-9T:\-+. ]/g, '') + ' -->\n' + root.outerHTML;
  report.bytesAfter = html.length;
  return { html: html, report: report };
})
