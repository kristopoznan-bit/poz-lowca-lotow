"""FastAPI server for POZ Łowca Lotów."""

from __future__ import annotations

import csv
import io
from dataclasses import asdict
from pathlib import Path
from typing import Optional, Set

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .alerts import (
    AlertConfig,
    build_alert_digest,
    detect_delivery_channel,
    load_config,
    load_state,
    save_config,
    scheduler,
    send_alert_now,
)
from .engine import engine

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = BASE_DIR / "frontend"

app = FastAPI(
    title="POZ Łowca Lotów",
    description="Wyszukiwarka ekstremalnie tanich lotów z Poznania (Ryanair + Wizz Air) + alerty Gmail",
    version="1.1.0",
)

if FRONTEND_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")

scheduler.start()


class AlertConfigPayload(BaseModel):
    recipient: str = "kristopoznan@gmail.com"
    months: int = Field(3, ge=1, le=6)
    max_one_way_price: float = Field(120.0, ge=20, le=5000)
    max_price_micro: float = Field(239.99, ge=20, le=5000)
    max_price_other: float = Field(239.99, ge=20, le=5000)
    other_min_days: int = Field(2, ge=1, le=21)
    other_max_days: int = Field(5, ge=1, le=30)
    airline: str = "all"
    wdc: bool = False
    schengen_only: bool = False
    per_route_micro: bool = True
    max_micro_items: int = Field(15, ge=1, le=40)
    max_other_items: int = Field(12, ge=0, le=40)
    only_new_deals: bool = False
    auto_enabled: bool = False
    interval_hours: int = Field(12, ge=1, le=168)


class AlertSendPayload(AlertConfigPayload):
    as_draft: bool = False
    force_refresh: bool = False


def _to_alert_config(p: AlertConfigPayload) -> AlertConfig:
    return AlertConfig(
        recipient=p.recipient.strip(),
        months=p.months,
        max_one_way_price=p.max_one_way_price,
        max_price_micro=p.max_price_micro,
        max_price_other=p.max_price_other,
        other_min_days=p.other_min_days,
        other_max_days=max(p.other_min_days, p.other_max_days),
        airline=p.airline,
        wdc=p.wdc,
        schengen_only=p.schengen_only,
        per_route_micro=p.per_route_micro,
        max_micro_items=p.max_micro_items,
        max_other_items=p.max_other_items,
        only_new_deals=p.only_new_deals,
        auto_enabled=p.auto_enabled,
        interval_hours=p.interval_hours,
    )


def _parse_weekdays(raw: Optional[str]) -> Optional[Set[int]]:
    if not raw:
        return None
    out: Set[int] = set()
    for part in raw.split(","):
        part = part.strip()
        if part.isdigit():
            val = int(part)
            if 0 <= val <= 6:
                out.add(val)
    return out or None


@app.get("/")
def serve_index() -> FileResponse:
    index_file = FRONTEND_DIR / "index.html"
    if not index_file.exists():
        raise HTTPException(status_code=404, detail="Frontend not found")
    return FileResponse(str(index_file))


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "origin": "POZ"}


@app.get("/api/deals")
def get_deals(
    mode: str = Query("roundtrip", pattern="^(roundtrip|oneway)$"),
    months: int = Query(3, ge=1, le=6),
    min_days: int = Query(2, ge=1, le=21),
    max_days: int = Query(5, ge=1, le=30),
    max_price: Optional[float] = Query(None, ge=1),
    airline: str = Query("all"),
    wdc: bool = Query(False),
    weekend_only: bool = Query(False),
    fri_sat_micro_only: bool = Query(False),
    dep_weekdays: Optional[str] = Query(None),
    schengen_only: bool = Query(False),
    query: str = Query(""),
    sort: str = Query("price", pattern="^(price|weekend_first|one_night_first|hours_desc|discount|per_km|date)$"),
    per_route: bool = Query(True),
    force_refresh: bool = Query(False),
    limit: int = Query(250, ge=1, le=600),
) -> dict:
    if max_days < min_days:
        max_days = min_days
    return engine.search_deals(
        mode=mode,
        months=months,
        min_days=min_days,
        max_days=max_days,
        max_price=max_price,
        airline=airline,
        wdc=wdc,
        weekend_only=weekend_only,
        fri_sat_micro_only=fri_sat_micro_only,
        dep_weekdays=_parse_weekdays(dep_weekdays),
        schengen_only=schengen_only,
        query=query,
        sort=sort,
        per_route=per_route,
        force_refresh=force_refresh,
        limit=limit,
    )


@app.get("/api/route/{airline}/{iata}")
def get_route(
    airline: str,
    iata: str,
    months: int = Query(3, ge=1, le=6),
    min_days: int = Query(2, ge=1, le=21),
    max_days: int = Query(5, ge=1, le=30),
    wdc: bool = Query(False),
    weekend_only: bool = Query(False),
    fri_sat_micro_only: bool = Query(False),
) -> dict:
    if max_days < min_days:
        max_days = min_days
    detail = engine.get_route_detail(
        airline=airline,
        iata=iata,
        months=months,
        min_days=min_days,
        max_days=max_days,
        wdc=wdc,
        weekend_only=weekend_only,
        fri_sat_micro_only=fri_sat_micro_only,
    )
    if detail is None:
        raise HTTPException(status_code=404, detail="Nie znaleziono trasy")
    return detail


@app.get("/api/export.csv")
def export_csv(
    mode: str = Query("roundtrip", pattern="^(roundtrip|oneway)$"),
    months: int = Query(3, ge=1, le=6),
    min_days: int = Query(2, ge=1, le=21),
    max_days: int = Query(5, ge=1, le=30),
    max_price: Optional[float] = Query(None, ge=1),
    airline: str = Query("all"),
    wdc: bool = Query(False),
    weekend_only: bool = Query(False),
    fri_sat_micro_only: bool = Query(False),
    dep_weekdays: Optional[str] = Query(None),
    schengen_only: bool = Query(False),
    query: str = Query(""),
    sort: str = Query("price", pattern="^(price|weekend_first|one_night_first|hours_desc|discount|per_km|date)$"),
    per_route: bool = Query(True),
) -> StreamingResponse:
    if max_days < min_days:
        max_days = min_days
    result = engine.search_deals(
        mode=mode,
        months=months,
        min_days=min_days,
        max_days=max_days,
        max_price=max_price,
        airline=airline,
        wdc=wdc,
        weekend_only=weekend_only,
        fri_sat_micro_only=fri_sat_micro_only,
        dep_weekdays=_parse_weekdays(dep_weekdays),
        schengen_only=schengen_only,
        query=query,
        sort=sort,
        per_route=per_route,
        limit=500,
    )
    buf = io.StringIO()
    writer = csv.writer(buf, delimiter=";")
    writer.writerow([
        "Linia", "Miasto", "Kraj", "IATA", "Pt/Sob 1-2 noce", "Wylot", "Godz. wylotu",
        "Powrót", "Godz. powrotu", "Noce", "Cena łączna (PLN)",
        "Mediana trasy (PLN)", "Rabat vs mediana (%)", "PLN / 1000 km", "Link rezerwacji",
    ])
    for d in result["deals"]:
        writer.writerow([
            d["airline"], d["city"], d["country"], d["iata"],
            "TAK" if d.get("is_fri_sat_micro") else "",
            d["outbound_date"], d["outbound_dep_time"],
            d["inbound_date"] or "", d["inbound_dep_time"] or "",
            d["nights"] if d["nights"] is not None else "",
            d["total_price"],
            d["median_price"] if d["median_price"] is not None else "",
            d["discount_pct"],
            d["pln_per_1000km"] if d["pln_per_1000km"] is not None else "",
            d["booking_url"],
        ])
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue().encode("utf-8-sig")]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="poz-tanie-loty.csv"'},
    )


@app.get("/api/alerts/config")
def get_alert_config() -> dict:
    cfg = load_config()
    state = load_state()
    return {
        "config": asdict(cfg),
        "delivery": detect_delivery_channel(),
        "state": {
            "last_sent_at": state.get("last_sent_at"),
            "total_emails_sent": state.get("total_emails_sent", 0),
            "tracked_deals": len(state.get("sent_deals") or {}),
        },
    }


@app.post("/api/alerts/config")
def update_alert_config(payload: AlertConfigPayload) -> dict:
    cfg = save_config(_to_alert_config(payload))
    return {"ok": True, "config": asdict(cfg)}


@app.post("/api/alerts/preview")
def preview_alert(payload: AlertConfigPayload) -> dict:
    cfg = _to_alert_config(payload)
    digest = build_alert_digest(cfg, force_refresh=False, respect_only_new=cfg.only_new_deals)
    return {
        "subject": digest["subject"],
        "recipient": digest["recipient"],
        "micro_count": digest["micro_count"],
        "other_count": digest["other_count"],
        "total_count": digest["total_count"],
        "cheapest_micro": digest["cheapest_micro"],
        "cheapest_other": digest["cheapest_other"],
        "html": digest["html"],
    }


@app.post("/api/alerts/send")
def trigger_alert(payload: AlertSendPayload) -> dict:
    cfg = save_config(_to_alert_config(payload))
    return send_alert_now(
        cfg,
        as_draft=payload.as_draft,
        force_refresh=payload.force_refresh,
        respect_only_new=cfg.only_new_deals,
    )
