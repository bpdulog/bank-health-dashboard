'use strict';

/**
 * Renders the page's real app.js against the real data files with a small DOM
 * stub, so a broken template string or a missing field fails here instead of
 * in the browser. Chart.js is replaced by a recorder; everything else in the
 * render path (gauge, KPIs, cards, tables, history) runs for real.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function el(id) {
  return {
    id,
    innerHTML: '',
    textContent: '',
    hidden: id === 'load-error',
    style: {},
    attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    addEventListener() {},
    getContext() { return {}; },
  };
}

const nodes = new Map();
const documentStub = {
  documentElement: el('html'),
  getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, el(id));
    return nodes.get(id);
  },
  addEventListener(type, fn) { if (type === 'DOMContentLoaded') documentStub.ready = fn; },
  createElement(tag) { return el(tag); },
};

const charts = [];
globalThis.document = documentStub;
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '#123456' });
globalThis.window = { matchMedia: () => ({ matches: false }) };
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.Chart = function Chart(ctx, config) {
  this.config = config;
  this.destroy = () => {};
  charts.push(config);
};
globalThis.fetch = (url) => {
  const file = path.join(ROOT, String(url));
  try {
    const body = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  } catch (err) {
    return Promise.resolve({ ok: false, status: 404, json: () => Promise.reject(err) });
  }
};

const model = require('../app.js');

test('the page renders against the real data without throwing', async () => {
  assert.ok(typeof documentStub.ready === 'function', 'app.js did not register a DOMContentLoaded handler');
  documentStub.ready();
  await new Promise((resolve) => setTimeout(resolve, 300));

  const gauge = documentStub.getElementById('gauge');
  assert.match(gauge.innerHTML, /g-score/, 'gauge drew nothing');
  assert.match(gauge.innerHTML, />\d+</, 'gauge shows no number');

  const banner = documentStub.getElementById('load-error');
  assert.equal(banner.hidden, true, 'the error banner was shown: ' + banner.textContent);
});

test('the rendered numbers match the model', async () => {
  const snapshot = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'fred-snapshot.json'), 'utf8'));
  const expected = model.computeScores(snapshot);

  const gauge = documentStub.getElementById('gauge');
  const shown = Number((gauge.innerHTML.match(/g-score">(\d+)</) || [])[1]);
  assert.equal(shown, Math.round(expected.composite), `gauge shows ${shown}, model says ${expected.composite}`);

  const kpis = documentStub.getElementById('kpis').innerHTML;
  assert.match(kpis, /Sector health/);
  assert.match(kpis, /Weakest leg/);

  const weights = documentStub.getElementById('weights-table').innerHTML;
  for (const ind of model.INDICATORS) {
    assert.ok(weights.includes(ind.series), `${ind.series} missing from the weights table`);
  }
  assert.match(weights, /Total/);

  const cards = documentStub.getElementById('indicator-grid').innerHTML;
  assert.equal((cards.match(/class="ind-card"/g) || []).length, model.CORE.length);

  const ctx = documentStub.getElementById('context-grid').innerHTML;
  assert.equal((ctx.match(/class="ind-card is-context"/g) || []).length, model.CONTEXT.length);

  assert.equal(documentStub.getElementById('load-error').hidden, true);
  assert.ok(charts.length >= 1, 'no chart was built');
});
