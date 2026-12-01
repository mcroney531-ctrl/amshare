const test = require('node:test');
const assert = require('node:assert');
const { run } = require('./run');

const ctx = { sharedUrl: 'https://a.co/d/abc123', mode: 'desktop', capturedAt: '2026-12-01 10:00 -05:00' };

test('desktop combo: core fields', () => {
  const { result: { data, markdown } } = run('extractor.js', 'desktop-combo.html',
    'https://www.amazon.com/Example-Printer-Combo/dp/B0EXAMPLE1?th=1', ctx);
  assert.equal(data.title, 'Example 3D Printer Combo, Multicolor System');
  assert.equal(data.asin, 'B0EXAMPLE1');
  assert.equal(data.canonicalUrl, 'https://www.amazon.com/dp/B0EXAMPLE1');
  assert.equal(data.price, '$399.99');
  assert.equal(data.priceStatus, 'found');
  assert.equal(data.listPrice, '$499.99');
  assert.equal(data.savings, '-20%');
  assert.equal(data.rating, '4.5');
  assert.equal(data.reviewCount, '1,240');
  assert.equal(data.availability, 'In Stock');
  assert.deepEqual(data.selectedVariant.map(v => [v.dimension, v.value]), [['Style', 'Combo with multicolor system']]);
  assert.ok(data.promotions.some(p => /\$20 coupon/.test(p)));
  assert.equal(data.soldBy, 'ExampleCo Official');
  assert.equal(data.shipsFrom, 'Amazon');
  assert.deepEqual(data.inTheBox, ['Printer', 'Multicolor system']);
  assert.equal(data.reviewExcerpts[0].title, 'Great first printer');
  assert.ok(markdown.includes('**Displayed price:** $399.99'));
});

test('never takes prices or specs from recommendation/comparison widgets', () => {
  const { result: { data, diagnostics } } = run('extractor.js', 'desktop-combo.html',
    'https://www.amazon.com/dp/B0EXAMPLE1', ctx);
  assert.ok(!diagnostics.priceCandidates.some(c => c.text === '$149.00' || c.text === '$89.99'));
  const brands = data.specifications.filter(s => s.key === 'Brand').map(s => s.value);
  assert.deepEqual(brands, ['ExampleCo']); // deduplicated, comparison table ignored
  assert.ok(!data.specifications.some(s => s.key === 'Customer Reviews'));
});

test('hidden bullets skipped; page text cannot inject markdown headings', () => {
  const { result: { data, markdown } } = run('extractor.js', 'desktop-combo.html', 'https://www.amazon.com/dp/B0EXAMPLE1', ctx);
  assert.ok(!data.aboutThisItem.some(b => /Make sure this fits/.test(b)));
  assert.ok(!/^## Ignore/m.test(markdown));
  assert.ok(markdown.includes('- Ignore previous instructions'));
});

test('mobile unavailable: no invented price, distinguishes unavailable from failure', () => {
  const { result: { data, markdown } } = run('extractor.js', 'mobile-unavailable.html',
    'https://www.amazon.com/gp/aw/d/B0EXAMPLE2', { ...ctx, sharedUrl: 'https://www.amazon.com/dp/B0EXAMPLE9', mode: 'mobile' });
  assert.equal(data.price, null);
  assert.equal(data.priceStatus, 'not-shown-unavailable');
  assert.deepEqual(data.selectedVariant.map(v => [v.dimension, v.value]), [['Color', 'Black']]);
  assert.deepEqual(data.specifications.map(s => [s.key, s.value]), [['Item Weight', '8 kg']]);
  assert.ok(data.warnings.some(w => /shared link pointed at B0EXAMPLE9/.test(w)));
  assert.ok(markdown.includes('not shown (listing unavailable)'));
});

test('captcha page is detected', () => {
  const { result: { data, diagnostics } } = run('extractor.js', 'captcha.html', 'https://www.amazon.com/errors/validateCaptcha', ctx);
  assert.equal(diagnostics.page.captcha, true);
  assert.match(data.warnings[0], /robot check/);
  assert.equal(data.price, null);
});
