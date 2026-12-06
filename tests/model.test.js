'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const model = require('../app.js');
const { INDICATORS, CORE, CONTEXT, BANDS, scoreFromAnchors, anchorsAreMonotone, bandFor } = model;

const snapshot = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'fred-snapshot.json'), 'utf8'));

test('every indicator series id resolves in the snapshot', () => {
  for (const ind of INDICATORS) {
    const series = snapshot.series[ind.series];
    assert.ok(series, `${ind.id}: series ${ind.series} missing from data/fred-snapshot.json`);
    assert.ok(Array.isArray(series.observations) && series.observations.length > 0,
      `${ind.id}: series ${ind.series} has no observations`);
  }
});

test('weights sum to exactly 1.00 over the scored legs', () => {
  const total = CORE.reduce((s, i) => s + i.weight, 0);
  assert.ok(Math.abs(total - 1) < 1e-9, `weights sum to ${total}, expected 1`);
  for (const c of CONTEXT) assert.equal(c.weight, 0, `${c.id} is context and must not carry weight`);
});

test('anchor tables are monotone and stay inside 0-100', () => {
  for (const ind of INDICATORS) {
    assert.ok(anchorsAreMonotone(ind.anchors), `${ind.id}: anchors are not monotone in the raw value`);
    for (const [, score] of ind.anchors) {
      assert.ok(score >= 0 && score <= 100, `${ind.id}: anchor score ${score} outside 0-100`);
    }
  }
});

test('scoring is monotone across the whole range of every indicator', () => {
  for (const ind of INDICATORS) {
    const lo = ind.anchors[0];
    const hi = ind.anchors[ind.anchors.length - 1];
    const step = (hi[0] - lo[0]) / 200;
    let prev = null;
    const rising = hi[1] > lo[1];
    for (let v = lo[0] - step * 10; v <= hi[0] + step * 10; v += step) {
      const s = scoreFromAnchors(v, ind.anchors);
      assert.ok(s >= 0 && s <= 100, `${ind.id}: score ${s} out of range at ${v}`);
      if (prev != null) {
        if (rising) assert.ok(s >= prev - 1e-9, `${ind.id}: score fell while the raw value rose at ${v}`);
        else assert.ok(s <= prev + 1e-9, `${ind.id}: score rose while the raw value rose at ${v}`);
      }
      prev = s;
    }
  }
});

test('scoreFromAnchors interpolates and clamps', () => {
  const anchors = [[0, 0], [10, 50], [20, 100]];
  assert.equal(scoreFromAnchors(-5, anchors), 0);
  assert.equal(scoreFromAnchors(0, anchors), 0);
  assert.equal(scoreFromAnchors(5, anchors), 25);
  assert.equal(scoreFromAnchors(15, anchors), 75);
  assert.equal(scoreFromAnchors(20, anchors), 100);
  assert.equal(scoreFromAnchors(99, anchors), 100);
  assert.equal(scoreFromAnchors(null, anchors), null);
  assert.equal(scoreFromAnchors(NaN, anchors), null);

  const falling = [[0, 100], [10, 0]];
  assert.equal(scoreFromAnchors(2.5, falling), 75);
});

test('bands tile 0-100 with no gap and no overlap', () => {
  assert.equal(BANDS[0].from, 0);
  for (let i = 1; i < BANDS.length; i += 1) assert.equal(BANDS[i].from, BANDS[i - 1].to);
  assert.ok(BANDS[BANDS.length - 1].to > 100);
  assert.equal(bandFor(0).key, BANDS[0].key);
  assert.equal(bandFor(100).key, BANDS[BANDS.length - 1].key);
  assert.equal(bandFor(34.99).key, 'severe');
  assert.equal(bandFor(35).key, 'stressed');
  assert.equal(bandFor(60).key, 'watch');
  assert.equal(bandFor(80).key, 'healthy');
});

test('snapshot series are ordered, numeric and dated', () => {
  for (const [id, series] of Object.entries(snapshot.series)) {
    assert.ok(series.observations.length > 0, `${id}: empty`);
    let prev = '';
    for (const [d, v] of series.observations) {
      assert.match(d, /^\d{4}-\d{2}-\d{2}$/, `${id}: bad date ${d}`);
      assert.ok(Number.isFinite(v), `${id}: bad value at ${d}`);
      assert.ok(d > prev, `${id}: dates out of order at ${d}`);
      prev = d;
    }
  }
});

test('derived series carry their method and inputs', () => {
  const derived = ['NIM_ALLBANKS', 'ROA_ALLBANKS', 'SLOOS_AVG', 'TOTBKCR_YOY', 'TOTBKCR_YOY_Q',
    'DPSACBW027SBOG_YOY', 'DPSACBW027SBOG_YOY_Q', 'STLFSI4_Q', 'BAMLH0A0HYM2_Q'];
  for (const id of derived) {
    const s = snapshot.series[id];
    assert.ok(s, `${id} missing`);
    assert.ok(Array.isArray(s.derivedFrom) && s.derivedFrom.length > 0, `${id}: no derivedFrom`);
    assert.ok(s.method && s.method.length > 10, `${id}: no method note`);
  }
});

test('composite is the weighted mean of the scored legs and sits in 0-100', () => {
  const scores = model.computeScores(snapshot);
  assert.ok(scores.composite >= 0 && scores.composite <= 100, `composite ${scores.composite}`);
  const core = scores.rows.filter((r) => r.type === 'core' && r.score != null);
  const manual = core.reduce((s, r) => s + r.weight * r.score, 0) /
    core.reduce((s, r) => s + r.weight, 0);
  assert.ok(Math.abs(scores.composite - manual) < 0.05, `composite ${scores.composite} vs ${manual}`);
  assert.equal(scores.coverage, core.length + '/' + model.CORE.length);
  assert.equal(model.CORE.length, 9, 'the reviewed set has nine scored legs');
  assert.ok(scores.band && scores.band.label, 'no band');
});

test('history uses only the legs a vintage actually published', () => {
  const fake = {
    vintages: ['2020-03-31', '2020-06-30'],
    values: { DRALACBS: { '2020-03-31': 1.0, '2020-06-30': 1.2 } },
    derived: {},
  };
  const out = model.buildHistory(fake);
  assert.equal(out.length, 2);
  assert.equal(out[0].coverage, 1);
  assert.equal(out[0].total, 9);
  assert.equal(out[0].score, Math.round(scoreFromAnchors(1.0, INDICATORS.find((i) => i.id === 'delinquency').anchors) * 10) / 10);
});
