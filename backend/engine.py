"""Core POZ flight deal scanning, caching, pairing, and scoring engine."""

from __future__ import annotations

import datetime
import statistics
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass
from typing import Dict, List, Optional, Set, Tuple

from .ryanair import (
    DailyFare,
    RouteMeta,
    build_ryanair_booking_url,
    fetch_ryanair_calendar,
)
from .wizzair import (
    build_wizzair_booking_url,
    fetch_wizzair_calendar,
)

CACHE_TTL_SECONDS = 15 * 60
WEEKDAY_PL = ["Pon", "Wt", "Śr", "Czw", "Pt", "Sob", "Nd"]
MONTH_PL = [
    "", "sty", "lut", "mar", "kwi", "maj", "cze",
    "lip", "sie", "wrz", "paź", "lis", "gru",
]


@dataclass
class ScanSnapshot:
    months: int
    start_date: str
    end_date: str
    fetched_at: float
    duration_sec: float
    routes: Dict[Tuple[str, str], RouteMeta]  # (airline, iata) -> RouteMeta
    calendars: Dict[Tuple[str, str], Dict[str, List[DailyFare]]]
    route_medians_rt: Dict[Tuple[str, str], float]
    route_medians_ow: Dict[Tuple[str, str], float]
    ryanair_routes_count: int
    wizzair_routes_count: int


def _effective_price(fare: DailyFare, wdc: bool) -> float:
    if wdc and fare.price_wdc_pln is not None:
        return fare.price_wdc_pln
    return fare.price_pln


def _format_date_pl(iso_date: str) -> Tuple[str, int]:
    d = datetime.date.fromisoformat(iso_date)
    wd = d.weekday()
    label = f"{WEEKDAY_PL[wd]} {d.day} {MONTH_PL[d.month]}"
    return label, wd


_COUNTRY_TZ_OFFSET_VS_PL: Dict[str, float] = {
    "GB": -1.0, "IE": -1.0, "PT": -1.0, "IS": -1.0,
    "GR": 1.0, "BG": 1.0, "RO": 1.0, "CY": 1.0, "FI": 1.0, "EE": 1.0, "LV": 1.0, "LT": 1.0,
    "TR": 2.0, "GE": 3.0, "AE": 3.0,
}


def _parse_hhmm(hhmm: str) -> Optional[Tuple[int, int]]:
    if not hhmm or ":" not in hhmm:
        return None
    try:
        h, m = hhmm.split(":", 1)
        return int(h), int(m)
    except Exception:
        return None


def _calc_hours_in_city(
    outbound_date: str,
    outbound_dep_time: str,
    outbound_arr_time: str,
    inbound_date: str,
    inbound_dep_time: str,
    distance_km: int = 0,
    country_code: str = "",
) -> Optional[float]:
    """Compute exact hours spent at destination (local arrival -> local return departure)."""
    in_hm = _parse_hhmm(inbound_dep_time)
    if not in_hm:
        return None

    out_d = datetime.date.fromisoformat(outbound_date)
    in_d = datetime.date.fromisoformat(inbound_date)
    in_dt = datetime.datetime(in_d.year, in_d.month, in_d.day, in_hm[0], in_hm[1])

    arr_hm = _parse_hhmm(outbound_arr_time)
    dep_hm = _parse_hhmm(outbound_dep_time)

    if arr_hm:
        arr_d = out_d
        # Handle flights landing after midnight (e.g. 23:15 -> 00:55)
        if dep_hm and (arr_hm[0] * 60 + arr_hm[1]) < (dep_hm[0] * 60 + dep_hm[1]) - 90:
            arr_d = out_d + datetime.timedelta(days=1)
        arr_dt = datetime.datetime(arr_d.year, arr_d.month, arr_d.day, arr_hm[0], arr_hm[1])
    elif dep_hm:
        # Wizz Air timetable exposes departure times only: estimate local arrival using distance & timezone
        flight_h = 0.45 + (distance_km / 760.0 if distance_km > 0 else 1.8)
        tz_delta = _COUNTRY_TZ_OFFSET_VS_PL.get((country_code or "").upper(), 0.0)
        dep_dt = datetime.datetime(out_d.year, out_d.month, out_d.day, dep_hm[0], dep_hm[1])
        arr_dt = dep_dt + datetime.timedelta(hours=flight_h + tz_delta)
    else:
        return None

    diff_h = (in_dt - arr_dt).total_seconds() / 3600.0
    if diff_h <= 0:
        return None
    return round(diff_h, 1)


def _metro_city(meta: RouteMeta) -> str:
    """Group airports serving the same metro area for cross-airline Ryanair+WizzAir mixing."""
    c = (meta.city or "").lower()
    iata = (meta.iata or "").upper()
    if "londyn" in c or iata in ("STN", "LTN", "LGW", "LHR"):
        return "Londyn"
    if "mediolan" in c or "bergamo" in c or iata in ("BGY", "MXP", "LIN"):
        return "Mediolan"
    if "rzym" in c or iata in ("CIA", "FCO"):
        return "Rzym"
    if "paryż" in c or iata in ("BVA", "ORY", "CDG"):
        return "Paryż"
    return meta.city or iata


def _classify_deal(total_pln: float, discount_pct: float, mode: str) -> str:
    if mode == "oneway":
        if total_pln <= 85 or (total_pln <= 130 and discount_pct >= 35):
            return "extreme"
        if total_pln <= 135 or (total_pln <= 185 and discount_pct >= 22):
            return "great"
        if total_pln <= 200:
            return "good"
        return "normal"
    else:
        if total_pln <= 175 or (total_pln <= 260 and discount_pct >= 35):
            return "extreme"
        if total_pln <= 265 or (total_pln <= 360 and discount_pct >= 22):
            return "great"
        if total_pln <= 390:
            return "good"
        return "normal"


def _compute_medians(
    calendars: Dict[Tuple[str, str], Dict[str, List[DailyFare]]],
) -> Tuple[Dict[Tuple[str, str], float], Dict[Tuple[str, str], float]]:
    med_rt: Dict[Tuple[str, str], float] = {}
    med_ow: Dict[Tuple[str, str], float] = {}

    for key, cal in calendars.items():
        outs = cal["outbound"]
        ins = cal["inbound"]
        if outs:
            med_ow[key] = round(statistics.median(f.price_pln for f in outs), 2)
        if outs and ins:
            in_by_date = {datetime.date.fromisoformat(f.date): f.price_pln for f in ins}
            sample_pairs: List[float] = []
            for ob in outs:
                od = datetime.date.fromisoformat(ob.date)
                for nights in range(2, 8):
                    rd = od + datetime.timedelta(days=nights)
                    if rd in in_by_date:
                        sample_pairs.append(ob.price_pln + in_by_date[rd])
            if sample_pairs:
                med_rt[key] = round(statistics.median(sample_pairs), 2)
    return med_rt, med_ow


class FlightEngine:
    """Thread-safe flight scanner and deal matcher for POZ."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._snapshots: Dict[int, ScanSnapshot] = {}

    def get_snapshot(self, months: int = 3, force_refresh: bool = False) -> ScanSnapshot:
        months = max(1, min(6, int(months)))
        now = time.time()

        with self._lock:
            cached = self._snapshots.get(months)
            if cached and not force_refresh and (now - cached.fetched_at) < CACHE_TTL_SECONDS:
                return cached

        # Perform live scan outside lock so concurrent reads aren't blocked
        t0 = time.time()
        today = datetime.date.today()
        start_date = today + datetime.timedelta(days=1)
        # Add 14 extra days so returns for outbound flights near horizon end are covered
        end_date = today + datetime.timedelta(days=months * 31 + 14)

        with ThreadPoolExecutor(max_workers=2) as pool:
            f_ryr = pool.submit(fetch_ryanair_calendar, start_date, end_date)
            f_wzz = pool.submit(fetch_wizzair_calendar, start_date, end_date)
            ryr_routes, ryr_cals = f_ryr.result()
            wzz_routes, wzz_cals = f_wzz.result()

        routes: Dict[Tuple[str, str], RouteMeta] = {}
        calendars: Dict[Tuple[str, str], Dict[str, List[DailyFare]]] = {}

        for iata, meta in ryr_routes.items():
            key = ("Ryanair", iata)
            routes[key] = meta
            calendars[key] = ryr_cals.get(iata, {"outbound": [], "inbound": []})

        for iata, meta in wzz_routes.items():
            key = ("Wizz Air", iata)
            routes[key] = meta
            calendars[key] = wzz_cals.get(iata, {"outbound": [], "inbound": []})

        med_rt, med_ow = _compute_medians(calendars)

        snapshot = ScanSnapshot(
            months=months,
            start_date=start_date.isoformat(),
            end_date=end_date.isoformat(),
            fetched_at=time.time(),
            duration_sec=round(time.time() - t0, 2),
            routes=routes,
            calendars=calendars,
            route_medians_rt=med_rt,
            route_medians_ow=med_ow,
            ryanair_routes_count=len(ryr_routes),
            wizzair_routes_count=len(wzz_routes),
        )

        with self._lock:
            self._snapshots[months] = snapshot

        return snapshot

    def search_deals(
        self,
        *,
        mode: str = "roundtrip",
        months: int = 3,
        min_days: int = 1,
        max_days: int = 3,
        max_price: Optional[float] = None,
        min_hours: Optional[float] = None,
        airline: str = "all",
        include_mix: bool = True,
        wdc: bool = False,
        weekend_only: bool = False,
        fri_sat_micro_only: bool = False,
        dep_weekdays: Optional[Set[int]] = None,
        schengen_only: bool = False,
        query: str = "",
        sort: str = "price",
        per_route: bool = True,
        force_refresh: bool = False,
        limit: int = 250,
    ) -> dict:
        if fri_sat_micro_only:
            mode = "roundtrip"
            min_days = 1
            max_days = 3
            dep_weekdays = {4, 5}  # Piątek, Sobota (powrót Niedziela lub Poniedziałek)

        snap = self.get_snapshot(months=months, force_refresh=force_refresh)
        q = query.strip().lower()
        today = datetime.date.today()
        outbound_cutoff = (today + datetime.timedelta(days=months * 31)).isoformat()

        def _sort_key(d: dict):
            if sort in ("weekend_first", "one_night_first"):
                return (
                    0 if (d["is_fri_sat_micro"] and d["nights"] == 1) else (1 if d["is_fri_sat_micro"] else 2),
                    d["nights"] if d["nights"] is not None else 99,
                    d["total_price"],
                    d["outbound_date"],
                )
            if sort == "hours_desc":
                return (-(d["hours_in_city"] or 0), d["total_price"])
            if sort == "discount":
                return (-d["discount_pct"], d["total_price"])
            if sort == "per_km":
                return (d["pln_per_1000km"] if d["pln_per_1000km"] is not None else 999999, d["total_price"])
            if sort == "date":
                return (d["outbound_date"], d["total_price"])
            return (d["total_price"], d["outbound_date"])

        def _oneway_return_url(air: str, dest_iata: str, date_in: str) -> str:
            if air == "Ryanair":
                return (
                    "https://www.ryanair.com/pl/pl/trip/flights/select"
                    f"?adults=1&teens=0&children=0&infants=0"
                    f"&dateOut={date_in}&isConnectedFlight=false&discount=0&promoCode="
                    f"&isReturn=false&originIata={dest_iata}&destinationIata=POZ"
                )
            return f"https://www.wizzair.com/pl-pl/booking/select-flight/{dest_iata}/POZ/{date_in}/null/1/0/0/null"

        all_deals: List[dict] = []
        route_alt_counts: Dict[Tuple[str, str], int] = {}

        for key, meta in snap.routes.items():
            air_name, iata = key
            if airline != "all" and air_name.lower() != airline.lower():
                continue
            if schengen_only and not meta.schengen:
                continue
            if q:
                hay = f"{meta.city} {meta.country} {meta.airport_name} {iata} {air_name}".lower()
                if q not in hay:
                    continue

            cal = snap.calendars.get(key)
            if not cal:
                continue

            outs = [f for f in cal["outbound"] if f.date <= outbound_cutoff]
            if not outs:
                continue

            if mode == "oneway":
                median_p = snap.route_medians_ow.get(key)
                route_matches: List[dict] = []
                for ob in outs:
                    out_label, out_wd = _format_date_pl(ob.date)
                    if weekend_only and out_wd not in (4, 5):
                        continue
                    if dep_weekdays is not None and out_wd not in dep_weekdays:
                        continue
                    p_out = _effective_price(ob, wdc)
                    if max_price is not None and p_out > max_price:
                        continue
                    disc = round((1 - p_out / median_p) * 100) if (median_p and median_p > 0) else 0
                    per_1000 = round(p_out / (meta.distance_km / 1000.0), 1) if meta.distance_km > 0 else None
                    booking_url = (
                        build_ryanair_booking_url(iata, ob.date)
                        if air_name == "Ryanair"
                        else build_wizzair_booking_url(iata, ob.date)
                    )
                    route_matches.append(
                        {
                            "id": f"{air_name}:{iata}:{ob.date}:OW",
                            "mode": "oneway",
                            "airline": air_name,
                            "is_mix": False,
                            "outbound_airline": air_name,
                            "inbound_airline": None,
                            "iata": iata,
                            "outbound_iata": iata,
                            "inbound_iata": None,
                            "city": meta.city,
                            "airport_name": meta.airport_name,
                            "country": meta.country,
                            "country_code": meta.country_code,
                            "schengen": meta.schengen,
                            "distance_km": meta.distance_km,
                            "outbound_date": ob.date,
                            "outbound_label": out_label,
                            "outbound_weekday": out_wd,
                            "outbound_dep_time": ob.departure_time,
                            "outbound_arr_time": ob.arrival_time,
                            "outbound_price": round(p_out, 2),
                            "inbound_date": None,
                            "inbound_label": None,
                            "inbound_weekday": None,
                            "inbound_dep_time": "",
                            "inbound_arr_time": "",
                            "inbound_price": None,
                            "nights": None,
                            "hours_in_city": None,
                            "total_price": round(p_out, 2),
                            "regular_price": round(ob.price_pln, 2),
                            "wdc_applied": bool(wdc and ob.price_wdc_pln is not None and ob.price_wdc_pln < ob.price_pln),
                            "median_price": median_p,
                            "discount_pct": disc,
                            "pln_per_1000km": per_1000,
                            "deal_tier": _classify_deal(p_out, disc, "oneway"),
                            "is_fri_sat_micro": False,
                            "booking_url": booking_url,
                            "return_booking_url": None,
                        }
                    )

                route_alt_counts[key] = len(route_matches)
                if per_route and route_matches:
                    route_matches.sort(key=_sort_key)
                    best = route_matches[0]
                    best["alternatives_count"] = len(route_matches)
                    all_deals.append(best)
                else:
                    for item in route_matches:
                        item["alternatives_count"] = len(route_matches)
                        all_deals.append(item)

            else:
                ins = cal["inbound"]
                if not ins:
                    continue
                in_by_date = {datetime.date.fromisoformat(f.date): f for f in ins}
                median_p = snap.route_medians_rt.get(key)
                route_matches = []

                for ob in outs:
                    od = datetime.date.fromisoformat(ob.date)
                    out_label, out_wd = _format_date_pl(ob.date)
                    if (weekend_only or fri_sat_micro_only) and out_wd not in (4, 5):  # Pt, Sob
                        continue
                    if dep_weekdays is not None and out_wd not in dep_weekdays:
                        continue
                    p_out = _effective_price(ob, wdc)

                    for nights in range(min_days, max_days + 1):
                        rd = od + datetime.timedelta(days=nights)
                        ib = in_by_date.get(rd)
                        if ib is None:
                            continue
                        in_label, in_wd = _format_date_pl(ib.date)
                        if (weekend_only or fri_sat_micro_only) and in_wd not in (6, 0):  # Nd, Pon
                            continue
                        p_in = _effective_price(ib, wdc)
                        total = round(p_out + p_in, 2)
                        if max_price is not None and total > max_price:
                            continue
                        hours_in_city = _calc_hours_in_city(
                            ob.date, ob.departure_time, ob.arrival_time,
                            ib.date, ib.departure_time,
                            meta.distance_km, meta.country_code,
                        )
                        if min_hours is not None and (hours_in_city is None or hours_in_city < min_hours):
                            continue
                        reg_total = round(ob.price_pln + ib.price_pln, 2)
                        disc = round((1 - total / median_p) * 100) if (median_p and median_p > 0) else 0
                        rt_dist = meta.distance_km * 2
                        per_1000 = round(total / (rt_dist / 1000.0), 1) if rt_dist > 0 else None
                        # Strict weekend rule: wylot Pt/Sob (4,5) -> powrót Nd/Pon (6,0), 1-3 noce
                        is_micro = bool(out_wd in (4, 5) and in_wd in (6, 0) and 1 <= nights <= 3)
                        booking_url = (
                            build_ryanair_booking_url(iata, ob.date, ib.date)
                            if air_name == "Ryanair"
                            else build_wizzair_booking_url(iata, ob.date, ib.date)
                        )
                        route_matches.append(
                            {
                                "id": f"{air_name}:{iata}:{ob.date}:{ib.date}",
                                "mode": "roundtrip",
                                "airline": air_name,
                                "is_mix": False,
                                "outbound_airline": air_name,
                                "inbound_airline": air_name,
                                "iata": iata,
                                "outbound_iata": iata,
                                "inbound_iata": iata,
                                "city": meta.city,
                                "airport_name": meta.airport_name,
                                "country": meta.country,
                                "country_code": meta.country_code,
                                "schengen": meta.schengen,
                                "distance_km": meta.distance_km,
                                "outbound_date": ob.date,
                                "outbound_label": out_label,
                                "outbound_weekday": out_wd,
                                "outbound_dep_time": ob.departure_time,
                                "outbound_arr_time": ob.arrival_time,
                                "outbound_price": round(p_out, 2),
                                "inbound_date": ib.date,
                                "inbound_label": in_label,
                                "inbound_weekday": in_wd,
                                "inbound_dep_time": ib.departure_time,
                                "inbound_arr_time": ib.arrival_time,
                                "inbound_price": round(p_in, 2),
                                "nights": nights,
                                "hours_in_city": hours_in_city,
                                "total_price": total,
                                "regular_price": reg_total,
                                "wdc_applied": bool(wdc and total < reg_total),
                                "median_price": median_p,
                                "discount_pct": disc,
                                "pln_per_1000km": per_1000,
                                "deal_tier": _classify_deal(total, disc, "roundtrip"),
                                "is_fri_sat_micro": is_micro,
                                "booking_url": booking_url,
                                "return_booking_url": None,
                            }
                        )

                route_alt_counts[key] = len(route_matches)
                if per_route and route_matches:
                    route_matches.sort(key=_sort_key)
                    best = route_matches[0]
                    best["alternatives_count"] = len(route_matches)
                    all_deals.append(best)
                else:
                    for item in route_matches:
                        item["alternatives_count"] = len(route_matches)
                        all_deals.append(item)

        # Cross-airline Ryanair + Wizz Air Mix for overlapping metro cities (e.g. Londyn STN+LTN, Podgorica TGD, Tirana TIA)
        if mode == "roundtrip" and airline == "all" and include_mix:
            by_metro: Dict[str, List[Tuple[Tuple[str, str], RouteMeta]]] = {}
            for key, meta in snap.routes.items():
                if schengen_only and not meta.schengen:
                    continue
                metro = _metro_city(meta)
                by_metro.setdefault(metro, []).append((key, meta))

            for metro, items in by_metro.items():
                if len({k[0] for k, _ in items}) < 2:
                    continue
                if q:
                    hay = " ".join(f"{metro} {m.city} {m.country} {m.iata} mix ryanair wizz air" for _, m in items).lower()
                    if q not in hay:
                        continue

                mix_matches: List[dict] = []
                for (a1, i1), m1 in items:
                    outs = [f for f in snap.calendars.get((a1, i1), {}).get("outbound", []) if f.date <= outbound_cutoff]
                    if not outs:
                        continue
                    for (a2, i2), m2 in items:
                        if a1 == a2:
                            continue
                        ins = snap.calendars.get((a2, i2), {}).get("inbound", [])
                        if not ins:
                            continue
                        in_by_date = {datetime.date.fromisoformat(f.date): f for f in ins}
                        med1 = snap.route_medians_rt.get((a1, i1))
                        med2 = snap.route_medians_rt.get((a2, i2))
                        meds = [m for m in (med1, med2) if m]
                        median_p = round(sum(meds) / len(meds), 2) if meds else None

                        for ob in outs:
                            od = datetime.date.fromisoformat(ob.date)
                            out_label, out_wd = _format_date_pl(ob.date)
                            if (weekend_only or fri_sat_micro_only) and out_wd not in (4, 5):
                                continue
                            if dep_weekdays is not None and out_wd not in dep_weekdays:
                                continue
                            p_out = _effective_price(ob, wdc)

                            for nights in range(min_days, max_days + 1):
                                rd = od + datetime.timedelta(days=nights)
                                ib = in_by_date.get(rd)
                                if ib is None:
                                    continue
                                in_label, in_wd = _format_date_pl(ib.date)
                                if (weekend_only or fri_sat_micro_only) and in_wd not in (6, 0):
                                    continue
                                p_in = _effective_price(ib, wdc)
                                total = round(p_out + p_in, 2)
                                if max_price is not None and total > max_price:
                                    continue
                                hours_in_city = _calc_hours_in_city(
                                    ob.date, ob.departure_time, ob.arrival_time,
                                    ib.date, ib.departure_time,
                                    m1.distance_km, m1.country_code,
                                )
                                if min_hours is not None and (hours_in_city is None or hours_in_city < min_hours):
                                    continue
                                reg_total = round(ob.price_pln + ib.price_pln, 2)
                                disc = round((1 - total / median_p) * 100) if (median_p and median_p > 0) else 0
                                rt_dist = m1.distance_km + m2.distance_km
                                per_1000 = round(total / (rt_dist / 1000.0), 1) if rt_dist > 0 else None
                                is_micro = bool(out_wd in (4, 5) and in_wd in (6, 0) and 1 <= nights <= 3)
                                out_url = build_ryanair_booking_url(i1, ob.date) if a1 == "Ryanair" else build_wizzair_booking_url(i1, ob.date)
                                ret_url = _oneway_return_url(a2, i2, ib.date)
                                pair_iata = i1 if i1 == i2 else f"{i1}/{i2}"
                                mix_matches.append(
                                    {
                                        "id": f"MIX:{a1}:{i1}:{a2}:{i2}:{ob.date}:{ib.date}",
                                        "mode": "roundtrip",
                                        "airline": f"{a1} + {a2}",
                                        "is_mix": True,
                                        "outbound_airline": a1,
                                        "inbound_airline": a2,
                                        "iata": pair_iata,
                                        "outbound_iata": i1,
                                        "inbound_iata": i2,
                                        "city": metro,
                                        "airport_name": f"{m1.airport_name} / {m2.airport_name}",
                                        "country": m1.country,
                                        "country_code": m1.country_code,
                                        "schengen": m1.schengen,
                                        "distance_km": m1.distance_km,
                                        "outbound_date": ob.date,
                                        "outbound_label": out_label,
                                        "outbound_weekday": out_wd,
                                        "outbound_dep_time": ob.departure_time,
                                        "outbound_arr_time": ob.arrival_time,
                                        "outbound_price": round(p_out, 2),
                                        "inbound_date": ib.date,
                                        "inbound_label": in_label,
                                        "inbound_weekday": in_wd,
                                        "inbound_dep_time": ib.departure_time,
                                        "inbound_arr_time": ib.arrival_time,
                                        "inbound_price": round(p_in, 2),
                                        "nights": nights,
                                        "hours_in_city": hours_in_city,
                                        "total_price": total,
                                        "regular_price": reg_total,
                                        "wdc_applied": bool(wdc and total < reg_total),
                                        "median_price": median_p,
                                        "discount_pct": disc,
                                        "pln_per_1000km": per_1000,
                                        "deal_tier": _classify_deal(total, disc, "roundtrip"),
                                        "is_fri_sat_micro": is_micro,
                                        "booking_url": out_url,
                                        "return_booking_url": ret_url,
                                    }
                                )

                if per_route and mix_matches:
                    mix_matches.sort(key=_sort_key)
                    best = mix_matches[0]
                    best["alternatives_count"] = len(mix_matches)
                    all_deals.append(best)
                else:
                    for item in mix_matches:
                        item["alternatives_count"] = len(mix_matches)
                        all_deals.append(item)

        # Sorting
        all_deals.sort(key=_sort_key)

        total_found = len(all_deals)
        top10 = [d["total_price"] for d in sorted(all_deals, key=lambda x: x["total_price"])[:10]]
        extreme_count = sum(1 for d in all_deals if d["deal_tier"] == "extreme")
        micro_count = sum(1 for d in all_deals if d["is_fri_sat_micro"])
        unique_dests = len({(d["airline"], d["iata"]) for d in all_deals})

        return {
            "meta": {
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
                "total_matches": total_found,
                "unique_destinations": unique_dests,
                "extreme_deals_count": extreme_count,
                "fri_sat_micro_count": micro_count,
                "cheapest_price": min((d["total_price"] for d in all_deals), default=None),
                "avg_top10_price": round(sum(top10) / len(top10), 2) if top10 else None,
            },
            "deals": all_deals[:limit],
        }

    def get_route_detail(
        self,
        airline: str,
        iata: str,
        *,
        months: int = 3,
        min_days: int = 2,
        max_days: int = 5,
        wdc: bool = False,
        weekend_only: bool = False,
        fri_sat_micro_only: bool = False,
    ) -> Optional[dict]:
        if fri_sat_micro_only:
            min_days = 1
            max_days = 3

        snap = self.get_snapshot(months=months)
        iata = iata.upper()
        key = (airline, iata)
        if key not in snap.routes:
            # Try case-insensitive lookup
            for k in snap.routes:
                if k[0].lower() == airline.lower() and k[1] == iata:
                    key = k
                    break
            else:
                return None

        meta = snap.routes[key]
        cal = snap.calendars.get(key, {"outbound": [], "inbound": []})
        median_rt = snap.route_medians_rt.get(key)
        median_ow = snap.route_medians_ow.get(key)

        outs = [
            {
                "date": f.date,
                "label": _format_date_pl(f.date)[0],
                "weekday": _format_date_pl(f.date)[1],
                "dep_time": f.departure_time,
                "arr_time": f.arrival_time,
                "price_pln": round(_effective_price(f, wdc), 2),
                "regular_pln": round(f.price_pln, 2),
            }
            for f in cal["outbound"]
        ]
        ins = [
            {
                "date": f.date,
                "label": _format_date_pl(f.date)[0],
                "weekday": _format_date_pl(f.date)[1],
                "dep_time": f.departure_time,
                "arr_time": f.arrival_time,
                "price_pln": round(_effective_price(f, wdc), 2),
                "regular_pln": round(f.price_pln, 2),
            }
            for f in cal["inbound"]
        ]

        # Build top 24 round-trip combinations for this route
        in_by_date = {datetime.date.fromisoformat(f.date): f for f in cal["inbound"]}
        combos: List[dict] = []
        for ob in cal["outbound"]:
            od = datetime.date.fromisoformat(ob.date)
            out_label, out_wd = _format_date_pl(ob.date)
            if (fri_sat_micro_only or weekend_only) and out_wd not in (4, 5):
                continue
            p_out = _effective_price(ob, wdc)
            for nights in range(min_days, max_days + 1):
                rd = od + datetime.timedelta(days=nights)
                ib = in_by_date.get(rd)
                if ib is None:
                    continue
                in_label, in_wd = _format_date_pl(ib.date)
                if (fri_sat_micro_only or weekend_only) and in_wd not in (6, 0):
                    continue
                p_in = _effective_price(ib, wdc)
                total = round(p_out + p_in, 2)
                disc = round((1 - total / median_rt) * 100) if (median_rt and median_rt > 0) else 0
                is_micro = bool(out_wd in (4, 5) and in_wd in (6, 0) and 1 <= nights <= 3)
                hours_in_city = _calc_hours_in_city(
                    ob.date, ob.departure_time, ob.arrival_time,
                    ib.date, ib.departure_time,
                    meta.distance_km, meta.country_code,
                )
                booking_url = (
                    build_ryanair_booking_url(iata, ob.date, ib.date)
                    if meta.airline == "Ryanair"
                    else build_wizzair_booking_url(iata, ob.date, ib.date)
                )
                combos.append(
                    {
                        "outbound_date": ob.date,
                        "outbound_label": out_label,
                        "outbound_dep_time": ob.departure_time,
                        "outbound_arr_time": ob.arrival_time,
                        "outbound_price": round(p_out, 2),
                        "inbound_date": ib.date,
                        "inbound_label": in_label,
                        "inbound_dep_time": ib.departure_time,
                        "inbound_arr_time": ib.arrival_time,
                        "inbound_price": round(p_in, 2),
                        "nights": nights,
                        "hours_in_city": hours_in_city,
                        "total_price": total,
                        "discount_pct": disc,
                        "deal_tier": _classify_deal(total, disc, "roundtrip"),
                        "is_fri_sat_micro": is_micro,
                        "booking_url": booking_url,
                    }
                )

        combos.sort(
            key=lambda c: (
                0 if (c["is_fri_sat_micro"] and c["nights"] == 1) else (1 if c["is_fri_sat_micro"] else 2),
                c["nights"],
                c["total_price"],
                c["outbound_date"],
            )
        )

        return {
            "route": asdict(meta),
            "median_rt": median_rt,
            "median_ow": median_ow,
            "outbound_calendar": outs,
            "inbound_calendar": ins,
            "top_combinations": combos[:24],
        }


engine = FlightEngine()
