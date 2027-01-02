#!/usr/bin/env python3
"""Build static JSON fare snapshot for GitHub Pages (100% Python stdlib, zero pip deps)."""

from __future__ import annotations

import argparse
import datetime
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.engine import engine  # noqa: E402
from backend.mega_deals import fetch_all_mega_deals  # noqa: E402
from backend.multi_hits import fetch_multi_airport_hits  # noqa: E402


def build_snapshot(months: int = 4, output_path: Path | None = None) -> Path:
    snap = engine.get_snapshot(months=months, force_refresh=True)
    routes_out = []
    lowcost_iatas = {meta.iata for meta in snap.routes.values()}

    for key, meta in sorted(snap.routes.items(), key=lambda kv: (kv[1].city, kv[0][0])):
        cal = snap.calendars.get(key, {"outbound": [], "inbound": []})
        out_fares = [
            [
                f.date,
                f.departure_time,
                f.arrival_time,
                round(f.price_pln, 2),
                round(f.price_wdc_pln, 2) if f.price_wdc_pln is not None else None,
            ]
            for f in cal["outbound"]
        ]
        in_fares = [
            [
                f.date,
                f.departure_time,
                f.arrival_time,
                round(f.price_pln, 2),
                round(f.price_wdc_pln, 2) if f.price_wdc_pln is not None else None,
            ]
            for f in cal["inbound"]
        ]
        if not out_fares and not in_fares:
            continue

        routes_out.append(
            {
                "airline": meta.airline,
                "iata": meta.iata,
                "city": meta.city,
                "airport_name": meta.airport_name,
                "country": meta.country,
                "country_code": meta.country_code,
                "schengen": meta.schengen,
                "distance_km": meta.distance_km,
                "median_rt": snap.route_medians_rt.get(key),
                "median_ow": snap.route_medians_ow.get(key),
                "out": out_fares,
                "in": in_fares,
            }
        )

    mega_deals = fetch_all_mega_deals(lowcost_iatas=lowcost_iatas)
    multi_hits = fetch_multi_airport_hits()

    payload = {
        "schema_version": 3,
        "origin": "POZ",
        "origin_name": "Poznań-Ławica",
        "months": snap.months,
        "start_date": snap.start_date,
        "end_date": snap.end_date,
        "fetched_at": datetime.datetime.fromtimestamp(snap.fetched_at, tz=datetime.timezone.utc).isoformat(),
        "scan_duration_sec": snap.duration_sec,
        "ryanair_routes": snap.ryanair_routes_count,
        "wizzair_routes": snap.wizzair_routes_count,
        "total_routes_scanned": len(snap.routes),
        "alert_one_way_threshold_pln": 120,
        "routes": routes_out,
        "mega_deals": mega_deals,
        "multi_hits": multi_hits,
    }

    target = output_path or (ROOT / "docs" / "data" / "snapshot.json")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    size_kb = target.stat().st_size / 1024.0
    print(
        f"Snapshot saved to {target} ({size_kb:.1f} KB) | "
        f"{len(routes_out)} active routes ({snap.ryanair_routes_count} RYR + {snap.wizzair_routes_count} WZZ) + "
        f"{mega_deals['total_count']} mega deals ({mega_deals['fraction_count']} fraction) + "
        f"{multi_hits['total_count']} multi-airport hits "
        f"in {snap.duration_sec + mega_deals['duration_sec'] + multi_hits['duration_sec']:.2f}s"
    )
    return target


def main() -> None:
    parser = argparse.ArgumentParser(description="Build POZ fare snapshot JSON for GitHub Pages.")
    parser.add_argument("--months", type=int, default=4, help="Months ahead to scan (1-6, default 4)")
    parser.add_argument("--out", type=Path, default=None, help="Output JSON path")
    args = parser.parse_args()
    build_snapshot(months=args.months, output_path=args.out)


if __name__ == "__main__":
    main()
