/*!
 * US Banking Sector Health Dashboard
 * Static vanilla JS, no build step, no API keys.
 * Data: data/fred-snapshot.json (latest vintage) and data/alfred-history.json
 * (month-end ALFRED vintages), both produced by scripts/fetch_fred.py and
 * scripts/fetch_alfred.py.
 */
(function (root) {
  'use strict';

  /* ------------------------------------------------------------------ *
   * 1. Configuration
   * ------------------------------------------------------------------ */

  const CONFIG = {
    snapshotUrl: 'data/fred-snapshot.json',
    historyUrl: 'data/alfred-history.json',
    scoreMeaning:
      'Banking sector health, 0-100. 100 means strong capital and profitability, low delinquency, ' +
      'banks loosening rather than tightening credit, a growing loan book and deposit base, and ' +
      'calm financial conditions. 0 means the opposite on every leg.',
  };

  /* Bands on the composite. `from` inclusive, `to` exclusive. */
  const BANDS = [
    { key: 'severe', from: 0, to: 35, label: 'Severe', color: '#b42318' },
    { key: 'stressed', from: 35, to: 60, label: 'Stressed', color: '#c2410c' },
    { key: 'watch', from: 60, to: 80, label: 'Watch', color: '#0f766e' },
    { key: 'healthy', from: 80, to: 100.0001, label: 'Healthy', color: '#15803d' },
  ];

  /* ------------------------------------------------------------------ *
   * 2. Indicator table
   *
   * Nine legs, weights summing to 1.00. Each entry is a row of data: swap a
   * series by editing `series`, move a threshold by editing `anchors`. The
   * scoring function is built from `anchors` just below, so nothing else
   * needs touching.
   *
   * `anchors` are [raw value, score 0-100] points: 100 at the healthy anchor,
   * 0 at the stressed one, straight line between, clipped outside. They are
   * already oriented so a higher score always means a healthier sector --
   * for delinquency, tightening and stress that means a *lower* raw value.
   *
   * `series` is the series the score reads; `displaySeries` (where present) is
   * the more frequent series shown next to it, so the card is not a quarter
   * behind the news.
   * ------------------------------------------------------------------ */

  const INDICATORS = [
    {
      id: 'nim',
      name: 'Net interest margin',
      short: 'NIM',
      series: 'NIM_ALLBANKS',
      unit: '%',
      type: 'core',
      weight: 0.10,
      precision: 2,
      anchors: [[2.5, 0], [3.0, 100]],
      about: 'Net interest income over assets, annualised: what the book earns after funding costs.',
    },
    {
      id: 'profitability',
      name: 'Return on assets',
      short: 'ROA',
      series: 'ROA_ALLBANKS',
      unit: '%',
      type: 'core',
      weight: 0.08,
      precision: 2,
      anchors: [[0.5, 0], [1.0, 100]],
      about: 'Annualised net income over assets: the earnings buffer that absorbs losses.',
    },
    {
      id: 'delinquency',
      name: 'Delinquency, all loans',
      short: 'All loans',
      series: 'DRALACBS',
      unit: '%',
      type: 'core',
      weight: 0.18,
      precision: 2,
      anchors: [[1.5, 100], [3.0, 0]],
      about: 'Share of the loan book past due or in non-accrual. Realised losses arrive after this turns.',
    },
    {
      id: 'cre',
      name: 'Delinquency, commercial real estate',
      short: 'CRE',
      series: 'DRCRELEXFACBS',
      unit: '%',
      type: 'core',
      weight: 0.10,
      precision: 2,
      anchors: [[1.0, 100], [2.5, 0]],
      about: 'CRE is the concentrated exposure that turns a slow credit cycle into a fast one for mid-sized banks.',
    },
    {
      id: 'sloos',
      name: 'Banks tightening C&I standards',
      short: 'SLOOS',
      series: 'SLOOS_AVG',
      unit: '%',
      type: 'core',
      weight: 0.12,
      precision: 1,
      anchors: [[10, 100], [50, 0]],
      about: 'Net share of banks tightening on commercial and industrial loans, averaged across small and large borrowers. Negative means loosening.',
    },
    {
      id: 'credit',
      name: 'Bank credit growth',
      short: 'Bank credit',
      series: 'TOTBKCR_YOY_Q',
      displaySeries: 'TOTBKCR_YOY',
      historySeries: 'TOTBKCR_YOY',
      unit: '% YoY',
      type: 'core',
      weight: 0.08,
      precision: 2,
      anchors: [[-2, 0], [3, 100]],
      about: 'Year-over-year change in total bank credit. A shrinking book is the clearest sign of retrenchment.',
    },
    {
      id: 'deposits',
      name: 'Deposit growth',
      short: 'Deposits',
      series: 'DPSACBW027SBOG_YOY_Q',
      displaySeries: 'DPSACBW027SBOG_YOY',
      historySeries: 'DPSACBW027SBOG_YOY',
      unit: '% YoY',
      type: 'core',
      weight: 0.14,
      precision: 2,
      anchors: [[-2, 0], [3, 100]],
      about: 'Year-over-year change in deposits: the funding base. Outflows force expensive wholesale funding.',
    },
    {
      id: 'stress',
      name: 'Financial stress index',
      short: 'Stress',
      series: 'STLFSI4_Q',
      displaySeries: 'STLFSI4',
      historySeries: 'STLFSI4',
      unit: 'index',
      type: 'core',
      weight: 0.12,
      precision: 2,
      anchors: [[0, 100], [0.5, 0]],
      about: 'St. Louis Fed Financial Stress Index: funding spreads, volatility and credit conditions. Zero is average.',
    },
    {
      id: 'hy_oas',
      name: 'High-yield credit spread',
      short: 'HY OAS',
      series: 'BAMLH0A0HYM2_Q',
      displaySeries: 'BAMLH0A0HYM2',
      historySeries: 'BAMLH0A0HYM2',
      unit: '%',
      type: 'core',
      weight: 0.08,
      precision: 2,
      anchors: [[3.0, 100], [5.0, 0]],
      about: 'The credit market\'s own price of default risk. Wider spreads mean investors are charging banks\' borrowers more.',
    },
  ];

  INDICATORS.forEach(function (ind) {
    ind.scoring = function (value) {
      return scoreFromAnchors(value, ind.anchors);
    };
  });

  const CORE = INDICATORS.filter(function (i) { return i.type === 'core'; });
  const CONTEXT = INDICATORS.filter(function (i) { return i.type === 'context'; });

  /* ------------------------------------------------------------------ *
   * 3. Model (pure functions; the tests require() this file)
   * ------------------------------------------------------------------ */

  function clamp(n, lo, hi) {
    return Math.min(hi, Math.max(lo, n));
  }

  /** Piecewise-linear map from a raw value onto 0-100 through [x, score] anchors. */
  function scoreFromAnchors(value, anchors) {
    if (value == null || !Number.isFinite(value)) return null;
    if (!Array.isArray(anchors) || anchors.length < 2) throw new Error('anchors need 2+ points');
    var first = anchors[0];
    var last = anchors[anchors.length - 1];
    if (value <= first[0]) return clamp(first[1], 0, 100);
    if (value >= last[0]) return clamp(last[1], 0, 100);
    for (var i = 1; i < anchors.length; i += 1) {
      var x0 = anchors[i - 1][0], y0 = anchors[i - 1][1];
      var x1 = anchors[i][0], y1 = anchors[i][1];
      if (value <= x1) {
        var t = (value - x0) / (x1 - x0);
        return clamp(y0 + (y1 - y0) * t, 0, 100);
      }
    }
    return clamp(last[1], 0, 100);
  }

  /** True when anchors rise in raw value and the score moves one way only. */
  function anchorsAreMonotone(anchors) {
    if (!Array.isArray(anchors) || anchors.length < 2) return false;
    var dir = 0;
    for (var i = 1; i < anchors.length; i += 1) {
      if (!(anchors[i][0] > anchors[i - 1][0])) return false;
      var d = Math.sign(anchors[i][1] - anchors[i - 1][1]);
      if (d === 0) continue;
      if (dir === 0) dir = d;
      else if (d !== dir) return false;
    }
    return true;
  }

  function latestObservation(seriesObj) {
    if (!seriesObj || !Array.isArray(seriesObj.observations) || !seriesObj.observations.length) return null;
    var obs = seriesObj.observations[seriesObj.observations.length - 1];
    return { date: obs[0], value: obs[1] };
  }

  function bandFor(score) {
    if (score == null) return null;
    for (var i = 0; i < BANDS.length; i += 1) {
      if (score >= BANDS[i].from && score < BANDS[i].to) return BANDS[i];
    }
    return BANDS[BANDS.length - 1];
  }

  /**
   * Score every indicator against the snapshot and roll up the core legs.
   * Returns { composite, band, rows, coverage, asOf }.
   */
  function computeScores(snapshot) {
    var rows = INDICATORS.map(function (ind) {
      var latest = latestObservation(snapshot.series[ind.series]);
      var shown = ind.displaySeries ? latestObservation(snapshot.series[ind.displaySeries]) : null;
      var value = latest ? latest.value : null;
      var score = ind.scoring(value);
      return {
        id: ind.id,
        name: ind.name,
        short: ind.short,
        series: ind.series,
        displaySeries: ind.displaySeries || null,
        displayValue: shown ? shown.value : null,
        displayDate: shown ? shown.date : null,
        unit: ind.unit,
        type: ind.type,
        weight: ind.weight,
        precision: ind.precision,
        about: ind.about,
        value: value,
        date: latest ? latest.date : null,
        score: score,
        points: ind.type === 'core' && score != null ? ind.weight * score : 0,
      };
    });

    var core = rows.filter(function (r) { return r.type === 'core' && r.score != null; });
    var weightSum = core.reduce(function (s, r) { return s + r.weight; }, 0);
    var composite = weightSum > 0
      ? core.reduce(function (s, r) { return s + r.weight * r.score; }, 0) / weightSum
      : null;

    // A non-scoring flag: credit growing far faster than the economy is not
    // "healthier" so much as exuberance. It sits outside the composite.
    var flags = [];
    var credit = rows.filter(function (r) { return r.id === 'credit'; })[0];
    if (credit && credit.displayValue != null && credit.displayValue > 15) {
      flags.push({
        label: 'Credit growth above 15%',
        detail: 'Total bank credit is up ' + credit.displayValue.toFixed(1) +
          '% on a year earlier. That is faster than the economy can absorb; it is flagged, not scored as health.',
      });
    }

    return {
      composite: composite == null ? null : Math.round(composite * 10) / 10,
      band: bandFor(composite),
      rows: rows,
      flags: flags,
      coverage: core.length + '/' + CORE.length,
      asOf: core.reduce(function (d, r) { return (r.date > d ? r.date : d); }, ''),
    };
  }

  /** One indicator's value at an ALFRED vintage, if that vintage had published it. */
  function valueAtVintage(history, seriesId, vintage) {
    if (!history) return null;
    if (history.derived && history.derived[seriesId] && history.derived[seriesId][vintage] != null) {
      return history.derived[seriesId][vintage];
    }
    if (history.values && history.values[seriesId] && history.values[seriesId][vintage] != null) {
      return history.values[seriesId][vintage];
    }
    return null;
  }

  /**
   * Recompute the composite at each historical vintage from what was
   * published by then. A leg missing at a vintage is dropped from that
   * vintage's weighting rather than filled in.
   */
  function buildHistory(history) {
    if (!history || !Array.isArray(history.vintages)) return [];
    return history.vintages.map(function (v) {
      var sum = 0, w = 0, used = 0;
      CORE.forEach(function (ind) {
        var val = valueAtVintage(history, ind.historySeries || ind.series, v);
        if (val == null) return;
        var score = ind.scoring(val);
        if (score == null) return;
        sum += ind.weight * score;
        w += ind.weight;
        used += 1;
      });
      return {
        date: v,
        score: w > 0 ? Math.round((sum / w) * 10) / 10 : null,
        coverage: used,
        total: CORE.length,
      };
    }).filter(function (p) { return p.score != null; });
  }

  var API = {
    CONFIG: CONFIG,
    BANDS: BANDS,
    INDICATORS: INDICATORS,
    CORE: CORE,
    CONTEXT: CONTEXT,
    scoreFromAnchors: scoreFromAnchors,
    anchorsAreMonotone: anchorsAreMonotone,
    bandFor: bandFor,
    computeScores: computeScores,
    buildHistory: buildHistory,
    valueAtVintage: valueAtVintage,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (typeof root !== 'undefined') root.BankHealthDashboard = API;

  if (typeof document === 'undefined') return;

  /* ------------------------------------------------------------------ *
   * 4. Rendering
   * ------------------------------------------------------------------ */

  var state = { snapshot: null, scores: null, history: null, historySource: null, charts: [] };

  var fmtCache = {};
  function num(value, precision) {
    if (value == null || !Number.isFinite(value)) return '—';
    var p = precision == null ? 1 : precision;
    if (!fmtCache[p]) {
      fmtCache[p] = new Intl.NumberFormat('en-US', { minimumFractionDigits: p, maximumFractionDigits: p });
    }
    return fmtCache[p].format(value);
  }

  function valueWithUnit(row) {
    if (row.value == null) return '—';
    var suffix = row.unit === '%' || row.unit === '% YoY' ? '%' : '';
    return num(row.value, row.precision) + (suffix ? '<small>' + suffix + '</small>' : '');
  }

  function plainValue(row) {
    if (row.value == null) return '—';
    var suffix = row.unit === '%' || row.unit === '% YoY' ? '%' : '';
    return num(row.value, row.precision) + suffix;
  }

  function shortDate(iso) {
    if (!iso) return '—';
    var d = new Date(iso.length === 10 ? iso + 'T00:00:00' : iso);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  }

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function rgba(hex, alpha) {
    var h = String(hex).replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    if (isNaN(n)) return 'rgba(128,128,128,' + alpha + ')';
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
  }

  function bandColor(score) {
    var b = bandFor(score);
    return b ? b.color : cssVar('--ink-3');
  }

  /* ---- gauge ---- */

  function polar(cx, cy, r, deg) {
    var rad = (deg * Math.PI) / 180;
    return [cx + r * Math.cos(rad), cy - r * Math.sin(rad)];
  }

  function arcPath(cx, cy, r, a1, a2) {
    var p1 = polar(cx, cy, r, a1);
    var p2 = polar(cx, cy, r, a2);
    return 'M ' + p1[0].toFixed(2) + ' ' + p1[1].toFixed(2) +
      ' A ' + r + ' ' + r + ' 0 0 1 ' + p2[0].toFixed(2) + ' ' + p2[1].toFixed(2);
  }

  function angleFor(score) {
    return 180 - (clamp(score, 0, 100) / 100) * 180;
  }

  function renderGauge(score, band) {
    var svg = document.getElementById('gauge');
    if (!svg) return;
    var cx = 120, cy = 140, r = 96, w = 15;
    var parts = ['<path d="' + arcPath(cx, cy, r, 180, 0) + '" fill="none" stroke="' + cssVar('--surface-2') +
      '" stroke-width="' + w + '"/>'];

    BANDS.forEach(function (b) {
      var a1 = angleFor(Math.max(b.from, 0));
      var a2 = angleFor(Math.min(b.to, 100));
      parts.push('<path d="' + arcPath(cx, cy, r, a1, a2) + '" fill="none" stroke="' + b.color +
        '" stroke-width="' + w + '" opacity="0.18"/>');
    });

    if (score != null && score > 0) {
      var a = angleFor(score);
      parts.push('<path d="' + arcPath(cx, cy, r, 180, a) + '" fill="none" stroke="' + bandColor(score) +
        '" stroke-width="' + w + '" stroke-linecap="round"/>');
      var knob = polar(cx, cy, r, a);
      parts.push('<circle cx="' + knob[0].toFixed(2) + '" cy="' + knob[1].toFixed(2) + '" r="5" fill="' +
        cssVar('--surface') + '" stroke="' + bandColor(score) + '" stroke-width="3"/>');
    }

    parts.push('<text x="18" y="160" class="g-tick">0</text>');
    parts.push('<text x="222" y="160" class="g-tick" text-anchor="end">100</text>');
    parts.push('<text x="' + cx + '" y="112" text-anchor="middle" class="g-score">' +
      (score == null ? '—' : Math.round(score)) + '</text>');
    if (band) {
      parts.push('<text x="' + cx + '" y="132" text-anchor="middle" class="g-band" fill="' + band.color + '">' +
        band.label + '</text>');
    }
    svg.innerHTML = parts.join('');
    svg.setAttribute('aria-label', 'Banking sector health score ' +
      (score == null ? 'unavailable' : Math.round(score)) + (band ? ', ' + band.label : '') +
      ', on a 0 to 100 scale where higher is healthier.');

    var legend = document.getElementById('gauge-legend');
    if (legend) {
      legend.innerHTML = BANDS.map(function (b) {
        return '<span><i style="background:' + b.color + '"></i>' + b.label + '</span>';
      }).join('');
    }
  }

  /* ---- sparkline ---- */

  function sparkline(observations, limit) {
    if (!observations || observations.length < 3) return '';
    var pts = observations.slice(-Math.min(limit || 100, observations.length));
    var vals = pts.map(function (p) { return p[1]; });
    var min = Math.min.apply(null, vals);
    var max = Math.max.apply(null, vals);
    var span = max - min || 1;
    var w = 100, h = 28, pad = 3;
    var coords = vals.map(function (v, i) {
      return [
        (i / (vals.length - 1)) * w,
        h - pad - ((v - min) / span) * (h - pad * 2),
      ];
    });
    var line = coords.map(function (c, i) {
      return (i ? 'L' : 'M') + c[0].toFixed(1) + ' ' + c[1].toFixed(1);
    }).join(' ');
    var area = line + ' L' + w + ' ' + h + ' L0 ' + h + ' Z';
    return '<svg class="spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<path class="area" d="' + area + '"/><path d="' + line + '"/></svg>';
  }

  /* ---- cards and tables ---- */

  function renderKpis(scores) {
    var host = document.getElementById('kpis');
    if (!host) return;
    var core = scores.rows.filter(function (r) { return r.type === 'core' && r.score != null; });
    var sorted = core.slice().sort(function (a, b) { return a.score - b.score; });
    var weakest = sorted[0];
    var strongest = sorted[sorted.length - 1];
    var below = core.filter(function (r) { return r.score < 50; }).length;

    var tiles = [
      { label: 'Sector health', value: num(scores.composite, 1), sub: scores.band ? scores.band.label : '' },
      { label: 'Weakest leg', value: weakest ? num(weakest.score, 0) : '—', sub: weakest ? weakest.short : '' },
      { label: 'Strongest leg', value: strongest ? num(strongest.score, 0) : '—', sub: strongest ? strongest.short : '' },
      { label: 'Below 50', value: below + ' of ' + core.length, sub: 'scored indicators' },
    ];
    host.innerHTML = tiles.map(function (t) {
      return '<div class="kpi"><div class="kpi-label">' + t.label + '</div><div class="kpi-value">' +
        t.value + '</div><div class="kpi-sub">' + t.sub + '</div></div>';
    }).join('');
  }

  function renderIndicatorCards(scores, snapshot) {
    var host = document.getElementById('indicator-grid');
    if (host) {
      host.innerHTML = scores.rows.map(function (row) {
        var obs = snapshot.series[row.series] ? snapshot.series[row.series].observations : [];
        var latest = '';
        if (row.displaySeries && row.displayValue != null) {
          latest = '<div class="ind-meta"><span>Latest print ' + plainValue({ value: row.displayValue, unit: row.unit, precision: row.precision }) +
            '</span><span>' + shortDate(row.displayDate) + '</span></div>';
        }
        return '<article class="ind-card">' +
          '<div class="ind-top"><div><div class="ind-name">' + row.name + '</div>' +
          '<div class="ind-series">' + row.series + '</div></div>' +
          '<div class="ind-value">' + valueWithUnit(row) + '</div></div>' +
          sparkline(obs, 90) +
          '<div class="meter"><span style="width:' + (row.score == null ? 0 : row.score) + '%;background:' +
          bandColor(row.score) + '"></span></div>' +
          '<div class="ind-meta"><span>Score ' + (row.score == null ? '—' : Math.round(row.score)) + '</span>' +
          '<span>Quarter to ' + shortDate(row.date) + '</span></div>' +
          latest +
          '</article>';
      }).join('');
    }

    var ctxHost = document.getElementById('context-grid');
    if (ctxHost) {
      ctxHost.innerHTML = scores.rows.filter(function (r) { return r.type === 'context'; }).map(function (row) {
        return '<article class="ind-card is-context">' + row.name + '</article>';
      }).join('');
    }
  }

  function renderFlags(scores) {
    var el = document.getElementById('flags');
    if (!el) return;
    if (!scores.flags || !scores.flags.length) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.innerHTML = scores.flags.map(function (f) {
      return '<strong>' + f.label + '.</strong> ' + f.detail;
    }).join(' ');
  }

  function renderWeightsTable(scores) {
    var table = document.getElementById('weights-table');
    if (!table) return;
    var head = '<thead><tr><th>Indicator</th><th>FRED series</th><th>Weight</th><th>Latest</th>' +
      '<th>As of</th><th>Score</th></tr></thead>';
    var body = scores.rows.map(function (r) {
      return '<tr><td>' + r.name + '</td><td><code>' + r.series + '</code></td><td>' +
        (r.type === 'core' ? r.weight.toFixed(2) : '—') + '</td><td>' + plainValue(r) + '</td><td>' +
        (r.date || '—') + '</td><td>' + (r.score == null ? '—' : Math.round(r.score)) + '</td></tr>';
    }).join('');
    var total = CORE.reduce(function (s, i) { return s + i.weight; }, 0);
    var foot = '<tfoot><tr><td>Total</td><td></td><td>' + total.toFixed(2) + '</td><td></td><td></td><td>' +
      (scores.composite == null ? '—' : num(scores.composite, 1)) + '</td></tr></tfoot>';
    table.innerHTML = head + '<tbody>' + body + '</tbody>' + foot;
  }

  function renderBands() {
    var list = document.getElementById('band-list');
    if (!list) return;
    list.innerHTML = BANDS.map(function (b) {
      var hi = b.to > 100 ? 100 : b.to - 1;
      return '<li><i style="background:' + b.color + '"></i><b>' + b.from + '–' + hi + '</b>' + b.label + '</li>';
    }).join('');
  }

  function renderHistoryTable(points) {
    var table = document.getElementById('history-table');
    if (!table) return;
    if (!points.length) { table.innerHTML = ''; return; }
    var rows = points.slice().reverse().map(function (p) {
      return '<tr><td>' + p.date + '</td><td>' + num(p.score, 1) +
        '</td><td>' + p.coverage + ' of ' + p.total + '</td></tr>';
    }).join('');
    table.innerHTML = '<thead><tr><th>Vintage</th><th>Score</th><th>Legs published</th></tr></thead><tbody>' +
      rows + '</tbody>';
  }

  /* ---- charts ---- */

  function destroyCharts() {
    state.charts.forEach(function (c) { try { c.destroy(); } catch (e) { /* ignore */ } });
    state.charts = [];
  }

  function chartTheme() {
    return {
      ink: cssVar('--ink'),
      ink2: cssVar('--ink-2'),
      ink3: cssVar('--ink-3'),
      line: cssVar('--line'),
      surface: cssVar('--surface'),
      accent: cssVar('--accent'),
    };
  }

  function renderHistoryChart(points) {
    var canvas = document.getElementById('history-chart');
    if (!canvas || !points.length || typeof Chart === 'undefined') return;
    var t = chartTheme();
    var labels = points.map(function (p) { return p.date; });
    var data = points.map(function (p) { return p.score; });

    var annotations = {};
    BANDS.forEach(function (b, i) {
      annotations['band' + i] = {
        type: 'box',
        yMin: b.from,
        yMax: b.to > 100 ? 100 : b.to,
        xMin: labels[0],
        xMax: labels[labels.length - 1],
        backgroundColor: rgba(b.color, 0.09),
        borderWidth: 0,
      };
    });

    var chart = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: {
        labels: labels,
        datasets: [{
          label: 'Banking sector health',
          data: data,
          borderColor: t.accent,
          backgroundColor: t.accent,
          borderWidth: 2,
          pointRadius: 0,
          pointHitRadius: 14,
          tension: 0.25,
          // Earlier vintages rested on fewer legs: those stretches are drawn
          // thinner and fainter, and dashed where coverage was really thin, so
          // the thin history never reads like a full-coverage reading.
          segment: {
            borderColor: function (ctx) {
              var a = points[ctx.p0DataIndex], b = points[ctx.p1DataIndex];
              return (a.coverage < a.total || b.coverage < b.total) ? rgba(t.accent, 0.45) : t.accent;
            },
            borderWidth: function (ctx) {
              var a = points[ctx.p0DataIndex], b = points[ctx.p1DataIndex];
              return (a.coverage < a.total || b.coverage < b.total) ? 1.4 : 2.4;
            },
            borderDash: function (ctx) {
              var a = points[ctx.p0DataIndex], b = points[ctx.p1DataIndex];
              return Math.min(a.coverage, b.coverage) <= 6 ? [4, 3] : undefined;
            },
          },
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        animation: { duration: 280 },
        plugins: {
          legend: { display: false },
          annotation: { drawTime: 'beforeDatasetsDraw', annotations: annotations },
          tooltip: {
            backgroundColor: t.surface,
            titleColor: t.ink,
            bodyColor: t.ink2,
            borderColor: t.line,
            borderWidth: 1,
            displayColors: false,
            callbacks: {
              title: function (items) { return shortDate(points[items[0].dataIndex].date); },
              label: function (item) {
                var p = points[item.dataIndex];
                return ['Score ' + num(p.score, 1), p.coverage + ' of ' + p.total + ' legs published'];
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            border: { color: t.line },
            ticks: {
              color: t.ink3,
              maxRotation: 0,
              autoSkip: true,
              maxTicksLimit: 8,
              callback: function (value) { return shortDate(this.getLabelForValue(value)); },
            },
          },
          y: {
            min: 0,
            max: 100,
            grid: { color: t.line, drawTicks: false },
            border: { display: false },
            ticks: { color: t.ink3, stepSize: 20, padding: 6 },
          },
        },
      },
    });
    state.charts.push(chart);
  }

  function renderScoresChart(scores) {
    var canvas = document.getElementById('scores-chart');
    if (!canvas || typeof Chart === 'undefined') return;
    var t = chartTheme();
    var rows = scores.rows
      .filter(function (r) { return r.type === 'core' && r.score != null; })
      .slice()
      .sort(function (a, b) { return a.score - b.score; });

    var chart = new Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: rows.map(function (r) { return r.short; }),
        datasets: [{
          data: rows.map(function (r) { return Math.round(r.score * 10) / 10; }),
          backgroundColor: rows.map(function (r) { return bandColor(r.score); }),
          borderRadius: 5,
          barThickness: 15,
        }],
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 280 },
        plugins: {
          legend: { display: false },
          annotation: {
            annotations: {
              composite: {
                type: 'line',
                xMin: scores.composite,
                xMax: scores.composite,
                borderColor: t.ink,
                borderWidth: 1.5,
                borderDash: [4, 3],
                label: {
                  display: true,
                  content: 'Score ' + num(scores.composite, 1),
                  position: 'start',
                  backgroundColor: t.surface,
                  color: t.ink,
                  font: { size: 10 },
                  padding: 3,
                },
              },
            },
          },
          tooltip: {
            backgroundColor: t.surface,
            titleColor: t.ink,
            bodyColor: t.ink2,
            borderColor: t.line,
            borderWidth: 1,
            displayColors: false,
            callbacks: {
              label: function (item) {
                var r = rows[item.dataIndex];
                return ['Score ' + Math.round(r.score) + ' of 100', plainValue(r) + ' as of ' + r.date];
              },
            },
          },
        },
        scales: {
          x: {
            min: 0,
            max: 100,
            grid: { color: t.line, drawTicks: false },
            border: { display: false },
            ticks: { color: t.ink3, stepSize: 20 },
          },
          y: {
            grid: { display: false },
            border: { color: t.line },
            ticks: { color: t.ink, font: { size: 11.5 } },
          },
        },
      },
    });
    state.charts.push(chart);
  }

  /* ---- text, theme, boot ---- */

  function renderCopy(snapshot, scores, points, historySource) {
    var through = document.getElementById('stat-through');
    if (through) through.textContent = snapshot ? shortDate(scores.asOf) : '—';
    var count = document.getElementById('stat-count');
    if (count) {
      count.textContent = snapshot
        ? CORE.length + ' scored' + (CONTEXT.length ? ' · ' + CONTEXT.length + ' context' : '')
        : '—';
    }
    var gen = document.getElementById('stat-generated');
    if (gen && snapshot) {
      gen.textContent = new Date(snapshot.generated).toLocaleString('en-US', {
        month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
      });
    }

    var note = document.getElementById('history-note');
    if (note) {
      if (Array.isArray(points) && points.length) {
        var first = historySource && historySource.vintages ? historySource.vintages[0] : points[0].date;
        note.textContent = 'Quarter-end ALFRED vintages from ' + shortDate(first) + ' to ' +
          shortDate(points[points.length - 1].date) +
          '. Each point uses only the figures published by that date, so it is a real-time record, not a backfill.';
      } else {
        note.textContent = 'History archive not built yet — run python3 scripts/fetch_alfred.py.';
      }
    }

    var scoresNote = document.getElementById('scores-note');
    if (scoresNote) {
      scoresNote.textContent = 'Each of the ' + CORE.length + ' legs scored 0–100 against its own thresholds, weakest first.';
    }

    var method = document.getElementById('method-note');
    if (method) method.textContent = CONFIG.scoreMeaning;

    var source = document.getElementById('source-note');
    if (source) {
      source.innerHTML = 'Every series is a FRED series, listed with its weight above. ' +
        'The margin and profitability legs are computed from FDIC quarterly aggregates because FRED\'s USNIM and USROA ' +
        'stopped in Q3 2020. The credit, deposit and stress legs are scored on quarterly means of weekly or daily prints. ' +
        'The history chart reads ALFRED quarter-end vintages: a leg that had not been published yet is left out of ' +
        'that quarter\'s weighting rather than guessed, and the tooltip says how many legs were in play.';
    }

    var footer = document.getElementById('footer-generated');
    if (footer && snapshot) footer.textContent = 'Snapshot generated ' + snapshot.generated;
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    var label = document.getElementById('theme-label');
    if (label) label.textContent = theme === 'dark' ? 'Light' : 'Dark';
    try { localStorage.setItem('bsh-theme', theme); } catch (e) { /* ignore */ }
  }

  function initialTheme() {
    try {
      var saved = localStorage.getItem('bsh-theme');
      if (saved === 'dark' || saved === 'light') return saved;
    } catch (e) { /* ignore */ }
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function showError(message) {
    var el = document.getElementById('load-error');
    if (!el) return;
    el.hidden = false;
    el.textContent = message;
  }

  function draw() {
    var scores = state.scores;
    renderGauge(scores.composite, scores.band);
    renderKpis(scores);
    renderIndicatorCards(scores, state.snapshot);
    renderWeightsTable(scores);
    renderFlags(scores);
    renderBands();
    renderCopy(state.snapshot, scores, state.history, state.historySource);
    destroyCharts();
    renderHistoryChart(state.history);
    renderScoresChart(scores);
    renderHistoryTable(state.history);
  }

  function load() {
    var snapshotPromise = fetch(CONFIG.snapshotUrl).then(function (r) {
      if (!r.ok) throw new Error('snapshot HTTP ' + r.status);
      return r.json();
    });
    var historyPromise = fetch(CONFIG.historyUrl).then(function (r) {
      if (!r.ok) throw new Error('history HTTP ' + r.status);
      return r.json();
    }).catch(function () { return null; });

    Promise.all([snapshotPromise, historyPromise]).then(function (res) {
      state.snapshot = res[0];
      state.historySource = res[1];
      state.scores = computeScores(state.snapshot);
      state.history = buildHistory(state.historySource);
      draw();
    }).catch(function (err) {
      showError('Could not load the data files (' + err.message + '). Serve this folder over HTTP — ' +
        'python3 -m http.server — rather than opening index.html straight from disk.');
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    applyTheme(initialTheme());
    var toggle = document.getElementById('theme-toggle');
    if (toggle) {
      toggle.addEventListener('click', function () {
        var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        applyTheme(next);
        if (state.scores) {
          destroyCharts();
          renderHistoryChart(state.history);
          renderScoresChart(state.scores);
        }
      });
    }
    load();
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
