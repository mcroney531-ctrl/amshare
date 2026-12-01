const test = require('node:test');
const assert = require('node:assert');
const { run } = require('./run');

const { result } = run('sanitizer.js', 'desktop-combo.html',
  'https://www.amazon.com/dp/B0EXAMPLE1?keywords=secret', { mode: 'desktop', capturedAt: '2026-12-01T10:00:00' });
const html = result.html;

test('removes scripts, meta, comments and site chrome', () => {
  assert.ok(!/<script/i.test(html));
  assert.ok(!/<meta/i.test(html));
  assert.ok(!/dp-web-7/.test(html));
  assert.ok(!/Hello, Sign in/.test(html));
  assert.ok(!/Your Account/.test(html));
  assert.ok(!/133-1234567/.test(html));
});

test('removes location, search terms, tokens and e-mail', () => {
  assert.ok(!/Springfield/.test(html));
  assert.ok(!/62704/.test(html));
  assert.ok(!/secret/.test(html));
  assert.ok(!/hJk3lMn4oP5qR6/.test(html));
  assert.ok(!/someone@example\.com/.test(html));
  assert.ok(!/onclick|data-a-dynamic-image/.test(html));
});

test('keeps structure needed to develop the extractor', () => {
  assert.ok(html.includes('id="productTitle"'));
  assert.ok(html.includes('$399.99'));
  assert.ok(html.includes('value="B0EXAMPLE1"'));
  assert.ok(html.includes('rel="canonical"'));
  assert.ok(html.includes('https://m.media-amazon.com/images/I/71abcdEFGHijklMNOP._AC_SL1500_.jpg'));
  assert.ok(html.includes('href="https://www.amazon.com/Example-Printer-Combo/dp/B0EXAMPLE1"'));
});

test('sanitised output still extracts the same product', () => {
  const fs = require('fs'), path = require('path');
  const tmp = path.join(__dirname, 'fixtures', '.sanitised-tmp.html');
  fs.writeFileSync(tmp, html);
  try {
    const { result: { data } } = run('extractor.js', '.sanitised-tmp.html', 'https://www.amazon.com/dp/B0EXAMPLE1', {});
    assert.equal(data.price, '$399.99');
    assert.equal(data.title, 'Example 3D Printer Combo, Multicolor System');
    assert.equal(data.selectedVariant[0].value, 'Combo with multicolor system');
  } finally { fs.unlinkSync(tmp); }
});
