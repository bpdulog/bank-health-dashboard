#!/usr/bin/env python3
"""Refresh data/fred-snapshot.json from FRED's public CSV endpoint.

No API key needed: https://fred.stlouisfed.org/graph/fredgraph.csv?id=SERIES
Derived series (ratios, quarterly averages, year-over-year changes) are computed
here and written into the same snapshot under their own ids, so the browser only
ever reads plain point series keyed by id.

Usage:  python3 scripts/fetch_fred.py [--out data/fred-snapshot.json]
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import shutil
import subprocess
import sys
import time
import urllib.request
from datetime import date, datetime, timezone
from pathlib import Path

BASE = "https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}"
UA = "bank-health-dashboard/1.0 (+local research dashboard)"

# --- raw series pulled straight from FRED -------------------------------
RAW = [
    ("QBPQYNTIY", "Income and Expense: Net Interest Income, all FDIC-insured institutions", "Millions of U.S. dollars", "Quarterly"),
    ("QBPQYNTYBK", "Income and Expense: Net Income (Loss) Attributable to Bank", "Millions of U.S. dollars", "Quarterly"),
    ("QBPBSTAS", "Balance Sheet: Total Assets, all FDIC-insured institutions", "Millions of U.S. dollars", "Quarterly"),
    ("DRALACBS", "Delinquency Rate on All Loans, All Commercial Banks", "Percent", "Quarterly"),
    ("DRCRELEXFACBS", "Delinquency Rate on Commercial Real Estate Loans (excl. farmland), All Commercial Banks", "Percent", "Quarterly"),
    ("DRTSCIS", "Net Percentage of Banks Tightening Standards, C&I Loans to Small Firms (SLOOS)", "Percent", "Quarterly"),
    ("DRTSCILM", "Net Percentage of Banks Tightening Standards, C&I Loans to Large & Middle-Market Firms (SLOOS)", "Percent", "Quarterly"),
    ("TOTBKCR", "Total Bank Credit, All Commercial Banks", "Billions of U.S. dollars", "Weekly"),
    ("DPSACBW027SBOG", "Deposits, All Commercial Banks", "Billions of U.S. dollars", "Weekly"),
    ("STLFSI4", "St. Louis Fed Financial Stress Index", "Index", "Weekly"),
    ("BAMLH0A0HYM2", "ICE BofA US High Yield Index Option-Adjusted Spread", "Percent", "Daily"),
]

# --- derived series -----------------------------------------------------
# (id, title, units, frequency, how, doc)
DERIVED = [
    ("NIM_ALLBANKS", "Net interest margin, all FDIC-insured institutions",
     "Percent", "Quarterly", "ratio:QBPQYNTIY:QBPBSTAS",
     "400 x net interest income / total assets, same quarter: an annualised percent. FRED's USNIM stops in Q3 2020."),
    ("ROA_ALLBANKS", "Return on assets, all FDIC-insured institutions",
     "Percent", "Quarterly", "ratio:QBPQYNTYBK:QBPBSTAS",
     "400 x net income attributable to bank / total assets, same quarter: an annualised percent. FRED's USROA stops in Q3 2020."),
    ("SLOOS_AVG", "Banks tightening C&I standards, average of small and large borrowers",
     "Percent", "Quarterly", "mean:DRTSCIS:DRTSCILM",
     "Mean of the two SLOOS net-tightening series, so credit standards count once."),
    ("TOTBKCR_YOY", "Total bank credit, year-over-year change",
     "Percent", "Weekly", "yoy:TOTBKCR",
     "Percent change against the observation 52 weeks earlier."),
    ("TOTBKCR_YOY_Q", "Total bank credit growth, quarterly average",
     "Percent", "Quarterly", "qmean:TOTBKCR_YOY",
     "Quarterly mean of the weekly year-over-year change."),
    ("DPSACBW027SBOG_YOY", "Deposits, year-over-year change",
     "Percent", "Weekly", "yoy:DPSACBW027SBOG",
     "Percent change against the observation 52 weeks earlier."),
    ("DPSACBW027SBOG_YOY_Q", "Deposit growth, quarterly average",
     "Percent", "Quarterly", "qmean:DPSACBW027SBOG_YOY",
     "Quarterly mean of the weekly year-over-year change."),
    ("STLFSI4_Q", "Financial stress index, quarterly average",
     "Index", "Quarterly", "qmean:STLFSI4",
     "Quarterly mean of the weekly index."),
    ("BAMLH0A0HYM2_Q", "High-yield spread, quarterly average",
     "Percent", "Quarterly", "qmean:BAMLH0A0HYM2",
     "Quarterly mean of the daily option-adjusted spread."),
]


def http_get(url: str, timeout: int = 45) -> str:
    # FRED's CDN stalls Python's TLS fingerprint from GitHub-hosted runners
    # (the read times out); curl's HTTP/2 request goes through.
    curl = shutil.which("curl")
    if curl:
        cmd = [curl, "--silent", "--show-error", "--fail", "--location", "--http1.1",
               "--connect-timeout", str(min(10, timeout)),
               "--max-time", str(timeout), "--user-agent", UA, url]
        proc = subprocess.run(cmd, capture_output=True, timeout=timeout + 5)
        if proc.returncode != 0:
            err = proc.stderr.decode("utf-8", "replace").strip()
            raise RuntimeError(f"curl exit {proc.returncode}: {err}")
        return proc.stdout.decode("utf-8", "replace")
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/csv,*/*"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")


def fetch(sid: str, retries: int = 3) -> list:
    url = BASE.format(sid=sid)
    last = None
    for attempt in range(retries):
        try:
            text = http_get(url)
            if text.lstrip().startswith("<"):
                raise ValueError("HTML returned instead of CSV")
            rows = list(csv.reader(io.StringIO(text)))
            if not rows or len(rows[0]) < 2:
                raise ValueError("empty csv")
            out = []
            for row in rows[1:]:
                if len(row) < 2 or row[1] in (".", "", "NA"):
                    continue
                try:
                    out.append([row[0], float(row[1])])
                except ValueError:
                    continue
            if not out:
                raise ValueError("no numeric observations")
            return out
        except Exception as exc:  # noqa: BLE001
            last = exc
            time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"{sid}: {last}")


def as_map(obs):
    return {d: v for d, v in obs}


def year_over_year(obs):
    parsed = []
    for d, v in obs:
        try:
            parsed.append((datetime.strptime(d, "%Y-%m-%d").date(), v))
        except ValueError:
            continue
    parsed.sort()
    index = {p[0]: p[1] for p in parsed}
    out = []
    for day, value in parsed:
        prior = None
        for delta in (364, 371, 357, 350, 378):
            key = date.fromordinal(day.toordinal() - delta)
            if key in index:
                prior = index[key]
                break
        if prior is None or prior == 0:
            continue
        out.append([day.isoformat(), round(100.0 * (value - prior) / abs(prior), 4)])
    return out


def quarter_of(iso: str):
    d = datetime.strptime(iso, "%Y-%m-%d").date()
    return (d.year, (d.month - 1) // 3 + 1)


def quarterly_mean(obs):
    """Mean of each calendar quarter's observations, dated by its last print."""
    buckets = {}
    order = []
    for d, v in obs:
        q = quarter_of(d)
        if q not in buckets:
            buckets[q] = []
            order.append(q)
        buckets[q].append(v)
    out = []
    for q in order:
        vals = buckets[q]
        last_date = max(d for d, _ in obs if quarter_of(d) == q)
        out.append([last_date, round(sum(vals) / len(vals), 4)])
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="data/fred-snapshot.json")
    args = ap.parse_args()

    series = {}
    for sid, title, units, freq in RAW:
        obs = fetch(sid)
        series[sid] = {"id": sid, "title": title, "units": units, "frequency": freq, "observations": obs}
        print(f"  {sid:22s} {len(obs):5d} obs  {obs[0][0]} -> {obs[-1][0]}  last={obs[-1][1]}")

    raw = {sid: as_map(series[sid]["observations"]) for sid, *_ in RAW}
    for sid, title, units, freq, how, doc in DERIVED:
        kind, *parts = how.split(":")
        if kind == "ratio":
            num, den = parts
            obs = []
            for d, _ in series[num]["observations"]:
                n, k = raw[num].get(d), raw[den].get(d)
                if n is None or not k:
                    continue
                obs.append([d, round(400.0 * n / k, 4)])
            src = [num, den]
        elif kind == "mean":
            a, b = parts
            obs = []
            for d, _ in series[a]["observations"]:
                va, vb = raw[a].get(d), raw[b].get(d)
                if va is None or vb is None:
                    continue
                obs.append([d, round((va + vb) / 2.0, 4)])
            src = [a, b]
        elif kind == "yoy":
            base = parts[0]
            obs = year_over_year(series[base]["observations"])
            src = [base]
        elif kind == "qmean":
            base = parts[0]
            obs = quarterly_mean(series[base]["observations"])
            src = [base]
        else:
            raise SystemExit(f"unknown derivation {how}")

        series[sid] = {"id": sid, "title": title, "units": units, "frequency": freq,
                       "derivedFrom": src, "method": doc, "observations": obs}
        print(f"  {sid:22s} {len(obs):5d} obs  {obs[0][0]} -> {obs[-1][0]}  last={obs[-1][1]}  (derived)")

    doc = {
        "generated": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "source": "Federal Reserve Bank of St. Louis (FRED), https://fred.stlouisfed.org",
        "note": ("Values are the latest published vintage at fetch time. Derived series are computed in "
                 "scripts/fetch_fred.py; quarterly averages are means of the prints inside each calendar quarter."),
        "series": series,
    }
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(doc, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {out} ({out.stat().st_size/1024:.0f} KB, {len(series)} series)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
