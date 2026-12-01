// Runs an extractor-style script ("(function(ctx){...})") against an HTML fixture in jsdom.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

function run(scriptName, fixture, url, ctx) {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures', fixture), 'utf8');
  const dom = new JSDOM(html, { url, runScripts: 'outside-only' });
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', scriptName), 'utf8');
  const result = dom.window.eval('(' + src + ')(' + JSON.stringify(ctx || {}) + ')');
  // Round-trip through JSON exactly as Android's evaluateJavascript does.
  return { result: JSON.parse(JSON.stringify(result)), dom };
}
module.exports = { run };
