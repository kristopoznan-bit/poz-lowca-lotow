"""Multi-airport round-trip Price Hit scanner: POZ, BER, WRO, GDN, WAW, WMI.

100% Python stdlib (zero pip dependencies) — runs inside GitHub Actions alongside
the Poznań scanner and feeds both the "Największy Hit Cenowy" web showcase and
the Gmail alert digest.

Sources (zero API keys):
  1. Kayak Explore global round-trip fare matrix per origin (all airlines:
     Ryanair, Wizz Air, easyJet, LOT, Lufthansa, KLM, SAS, charters, long-haul).
  2. Ryanair public FareFinder roundTripFares API per origin (ensures ultra-cheap
     short 1-3 night round-trips are always captured across all 6 airports).
"""

from __future__ import annotations

import datetime
import json
import math
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from typing import Dict, List, Optional, Tuple

from .fx import to_pln

USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

WEEKDAY_PL = ["Pon", "Wt", "Śr", "Czw", "Pt", "Sob", "Nd"]
MONTH_PL = [
    "", "sty", "lut", "mar", "kwi", "maj", "cze",
    "lip", "sie", "wrz", "paź", "lis", "gru",
]

ORIGINS: List[dict] = [
    {"iata": "POZ", "city": "Poznań", "short": "Poznań", "lat": 52.4210, "lon": 16.8263},
    {"iata": "BER", "city": "Berlin", "short": "Berlin", "lat": 52.3667, "lon": 13.5033},
    {"iata": "WRO", "city": "Wrocław", "short": "Wrocław", "lat": 51.1027, "lon": 16.8858},
    {"iata": "GDN", "city": "Gdańsk", "short": "Gdańsk", "lat": 54.3776, "lon": 18.4662},
    {"iata": "WAW", "city": "Warszawa (Chopin)", "short": "Warszawa WAW", "lat": 52.1657, "lon": 20.9671},
    {"iata": "WMI", "city": "Warszawa (Modlin)", "short": "Warszawa WMI", "lat": 52.4511, "lon": 20.6518},
]

ORIGINS_BY_IATA: Dict[str, dict] = {o["iata"]: o for o in ORIGINS}

CITY_CLEANUP: Dict[str, str] = {
    "TFS": "Teneryfa (Południe)",
    "TCI": "Teneryfa",
    "TFN": "Teneryfa",
    "BVC": "Boa Vista",
    "SID": "Sal (Wyspy Ziel. Przylądka)",
    "FNC": "Madera (Funchal)",
    "ACE": "Lanzarote",
    "LPA": "Gran Canaria",
    "FUE": "Fuerteventura",
    "ICN": "Seul",
    "EWR": "Nowy Jork (Newark)",
    "JFK": "Nowy Jork (JFK)",
    "BGY": "Mediolan (Bergamo)",
    "STN": "Londyn (Stansted)",
    "LTN": "Londyn (Luton)",
    "BVA": "Paryż (Beauvais)",
    "CRL": "Bruksela (Charleroi)",
    "CIA": "Rzym (Ciampino)",
    "FCO": "Rzym (Fiumicino)",
    "TSF": "Wenecja (Treviso)",
}

LOWCOST_CODES = {"FR", "RK", "RR", "LW", "W6", "W4", "W9", "U2", "EC", "DS"}


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> int:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return int(round(2 * r * math.asin(min(1.0, math.sqrt(a)))))


def _format_date_pl(iso_date: str) -> str:
    try:
        d = datetime.date.fromisoformat(iso_date)
        return f"{WEEKDAY_PL[d.weekday()]} {d.day} {MONTH_PL[d.month]}"
    except Exception:
        return iso_date


def _parse_kayak_date(yyyymmdd: str) -> str:
    s = str(yyyymmdd or "").strip()
    if len(s) == 8 and s.isdigit():
        return f"{s[:4]}-{s[4:6]}-{s[6:8]}"
    return s


def _http_get_json(url: str, timeout: int = 12) -> Optional[dict | list]:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "application/json, text/plain, */*",
            "Accept-Language": "pl-PL,pl;q=0.9,en;q=0.8",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def _typical_rt_benchmark(distance_km: int, is_lowcost: bool) -> int:
    """Typical round-trip market benchmark in PLN by distance."""
    if distance_km <= 500:
        return 340 if is_lowcost else 580
    if distance_km <= 1150:
        return 460 if is_lowcost else 950
    if distance_km <= 2100:
        return 620 if is_lowcost else 1280
    if distance_km <= 3200:
        return 920 if is_lowcost else 1750
    if distance_km <= 4400:
        return 1250 if is_lowcost else 2100
    if distance_km <= 6200:
        return 2600 if is_lowcost else 3100
    if distance_km <= 8200:
        return 3500
    if distance_km <= 10800:
        return 4400
    return 6500


def _duration_bucket(nights: int) -> str:
    if nights <= 3:
        return "short"
    if nights <= 7:
        return "medium"
    return "long"


def _compute_hit_score(price_pln: float, discount_pct: int, pln_per_1000km: Optional[float], is_direct: bool) -> float:
    """Composite 0..100+ score rewarding genuine price hits (big % drop + low absolute PLN + great value/km)."""
    disc_part = max(0, discount_pct) * 1.15
    # Reward ultra-low absolute prices (e.g. 90-220 zł RT)
    cheap_bonus = max(0.0, (320.0 - price_pln) / 10.0) if price_pln < 320 else 0.0
    # Reward great value per 1000 km (e.g. < 200 zł / 1000 km)
    km_bonus = max(0.0, (240.0 - (pln_per_1000km or 240.0)) / 10.0)
    direct_bonus = 6.0 if is_direct else 0.0
    return round(disc_part + cheap_bonus + km_bonus + direct_bonus, 1)


def _fetch_kayak_for_origin(origin: dict) -> List[dict]:
    orig_iata = origin["iata"]
    url = (
        f"https://www.kayak.pl/s/horizon/exploreapi/destinations"
        f"?airport={orig_iata}&budget=&depart=&return=&duration=&exactDates=false"
        f"&flightMaxStops=&flightMaxDuration=&stopsFilterActive=false"
        f"&topRightLat=72&topRightLon=180&bottomLeftLat=-60&bottomLeftLon=-180&zoomLevel=2"
    )
    try:
        data = _http_get_json(url, timeout=14)
    except Exception:
        return []
    if not isinstance(data, dict):
        return []

    today_iso = datetime.date.today().isoformat()
    out: List[dict] = []

    for d in data.get("destinations") or []:
        fi = d.get("flightInfo") or {}
        price_raw = fi.get("price")
        if price_raw is None:
            continue
        price_pln = round(float(price_raw))
        if price_pln < 45:
            continue

        airport = d.get("airport") or {}
        city_obj = d.get("city") or {}
        country_obj = d.get("country") or {}

        iata = str(airport.get("shortName") or "").upper()
        city = str(city_obj.get("name") or iata).strip()
        country = str(country_obj.get("name") or "").strip()
        lat = airport.get("latitude")
        lon = airport.get("longitude")
        if not iata or iata == orig_iata or lat is None or lon is None:
            continue

        dist_km = _haversine_km(origin["lat"], origin["lon"], float(lat), float(lon))
        if dist_km < 220:
            continue

        dep_iso = _parse_kayak_date(d.get("departd"))
        ret_iso = _parse_kayak_date(d.get("returnd"))
        if not dep_iso or not ret_iso or dep_iso < today_iso:
            continue

        try:
            nights = (datetime.date.fromisoformat(ret_iso) - datetime.date.fromisoformat(dep_iso)).days
        except Exception:
            nights = int(d.get("days") or 0)
        if nights < 1 or nights > 21:
            continue

        airline_code = str(d.get("airlineCode") or "").upper()
        airline_name = str(d.get("airline") or "Mix linii").strip()
        low_name = airline_name.lower()
        is_lowcost = (
            airline_code in LOWCOST_CODES
            or "ryanair" in low_name
            or "wizz" in low_name
            or "easyjet" in low_name
        )

        typical = _typical_rt_benchmark(dist_km, is_lowcost=is_lowcost)
        discount_pct = int(round((1.0 - price_pln / typical) * 100))
        pln_per_1000km = round(price_pln / (2.0 * dist_km / 1000.0), 1)

        # Keep only genuine price hits (either strong % discount or ultra-cheap RT)
        if discount_pct < 38 and price_pln > 240:
            continue

        max_stops = d.get("flightMaxStops")
        is_direct = max_stops == 0
        clickout = str(d.get("clickoutUrl") or "").strip()
        booking_url = (
            f"https://www.kayak.pl{clickout}"
            if clickout.startswith("/")
            else (clickout or f"https://www.kayak.pl/flights/{orig_iata}-{iata}/{dep_iso}/{ret_iso}/")
        )

        display_city = CITY_CLEANUP.get(iata, city)
        hit_score = _compute_hit_score(price_pln, discount_pct, pln_per_1000km, is_direct)

        out.append(
            {
                "id": f"HIT:KYK:{orig_iata}:{iata}:{dep_iso}:{ret_iso}",
                "origin_iata": orig_iata,
                "origin_city": origin["city"],
                "origin_short": origin["short"],
                "iata": iata,
                "city": display_city,
                "country": country,
                "airline": airline_name,
                "is_lowcost": is_lowcost,
                "is_direct": is_direct,
                "stops": max_stops if max_stops is not None else (0 if is_direct else 1),
                "distance_km": dist_km,
                "outbound_date": dep_iso,
                "outbound_label": _format_date_pl(dep_iso),
                "inbound_date": ret_iso,
                "inbound_label": _format_date_pl(ret_iso),
                "nights": nights,
                "duration_bucket": _duration_bucket(nights),
                "price_pln": price_pln,
                "typical_price_pln": typical,
                "discount_pct": max(0, discount_pct),
                "pln_per_1000km": pln_per_1000km,
                "hit_score": hit_score,
                "source": "Kayak Explore",
                "booking_url": booking_url,
            }
        )

    return out


def _fetch_ryanair_rt_for_origin(origin: dict, duration_ranges: List[Tuple[int, int]]) -> List[dict]:
    orig_iata = origin["iata"]
    today = datetime.date.today()
    dep_from = (today + datetime.timedelta(days=1)).isoformat()
    dep_to = (today + datetime.timedelta(days=115)).isoformat()
    ret_from = (today + datetime.timedelta(days=2)).isoformat()
    ret_to = (today + datetime.timedelta(days=130)).isoformat()

    out: List[dict] = []
    for d_min, d_max in duration_ranges:
        params = urllib.parse.urlencode(
            {
                "departureAirportIataCode": orig_iata,
                "outboundDepartureDateFrom": dep_from,
                "outboundDepartureDateTo": dep_to,
                "inboundDepartureDateFrom": ret_from,
                "inboundDepartureDateTo": ret_to,
                "durationFrom": d_min,
                "durationTo": d_max,
                "currency": "PLN",
                "limit": 25,
                "market": "pl-pl",
            }
        )
        url = f"https://services-api.ryanair.com/farfnd/v4/roundTripFares?{params}"
        try:
            data = _http_get_json(url, timeout=10)
        except Exception:
            continue
        if not isinstance(data, dict):
            continue

        for item in data.get("fares") or []:
            ob = item.get("outbound") or {}
            ib = item.get("inbound") or {}
            summary = item.get("summary") or {}
            price_obj = summary.get("price") or {}
            val = price_obj.get("value")
            curr = str(price_obj.get("currencyCode") or "PLN").upper()
            if val is None:
                continue
            price_pln = round(to_pln(float(val), curr))
            if price_pln < 40 or price_pln > 420:
                continue

            arr = ob.get("arrivalAirport") or {}
            iata = str(arr.get("iataCode") or "").upper()
            city = str(arr.get("city", {}).get("name") or arr.get("name") or iata).strip()
            country = str(arr.get("countryName") or "").strip()
            coords = arr.get("coordinates") or {}
            lat = coords.get("latitude")
            lon = coords.get("longitude")
            if not iata or iata == orig_iata:
                continue

            dist_km = (
                _haversine_km(origin["lat"], origin["lon"], float(lat), float(lon))
                if lat is not None and lon is not None
                else 950
            )
            if dist_km < 220:
                continue

            dep_iso = str(ob.get("departureDate") or "")[:10]
            ret_iso = str(ib.get("departureDate") or "")[:10]
            if not dep_iso or not ret_iso:
                continue
            try:
                nights = (datetime.date.fromisoformat(ret_iso) - datetime.date.fromisoformat(dep_iso)).days
            except Exception:
                continue
            if nights < 1 or nights > 21:
                continue

            typical = _typical_rt_benchmark(dist_km, is_lowcost=True)
            discount_pct = int(round((1.0 - price_pln / typical) * 100))
            pln_per_1000km = round(price_pln / (2.0 * dist_km / 1000.0), 1)
            hit_score = _compute_hit_score(price_pln, discount_pct, pln_per_1000km, is_direct=True)
            display_city = CITY_CLEANUP.get(iata, city)

            booking_url = (
                "https://www.ryanair.com/pl/pl/trip/flights/select"
                f"?adults=1&teens=0&children=0&infants=0&dateOut={dep_iso}&dateIn={ret_iso}"
                f"&isConnectedFlight=false&discount=0&promoCode=&isReturn=true"
                f"&originIata={orig_iata}&destinationIata={iata}"
            )

            out.append(
                {
                    "id": f"HIT:RYR:{orig_iata}:{iata}:{dep_iso}:{ret_iso}",
                    "origin_iata": orig_iata,
                    "origin_city": origin["city"],
                    "origin_short": origin["short"],
                    "iata": iata,
                    "city": display_city,
                    "country": country,
                    "airline": "Ryanair",
                    "is_lowcost": True,
                    "is_direct": True,
                    "stops": 0,
                    "distance_km": dist_km,
                    "outbound_date": dep_iso,
                    "outbound_label": _format_date_pl(dep_iso),
                    "inbound_date": ret_iso,
                    "inbound_label": _format_date_pl(ret_iso),
                    "nights": nights,
                    "duration_bucket": _duration_bucket(nights),
                    "price_pln": price_pln,
                    "typical_price_pln": typical,
                    "discount_pct": max(0, discount_pct),
                    "pln_per_1000km": pln_per_1000km,
                    "hit_score": hit_score,
                    "source": "Ryanair Live",
                    "booking_url": booking_url,
                }
            )

    return out


def fetch_multi_airport_hits() -> dict:
    """Scan POZ, BER, WRO, GDN, WAW, WMI in parallel and return top round-trip price hits."""
    t0 = time.monotonic()
    raw: List[dict] = []

    with ThreadPoolExecutor(max_workers=12) as pool:
        futs = []
        for origin in ORIGINS:
            futs.append(pool.submit(_fetch_kayak_for_origin, origin))
            futs.append(pool.submit(_fetch_ryanair_rt_for_origin, origin, [(1, 3), (4, 7), (8, 14)]))
        for f in futs:
            try:
                raw.extend(f.result())
            except Exception:
                pass

    # Deduplicate by (origin_iata, iata, duration_bucket) keeping the best hit_score / cheapest
    best_by_key: Dict[Tuple[str, str, str], dict] = {}
    for d in raw:
        key = (d["origin_iata"], d["iata"], d["duration_bucket"])
        prev = best_by_key.get(key)
        if not prev or (d["hit_score"], -d["price_pln"]) > (prev["hit_score"], -prev["price_pln"]):
            best_by_key[key] = d

    deduped = list(best_by_key.values())
    deduped.sort(key=lambda x: (-x["hit_score"], x["price_pln"]))

    # Keep balanced top hits across all 6 origins & all 3 duration buckets (up to 160 deals)
    selected: List[dict] = []
    per_origin_bucket: Dict[Tuple[str, str], int] = {}
    for d in deduped:
        ob_key = (d["origin_iata"], d["duration_bucket"])
        cnt = per_origin_bucket.get(ob_key, 0)
        if cnt >= 12:
            continue
        per_origin_bucket[ob_key] = cnt + 1
        selected.append(d)
        if len(selected) >= 180:
            break

    cheapest = min(selected, key=lambda x: x["price_pln"]) if selected else None
    top_hit = selected[0] if selected else None
    best_per_km = min(selected, key=lambda x: x["pln_per_1000km"] or 999999) if selected else None

    return {
        "fetched_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "duration_sec": round(time.monotonic() - t0, 2),
        "origins": [{"iata": o["iata"], "city": o["city"], "short": o["short"]} for o in ORIGINS],
        "total_count": len(selected),
        "cheapest_pln": cheapest["price_pln"] if cheapest else None,
        "max_discount_pct": max((d["discount_pct"] for d in selected), default=0),
        "top_hit_id": top_hit["id"] if top_hit else None,
        "cheapest_id": cheapest["id"] if cheapest else None,
        "best_per_km_id": best_per_km["id"] if best_per_km else None,
        "deals": selected,
    }
