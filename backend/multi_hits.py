"""Multi-airport round-trip Price Hit scanner: POZ, BER, WRO, GDN, WAW, WMI.

Scans ALL continents (Europa, Azja, Ameryka Płn., Ameryka Płd., Afryka, Oceania)
using per-continent Kayak Explore bounding boxes + Ryanair FareFinder roundTripFares.
100% Python stdlib (zero pip dependencies) for fast execution in GitHub Actions.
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

# Regional bounding boxes for Kayak Explore so EVERY continent returns rich hits
# (topRightLat, topRightLon, bottomLeftLat, bottomLeftLon, zoomLevel)
KAYAK_REGIONS: List[Tuple[str, float, float, float, float, int]] = [
    ("europa", 71.0, 42.0, 27.0, -25.0, 4),
    ("azja", 56.0, 150.0, -10.0, 34.0, 3),
    ("ameryka_pln", 64.0, -52.0, 7.0, -165.0, 3),
    ("ameryka_pld", 14.0, -33.0, -56.0, -83.0, 3),
    ("afryka", 37.5, 55.0, -36.0, -26.0, 3),
    ("oceania", -8.0, 180.0, -48.0, 110.0, 3),
]

CONTINENT_LABELS: Dict[str, str] = {
    "europa": "Europa",
    "azja": "Azja",
    "ameryka_pln": "Ameryka Płn.",
    "ameryka_pld": "Ameryka Płd.",
    "afryka": "Afryka",
    "oceania": "Australia i Oceania",
}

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

_EUROPE_COUNTRIES = {
    "polska", "niemcy", "francja", "włochy", "hiszpania", "portugalia", "grecja",
    "chorwacja", "wielka brytania", "irlandia", "holandia", "belgia", "szwajcaria",
    "austria", "czechy", "słowacja", "węgry", "rumunia", "bułgaria", "albania",
    "czarnogóra", "serbia", "bośnia i hercegowina", "macedonia północna", "słowenia",
    "dania", "szwecja", "norwegia", "finlandia", "islandia", "estonia", "łotwa",
    "litwa", "malta", "cypr", "luksemburg", "mołdawia", "ukraina", "kosowo",
    "turcja",
}

_ASIA_COUNTRIES = {
    "japonia", "korea południowa", "tajlandia", "wietnam", "chiny", "indie",
    "indonezja", "malezja", "singapur", "filipiny", "sri lanka", "malediwy",
    "nepal", "kambodża", "laos", "tajwan", "hongkong", "makau", "mongolia",
    "kazachstan", "uzbekistan", "kirgistan", "gruzja", "armenia", "azerbejdżan",
    "zjednoczone emiraty arabskie", "katar", "oman", "arabia saudyjska", "jordania",
    "izrael", "liban", "bahrajn", "kuwejt", "pakistan", "bangladesz",
}

_NORTH_AMERICA_COUNTRIES = {
    "stany zjednoczone", "kanada", "meksyk", "kuba", "dominikana", "jamajka",
    "kostaryka", "panama", "gwatemala", "salwador", "honduras", "nikaragua",
    "belize", "bahamy", "barbados", "trynidad i tobago", "portoryko", "aruba",
    "curaçao", "curacao", "saint lucia", "antigua i barbuda", "grenada",
}

_SOUTH_AMERICA_COUNTRIES = {
    "brazylia", "argentyna", "kolumbia", "peru", "chile", "ekwador", "boliwia",
    "urugwaj", "paragwaj", "wenezuela", "gujana", "surinam",
}

_AFRICA_COUNTRIES = {
    "maroko", "egipt", "tunezja", "algieria", "republika zielonego przylądka",
    "kenia", "tanzania", "republika południowej afryki", "rpa", "etiopia",
    "nigeria", "ghana", "senegal", "gambia", "mauritius", "seszele", "madagaskar",
    "namibia", "botswana", "uganda", "rwanda", "kamerun", "wybrzeże kości słoniowej",
    "mozambik", "zambia", "zimbabwe", "angola", "malawi", "benin", "togo",
}

_OCEANIA_COUNTRIES = {
    "australia", "nowa zelandia", "fidżi", "polinezja francuska", "papua-nowa gwinea",
    "nowa kaledonia", "samoa", "vanuatu", "tonga", "guam",
}


def classify_continent(country: str, lat: Optional[float], lon: Optional[float], fallback_region: str = "europa") -> str:
    c = (country or "").strip().lower()
    if c in _EUROPE_COUNTRIES:
        return "europa"
    if c in _ASIA_COUNTRIES:
        return "azja"
    if c in _NORTH_AMERICA_COUNTRIES:
        return "ameryka_pln"
    if c in _SOUTH_AMERICA_COUNTRIES:
        return "ameryka_pld"
    if c in _AFRICA_COUNTRIES:
        return "afryka"
    if c in _OCEANIA_COUNTRIES:
        return "oceania"

    # Coordinate fallback
    if lat is not None and lon is not None:
        if lon < -30:
            return "ameryka_pln" if lat >= 12.5 else "ameryka_pld"
        if lat < -10 and lon > 105:
            return "oceania"
        if lat < 35.5 and -26 <= lon <= 55:
            return "afryka"
        if lon > 42:
            return "azja"
        if lat >= 35.0 and -25 <= lon <= 45:
            return "europa"
    return fallback_region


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


def _typical_rt_benchmark(distance_km: int, is_lowcost: bool, continent: str) -> int:
    """Typical round-trip market benchmark in PLN by distance & continent."""
    if continent == "oceania":
        return 6600
    if continent == "ameryka_pld":
        return 4900
    if continent == "ameryka_pln":
        return 3600 if distance_km < 7800 else 4300
    if continent == "azja":
        if distance_km <= 3000:
            return 1450 if is_lowcost else 1950
        if distance_km <= 5500:
            return 2350
        return 4200
    if continent == "afryka":
        if distance_km <= 3200:
            return 1150 if is_lowcost else 1750
        if distance_km <= 5800:
            return 2750
        return 4100

    # Europe
    if distance_km <= 500:
        return 340 if is_lowcost else 580
    if distance_km <= 1150:
        return 460 if is_lowcost else 950
    if distance_km <= 2100:
        return 620 if is_lowcost else 1280
    if distance_km <= 3200:
        return 920 if is_lowcost else 1750
    return 1350 if is_lowcost else 2100


def _duration_bucket(nights: int) -> str:
    if nights <= 3:
        return "short"
    if nights <= 7:
        return "medium"
    return "long"


def _compute_hit_score(
    price_pln: float,
    discount_pct: int,
    pln_per_1000km: Optional[float],
    is_direct: bool,
    distance_km: int,
    continent: str,
) -> float:
    """Composite score rewarding jaw-dropping price hits (both ultra-cheap Europe & crazy long-haul drops)."""
    disc_part = max(0, discount_pct) * 1.25
    cheap_bonus = max(0.0, (280.0 - price_pln) / 11.0) if price_pln < 280 else 0.0
    km_bonus = max(0.0, (260.0 - (pln_per_1000km or 260.0)) / 9.0)
    # Intercontinental "HOHOHO" bonus when a faraway continent is at a fraction of normal price
    longhaul_bonus = 14.0 if (continent != "europa" and distance_km >= 4500 and discount_pct >= 45) else 0.0
    direct_bonus = 5.0 if is_direct else 0.0
    return round(disc_part + cheap_bonus + km_bonus + longhaul_bonus + direct_bonus, 1)


def _is_hohoho_hit(price_pln: float, discount_pct: int, pln_per_1000km: Optional[float], continent: str) -> bool:
    if discount_pct >= 62:
        return True
    if continent != "europa" and discount_pct >= 50:
        return True
    if price_pln <= 150:
        return True
    if pln_per_1000km is not None and pln_per_1000km <= 115:
        return True
    return False


def _fetch_kayak_region(origin: dict, region: Tuple[str, float, float, float, float, int]) -> List[dict]:
    orig_iata = origin["iata"]
    reg_key, tr_lat, tr_lon, bl_lat, bl_lon, zoom = region
    url = (
        f"https://www.kayak.pl/s/horizon/exploreapi/destinations"
        f"?airport={orig_iata}&budget=&depart=&return=&duration=&exactDates=false"
        f"&flightMaxStops=&flightMaxDuration=&stopsFilterActive=false"
        f"&topRightLat={tr_lat}&topRightLon={tr_lon}&bottomLeftLat={bl_lat}&bottomLeftLon={bl_lon}"
        f"&zoomLevel={zoom}"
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

        lat_f = float(lat)
        lon_f = float(lon)
        dist_km = _haversine_km(origin["lat"], origin["lon"], lat_f, lon_f)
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
        if nights < 1 or nights > 24:
            continue

        continent = classify_continent(country, lat_f, lon_f, fallback_region=reg_key)
        airline_code = str(d.get("airlineCode") or "").upper()
        airline_name = str(d.get("airline") or "Mix linii").strip()
        low_name = airline_name.lower()
        is_lowcost = (
            airline_code in LOWCOST_CODES
            or "ryanair" in low_name
            or "wizz" in low_name
            or "easyjet" in low_name
        )

        typical = _typical_rt_benchmark(dist_km, is_lowcost=is_lowcost, continent=continent)
        discount_pct = int(round((1.0 - price_pln / typical) * 100))
        pln_per_1000km = round(price_pln / (2.0 * dist_km / 1000.0), 1)

        # Thresholds: Europe needs strong drop or < 240 zł; intercontinental allows >= 25% drop so every continent has real hits
        if continent == "europa" and discount_pct < 38 and price_pln > 240:
            continue
        if continent != "europa" and discount_pct < 24 and pln_per_1000km > 260:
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
        hit_score = _compute_hit_score(price_pln, discount_pct, pln_per_1000km, is_direct, dist_km, continent)
        is_hohoho = _is_hohoho_hit(price_pln, discount_pct, pln_per_1000km, continent)

        out.append(
            {
                "id": f"HIT:KYK:{orig_iata}:{iata}:{dep_iso}:{ret_iso}",
                "origin_iata": orig_iata,
                "origin_city": origin["city"],
                "origin_short": origin["short"],
                "iata": iata,
                "city": display_city,
                "country": country,
                "continent": continent,
                "continent_label": CONTINENT_LABELS.get(continent, "Świat"),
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
                "is_hohoho": is_hohoho,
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

            lat_f = float(lat) if lat is not None else None
            lon_f = float(lon) if lon is not None else None
            dist_km = (
                _haversine_km(origin["lat"], origin["lon"], lat_f, lon_f)
                if lat_f is not None and lon_f is not None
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

            continent = classify_continent(country, lat_f, lon_f, fallback_region="europa")
            typical = _typical_rt_benchmark(dist_km, is_lowcost=True, continent=continent)
            discount_pct = int(round((1.0 - price_pln / typical) * 100))
            pln_per_1000km = round(price_pln / (2.0 * dist_km / 1000.0), 1)
            hit_score = _compute_hit_score(price_pln, discount_pct, pln_per_1000km, True, dist_km, continent)
            is_hohoho = _is_hohoho_hit(price_pln, discount_pct, pln_per_1000km, continent)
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
                    "continent": continent,
                    "continent_label": CONTINENT_LABELS.get(continent, "Europa"),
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
                    "is_hohoho": is_hohoho,
                    "source": "Ryanair Live",
                    "booking_url": booking_url,
                }
            )

    return out


def fetch_multi_airport_hits() -> dict:
    """Scan POZ, BER, WRO, GDN, WAW, WMI across all 6 continents and return balanced top hits."""
    t0 = time.monotonic()
    raw: List[dict] = []

    with ThreadPoolExecutor(max_workers=16) as pool:
        futs = []
        for origin in ORIGINS:
            for region in KAYAK_REGIONS:
                futs.append(pool.submit(_fetch_kayak_region, origin, region))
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

    # Keep balanced top hits PER CONTINENT so Azja / Ameryki / Afryka / Oceania are never crowded out by Europe!
    by_continent: Dict[str, List[dict]] = {}
    for d in best_by_key.values():
        by_continent.setdefault(d["continent"], []).append(d)

    continent_caps = {
        "europa": 80,
        "azja": 55,
        "ameryka_pln": 55,
        "ameryka_pld": 40,
        "afryka": 55,
        "oceania": 30,
    }

    selected: List[dict] = []
    for cont, items in by_continent.items():
        items.sort(key=lambda x: (-x["hit_score"], x["price_pln"]))
        cap = continent_caps.get(cont, 40)
        # Ensure variety across origins within each continent
        per_orig: Dict[str, int] = {}
        kept = 0
        for d in items:
            o = d["origin_iata"]
            if per_orig.get(o, 0) >= max(8, cap // 3):
                continue
            per_orig[o] = per_orig.get(o, 0) + 1
            selected.append(d)
            kept += 1
            if kept >= cap:
                break

    selected.sort(key=lambda x: (-x["hit_score"], x["price_pln"]))

    cheapest = min(selected, key=lambda x: x["price_pln"]) if selected else None
    top_hit = selected[0] if selected else None
    best_per_km = min(selected, key=lambda x: x["pln_per_1000km"] or 999999) if selected else None

    continent_counts = {c: sum(1 for d in selected if d["continent"] == c) for c in CONTINENT_LABELS}

    return {
        "fetched_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "duration_sec": round(time.monotonic() - t0, 2),
        "origins": [{"iata": o["iata"], "city": o["city"], "short": o["short"]} for o in ORIGINS],
        "continent_counts": continent_counts,
        "total_count": len(selected),
        "cheapest_pln": cheapest["price_pln"] if cheapest else None,
        "max_discount_pct": max((d["discount_pct"] for d in selected), default=0),
        "top_hit_id": top_hit["id"] if top_hit else None,
        "cheapest_id": cheapest["id"] if cheapest else None,
        "best_per_km_id": best_per_km["id"] if best_per_km else None,
        "deals": selected,
    }
