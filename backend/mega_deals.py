"""Mega-deals scanner for OTHER airlines & charters departing Poznań (POZ).

100% Python stdlib (zero pip dependencies) so it runs natively inside GitHub Actions.
Sources:
  1. Kayak Explore POZ live fare matrix (LOT, Lufthansa, KLM, SAS, SWISS, Air France,
     Delta, United, Turkish, Singapore Airlines, Enter Air & multi-carrier combos).
  2. Rainbow Bilety Czarterowe (biletyczarterowe.r.pl) live POZ charter fares with
     20-23 kg checked baggage included (Enter Air, World2Fly, Electra Airways, LOT).
  3. Polish POZ flash-sale & error-fare RSS radar (Fly4free POZ, MlecznePodróże POZ,
     WakacyjniPiraci) strictly filtered for actual flight bargains departing Poznań.

Only genuine "ułamek ceny" (fraction-of-typical-price) bargains pass the filter.
"""

from __future__ import annotations

import datetime
import html as html_lib
import json
import math
import re
import time
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime
from typing import Dict, Iterable, List, Optional, Set, Tuple

POZ_LAT = 52.4210
POZ_LON = 16.8263

USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

LOWCOST_CODES = {"FR", "RK", "RR", "LW", "W6", "W4", "W9"}

WEEKDAY_PL = ["Pon", "Wt", "Śr", "Czw", "Pt", "Sob", "Nd"]
MONTH_PL = [
    "", "sty", "lut", "mar", "kwi", "maj", "cze",
    "lip", "sie", "wrz", "paź", "lis", "gru",
]

# Metro grouping to deduplicate multiple airports serving the same city (e.g. NYC/JFK/EWR)
METRO_GROUPS: Dict[str, str] = {
    "TCI": "Teneryfa", "TFS": "Teneryfa", "TFN": "Teneryfa",
    "NYC": "Nowy Jork", "JFK": "Nowy Jork", "EWR": "Nowy Jork", "LGA": "Nowy Jork",
    "REK": "Reykjavik", "KEF": "Reykjavik",
    "SEL": "Seul", "ICN": "Seul", "GMP": "Seul",
    "TYO": "Tokio", "HND": "Tokio", "NRT": "Tokio",
    "YTO": "Toronto", "YYZ": "Toronto", "YTZ": "Toronto",
    "CHI": "Chicago", "ORD": "Chicago", "MDW": "Chicago",
    "MIA": "Miami", "FLL": "Miami / Fort Lauderdale",
    "LAX": "Los Angeles", "BUR": "Los Angeles", "SNA": "Los Angeles",
    "LON": "Londyn", "LHR": "Londyn", "LGW": "Londyn", "LCY": "Londyn", "STN": "Londyn", "LTN": "Londyn",
    "PAR": "Paryż", "CDG": "Paryż", "ORY": "Paryż", "BVA": "Paryż",
    "MIL": "Mediolan", "MXP": "Mediolan", "LIN": "Mediolan", "BGY": "Mediolan",
    "ROM": "Rzym", "FCO": "Rzym", "CIA": "Rzym",
    "WAW": "Warszawa", "WMI": "Warszawa",
    "BRU": "Bruksela", "CRL": "Bruksela",
    "BUH": "Bukareszt", "OTP": "Bukareszt",
    "IST": "Stambuł", "SAW": "Stambuł",
    "BKK": "Bangkok", "DMK": "Bangkok",
}

LEGACY_AIRLINES = {
    "LOT", "Lufthansa", "KLM", "Scandinavian Airlines", "SWISS", "Air France",
    "Austrian Airlines", "British Airways", "Turkish Airlines", "Emirates",
    "Qatar Airways", "Etihad Airways", "Delta", "United Airlines", "American Airlines",
    "Singapore Airlines", "TAP AIR PORTUGAL", "Iberia", "Finnair", "ITA Airways",
    "Aegean Airlines", "Brussels Airlines", "flydubai", "Air Canada", "ANA", "JAL",
}

CHARTER_AIRLINES = {
    "Enter Air", "World2Fly", "Smartwings", "Electra Airways", "Nouvelair",
    "Buzz", "LOT Charters", "Corendon Airlines", "SunExpress", "Pegasus",
    "Ryanair Sun", "SkyUp", "Air Cairo",
}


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


def _http_get(url: str, timeout: int = 12) -> str:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "application/json, application/xml, text/html, */*",
            "Accept-Language": "pl-PL,pl;q=0.9,en;q=0.8",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="replace")


def _typical_roundtrip_pln(distance_km: int, is_legacy: bool, is_charter: bool) -> int:
    """Realistic typical round-trip benchmark price from POZ in PLN by distance & carrier tier."""
    if distance_km <= 450:
        base = 580  # e.g. LOT POZ-WAW
    elif distance_km <= 1150:
        base = 1150 if is_legacy else 900
    elif distance_km <= 2200:
        base = 1400 if is_legacy else 1180
    elif distance_km <= 3200:
        # Morocco, Egypt, Iceland, Cyprus, Canary fringes
        base = 1950 if is_legacy else 1650
    elif distance_km <= 4300:
        # Canaries (TFS/ACE/FUE/LPA), Madeira (FNC), Dubai (DXB)
        base = 2200 if is_legacy else 1850
    elif distance_km <= 6000:
        # Cape Verde (BVC/SID), Central Asia, East Africa
        base = 3200 if is_legacy else 2900
    elif distance_km <= 7600:
        # US East Coast / Chicago / Toronto / Zanzibar
        base = 3700
    elif distance_km <= 10500:
        # Miami, LA, Seoul, Tokyo, Bangkok, Vietnam, Cape Town
        base = 4600
    else:
        # Australia, Hawaii, South America
        base = 6900

    if is_charter:
        # Direct charter flights include 20-23 kg checked luggage
        base += 250
    return base


def _classify_mega(discount_pct: int, distance_km: int, pln_per_1000km: Optional[float], is_legacy: bool) -> Optional[str]:
    """Return 'fraction' (ułamek ceny) or 'mega', or None if not a genuine mega deal."""
    if discount_pct >= 52:
        return "fraction"
    if distance_km >= 2400 and pln_per_1000km is not None and pln_per_1000km <= 125 and discount_pct >= 45:
        return "fraction"
    if discount_pct >= 40:
        return "mega"
    if is_legacy and discount_pct >= 36:
        return "mega"
    return None


def _parse_kayak_date(yyyymmdd: str) -> str:
    s = str(yyyymmdd or "").strip()
    if len(s) == 8 and s.isdigit():
        return f"{s[:4]}-{s[4:6]}-{s[6:8]}"
    return s


def fetch_kayak_mega_deals(lowcost_iatas: Optional[Set[str]] = None) -> List[dict]:
    """Fetch POZ global fare matrix from Kayak Explore & extract ONLY fraction-of-price bargains."""
    url = (
        "https://www.kayak.pl/s/horizon/exploreapi/destinations"
        "?airport=POZ&budget=&depart=&return=&duration=&exactDates=false"
        "&flightMaxStops=&flightMaxDuration=&stopsFilterActive=false"
        "&topRightLat=72&topRightLon=180&bottomLeftLat=-60&bottomLeftLon=-180&zoomLevel=2"
    )
    # Also fetch direct-only non-lowcost deals (e.g. LOT WAW, SWISS ZRH, KLM AMS, LH FRA)
    url_direct = (
        "https://www.kayak.pl/s/horizon/exploreapi/destinations"
        "?airport=POZ&budget=&depart=&return=&duration=&exactDates=false"
        "&flightMaxStops=0&flightMaxDuration=&stopsFilterActive=true"
        "&topRightLat=72&topRightLon=180&bottomLeftLat=-60&bottomLeftLon=-180&zoomLevel=2"
    )

    lowcost_iatas = {x.upper() for x in (lowcost_iatas or set())}
    raw_items: List[Tuple[dict, bool]] = []

    try:
        data = json.loads(_http_get(url, timeout=14))
        for d in data.get("destinations") or []:
            raw_items.append((d, False))
    except Exception:
        pass

    try:
        data_dir = json.loads(_http_get(url_direct, timeout=10))
        for d in data_dir.get("destinations") or []:
            raw_items.append((d, True))
    except Exception:
        pass

    today_iso = datetime.date.today().isoformat()
    candidates: List[dict] = []

    for d, forced_direct in raw_items:
        airline_code = str(d.get("airlineCode") or "").upper()
        airline_name = str(d.get("airline") or "").strip()
        if not airline_name:
            continue

        # Exclude Ryanair & Wizz Air completely (already tracked in main panel)
        low_name = airline_name.lower()
        if airline_code in LOWCOST_CODES or "ryanair" in low_name or "wizz" in low_name:
            continue

        fi = d.get("flightInfo") or {}
        price_raw = fi.get("price")
        if price_raw is None:
            continue
        price = round(float(price_raw))
        if price < 120:
            continue

        airport = d.get("airport") or {}
        city_obj = d.get("city") or {}
        country_obj = d.get("country") or {}

        iata = str(airport.get("shortName") or "").upper()
        city = str(city_obj.get("name") or iata).strip()
        country = str(country_obj.get("name") or "").strip()
        lat = airport.get("latitude")
        lon = airport.get("longitude")
        if not iata or lat is None or lon is None:
            continue

        dist_km = _haversine_km(POZ_LAT, POZ_LON, float(lat), float(lon))
        if dist_km < 180:
            continue

        is_multi = not airline_code or "kilka linii" in low_name
        is_legacy = airline_name in LEGACY_AIRLINES or (bool(airline_code) and not is_multi and airline_name not in CHARTER_AIRLINES)
        is_charter = airline_name in CHARTER_AIRLINES

        # Skip generic "Kilka linii" deals to airports already served directly by Ryanair/Wizz Air from POZ
        # (those are usually just low-cost mixes already covered in Tab 1!)
        if is_multi and iata in lowcost_iatas:
            continue
        # Also skip domestic/nearby "Kilka linii" noise (e.g. POZ->WMI/KRK/KSC with self-transfer)
        if is_multi and dist_km < 1500:
            continue

        dep_iso = _parse_kayak_date(d.get("departd"))
        ret_iso = _parse_kayak_date(d.get("returnd"))
        if not dep_iso or dep_iso < today_iso:
            continue

        days = int(d.get("days") or 0)
        if days <= 0 and ret_iso:
            try:
                days = (datetime.date.fromisoformat(ret_iso) - datetime.date.fromisoformat(dep_iso)).days
            except Exception:
                days = 0

        typical_pln = _typical_roundtrip_pln(dist_km, is_legacy=is_legacy, is_charter=is_charter)
        discount_pct = int(round((1.0 - price / typical_pln) * 100))
        pln_per_1000km = round(price / (2.0 * dist_km / 1000.0), 1)

        tier = _classify_mega(discount_pct, dist_km, pln_per_1000km, is_legacy=is_legacy)
        if not tier:
            continue

        max_stops = 0 if forced_direct else d.get("flightMaxStops")
        clickout = str(d.get("clickoutUrl") or "").strip()
        booking_url = (
            f"https://www.kayak.pl{clickout}"
            if clickout.startswith("/")
            else (clickout or f"https://www.kayak.pl/flights/POZ-{iata}/{dep_iso}/{ret_iso}/")
        )

        # Clean display name for TFS/TCI ("Granadilla" -> "Teneryfa Południe")
        display_city = city
        if iata == "TFS":
            display_city = "Teneryfa (Południe)"
        elif iata in ("TCI", "TFN"):
            display_city = "Teneryfa"
        elif iata == "BVC":
            display_city = "Boa Vista (Wyspy Ziel. Przylądka)"
        elif iata == "SID":
            display_city = "Sal (Wyspy Ziel. Przylądka)"
        elif iata == "FNC":
            display_city = "Madera (Funchal)"
        elif iata == "ACE":
            display_city = "Lanzarote"
        elif iata == "ICN":
            display_city = "Seul"
        elif iata == "EWR":
            display_city = "Nowy Jork (Newark)"

        metro_key = METRO_GROUPS.get(iata, city.lower())
        category = "legacy" if is_legacy else ("charter" if is_charter else "exotic")
        if dist_km >= 2400 and category != "charter":
            region_tag = "dalekie" if dist_km >= 5500 else "cieple"
        else:
            region_tag = "europa"

        airline_label = "Mix linii (rejsowe/składak)" if is_multi else airline_name

        candidates.append(
            {
                "id": f"MEGA:KAYAK:{iata}:{dep_iso}:{ret_iso}:{airline_code or 'MULTI'}",
                "source": "Kayak Explore",
                "category": category,
                "region_tag": region_tag,
                "tier": tier,  # "fraction" (ułamek ceny) | "mega"
                "airline": airline_label,
                "airline_code": airline_code or "MIX",
                "is_legacy": is_legacy,
                "is_charter": is_charter,
                "is_direct": max_stops == 0,
                "stops": max_stops,
                "iata": iata,
                "city": display_city,
                "metro_key": metro_key,
                "country": country,
                "distance_km": dist_km,
                "outbound_date": dep_iso,
                "outbound_label": _format_date_pl(dep_iso),
                "inbound_date": ret_iso,
                "inbound_label": _format_date_pl(ret_iso) if ret_iso else "",
                "nights": days,
                "price_pln": price,
                "typical_price_pln": typical_pln,
                "discount_pct": discount_pct,
                "pln_per_1000km": pln_per_1000km,
                "baggage": "Bagaż rejestrowany wg taryfy" if is_legacy else "Bagaż podręczny",
                "booking_url": booking_url,
                "note": (
                    "Bezpośredni z POZ"
                    if max_stops == 0
                    else ("1 przesiadka" if max_stops == 1 else "Połączenie łączone z POZ")
                ),
            }
        )

    # Deduplicate by metro_key: prefer concrete airport IATA over MAC city codes, and named legacy carrier when close in price
    mac_codes = {"TCI", "NYC", "REK", "SEL", "TYO", "YTO", "CHI", "LON", "PAR", "MIL", "ROM", "BUH"}
    best_by_metro: Dict[str, dict] = {}
    for item in candidates:
        key = item["metro_key"]
        prev = best_by_metro.get(key)
        if prev is None:
            best_by_metro[key] = item
        else:
            prev_is_mac = prev["iata"] in mac_codes
            curr_is_mac = item["iata"] in mac_codes
            if item["price_pln"] < prev["price_pln"] - 30:
                best_by_metro[key] = item
            elif item["price_pln"] <= prev["price_pln"] + 10 and prev_is_mac and not curr_is_mac:
                best_by_metro[key] = item
            elif item["is_legacy"] and not prev["is_legacy"] and item["price_pln"] <= prev["price_pln"] * 1.12:
                best_by_metro[key] = item

    result = list(best_by_metro.values())
    result.sort(key=lambda x: (-x["discount_pct"], x["pln_per_1000km"] or 9999, x["price_pln"]))
    return result


def fetch_rainbow_poz_charters() -> List[dict]:
    """Parse live POZ direct charter offers from Rainbow (biletyczarterowe.r.pl).

    Only surfaces genuine bargain charter drops (discount >= 35% vs typical charter price).
    """
    try:
        html = _http_get("https://biletyczarterowe.r.pl/", timeout=12)
    except Exception:
        return []

    m = re.search(r'id="__NUXT_DATA__">(.*?)</script>', html, re.S)
    if not m:
        return []

    try:
        arr = json.loads(m.group(1))
    except Exception:
        return []

    def nuxt_val(idx, depth: int = 0):
        if depth > 6 or not isinstance(idx, int) or idx < 0 or idx >= len(arr):
            return idx
        v = arr[idx]
        if isinstance(v, list):
            if len(v) == 2 and v[0] in ("ShallowReactive", "Reactive", "Ref", "EmptyRef", "EmptyShallowRef"):
                return nuxt_val(v[1], depth + 1)
            return [nuxt_val(x, depth + 1) if isinstance(x, int) else x for x in v]
        if isinstance(v, dict):
            return {k: (nuxt_val(x, depth + 1) if isinstance(x, int) else x) for k, x in v.items()}
        return v

    today_iso = datetime.date.today().isoformat()
    deals: List[dict] = []

    for i, item in enumerate(arr):
        if not (isinstance(item, dict) and "Cena" in item and "Klucz" in item and "Nazwa" in item):
            continue
        o = nuxt_val(i)
        dl = o.get("DataLayer") if isinstance(o.get("DataLayer"), dict) else {}
        dl_name = str(dl.get("name") or "")
        if "POZ -" not in dl_name and "POZ-" not in dl_name:
            continue

        try:
            price = int(round(float(o.get("Cena") or 0)))
        except Exception:
            continue
        if price <= 0:
            continue

        iata = str(o.get("Klucz") or "").upper()
        city = str(o.get("Nazwa") or iata).strip()
        country = str(o.get("Panstwo") or "").strip()
        airline = str(dl.get("brand") or "Czarter Rainbow").strip()
        dep_iso = str(o.get("TerminWyjazdu") or "")[:10]
        if not dep_iso or dep_iso < today_iso:
            continue

        one_way = bool(o.get("oneWay"))
        bag_kg = o.get("Bagaz")
        bag_str = f"Bagaż rejestrowany {bag_kg} kg w cenie" if bag_kg else "Bagaż rejestrowany w cenie"

        lat = o.get("SzerokoscGeo")
        lon = o.get("DlugoscGeo")
        try:
            dist_km = _haversine_km(POZ_LAT, POZ_LON, float(lat), float(lon))
        except Exception:
            dist_km = 2000

        typical_pln = _typical_roundtrip_pln(dist_km, is_legacy=False, is_charter=True)
        if one_way:
            typical_pln = int(round(typical_pln * 0.55))

        discount_pct = int(round((1.0 - price / typical_pln) * 100))
        # Strict mega-deal filter for charters: only show when truly cheap (e.g. last-minute drop!)
        if discount_pct < 35:
            continue

        tier = "fraction" if discount_pct >= 50 else "mega"
        pln_per_1000km = round(price / ((1.0 if one_way else 2.0) * max(dist_km, 1) / 1000.0), 1)
        country_url = str(o.get("PanstwoUrl") or "").strip()
        city_url = str(o.get("NazwaUrl") or "").strip()
        booking_url = (
            f"https://biletyczarterowe.r.pl/{country_url}/{city_url}"
            if country_url and city_url
            else "https://biletyczarterowe.r.pl/"
        )

        deals.append(
            {
                "id": f"MEGA:RAINBOW:{iata}:{dep_iso}:{price}",
                "source": "Rainbow Czarter",
                "category": "charter",
                "region_tag": "dalekie" if dist_km >= 5500 else ("cieple" if dist_km >= 2200 else "europa"),
                "tier": tier,
                "airline": airline,
                "airline_code": "CH",
                "is_legacy": False,
                "is_charter": True,
                "is_direct": True,
                "stops": 0,
                "iata": iata,
                "city": city,
                "metro_key": METRO_GROUPS.get(iata, city.lower()),
                "country": country,
                "distance_km": dist_km,
                "outbound_date": dep_iso,
                "outbound_label": _format_date_pl(dep_iso),
                "inbound_date": "",
                "inbound_label": "w 1 stronę" if one_way else "tam i z powrotem (czarter)",
                "nights": None if one_way else 7,
                "price_pln": price,
                "typical_price_pln": typical_pln,
                "discount_pct": discount_pct,
                "pln_per_1000km": pln_per_1000km,
                "baggage": bag_str,
                "booking_url": booking_url,
                "note": "Bezpośredni czarter z POZ · " + bag_str,
            }
        )

    deals.sort(key=lambda x: (-x["discount_pct"], x["price_pln"]))
    return deals


def fetch_rss_error_fare_radar() -> List[dict]:
    """Scan Polish error-fare & flash-sale RSS feeds strictly for real Poznań flight bargains."""
    feeds = [
        ("Fly4free Radar", "https://www.fly4free.pl/tag/poznan/feed/"),
        ("MlecznePodróże Radar", "https://mlecznepodroze.pl/tag/poznan/feed/"),
        ("WakacyjniPiraci Radar", "https://www.wakacyjnipiraci.pl/feed"),
    ]
    exclude_re = re.compile(
        r"flixbus|poci[aą]g|pkp|autobus|hotel|nocleg|apartament|odwo[lł]an|op[oó][zź]nien|"
        r"chaos|strajk|lotnisk[oa]\s+w\s+pozna|pasa[zż]er[oó]w|statystyk|wycieczk|all\s+inclusive|"
        r"pakiety|badany|smart\s+travel|regiojet|miedzyzdroj|ba[lł]tyk",
        re.I,
    )
    flight_re = re.compile(
        r"loty|lot\b|bilet|dreamliner|czarter|b[lł][aą]d\s+cenow|hit|grosze|bezcen|lufthansa|klm|lot\s+z\s+pozna|wylot",
        re.I,
    )
    poz_re = re.compile(r"pozna[nń]|[\s(]POZ[\s),.]", re.I)
    price_re = re.compile(r"(\d{2,4})\s*(?:PLN|z[lł])", re.I)

    now = datetime.datetime.now(datetime.timezone.utc)
    max_age_days = 25
    alerts: List[dict] = []

    for source_name, url in feeds:
        try:
            xml_txt = _http_get(url, timeout=10)
            root = ET.fromstring(xml_txt)
        except Exception:
            continue

        for it in root.findall(".//item")[:20]:
            title = html_lib.unescape((it.findtext("title") or "").strip())
            desc = html_lib.unescape(re.sub(r"<[^>]+>", " ", (it.findtext("description") or "")))
            link = (it.findtext("link") or "").strip()
            pub_raw = (it.findtext("pubDate") or "").strip()

            if not title or not link:
                continue

            # Check recency
            pub_iso = ""
            if pub_raw:
                try:
                    dt = parsedate_to_datetime(pub_raw)
                    if dt.tzinfo is None:
                        dt = dt.replace(tzinfo=datetime.timezone.utc)
                    age_days = (now - dt).days
                    if age_days > max_age_days:
                        continue
                    pub_iso = dt.date().isoformat()
                except Exception:
                    pass

            hay = f"{title} {desc[:400]}"
            if exclude_re.search(title):
                continue
            if not flight_re.search(hay):
                continue
            if not poz_re.search(hay):
                continue

            pm = price_re.search(title) or price_re.search(desc[:280])
            if not pm:
                continue
            price = int(pm.group(1))
            if price < 39 or price > 2600:
                continue

            # Exclude plain Ryanair/Wizz Air articles if explicitly tagged only those
            if re.search(r"\b(ryanair|wizz\s*air)\b", title, re.I) and not re.search(
                r"dreamliner|czarter|lufthansa|klm|lot|sas|turkish|flydubai|qatar|emirates|b[lł][aą]d",
                hay,
                re.I,
            ):
                continue

            alerts.append(
                {
                    "id": f"MEGA:RSS:{abs(hash(link)) % 10**9}",
                    "source": source_name,
                    "category": "radar",
                    "region_tag": "radar",
                    "tier": "fraction",
                    "airline": "Radar Błędów / Promocji",
                    "airline_code": "RADAR",
                    "is_legacy": False,
                    "is_charter": "czarter" in hay.lower() or "dreamliner" in hay.lower(),
                    "is_direct": "bezpośredni" in hay.lower(),
                    "stops": None,
                    "iata": "POZ",
                    "city": title[:90],
                    "metro_key": link,
                    "country": "Wylot z Poznania (POZ)",
                    "distance_km": 0,
                    "outbound_date": pub_iso,
                    "outbound_label": f"Opublikowano {_format_date_pl(pub_iso)}" if pub_iso else "Nowa okazja",
                    "inbound_date": "",
                    "inbound_label": "",
                    "nights": None,
                    "price_pln": price,
                    "typical_price_pln": None,
                    "discount_pct": 55,
                    "pln_per_1000km": None,
                    "baggage": "Szczegóły w ofercie",
                    "booking_url": link,
                    "note": source_name,
                }
            )

    return alerts[:8]


def fetch_all_mega_deals(lowcost_iatas: Optional[Set[str]] = None) -> dict:
    """Run all other-airline & charter mega-deal scanners in parallel."""
    t0 = time.perf_counter()
    with ThreadPoolExecutor(max_workers=3) as ex:
        fut_kayak = ex.submit(fetch_kayak_mega_deals, lowcost_iatas)
        fut_rainbow = ex.submit(fetch_rainbow_poz_charters)
        fut_rss = ex.submit(fetch_rss_error_fare_radar)

        kayak_deals = fut_kayak.result()
        rainbow_deals = fut_rainbow.result()
        rss_deals = fut_rss.result()

    # Combine with balanced slots so named legacy airlines, charters, and RSS radars are never crowded out
    def _sort_key(x: dict):
        return (
            0 if x["tier"] == "fraction" else 1,
            -int(x.get("discount_pct") or 0),
            x.get("pln_per_1000km") if x.get("pln_per_1000km") is not None else 9999,
            x["price_pln"],
        )

    kayak_legacy = sorted([d for d in kayak_deals if d.get("is_legacy")], key=_sort_key)[:16]
    kayak_other = sorted([d for d in kayak_deals if not d.get("is_legacy")], key=_sort_key)[:22]

    seen_ids: Set[str] = set()
    trimmed: List[dict] = []
    for item in rainbow_deals + rss_deals + kayak_legacy + kayak_other:
        if item["id"] not in seen_ids:
            seen_ids.add(item["id"])
            trimmed.append(item)

    trimmed.sort(key=_sort_key)
    trimmed = trimmed[:44]

    sources_summary = {
        "kayak_other_airlines": len(kayak_deals),
        "legacy_airlines": sum(1 for d in trimmed if d.get("is_legacy")),
        "rainbow_charters_poz": len(rainbow_deals),
        "error_fare_radar": len(rss_deals),
    }
    return {
        "fetched_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "duration_sec": round(time.perf_counter() - t0, 2),
        "total_count": len(trimmed),
        "fraction_count": sum(1 for d in trimmed if d["tier"] == "fraction"),
        "sources": sources_summary,
        "deals": trimmed,
    }


if __name__ == "__main__":
    res = fetch_all_mega_deals()
    print(f"Fetched {res['total_count']} mega deals ({res['fraction_count']} UŁAMEK CENY) in {res['duration_sec']}s | {res['sources']}")
    for d in res["deals"][:20]:
        typ = f"zamiast ~{d['typical_price_pln']} zł (-{d['discount_pct']}%)" if d.get("typical_price_pln") else "RADAR"
        print(
            f"  [{d['tier'].upper():8s}] {d['price_pln']:5d} zł ({typ}) | {d['airline']} | "
            f"{d['city']} ({d['iata']}) | {d['outbound_label']} -> {d['inbound_label']} | {d['source']}"
        )
