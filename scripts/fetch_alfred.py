#!/usr/bin/env python3
"""Build data/alfred-history.json from ALFRED real-time vintages.

For each month-end vintage we ask ALFRED what each series looked like on that
date and keep the latest observation it had published by then. Derived series
are recomputed the same way as in fetch_fred.py, using that vintage's inputs,
so the history chart is a genuine point-in-time record rather than a backfill.

Every answer is cached in data/.alfred-cache.jsonl, so a rerun resumes where it
stopped and only new vintages are fetched.

Usage:  python3 scripts/fetch_alfred.py [--start 2016-01] [--step 3] [--out data/alfred-history.json]
"""
from __future__ import annotations

import argparse
import calendar
import csv
import io
import json
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from pathlib import Path

BASE = "https://alfred.stlouisfed.org/graph/alfredgraph.csv?id={sid}&vintage_date={v}"
UA = "bank-health-dashboard/1.0 (+local research dashboard)"

RAW = ["QBPQYNTIY", "QBPQYNTYBK", "QBPBSTAS",
       "DRALACBS", "DRCRELEXFACBS", "DRTSCIS", "DRTSCILM",
       "TOTBKCR", "DPSACBW027SBOG", "STLFSI4", "BAMLH0A0HYM2"]


def month_ends(start: str, end: date, step: int = 1) -> list:
    y, m = map(int, start.split("-"))
    out = []
    while True:
        d = date(y, m, calendar.monthrange(y, m)[1])
        if d > end:
            break
        out.append(d.isoformat())
        m += step
        while m > 12:
            y, m = y + 1, m - 12
    return out


def http_get(url: str, timeout: int = 30) -> str:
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


def vintage_value(sid: str, vintage: str, retries: int = 3):
    """Latest observation this series had published as of `vintage`."""
    url = BASE.format(sid=sid, v=vintage)
    for attempt in range(retries):
        try:
            text = http_get(url)
            if text.lstrip().startswith("<"):
                return None
            best = None
            for row in list(csv.reader(io.StringIO(text)))[1:]:
                if len(row) < 2 or row[1] in (".", "", "NA"):
                    continue
                if row[0] <= vintage:
                    try:
                        best = (row[0], float(row[1]))
                    except ValueError:
                        continue
            return best
        except Exception:  # noqa: BLE001
            time.sleep(0.8 * (attempt + 1))
    return None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--start", default="2016-01")
    ap.add_argument("--out", default="data/alfred-history.json")
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--step", type=int, default=3, help="months between vintages (1 = monthly)")
    ap.add_argument("--cache", default="data/.alfred-cache.jsonl")
    args = ap.parse_args()

    today = date.today()
    vintages = month_ends(args.start, date(today.year, today.month, 1), args.step)
    print(f"{len(vintages)} vintages ({args.step}-month step): {vintages[0]} .. {vintages[-1]}", flush=True)

    cache_path = Path(args.cache)
    cached = {}
    if cache_path.exists():
        for line in cache_path.read_text(encoding="utf-8").splitlines():
            try:
                rec = json.loads(line)
            except ValueError:
                continue
            cached[(rec["s"], rec["v"])] = (rec.get("d"), rec.get("x"))
        print(f"cache: {len(cached)} answers on disk", flush=True)

    values = {sid: {} for sid in RAW}
    obs_dates = {sid: {} for sid in RAW}
    tasks = [(sid, v) for v in vintages for sid in RAW]

    lock = threading.Lock()
    cache_file = cache_path.open("a", encoding="utf-8")

    def job(pair):
        sid, v = pair
        if (sid, v) in cached:
            return sid, v, cached[(sid, v)]
        res = vintage_value(sid, v)
        with lock:
            cache_file.write(json.dumps({"s": sid, "v": v,
                                         "d": res[0] if res else None,
                                         "x": res[1] if res else None}) + "\n")
        return sid, v, res

    done = 0
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        for sid, v, res in pool.map(job, tasks):
            done += 1
            if res and res[1] is not None:
                values[sid][v] = res[1]
                obs_dates[sid][v] = res[0]
            if done % 40 == 0:
                cache_file.flush()
                print(f"  {done}/{len(tasks)}", flush=True)
    cache_file.close()

    for sid in RAW:
        print(f"  {sid:22s} {len(values[sid]):4d}/{len(vintages)} vintages covered", flush=True)

    derived = {}
    for v in vintages:
        def g(sid):
            return values[sid].get(v)

        for out_id, num, den in (("NIM_ALLBANKS", "QBPQYNTIY", "QBPBSTAS"),
                                 ("ROA_ALLBANKS", "QBPQYNTYBK", "QBPBSTAS")):
            n, d = g(num), g(den)
            if n is not None and d:
                derived.setdefault(out_id, {})[v] = round(400.0 * n / d, 4)

        sa, sb = g("DRTSCIS"), g("DRTSCILM")
        if sa is not None and sb is not None:
            derived.setdefault("SLOOS_AVG", {})[v] = round((sa + sb) / 2.0, 4)

        for out_id, base in (("TOTBKCR_YOY", "TOTBKCR"), ("DPSACBW027SBOG_YOY", "DPSACBW027SBOG")):
            cur, cur_d = g(base), obs_dates[base].get(v)
            if cur is None or not cur_d:
                continue
            target = date.fromordinal(date.fromisoformat(cur_d).toordinal() - 364)
            best = None
            for pv in vintages:
                if pv >= v:
                    break
                pv_val, pv_d = values[base].get(pv), obs_dates[base].get(pv)
                if pv_val is None or not pv_d:
                    continue
                if date.fromisoformat(pv_d) <= target:
                    best = pv_val
            if best:
                derived.setdefault(out_id, {})[v] = round(100.0 * (cur - best) / abs(best), 4)

    doc = {
        "generated": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "source": "ALFRED vintage archive, Federal Reserve Bank of St. Louis",
        "method": ("For each month-end vintage, the latest observation each series had published by that "
                   "date (as reported, not revised). Derived series recomputed from that vintage's inputs."),
        "stepMonths": args.step,
        "vintages": vintages,
        "observationDates": obs_dates,
        "values": values,
        "derived": derived,
    }
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(doc, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {out} ({out.stat().st_size/1024:.0f} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
