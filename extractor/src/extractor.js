/*
 * Product Bridge — Amazon extractor (Phase 0 spike).
 *
 * This file is a single function expression. The host evaluates it as
 *   (<this file>)(ctx)
 * where ctx = { sharedUrl, mode, capturedAt }.
 * It reads the rendered DOM only, never modifies it, and returns a plain
 * JSON-serialisable object: { data, diagnostics, markdown }.
 *
 * Integrity rules (see plan §5):
 *   - never invent values: missing fields stay null and produce a warning
 *   - prices only come from the main buy-box containers, never from
 *     recommendation/comparison widgets
 *   - "not on page" (e.g. currently unavailable) is distinguished from
 *     "extraction failed"
 */
(function (ctx) {
  'use strict';
  ctx = ctx || {};
  var doc = document;
  var warnings = [];
  var diag = { selectorsMatched: {} };

  // ---------- helpers ----------
  function clean(s) {
    return (s || '').replace(/[‎‏‪-‮]/g, '')
      .replace(/[\s ]+/g, ' ').trim();
  }
  function txt(el) { return el ? clean(el.textContent) : ''; }
  function isHidden(el) {
    return !!(el && el.closest && el.closest('.aok-hidden, [hidden], .a-hidden'));
  }
  // Containers that hold OTHER products. Nothing is read from inside these.
  var FOREIGN = [
    '[id*="omparison"]', '[id*="sims"]', '[id*="Sims"]', '[data-feature-name*="sims"]',
    '[id*="sponsored"]', '[id*="Sponsored"]', '[id*="sp_detail"]', '.a-carousel-container',
    '[id*="rhf"]', '[id*="similarities"]', '[id*="purchase-sims"]', '[id*="session-sims"]',
    '[id*="day0-sims"]', '[id*="ad-feedback"]', '[id*="HLCX"]', '[data-cel-widget*="sims"]'
  ].join(',');
  function isForeign(el) { return !!(el && el.closest && el.closest(FOREIGN)); }
  function q(sel, root) {
    try { return (root || doc).querySelector(sel); } catch (e) { return null; }
  }
  function qa(sel, root) {
    try { return Array.prototype.slice.call((root || doc).querySelectorAll(sel)); } catch (e) { return []; }
  }
  // First non-empty match among selectors; records which selector won.
  function firstText(field, selectors, opts) {
    opts = opts || {};
    for (var i = 0; i < selectors.length; i++) {
      var els = qa(selectors[i]);
      for (var j = 0; j < els.length; j++) {
        var el = els[j];
        if (isForeign(el)) continue;
        if (!opts.allowHidden && isHidden(el)) continue;
        var v = opts.attr ? clean(el.getAttribute(opts.attr)) : txt(el);
        if (v) { diag.selectorsMatched[field] = selectors[i]; return v; }
      }
    }
    return null;
  }
  function uniq(arr) {
    var seen = {}, out = [];
    arr.forEach(function (x) { var k = x.toLowerCase(); if (x && !seen[k]) { seen[k] = 1; out.push(x); } });
    return out;
  }
  function asinFrom(url) {
    var m = /\/(?:dp|gp\/product|gp\/aw\/d|d)\/([A-Z0-9]{10})(?=[\/?#]|$)/i.exec(url || '');
    return m ? m[1].toUpperCase() : null;
  }

  // ---------- page state ----------
  var page = {
    url: location.origin + location.pathname, // query strings can hold search terms
    host: location.host,
    htmlClass: clean(doc.documentElement.className).slice(0, 200),
    layout: /\ba-mobile\b/.test(doc.documentElement.className) ? 'mobile'
      : (/\ba-desktop\b/.test(doc.documentElement.className) ? 'desktop' : 'unknown'),
    captcha: !!(q('form[action*="validateCaptcha"]') ||
      /enter the characters you see|type the characters you see|not a robot/i.test(txt(doc.body).slice(0, 3000))),
    readyState: doc.readyState
  };

  // ---------- identity ----------
  var canonEl = q('link[rel="canonical"]');
  var canonicalHref = canonEl ? canonEl.getAttribute('href') : null;
  var asinSources = {
    sharedUrl: asinFrom(ctx.sharedUrl),
    pageUrl: asinFrom(location.href),
    canonical: asinFrom(canonicalHref),
    input: (function () {
      var el = q('input#ASIN') || q('input[name="ASIN"]') || q('input[name="asin"]');
      return el ? clean(el.value || el.getAttribute('value')).toUpperCase() || null : null;
    })(),
    dataAsin: (function () {
      var el = q('#dp[data-asin]') || q('#ppd[data-asin]') || q('[data-csa-c-asin]');
      if (!el) return null;
      return clean(el.getAttribute('data-asin') || el.getAttribute('data-csa-c-asin')).toUpperCase() || null;
    })()
  };
  var asinVals = uniq(Object.keys(asinSources).filter(function (k) { return k !== 'sharedUrl'; })
    .map(function (k) { return asinSources[k]; }).filter(Boolean));
  var asin = asinSources.input || asinSources.pageUrl || asinSources.canonical || asinSources.dataAsin || null;
  if (asinVals.length > 1) warnings.push('Product ID differs between page sources (' + asinVals.join(', ') + '); using ' + asin + '.');
  if (asinSources.sharedUrl && asin && asinSources.sharedUrl !== asin)
    warnings.push('The shared link pointed at ' + asinSources.sharedUrl + ' but the page shows ' + asin + ' (Amazon may have redirected to a different variant).');
  var canonicalUrl = asin ? 'https://www.amazon.com/dp/' + asin : null;

  var title = firstText('title', ['#productTitle', '#title', '#title_feature_div h1', 'h1#title']);

  // ---------- price ----------
  var CORE = [
    '#corePriceDisplay_desktop_feature_div', '#corePrice_desktop', '#corePrice_mobile_feature_div',
    '#corePrice_feature_div', '#apex_desktop', '#apex_mobile_feature_div', '#apex_offerDisplay_mobile',
    '#apex_offerDisplay_desktop', '#price_inside_buybox', '#newBuyBoxPrice', '#tp_price_block_total_price_ww',
    '#priceblock_ourprice', '#priceblock_dealprice', '#priceblock_saleprice', '#buybox', '#buyBoxAccordion',
    '#qualifiedBuybox', '#exports_desktop_qualifiedBuybox'
  ];
  function priceText(el) {
    var off = q('.a-offscreen', el);
    var v = off ? txt(off) : '';
    if (!v) {
      var sym = txt(q('.a-price-symbol', el)), whole = txt(q('.a-price-whole', el)), frac = txt(q('.a-price-fraction', el));
      if (whole) v = sym + whole.replace(/[.\s]+$/, '') + (frac ? '.' + frac : '');
    }
    if (!v && /\d/.test(txt(el)) && el.id && /priceblock|price_inside|newBuyBoxPrice/.test(el.id)) v = txt(el);
    return v || null;
  }
  var candidates = [], seenEl = [];
  CORE.forEach(function (sel) {
    qa(sel).forEach(function (box) {
      if (isForeign(box)) return;
      var priceEls = qa('.a-price', box);
      if (!priceEls.length && /priceblock|price_inside|newBuyBoxPrice/.test(sel)) priceEls = [box];
      priceEls.forEach(function (p) {
        if (seenEl.indexOf(p) >= 0 || isForeign(p)) return;
        seenEl.push(p);
        var v = priceText(p);
        if (!v) return;
        var kind = 'other';
        if (p.closest('.priceToPay, .apexPriceToPay, .reinventPricePriceToPayMargin')) kind = 'priceToPay';
        else if (p.closest('.basisPrice') || p.getAttribute('data-a-strike') === 'true' || p.classList.contains('a-text-price')) kind = 'basis';
        else if (p.closest('.a-price-range')) kind = 'range';
        else if (p.closest('[id*="unitPrice"], .pricePerUnit')) kind = 'unit';
        candidates.push({ container: sel, kind: kind, text: v, hidden: isHidden(p) });
      });
    });
  });
  diag.priceCandidates = candidates;
  var visible = candidates.filter(function (c) { return !c.hidden; });
  var toPay = uniq(visible.filter(function (c) { return c.kind === 'priceToPay'; }).map(function (c) { return c.text; }));
  var range = q('.a-price-range', q('#corePriceDisplay_desktop_feature_div') || q('#corePrice_desktop') || q('#corePrice_mobile_feature_div') || doc.createElement('div'));
  var price = null, priceStatus;
  if (toPay.length) {
    price = toPay[0];
    priceStatus = 'found';
    if (toPay.length > 1) warnings.push('More than one "price to pay" shown in the buy box (' + toPay.join(', ') + '); using the first.');
  } else if (range && !isForeign(range)) {
    price = txt(range);
    priceStatus = 'range';
    warnings.push('Amazon shows a price range, which usually means no specific variant is selected.');
  } else {
    var fallback = uniq(visible.filter(function (c) { return c.kind === 'other'; }).map(function (c) { return c.text; }));
    if (fallback.length === 1) {
      price = fallback[0];
      priceStatus = 'found-unlabelled';
      warnings.push('Price taken from the buy box but not explicitly marked as the price to pay; verify it.');
    }
  }
  var listPrice = (function () {
    var b = visible.filter(function (c) { return c.kind === 'basis'; }).map(function (c) { return c.text; });
    b = uniq(b).filter(function (x) { return x !== price; });
    return b.length ? b[0] : null;
  })();
  var savings = firstText('savings', ['#corePriceDisplay_desktop_feature_div .savingsPercentage', '#corePrice_mobile_feature_div .savingsPercentage', '#apex_mobile_feature_div .savingsPercentage', '.savingsPercentage']);
  var currency = price ? (/^\s*([^\d\s.,-]+)/.exec(price) || [])[1] || null : null;
  if (currency === '$') currency = 'USD ($)';

  // ---------- availability ----------
  var availability = firstText('availability', ['#availability span', '#availability', '#availability_feature_div', '#outOfStock .a-color-price', '#outOfStock']);
  var unavailable = /currently unavailable|out of stock|unavailable/i.test(availability || '') || !!q('#outOfStock');
  if (!price) {
    priceStatus = unavailable ? 'not-shown-unavailable' : (q('#buybox-see-all-buying-choices, #buybox-see-all-buying-choices-announce, [id*="see-all-buying"]') ? 'not-shown-see-buying-options' : 'not-found');
    if (priceStatus === 'not-found') warnings.push('No price found in the buy box (extraction failure or a page layout the extractor does not know yet).');
    else warnings.push('No price displayed on the page (' + (unavailable ? 'listing says unavailable' : 'only "See all buying options"') + ').');
  }

  // ---------- promotions ----------
  var promos = [];
  ['[id^="couponText"]', '#couponBadgeRegularVpc', '#vpcButton', '#promoPriceBlockMessage_feature_div',
    '.promoPriceBlockMessage', '#applicable_promotion_list_sec', '#dealBadge_feature_div', '#dealBadgeSupportingText',
    '[id*="couponFeature"]', '#mobilePromotionBadges_feature_div'
  ].forEach(function (sel) {
    qa(sel).forEach(function (el) {
      if (isForeign(el) || isHidden(el)) return;
      var v = txt(el).replace(/\b(Terms|Shop items|Details)\b.*$/i, '').trim();
      if (v && v.length < 250) promos.push(v);
    });
  });
  promos = uniq(promos).filter(function (p, i, arr) {
    // drop entries fully contained in a longer one
    return !arr.some(function (o, j) { return j !== i && o.length > p.length && o.indexOf(p) >= 0; });
  });

  // ---------- variant ----------
  var variants = [];
  qa('#twister [id^="variation_"], #twister_feature_div [id^="variation_"]').forEach(function (row) {
    if (isForeign(row)) return;
    var label = txt(q('.a-form-label', row)).replace(/:$/, '');
    var val = txt(q('.selection', row));
    if (!val) {
      var sel = q('.swatchSelect [title], .a-button-selected [title]', row);
      if (sel) val = clean(sel.getAttribute('title')).replace(/^Click to select\s*/i, '');
      else val = txt(q('.swatchSelect .a-button-text, .a-button-selected .a-button-text', row));
      if (!val) { var dd = q('select option[selected]', row); val = dd ? txt(dd) : ''; }
    }
    if (label || val) variants.push({ dimension: label || row.id.replace(/^variation_/, ''), value: val || null, source: 'twister' });
  });
  if (!variants.length) {
    qa('[id^="inline-twister-row-"]').forEach(function (row) {
      if (isForeign(row)) return;
      var dimId = row.id.replace(/^inline-twister-row-/, '');
      var label = txt(q('[id^="inline-twister-dim-title-"] .a-text-bold, .inline-twister-dim-title-label, [id^="inline-twister-dim-title-"]', row)).replace(/:.*$/, '');
      var val = txt(q('[id^="inline-twister-expanded-dimension-text-"]', row)) ||
        txt(q('.inline-twister-dim-title-value', row)) ||
        txt(q('.a-button-selected .swatch-title-text-display, [aria-checked="true"] .swatch-title-text-display, .a-button-selected .a-button-text', row));
      variants.push({ dimension: label || dimId, value: val || null, source: 'inline-twister' });
    });
  }
  if (!variants.length) {
    // Mobile "Style: X" style labels
    qa('#twister-plus-inline-twister-card .a-row, #mobileTwister .a-row').forEach(function (row) {
      var m = /^([A-Za-z ]{2,30}):\s*(.+)$/.exec(txt(row));
      if (m && m[2].length < 120) variants.push({ dimension: m[1], value: m[2], source: 'mobile-label' });
    });
  }
  variants.forEach(function (v) {
    if (!v.value) warnings.push('Variant dimension "' + v.dimension + '" found but no selected value identified.');
  });
  var hasTwister = !!q('#twister, #twister_feature_div, [id^="inline-twister-row-"], #twister-plus-inline-twister-card');
  if (hasTwister && !variants.length) warnings.push('Page has variant options but the selected configuration could not be identified.');

  // ---------- rating ----------
  var ratingRaw = firstText('rating', ['#acrPopover'], { attr: 'title' }) ||
    firstText('rating', ['#acrPopover .a-icon-alt', '#averageCustomerReviews .a-icon-alt', '[data-hook="rating-out-of-text"]', '#acrMobileRating .a-icon-alt', '.cm-cr-review-stars-text .a-icon-alt'], { allowHidden: true });
  var rm = /([\d.,]+)\s*out of\s*5/i.exec(ratingRaw || '');
  var rating = rm ? rm[1].replace(',', '.') : null;
  var countRaw = firstText('reviewCount', ['#acrCustomerReviewText', '[data-hook="total-review-count"]', '#acrCustomerReviewLink', '#averageCustomerReviews_feature_div [id*="ReviewText"]'], { allowHidden: true });
  var cm = /([\d][\d,.]*)\s*(global\s+)?(ratings?|reviews?)/i.exec(countRaw || '') || /^\(?([\d][\d,.]*)\)?$/.exec(countRaw || '');
  var reviewCount = cm ? cm[1] : null;

  // ---------- bullets ----------
  var bullets = [];
  ['#feature-bullets li', '#featurebullets_feature_div li', '#productFactsDesktopExpander ul li', '#productFactsMobile_feature_div ul li'].forEach(function (sel) {
    if (bullets.length) return;
    qa(sel).forEach(function (li) {
      if (isHidden(li) || isForeign(li)) return;
      var v = txt(q('.a-list-item', li) || li);
      if (v && v.length > 2) bullets.push(v);
    });
    if (bullets.length) diag.selectorsMatched.bullets = sel;
  });
  bullets = uniq(bullets);

  // ---------- specifications ----------
  var SKIP_KEYS = /^(customer reviews|best sellers rank|asin)$/i;
  var specMap = {}, specs = [], dupes = 0, conflicts = 0;
  function addSpec(k, v, source) {
    k = clean(k).replace(/\s*[:‏‎]+\s*$/, '').replace(/^[:\s]+/, '');
    v = clean(v).replace(/^[:\s]+/, '');
    if (!k || !v || k.length > 80 || SKIP_KEYS.test(k)) return;
    if (v.length > 400) v = v.slice(0, 400) + '…';
    var key = k.toLowerCase();
    if (specMap[key]) {
      if (specMap[key].some(function (x) { return x.toLowerCase() === v.toLowerCase(); })) { dupes++; return; }
      conflicts++; specMap[key].push(v);
      specs.push({ key: k, value: v, source: source, conflict: true });
      return;
    }
    specMap[key] = [v];
    specs.push({ key: k, value: v, source: source });
  }
  var specTables = ['#productOverview_feature_div table', '#poExpander table', '#productDetails_techSpec_section_1',
    '#productDetails_techSpec_section_2', '#technicalSpecifications_section_1', '#productDetails_detailBullets_sections1',
    '#prodDetails table', '#tech table', '#productDetails_feature_div table', 'table.prodDetTable', 'table.a-keyvalue'];
  var seenTables = [];
  specTables.forEach(function (sel) {
    qa(sel).forEach(function (table) {
      if (seenTables.indexOf(table) >= 0 || isForeign(table)) return;
      seenTables.push(table);
      qa('tr', table).forEach(function (tr) {
        var th = q('th', tr), tds = qa('td', tr);
        if (th && tds.length) addSpec(txt(th), txt(tds[tds.length - 1]), sel);
        else if (tds.length >= 2) addSpec(txt(tds[0]), txt(tds[tds.length - 1]), sel);
      });
    });
  });
  qa('#detailBullets_feature_div li, #detailBulletsWrapper_feature_div li').forEach(function (li) {
    if (isForeign(li)) return;
    var b = q('.a-text-bold', li);
    if (!b) return;
    var k = txt(b), all = txt(li);
    addSpec(k, all.slice(all.indexOf(k) + k.length), 'detailBullets');
  });
  qa('.product-facts-detail').forEach(function (row) {
    if (isForeign(row)) return;
    addSpec(txt(q('.a-col-left', row)), txt(q('.a-col-right', row)), 'productFacts');
  });
  diag.specDuplicatesRemoved = dupes;
  if (conflicts) warnings.push(conflicts + ' specification(s) appear on the page with different values; both values are listed.');

  // ---------- box contents ----------
  var inBox = uniq(qa('#whatsInTheBoxDeck li, #witb-content-list li, [id*="whatsInTheBox"] li').filter(function (el) { return !isForeign(el); }).map(txt).filter(Boolean));

  // ---------- seller / shipping ----------
  var soldBy = firstText('soldBy', ['#merchantInfoFeature_feature_div .offer-display-feature-text', '#sellerProfileTriggerId', '#merchant-info']);
  var shipsFrom = firstText('shipsFrom', ['#fulfillerInfoFeature_feature_div .offer-display-feature-text']);
  var delivery = firstText('delivery', ['[id*="PRIMARY_DELIVERY_MESSAGE"]', '#deliveryBlockMessage', '#mir-layout-DELIVERY_BLOCK']);
  if (delivery) delivery = delivery.replace(/Deliver(?:ing)? to\b.*$/i, '').slice(0, 160).trim() || null;

  // ---------- reviews (best effort, secondary) ----------
  var reviewSummary = firstText('reviewSummary', ['[data-hook="cr-insights-widget-summary"]', '#product-summary p', '#product-summary']);
  if (reviewSummary && reviewSummary.length > 900) reviewSummary = reviewSummary.slice(0, 900) + '…';
  var reviews = qa('[data-hook="review"]').filter(function (r) { return !isForeign(r); }).slice(0, 3).map(function (r) {
    var stars = txt(q('[data-hook="review-star-rating"] .a-icon-alt, [data-hook="cmps-review-star-rating"] .a-icon-alt, .a-icon-star .a-icon-alt', r));
    var tEl = q('[data-hook="review-title"]', r);
    var t = tEl ? txt(qa('span', tEl).slice(-1)[0] || tEl) : '';
    t = t.replace(/^[\d.]+ out of 5 stars\s*/i, '');
    var body = txt(q('[data-hook="review-body"]', r)).replace(/Read more$/i, '').trim();
    if (body.length > 400) body = body.slice(0, 400) + '…';
    var sm = /([\d.]+) out of 5/.exec(stars);
    return { stars: sm ? sm[1] : null, title: t || null, body: body || null };
  }).filter(function (r) { return r.body || r.title; });

  // ---------- missing-field warnings ----------
  if (!title) warnings.push('Product title not found.');
  if (!asin) warnings.push('Product ID (ASIN) not found; this may not be a product page.');
  if (!rating) warnings.push('Star rating not found.');
  if (!bullets.length) warnings.push('"About this item" bullets not found.');
  if (!specs.length) warnings.push('No specification table found.');
  if (page.captcha) warnings.unshift('Amazon is showing a robot check (CAPTCHA) instead of the product.');

  var data = {
    source: 'Amazon',
    sharedUrl: ctx.sharedUrl || null,
    canonicalUrl: canonicalUrl,
    asin: asin,
    capturedAt: ctx.capturedAt || new Date().toISOString(),
    viewMode: ctx.mode || null,
    title: title,
    price: price, priceStatus: priceStatus, currency: currency,
    listPrice: listPrice, savings: savings, promotions: promos,
    selectedVariant: variants,
    rating: rating, reviewCount: reviewCount,
    availability: availability,
    soldBy: soldBy, shipsFrom: shipsFrom, delivery: delivery,
    aboutThisItem: bullets,
    specifications: specs,
    inTheBox: inBox,
    reviewSummary: reviewSummary,
    reviewExcerpts: reviews,
    warnings: warnings
  };
  diag.asinSources = asinSources;
  diag.page = page;
  diag.counts = { bullets: bullets.length, specs: specs.length, priceCandidates: candidates.length, reviews: reviews.length };

  // ---------- markdown ----------
  // Page text is untrusted: flatten newlines and neutralise leading markdown structure.
  function md(s) { return clean(String(s)).replace(/^(?:[#>*+|]+|-(?!\d))\s*/, '').replace(/([`])/g, '\\$1'); }
  var L = [];
  L.push('# Product — ' + (title ? md(title) : '(title not found)'));
  L.push('');
  L.push('Source: Amazon product listing (signed-out ' + (ctx.mode || 'mobile') + ' view)');
  if (canonicalUrl) L.push('URL: ' + canonicalUrl);
  if (asin) L.push('ASIN: ' + asin);
  L.push('Captured: ' + data.capturedAt);
  L.push('');
  L.push('**Displayed price:** ' + (price ? md(price) + (priceStatus === 'range' ? ' (range — no variant selected)' : '') :
    (priceStatus === 'not-shown-unavailable' ? 'not shown (listing unavailable)' :
      priceStatus === 'not-shown-see-buying-options' ? 'not shown (only "See all buying options")' : 'not captured')));
  if (listPrice) L.push('**List / typical price:** ' + md(listPrice) + (savings ? ' (' + md(savings) + ')' : ''));
  if (promos.length) L.push('**Promotions shown:** ' + promos.map(md).join('; ') + ' — conditional, not included in the displayed price');
  if (variants.length) L.push('**Selected configuration:** ' + variants.map(function (v) { return md(v.dimension) + ': ' + (v.value ? md(v.value) : '(not identified)'); }).join('; '));
  else L.push('**Selected configuration:** ' + (hasTwister ? 'not identified' : 'no variant options on page'));
  L.push('**Rating:** ' + (rating ? rating + '/5' + (reviewCount ? ' (' + reviewCount + ' ratings)' : '') : 'not captured'));
  if (availability) L.push('**Availability:** ' + md(availability));
  if (soldBy || shipsFrom) L.push('**Ships from / sold by:** ' + md(shipsFrom || '?') + ' / ' + md(soldBy || '?'));
  if (bullets.length) { L.push(''); L.push('## About This Item'); L.push(''); bullets.forEach(function (b) { L.push('- ' + md(b)); }); }
  if (specs.length) { L.push(''); L.push('## Specifications'); L.push(''); specs.forEach(function (s) { L.push('- ' + md(s.key) + ': ' + md(s.value)); }); }
  if (inBox.length) { L.push(''); L.push('## In the Box'); L.push(''); inBox.forEach(function (b) { L.push('- ' + md(b)); }); }
  if (reviewSummary || reviews.length) {
    L.push(''); L.push('## Customer Reviews (excerpts, customer-written)'); L.push('');
    if (reviewSummary) { L.push('Amazon summary: ' + md(reviewSummary)); L.push(''); }
    reviews.forEach(function (r) { L.push('> ' + (r.stars ? r.stars + '★ ' : '') + (r.title ? '**' + md(r.title) + '** — ' : '') + md(r.body || '')); L.push(''); });
    if (L[L.length - 1] === '') L.pop();
  }
  L.push(''); L.push('## Capture Notes'); L.push('');
  L.push('- Captured from a signed-out Amazon listing; price and availability may differ for signed-in shoppers and may have changed since capture.');
  L.push('- Listing text and reviews are seller/customer-provided content.');
  warnings.forEach(function (w) { L.push('- ' + md(w)); });

  return { data: data, diagnostics: diag, markdown: L.join('\n') + '\n' };
})
