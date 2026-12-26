"""Wizz Air live POZ route and timetable fare fetcher with dynamic API version discovery."""

from __future__ import annotations

import datetime
import json
import re
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from typing import Dict, List, Optional, Tuple

from .fx import to_pln
from .ryanair import DailyFare, POZ_LAT, POZ_LON, RouteMeta, haversine_km

DEFAULT_API_BASE = "https://be.wizzair.com/29.33.0/Api"
API_CACHE_TTL = 6 * 3600

SCHENGEN_COUNTRIES = {
    "AT", "BE", "BG", "HR", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU",
    "IS", "IT", "LV", "LI", "LT", "LU", "MT", "NL", "NO", "PL", "PT", "RO",
    "SK", "SI", "ES", "SE", "CH",
}

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "pl-PL,pl;q=0.9,en;q=0.8",
    "Origin": "https://www.wizzair.com",
    "Referer": "https://www.wizzair.com/pl-pl",
}

_api_base_cache: str = DEFAULT_API_BASE
_api_base_ts: float = 0.0


def discover_wizz_api_base(force_refresh: bool = False) -> str:
    """Auto-discover the active Wizz Air backend API version from wizzair.com."""
    global _api_base_cache, _api_base_ts
    now = time.time()
    if not force_refresh and _api_base_ts > 0 and (now - _api_base_ts) < API_CACHE_TTL:
        return _api_base_cache

    try:
        req = urllib.request.Request(
            "https://www.wizzair.com/pl-pl",
            headers={
                "User-Agent": HEADERS["User-Agent"],
                "Accept-Language": "pl-PL,pl;q=0.9,en;q=0.8",
            },
        )
        with urllib.request.urlopen(req, timeout=12) as resp:
            html = resp.read().decode("utf-8", errors="ignore")
        match = re.search(r"https://be\.wizzair\.com/[0-9.]+/Api", html)
        if match:
            _api_base_cache = match.group(0)
            _api_base_ts = now
    except Exception:
        if _api_base_ts == 0:
            _api_base_ts = now - API_CACHE_TTL + 300

    return _api_base_cache


def fetch_wizzair_routes() -> Dict[str, RouteMeta]:
    """Fetch all active direct Wizz Air destinations from POZ."""
    api_base = discover_wizz_api_base()
    url = f"{api_base}/asset/map?languageCode=pl-pl"
    routes: Dict[str, RouteMeta] = {}

    try:
        req = urllib.request.Request(url, headers=HEADERS)
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except Exception:
        # Retry once with forced API version refresh in case version bumped
        api_base = discover_wizz_api_base(force_refresh=True)
        try:
            req = urllib.request.Request(f"{api_base}/asset/map?languageCode=pl-pl", headers=HEADERS)
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except Exception:
            return routes

    cities = {c["iata"]: c for c in data.get("cities", []) if c.get("iata")}
    poz = cities.get("POZ")
    if not poz:
        return routes

    for conn in poz.get("connections", []):
        iata = (conn.get("iata") or "").upper()
        if not iata or iata not in cities:
            continue
        cinfo = cities[iata]
        # Skip multi-airport city virtual hubs (e.g. LON) to avoid duplicates with LTN
        if cinfo.get("isFakeStation") or cinfo.get("isMac") or "(wszystkie" in (cinfo.get("shortName") or "").lower():
            continue
        country_code = (cinfo.get("countryCode") or "").upper()
        lat = float(cinfo.get("latitude") or 0.0)
        lon = float(cinfo.get("longitude") or 0.0)
        dist = haversine_km(POZ_LAT, POZ_LON, lat, lon) if (lat or lon) else 0
        city_name = cinfo.get("shortName") or iata

        routes[iata] = RouteMeta(
            airline="Wizz Air",
            iata=iata,
            city=city_name,
            airport_name=city_name,
            country=cinfo.get("countryName") or "",
            country_code=country_code,
            schengen=country_code in SCHENGEN_COUNTRIES,
            distance_km=dist,
            lat=lat,
            lon=lon,
        )

    return routes


def _date_chunks(start_date: datetime.date, end_date: datetime.date, chunk_days: int = 40) -> List[Tuple[str, str]]:
    chunks: List[Tuple[str, str]] = []
    cur = start_date
    while cur <= end_date:
        nxt = min(cur + datetime.timedelta(days=chunk_days - 1), end_date)
        chunks.append((cur.isoformat(), nxt.isoformat()))
        cur = nxt + datetime.timedelta(days=1)
    return chunks


def _post_timetable(
    api_base: str,
    dest: str,
    d_from: str,
    d_to: str,
    price_type: str,
) -> dict:
    payload = {
        "flightList": [
            {"departureStation": "POZ", "arrivalStation": dest, "from": d_from, "to": d_to},
            {"departureStation": dest, "arrivalStation": "POZ", "from": d_from, "to": d_to},
        ],
        "priceType": price_type,
        "adultCount": 1,
        "childCount": 0,
        "infantCount": 0,
    }
    hdrs = dict(HEADERS)
    hdrs["Content-Type"] = "application/json;charset=UTF-8"
    req = urllib.request.Request(
        f"{api_base}/search/timetable",
        data=json.dumps(payload).encode("utf-8"),
        headers=hdrs,
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _parse_wizz_leg(items: list) -> Dict[str, Tuple[float, float, str, str]]:
    """Return date -> (price_pln, orig_amount, orig_currency, dep_time)."""
    parsed: Dict[str, Tuple[float, float, str, str]] = {}
    for entry in items or []:
        price_obj = entry.get("price") or {}
        amount = price_obj.get("amount")
        if amount is None or float(amount) <= 0:
            continue
        curr = price_obj.get("currencyCode") or "PLN"
        dep_date = (entry.get("departureDate") or "")[:10]
        if not dep_date:
            continue
        dep_times = entry.get("departureDates") or []
        dep_time = dep_times[0][11:16] if dep_times and len(dep_times[0]) >= 16 else ""
        pln = to_pln(float(amount), curr)
        prev = parsed.get(dep_date)
        if prev is None or pln < prev[0]:
            parsed[dep_date] = (pln, float(amount), curr, dep_time)
    return parsed


def _fetch_wizz_route_chunk(
    args: Tuple[str, str, str, str],
) -> Tuple[str, Dict[str, DailyFare], Dict[str, DailyFare]]:
    api_base, dest, d_from, d_to = args
    out_map: Dict[str, DailyFare] = {}
    in_map: Dict[str, DailyFare] = {}
    try:
        reg = _post_timetable(api_base, dest, d_from, d_to, "regular")
        reg_out = _parse_wizz_leg(reg.get("outboundFlights") or [])
        reg_in = _parse_wizz_leg(reg.get("returnFlights") or [])

        wdc_out: Dict[str, Tuple[float, float, str, str]] = {}
        wdc_in: Dict[str, Tuple[float, float, str, str]] = {}
        try:
            wdc = _post_timetable(api_base, dest, d_from, d_to, "wdc")
            wdc_out = _parse_wizz_leg(wdc.get("outboundFlights") or [])
            wdc_in = _parse_wizz_leg(wdc.get("returnFlights") or [])
        except Exception:
            pass

        for day, (pln, orig_amt, orig_curr, dep_time) in reg_out.items():
            wdc_pln = wdc_out[day][0] if day in wdc_out else pln
            out_map[day] = DailyFare(
                date=day,
                departure_time=dep_time,
                arrival_time="",
                price_pln=pln,
                original_price=orig_amt,
                original_currency=orig_curr,
                price_wdc_pln=min(pln, wdc_pln),
            )

        for day, (pln, orig_amt, orig_curr, dep_time) in reg_in.items():
            wdc_pln = wdc_in[day][0] if day in wdc_in else pln
            in_map[day] = DailyFare(
                date=day,
                departure_time=dep_time,
                arrival_time="",
                price_pln=pln,
                original_price=orig_amt,
                original_currency=orig_curr,
                price_wdc_pln=min(pln, wdc_pln),
            )
    except Exception:
        pass
    return dest, out_map, in_map


def fetch_wizzair_calendar(
    start_date: datetime.date,
    end_date: datetime.date,
    routes: Optional[Dict[str, RouteMeta]] = None,
    max_workers: int = 6,
) -> Tuple[Dict[str, RouteMeta], Dict[str, Dict[str, List[DailyFare]]]]:
    """Fetch regular + WDC daily outbound & inbound fares for all Wizz Air POZ routes."""
    if routes is None:
        routes = fetch_wizzair_routes()

    api_base = discover_wizz_api_base()
    chunks = _date_chunks(start_date, end_date, chunk_days=40)
    tasks = [(api_base, iata, d1, d2) for iata in routes for (d1, d2) in chunks]

    merged: Dict[str, Dict[str, Dict[str, DailyFare]]] = {
        iata: {"outbound": {}, "inbound": {}} for iata in routes
    }

    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        for dest, out_map, in_map in pool.map(_fetch_wizz_route_chunk, tasks):
            if dest not in merged:
                continue
            for day, fare in out_map.items():
                prev = merged[dest]["outbound"].get(day)
                if prev is None or fare.price_pln < prev.price_pln:
                    merged[dest]["outbound"][day] = fare
            for day, fare in in_map.items():
                prev = merged[dest]["inbound"].get(day)
                if prev is None or fare.price_pln < prev.price_pln:
                    merged[dest]["inbound"][day] = fare

    calendars: Dict[str, Dict[str, List[DailyFare]]] = {}
    for iata, sides in merged.items():
        calendars[iata] = {
            "outbound": sorted(sides["outbound"].values(), key=lambda x: x.date),
            "inbound": sorted(sides["inbound"].values(), key=lambda x: x.date),
        }

    return routes, calendars


def build_wizzair_booking_url(
    dest_iata: str,
    date_out: str,
    date_in: Optional[str] = None,
) -> str:
    if date_in:
        return f"https://www.wizzair.com/pl-pl/booking/select-flight/POZ/{dest_iata}/{date_out}/{date_in}/1/0/0/null"
    return f"https://www.wizzair.com/pl-pl/booking/select-flight/POZ/{dest_iata}/{date_out}/null/1/0/0/null"
