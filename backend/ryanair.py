"""Ryanair live POZ route and daily cheapest-fare fetcher (zero API keys)."""

from __future__ import annotations

import datetime
import http.client
import json
import math
import ssl
import threading
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

from .fx import to_pln

POZ_LAT = 52.4210
POZ_LON = 16.8263

RYANAIR_HOST = "services-api.ryanair.com"
ROUTES_URL = f"https://{RYANAIR_HOST}/views/locate/searchWidget/routes/pl/airport/POZ"
CHEAPEST_PER_DAY_PATH = (
    "/farfnd/v4/oneWayFares/{orig}/{dest}/cheapestPerDay"
    "?outboundMonthOfDate={month}&currency=PLN"
)

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json",
    "Accept-Language": "pl-PL,pl;q=0.9,en;q=0.8",
    "Connection": "keep-alive",
}

_ssl_ctx = ssl.create_default_context()
_thread_local = threading.local()


@dataclass
class RouteMeta:
    airline: str
    iata: str
    city: str
    airport_name: str
    country: str
    country_code: str
    schengen: bool
    distance_km: int
    lat: float
    lon: float


@dataclass
class DailyFare:
    date: str              # YYYY-MM-DD
    departure_time: str    # HH:MM or ""
    arrival_time: str      # HH:MM or ""
    price_pln: float
    original_price: float
    original_currency: str
    price_wdc_pln: Optional[float] = None


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> int:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return int(round(2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))))


def _fetch_json(url: str, timeout: int = 12) -> Optional[dict | list]:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _get_keepalive_conn() -> http.client.HTTPSConnection:
    conn = getattr(_thread_local, "conn", None)
    if conn is None:
        conn = http.client.HTTPSConnection(RYANAIR_HOST, timeout=8, context=_ssl_ctx)
        _thread_local.conn = conn
    return conn


def _reset_keepalive_conn() -> None:
    conn = getattr(_thread_local, "conn", None)
    if conn is not None:
        try:
            conn.close()
        except Exception:
            pass
    _thread_local.conn = None


def _fetch_ryanair_path(path: str) -> Optional[dict]:
    for _ in range(2):
        try:
            conn = _get_keepalive_conn()
            conn.request("GET", path, headers=HEADERS)
            resp = conn.getresponse()
            body = resp.read()
            if resp.status == 200:
                return json.loads(body.decode("utf-8"))
            return None
        except Exception:
            _reset_keepalive_conn()
    return None


def fetch_ryanair_routes() -> Dict[str, RouteMeta]:
    """Fetch all active direct Ryanair destinations from POZ."""
    raw = _fetch_json(ROUTES_URL, timeout=15)
    routes: Dict[str, RouteMeta] = {}
    if not isinstance(raw, list):
        return routes

    for item in raw:
        ap = item.get("arrivalAirport") or {}
        iata = (ap.get("code") or "").upper()
        if not iata:
            continue
        city = (ap.get("city") or {}).get("name") or ap.get("name") or iata
        airport_name = ap.get("name") or city
        country_obj = ap.get("country") or {}
        country = country_obj.get("name") or ""
        country_code = (country_obj.get("code") or "").upper()
        schengen = bool(country_obj.get("schengen", False))
        coords = ap.get("coordinates") or {}
        lat = float(coords.get("latitude") or 0.0)
        lon = float(coords.get("longitude") or 0.0)
        dist = haversine_km(POZ_LAT, POZ_LON, lat, lon) if (lat or lon) else 0

        routes[iata] = RouteMeta(
            airline="Ryanair",
            iata=iata,
            city=city,
            airport_name=airport_name,
            country=country,
            country_code=country_code,
            schengen=schengen,
            distance_km=dist,
            lat=lat,
            lon=lon,
        )
    return routes


def _months_covering(start_date: datetime.date, end_date: datetime.date) -> List[str]:
    months: List[str] = []
    cur = start_date.replace(day=1)
    limit = end_date.replace(day=1)
    while cur <= limit:
        months.append(cur.isoformat())
        if cur.month == 12:
            cur = cur.replace(year=cur.year + 1, month=1)
        else:
            cur = cur.replace(month=cur.month + 1)
    return months


def _fetch_month_fares(args: Tuple[str, str, str]) -> Tuple[str, str, List[DailyFare]]:
    orig, dest, month_str = args
    path = CHEAPEST_PER_DAY_PATH.format(orig=orig, dest=dest, month=month_str)
    fares: List[DailyFare] = []
    try:
        data = _fetch_ryanair_path(path)
        if not isinstance(data, dict):
            return orig, dest, fares
        for entry in (data.get("outbound") or {}).get("fares") or []:
            if entry.get("unavailable") or entry.get("soldOut"):
                continue
            price_obj = entry.get("price")
            if not price_obj or price_obj.get("value") is None:
                continue
            day = entry.get("day") or ""
            dep_dt = entry.get("departureDate") or ""
            arr_dt = entry.get("arrivalDate") or ""
            dep_time = dep_dt[11:16] if len(dep_dt) >= 16 else ""
            arr_time = arr_dt[11:16] if len(arr_dt) >= 16 else ""
            val = float(price_obj["value"])
            curr = price_obj.get("currencyCode") or "PLN"
            fares.append(
                DailyFare(
                    date=day,
                    departure_time=dep_time,
                    arrival_time=arr_time,
                    price_pln=to_pln(val, curr),
                    original_price=val,
                    original_currency=curr,
                )
            )
    except Exception:
        pass
    return orig, dest, fares


def fetch_ryanair_calendar(
    start_date: datetime.date,
    end_date: datetime.date,
    routes: Optional[Dict[str, RouteMeta]] = None,
    max_workers: int = 10,
) -> Tuple[Dict[str, RouteMeta], Dict[str, Dict[str, List[DailyFare]]]]:
    """
    Fetch daily outbound & inbound fares for all active Ryanair POZ routes.

    Returns:
      routes: iata -> RouteMeta
      calendars: iata -> {"outbound": [DailyFare], "inbound": [DailyFare]}
    """
    if routes is None:
        routes = fetch_ryanair_routes()

    months = _months_covering(start_date, end_date)
    tasks: List[Tuple[str, str, str]] = []
    for iata in routes:
        for m in months:
            tasks.append(("POZ", iata, m))
            tasks.append((iata, "POZ", m))

    calendars: Dict[str, Dict[str, List[DailyFare]]] = {
        iata: {"outbound": [], "inbound": []} for iata in routes
    }

    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        for orig, dest, day_fares in pool.map(_fetch_month_fares, tasks):
            if not day_fares:
                continue
            if orig == "POZ" and dest in calendars:
                calendars[dest]["outbound"].extend(day_fares)
            elif dest == "POZ" and orig in calendars:
                calendars[orig]["inbound"].extend(day_fares)

    start_iso = start_date.isoformat()
    end_iso = end_date.isoformat()
    for iata, bucket in calendars.items():
        # Deduplicate by date keeping lowest fare, filter to requested range
        for side in ("outbound", "inbound"):
            by_day: Dict[str, DailyFare] = {}
            for f in bucket[side]:
                if start_iso <= f.date <= end_iso:
                    prev = by_day.get(f.date)
                    if prev is None or f.price_pln < prev.price_pln:
                        by_day[f.date] = f
            bucket[side] = sorted(by_day.values(), key=lambda x: x.date)

    return routes, calendars


def build_ryanair_booking_url(
    dest_iata: str,
    date_out: str,
    date_in: Optional[str] = None,
) -> str:
    if date_in:
        return (
            "https://www.ryanair.com/pl/pl/trip/flights/select"
            f"?adults=1&teens=0&children=0&infants=0"
            f"&dateOut={date_out}&dateIn={date_in}"
            f"&isConnectedFlight=false&discount=0&promoCode="
            f"&isReturn=true&originIata=POZ&destinationIata={dest_iata}"
        )
    return (
        "https://www.ryanair.com/pl/pl/trip/flights/select"
        f"?adults=1&teens=0&children=0&infants=0"
        f"&dateOut={date_out}"
        f"&isConnectedFlight=false&discount=0&promoCode="
        f"&isReturn=false&originIata=POZ&destinationIata={dest_iata}"
    )
