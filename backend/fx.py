"""Live NBP Table A currency exchange rates with caching and safe fallbacks."""

from __future__ import annotations

import json
import time
import urllib.request
from typing import Dict

NBP_URL = "https://api.nbp.pl/api/exchangerates/tables/A/?format=json"
CACHE_TTL_SECONDS = 6 * 3600

FALLBACK_RATES: Dict[str, float] = {
    "PLN": 1.0,
    "EUR": 4.35,
    "GBP": 5.15,
    "CHF": 4.65,
    "USD": 4.05,
    "SEK": 0.39,
    "NOK": 0.38,
    "DKK": 0.58,
    "CZK": 0.17,
    "HUF": 0.011,
    "BGN": 2.22,
    "RON": 0.87,
    "ALL": 0.044,
    "GEL": 1.48,
}

_cache_rates: Dict[str, float] = dict(FALLBACK_RATES)
_cache_ts: float = 0.0


def get_pln_rates(force_refresh: bool = False) -> Dict[str, float]:
    """Return mapping currency_code -> PLN value for 1 unit."""
    global _cache_rates, _cache_ts
    now = time.time()
    if not force_refresh and _cache_ts > 0 and (now - _cache_ts) < CACHE_TTL_SECONDS:
        return _cache_rates

    try:
        req = urllib.request.Request(
            NBP_URL,
            headers={"User-Agent": "POZ-Lowca-Lotow/1.0", "Accept": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=8) as resp:
            tables = json.loads(resp.read().decode("utf-8"))
        if tables and isinstance(tables, list):
            rates = dict(FALLBACK_RATES)
            for entry in tables[0].get("rates", []):
                code = entry.get("code")
                mid = entry.get("mid")
                if code and isinstance(mid, (int, float)):
                    rates[code.upper()] = float(mid)
            rates["PLN"] = 1.0
            _cache_rates = rates
            _cache_ts = now
    except Exception:
        # Fall back cleanly to cached or default rates if NBP is unreachable
        if _cache_ts == 0:
            _cache_ts = now - CACHE_TTL_SECONDS + 300

    return _cache_rates


def to_pln(amount: float, currency_code: str) -> float:
    """Convert an amount from given currency into PLN rounded to 2 decimals."""
    code = (currency_code or "PLN").upper()
    if code == "PLN":
        return round(float(amount), 2)
    rates = get_pln_rates()
    rate = rates.get(code, 1.0)
    return round(float(amount) * rate, 2)
