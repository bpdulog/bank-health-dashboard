# US Banking Sector Health Dashboard

A single 0–100 reading on how healthy the US banking sector is, built from public FDIC and Federal
Reserve data. Static HTML, CSS and vanilla JavaScript: no build step, no bundler, no API key, and
Chart.js is vendored so it runs offline and drops straight onto GitHub Pages.

The score measures **banking sector health**, not recession risk. **100 means strong capital and
profitability, low delinquency, banks loosening rather than tightening credit standards, a growing
loan book and deposit base, and calm credit markets.** 0 means the opposite on every leg. Every
scoring function is monotone in that direction, and the direction is printed on the gauge.

> This composite is a directional signal built from a handful of public aggregates, not a
> supervisory or CAMELS-style rating — it cannot see institution-level capital (CET1),
> uninsured-deposit share, CRE concentration, unrealized-securities losses or wholesale-funding
> mix, and a Healthy read is not a clean bill of health for any specific bank.

## Bands

| Score | Band | What it means |
| --- | --- | --- |
| 0–34 | Severe | Losses are running ahead of earnings and funding is impaired. |
| 35–59 | Stressed | Several legs are deteriorating at once; the sector is absorbing losses. |
| 60–79 | Watch | Roughly normal, with at least one leg leaning the wrong way. |
| 80–100 | Healthy | Earnings cover losses comfortably and credit is still expanding. |

## Weights

Nine scored legs, weights summing to exactly 1.00. Blocks: credit quality 0.40, funding and market
0.34, profitability 0.18, credit cycle 0.08.

| # | Indicator | FRED series | Unit | Weight | 100 at | 0 at |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Net interest margin | `NIM_ALLBANKS` (derived: `QBPQYNTIY` / `QBPBSTAS`) | % | 0.10 | ≥ 3.00 | ≤ 2.50 |
| 2 | Profitability (return on assets) | `ROA_ALLBANKS` (derived: `QBPQYNTYBK` / `QBPBSTAS`) | % | 0.08 | ≥ 1.00 | ≤ 0.50 |
| 3 | All-loan delinquency | `DRALACBS` | % | 0.18 | ≤ 1.50 | ≥ 3.00 |
| 4 | CRE delinquency | `DRCRELEXFACBS` | % | 0.10 | ≤ 1.00 | ≥ 2.50 |
| 5 | Banks tightening C&I standards | `SLOOS_AVG` (mean of `DRTSCIS`, `DRTSCILM`) | % | 0.12 | ≤ 10 | ≥ 50 |
| 6 | Bank credit growth | `TOTBKCR_YOY_Q` (quarterly mean of `TOTBKCR` YoY) | % YoY | 0.08 | ≥ +3 | ≤ −2 |
| 7 | Deposit growth | `DPSACBW027SBOG_YOY_Q` (quarterly mean of deposits YoY) | % YoY | 0.14 | ≥ +3 | ≤ −2 |
| 8 | Financial stress index | `STLFSI4_Q` (quarterly mean of `STLFSI4`) | index | 0.12 | ≤ 0 | ≥ +0.5 |
| 9 | High-yield credit spread | `BAMLH0A0HYM2_Q` (quarterly mean of `BAMLH0A0HYM2`) | % | 0.08 | ≤ 3.0 | ≥ 5.0 |

Each leg is a straight line between its two anchors, clipped at 0 and 100. The anchors live in the
`INDICATORS` table in `app.js` as `anchors: [[raw, score], …]`, so moving a threshold is a one-line
edit. Both growth legs cap at 100 on the high side, which keeps every map monotone.

Growth and stress legs are scored on a **quarterly average**; the card also shows the latest weekly
or daily print so the page is not a quarter behind the news.

**A non-scoring flag:** bank credit growing faster than 15% a year is shown as a banner outside the
composite, not as health. Exuberant credit growth is not the same thing as a strong sector.

## Series that had to be swapped

Every id was checked live against `https://fred.stlouisfed.org/graph/fredgraph.csv` before wiring it
in.

| Planned | Status | Used instead | Why |
| --- | --- | --- | --- |
| `USNIM` | discontinued | `NIM_ALLBANKS` = `QBPQYNTIY` / `QBPBSTAS` | FRED's series ends Q3 2020 and is marked DISCONTINUED. The FDIC Quarterly Banking Profile aggregates are live and give the same ratio: 400 × quarterly net interest income ÷ total assets. |
| `USROA` | discontinued | `ROA_ALLBANKS` = `QBPQYNTYBK` / `QBPBSTAS` | Same, ends Q3 2020. |
| `USROE` | dropped (review) | — | Collinear with ROA and double-counts profitability. |
| `CORBLACBS` | **mislabelled** | `DRALACBS` | `CORBLACBS` is the *consumer* loan delinquency rate. `DRALACBS` is all loans, all commercial banks (1.39% in Q3 2026). Note that `DRBLACBS` — an easy near-miss — is **business** loans, not all loans. |
| `DRTSCIS` + `DRTSCILM` | kept, merged | `SLOOS_AVG` | One averaged leg so credit standards count once, not twice. |
| `VIXCLS` | dropped (review) | — | Market-wide and redundant next to `STLFSI4` and the high-yield spread. |
| `DRCRELEXFACBS` | verified | — | Live, quarterly, from 1991. |
| `TOTBKCR`, `DPSACBW027SBOG`, `STLFSI4`, `BAMLH0A0HYM2` | verified | — | All live; each is scored on its quarterly mean. |
| Optional 10th: H.8 equity capital / assets | **not shipped** | — | No H.8 equity-to-assets series could be verified on FRED (`TLATEQCBW027SBOG`, `TEQCABW027SBOG`, `TLEQCBW027SBOG` all 404). Per the review, nothing unverified ships. |

Two further notes:

- The profitability and margin legs are `400 × quarterly flow ÷ quarter-end stock`. That is the
  standard quarterly-bank approximation; it is not a daily average-balance calculation.
- `BAMLH0A0HYM2` is served by FRED's CSV endpoint as roughly the last three years only, so its
  history is short. Nothing is padded to hide that.

## How it reads against known episodes

Applying the anchors to the current vintage, `node scripts/backtest.mjs` prints:

| Date | Episode | Score | Band |
| --- | --- | --- | --- |
| 2009-06-30 | GFC trough | 37.6 | Stressed |
| 2020-06-30 | COVID shock | 57.0 | Stressed |
| 2023-03-31 | SVB / regional bank stress | 72.8 | Watch |
| 2025-12-31 | late 2025 | 96.1 | Healthy |

The review expected roughly 10 for the GFC, 50 for Q1-2023 and 90 for late 2025. Today matches; the
two crisis readings land well above expectation, and the anchors were **not** tuned to fit. The
reason is visible in the legs: in 2009 the margin, deposit growth and bank credit all scored at or
near 100 — deposits flow *in* and margins widen in a flight to safety, and credit was still growing
into mid-2009 — while delinquency, CRE, SLOOS and the stress index scored near 0. Treating every
leg as unambiguous health lets a defensive run on deposits read as strength. That is a design
question for the next review, not a data problem.

## The history chart

`data/alfred-history.json` is built from **ALFRED** real-time vintages: for each quarter-end vintage,
the script asks ALFRED what each series looked like on that date and keeps the latest observation
it had published by then. Derived legs are recomputed from that vintage's own inputs. Nothing is
backfilled from today's revised data.

What that means in practice:

- **Each point is what an observer would have seen at the time**, so a revision shows up as a step,
  which is the honest rendering.
- **Coverage grows over time.** ALFRED's archive for a series only starts when FRED began archiving
  it: the FDIC QBP aggregates around 2021, `STLFSI4` in the 2020s, the high-yield spread in 2023.
  Early points therefore rest on fewer legs. Those stretches are drawn thinner and fainter, and
  dashed where coverage was really thin; the tooltip says "N of 9 legs published", and the score is
  renormalised over the legs that exist rather than treating a missing leg as zero.
- **The archive is quarterly**, to keep the number of ALFRED requests sane.
  `scripts/fetch_alfred.py --step 1` builds a monthly one.
- Answers are cached in `data/.alfred-cache.jsonl`, so reruns resume instead of refetching.

## Run it

The page fetches its JSON, so serve it over HTTP rather than opening it as a `file://` path:

```bash
cd bank-health-dashboard
python3 -m http.server 8000
# then open http://localhost:8000/
```

Opening `index.html` directly shows a banner saying exactly this instead of failing silently.

## Refresh the data

```bash
python3 scripts/fetch_fred.py                 # latest snapshot from FRED, no key needed
python3 scripts/fetch_alfred.py --start 2016-01 --step 3   # extend the vintage archive
```

`.github/workflows/refresh.yml` runs both on weekdays at 06:17 UTC, runs the tests, and commits the
data only if something changed.

## Test

```bash
node --test
node scripts/backtest.mjs
```

The suite checks that **every `INDICATORS` entry resolves to a series in `data/fred-snapshot.json`**,
that the weights sum to 1.00, that anchors are monotone and inside 0–100, that each scoring function
is monotone across its whole range, that the composite is the weighted mean of its legs, that the
bands tile 0–100, and that the page renders against the real data without throwing.

## Files

```
index.html                    the page
style.css                     light/dark theme, responsive down to 360 px
app.js                        INDICATORS table, scoring, charts (also require()-able for tests)
data/fred-snapshot.json       latest vintage of every series, derived legs included
data/alfred-history.json      quarter-end ALFRED vintages for the history chart
scripts/fetch_fred.py         refresh the snapshot
scripts/fetch_alfred.py       extend the vintage archive (resumable)
scripts/backtest.mjs          replay the archive, reference dates, report
tests/model.test.js           model tests
tests/render.test.js          renders app.js against the real data with a DOM stub
vendor/                       Chart.js 4.4.7 + chartjs-plugin-annotation 3.1.0
.github/workflows/refresh.yml scheduled refresh
```

## Caveats

- The score is a summary, not a forecast. It says where the sector is, not where it is going.
- Quarterly legs update four times a year, so the score can look stale between releases even when
  markets move.
- Weights and anchors are a judgement call, documented above so they can be argued with.
- Not investment advice.
