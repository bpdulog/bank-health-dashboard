#!/usr/bin/env node
/**
 * Sanity-check the score over its own history.
 *
 * Reads the ALFRED vintage archive, rebuilds the composite exactly as the page
 * does, and prints:
 *   - how many vintages parsed, the range, mean and band mix
 *   - every stretch where the score sat below 50 ("under pressure" or worse)
 *   - the gap between the newest vintage in the archive and the live snapshot
 *
 * Run:  node scripts/backtest.mjs
 * Exits non-zero if the archive is missing or a score is out of range.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const model = require('../app.js');

const readJson = (p) => JSON.parse(fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));

let snapshot;
let history;
try {
  snapshot = readJson('data/fred-snapshot.json');
  history = readJson('data/alfred-history.json');
} catch (err) {
  console.error(`Could not read the data files: ${err.message}`);
  console.error('Run scripts/fetch_fred.py and scripts/fetch_alfred.py first.');
  process.exit(1);
}

const points = model.buildHistory(history);
if (!points.length) {
  console.error('The history archive produced no points.');
  process.exit(1);
}

const bad = points.filter((p) => !(p.score >= 0 && p.score <= 100));
if (bad.length) {
  console.error(`${bad.length} points outside 0-100, first at ${bad[0].date}`);
  process.exit(1);
}

const scores = points.map((p) => p.score);
const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
const min = points.reduce((a, b) => (b.score < a.score ? b : a));
const max = points.reduce((a, b) => (b.score > a.score ? b : a));

const bands = {};
for (const p of points) {
  const key = model.bandFor(p.score).label;
  bands[key] = (bands[key] || 0) + 1;
}

console.log(`vintages:      ${points.length} (${points[0].date} .. ${points[points.length - 1].date})`);
console.log(`mean score:    ${mean.toFixed(1)}`);
console.log(`lowest:        ${min.score.toFixed(1)} on ${min.date}`);
console.log(`highest:       ${max.score.toFixed(1)} on ${max.date}`);
console.log(`band mix:      ${Object.entries(bands).map(([k, v]) => `${k} ${v}`).join(', ')}`);
const coverage = points.map((p) => p.coverage);
console.log(`legs per point: min ${Math.min(...coverage)}, max ${Math.max(...coverage)} of ${points[0].total}`);

// Stretches at or below 49.9 -- the sector under pressure or worse.
const stretches = [];
let current = null;
for (const p of points) {
  if (p.score < 50) {
    if (!current) current = { from: p.date, to: p.date, low: p.score };
    else { current.to = p.date; current.low = Math.min(current.low, p.score); }
  } else if (current) {
    stretches.push(current);
    current = null;
  }
}
if (current) stretches.push(current);

console.log('\nStretches below 50:');
if (!stretches.length) console.log('  none');
else for (const s of stretches) console.log(`  ${s.from} .. ${s.to}  (low ${s.low.toFixed(1)})`);

const live = model.computeScores(snapshot);
const newest = points[points.length - 1];
console.log('\nLive snapshot:  ' + live.composite.toFixed(1) + ' (' + live.band.label + '), ' + live.coverage + ' legs');
console.log('Newest vintage: ' + newest.score.toFixed(1) + ', ' + newest.coverage + '/' + newest.total + ' legs');
console.log('Gap:            ' + (live.composite - newest.score).toFixed(1) + ' points');

// ---------------------------------------------------------------------------
// Reference dates: the same anchors applied to the current vintage history, so
// the numbers can be held against a known episode (GFC, SVB, today) even where
// the ALFRED archive does not reach.
// ---------------------------------------------------------------------------

function scoreAtDate(snap, iso) {
  let sum = 0;
  let w = 0;
  const used = [];
  for (const ind of model.CORE) {
    const series = snap.series[ind.series];
    if (!series) continue;
    let best = null;
    for (const [d, v] of series.observations) {
      if (d <= iso) best = v;
      else break;
    }
    if (best == null) continue;
    const score = ind.scoring(best);
    if (score == null) continue;
    sum += ind.weight * score;
    w += ind.weight;
    used.push(ind.short);
  }
  if (!w) return null;
  return { score: Math.round((sum / w) * 10) / 10, legs: used.length };
}

const REFERENCES = [
  ['2009-06-30', 'GFC trough, 2009'],
  ['2020-06-30', 'COVID shock, Q2 2020'],
  ['2023-03-31', 'SVB / regional bank stress, Q1 2023'],
  ['2025-12-31', 'late 2025'],
];

console.log('\nReference dates (current-vintage data, same anchors):');
for (const [iso, label] of REFERENCES) {
  const r = scoreAtDate(snapshot, iso);
  if (!r) { console.log(`  ${label}: no data`); continue; }
  const band = model.bandFor(r.score).label;
  console.log(`  ${iso}  ${label.padEnd(42)} ${r.score.toFixed(1).padStart(5)}  ${band}  (${r.legs}/${model.CORE.length} legs)`);
}
