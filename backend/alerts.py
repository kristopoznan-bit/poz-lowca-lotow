"""Gmail alert builder, HTML digest renderer, delivery (Gmail CLI + SMTP), and background scheduler."""

from __future__ import annotations

import datetime
import html as html_lib
import json
import os
import shutil
import smtplib
import subprocess
import tempfile
import threading
import time
from dataclasses import asdict, dataclass
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from .engine import engine
from .mega_deals import fetch_all_mega_deals
from .multi_hits import fetch_multi_airport_hits

BASE_DIR = Path(__file__).resolve().parent.parent
CONFIG_PATH = BASE_DIR / "alerts_config.json"
STATE_PATH = BASE_DIR / "alerts_state.json"


@dataclass
class AlertConfig:
    recipient: str = "kristopoznan@gmail.com"
    months: int = 3
    max_one_way_price: float = 120.0   # Wysyłaj TYLKO jeśli cena < 120 zł w 1 stronę!
    max_price_micro: float = 239.99    # Pt/Sob -> +1 lub +2 dni (każdy odcinek < max_one_way_price)
    max_price_other: float = 239.99    # Pozostałe okazje 1-3 noce (każdy odcinek < max_one_way_price)
    other_min_days: int = 1
    other_max_days: int = 3
    airline: str = "all"
    wdc: bool = False
    schengen_only: bool = False
    per_route_micro: bool = True       # Najlepsza data Pt/Sob na każdy kierunek
    max_micro_items: int = 15
    max_other_items: int = 12
    max_oneway_items: int = 10
    include_mega_fraction: bool = True  # Osobny blok: inni przewoźnicy za ułamek ceny (-50%+)
    mega_min_discount_pct: int = 50
    max_mega_items: int = 8
    include_multi_hits: bool = True     # Osobny blok: Największy Hit z 6 lotnisk (POZ/BER/WRO/GDN/WAW/WMI)
    max_multi_hits_items: int = 3
    only_new_deals: bool = False       # Przy auto-monitorze pomijaj już wysłane
    auto_enabled: bool = False
    interval_hours: int = 12


def load_config() -> AlertConfig:
    if CONFIG_PATH.exists():
        try:
            raw = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
            valid = {k: v for k, v in raw.items() if k in AlertConfig.__dataclass_fields__}
            return AlertConfig(**valid)
        except Exception:
            pass
    return AlertConfig()


def save_config(cfg: AlertConfig) -> AlertConfig:
    CONFIG_PATH.write_text(
        json.dumps(asdict(cfg), indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    return cfg


def load_state() -> dict:
    if STATE_PATH.exists():
        try:
            return json.loads(STATE_PATH.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {
        "last_sent_at": None,
        "last_auto_check_at": None,
        "sent_deals": {},  # deal_id -> last_price_pln
        "total_emails_sent": 0,
    }


def save_state(state: dict) -> None:
    STATE_PATH.write_text(
        json.dumps(state, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )


def detect_delivery_channel() -> dict:
    """Report which Gmail delivery backend is currently ready."""
    gmail_bin = shutil.which("gmail")
    if gmail_bin:
        return {
            "channel": "gmail_cli",
            "ready": True,
            "label": "Połączony plugin Gmail (CLI)",
        }
    smtp_user = os.environ.get("POZ_SMTP_USER", "")
    smtp_pass = os.environ.get("POZ_SMTP_APP_PASSWORD", "")
    if smtp_user and smtp_pass:
        return {
            "channel": "smtp",
            "ready": True,
            "label": f"Gmail SMTP ({smtp_user})",
        }
    return {
        "channel": "none",
        "ready": False,
        "label": "Brak konfiguracji (ustaw POZ_SMTP_USER i POZ_SMTP_APP_PASSWORD lub połącz Gmail CLI)",
    }


def _fmt_pln(val: float) -> str:
    has_frac = abs(val - round(val)) >= 0.01
    if has_frac:
        return f"{val:,.2f} zł".replace(",", " ").replace(".", ",")
    return f"{int(round(val)):,} zł".replace(",", " ")


def _fmt_nights(n: int) -> str:
    if n == 1:
        return "1 noc (powrót następnego dnia)"
    if n == 2:
        return "2 noce (powrót za 2 dni)"
    if 3 <= n <= 4:
        return f"{n} noce"
    return f"{n} nocy"


def _fmt_nights_short(n: int) -> str:
    if n == 1:
        return "1 noc"
    if 2 <= n <= 4:
        return f"{n} noce"
    return f"{n} nocy"


def _esc(val: object) -> str:
    return html_lib.escape(str(val or ""))


def _is_new_or_cheaper(deal: dict, sent_map: Dict[str, float]) -> bool:
    prev = sent_map.get(deal["id"])
    if prev is None:
        return True
    return deal["total_price"] <= prev - 10.0


def _under_one_way_cap(deal: dict, max_ow: float) -> bool:
    """Strict rule: every flight leg must be strictly below max_one_way_price (e.g. < 120 zł)."""
    ob = deal.get("outbound_price")
    ib = deal.get("inbound_price")
    if deal.get("mode") == "oneway":
        return ob is not None and float(ob) < max_ow
    return ob is not None and ib is not None and float(ob) < max_ow and float(ib) < max_ow


def build_alert_digest(
    cfg: AlertConfig,
    *,
    force_refresh: bool = False,
    respect_only_new: bool = False,
) -> dict:
    """Scan live deals strictly below max_one_way_price (< 120 zł/leg) and build HTML digest."""
    max_ow = float(cfg.max_one_way_price)
    rt_cap_micro = min(float(cfg.max_price_micro), max_ow * 2)
    rt_cap_other = min(float(cfg.max_price_other), max_ow * 2)

    micro_res = engine.search_deals(
        mode="roundtrip",
        months=cfg.months,
        min_days=1,
        max_days=3,
        max_price=rt_cap_micro,
        airline=cfg.airline,
        include_mix=True,
        wdc=cfg.wdc,
        fri_sat_micro_only=True,
        schengen_only=cfg.schengen_only,
        sort="one_night_first",
        per_route=cfg.per_route_micro,
        force_refresh=force_refresh,
        limit=120,
    )

    other_res = engine.search_deals(
        mode="roundtrip",
        months=cfg.months,
        min_days=cfg.other_min_days,
        max_days=cfg.other_max_days,
        max_price=rt_cap_other,
        airline=cfg.airline,
        include_mix=True,
        wdc=cfg.wdc,
        schengen_only=cfg.schengen_only,
        sort="price",
        per_route=True,
        force_refresh=False,
        limit=120,
    )

    oneway_res = engine.search_deals(
        mode="oneway",
        months=cfg.months,
        max_price=max_ow,
        airline=cfg.airline,
        wdc=cfg.wdc,
        schengen_only=cfg.schengen_only,
        sort="price",
        per_route=True,
        force_refresh=False,
        limit=120,
    )

    state = load_state()
    sent_map = state.get("sent_deals") or {}

    micro_deals: List[dict] = [
        d for d in micro_res["deals"] if _under_one_way_cap(d, max_ow)
    ]
    if respect_only_new and cfg.only_new_deals:
        micro_deals = [d for d in micro_deals if _is_new_or_cheaper(d, sent_map)]
    micro_deals = micro_deals[: cfg.max_micro_items]

    micro_ids = {d["id"] for d in micro_deals}
    other_deals: List[dict] = [
        d for d in other_res["deals"]
        if d["id"] not in micro_ids
        and not d.get("is_fri_sat_micro")
        and _under_one_way_cap(d, max_ow)
    ]
    if respect_only_new and cfg.only_new_deals:
        other_deals = [d for d in other_deals if _is_new_or_cheaper(d, sent_map)]
    other_deals = other_deals[: cfg.max_other_items]

    covered_routes = {(d["airline"], d["iata"]) for d in micro_deals + other_deals}
    oneway_deals: List[dict] = [
        d for d in oneway_res["deals"]
        if (d["airline"], d["iata"]) not in covered_routes and _under_one_way_cap(d, max_ow)
    ]
    if respect_only_new and cfg.only_new_deals:
        oneway_deals = [d for d in oneway_deals if _is_new_or_cheaper(d, sent_map)]
    oneway_deals = oneway_deals[: cfg.max_oneway_items]

    mega_deals: List[dict] = []
    if cfg.include_mega_fraction:
        try:
            snap_lowcost = engine.get_snapshot(months=cfg.months, force_refresh=False)
            lowcost_iatas = {meta.iata for meta in snap_lowcost.routes.values()}
            mega_raw = fetch_all_mega_deals(lowcost_iatas=lowcost_iatas).get("deals") or []
            for md in mega_raw:
                if int(md.get("discount_pct") or 0) < int(cfg.mega_min_discount_pct):
                    continue
                if respect_only_new and cfg.only_new_deals:
                    prev = sent_map.get(md["id"])
                    if prev is not None and float(md["price_pln"]) > float(prev) - 25.0:
                        continue
                mega_deals.append(md)
            mega_deals = mega_deals[: cfg.max_mega_items]
        except Exception:
            mega_deals = []

    multi_hits: List[dict] = []
    if cfg.include_multi_hits:
        try:
            mh_raw = fetch_multi_airport_hits().get("deals") or []
            picked: List[dict] = []
            seen_mh: set = set()
            if mh_raw:
                # #1 by hit_score + #1 cheapest RT + next best
                by_hit = sorted(mh_raw, key=lambda x: (-float(x.get("hit_score") or 0), float(x["price_pln"])))
                by_price = sorted(mh_raw, key=lambda x: (float(x["price_pln"]), -int(x.get("discount_pct") or 0)))
                candidates_mh = [by_hit[0], by_price[0]] + by_hit[1:6]
                for item in candidates_mh:
                    if item["id"] in seen_mh:
                        continue
                    if respect_only_new and cfg.only_new_deals:
                        prev = sent_map.get(item["id"])
                        if prev is not None and float(item["price_pln"]) > float(prev) - 15.0:
                            continue
                    seen_mh.add(item["id"])
                    picked.append(item)
                    if len(picked) >= cfg.max_multi_hits_items:
                        break
            multi_hits = picked
        except Exception:
            multi_hits = []

    cheapest_micro = micro_deals[0]["total_price"] if micro_deals else None
    cheapest_other = other_deals[0]["total_price"] if other_deals else None
    cheapest_oneway = oneway_deals[0]["total_price"] if oneway_deals else None
    cheapest_mega = mega_deals[0]["price_pln"] if mega_deals else None
    overall_cheapest = min(
        [p for p in (cheapest_micro, cheapest_other, cheapest_oneway) if p is not None],
        default=None,
    )

    # Build crisp Polish email subject
    mega_suffix = f" + 💎 {len(mega_deals)} mega (-{cfg.mega_min_discount_pct}%+)" if mega_deals else ""
    if micro_deals:
        top = micro_deals[0]
        rest = len(micro_deals) - 1
        rest_str = f" i {rest} innych weekendów" if rest > 0 else ""
        subject = (
            f"⚡ POZ < {_fmt_pln(max_ow)}/str: Pt/Sob → Nd/Pn od {_fmt_pln(top['total_price'])} "
            f"({top['city']}){rest_str}{mega_suffix}"
        )
    elif other_deals:
        top = other_deals[0]
        subject = (
            f"🔥 POZ < {_fmt_pln(max_ow)}/str: tanie loty z Poznania od {_fmt_pln(top['total_price'])} "
            f"— {top['city']}{mega_suffix}"
        )
    elif oneway_deals:
        top = oneway_deals[0]
        subject = (
            f"✈️ POZ w 1 stronę < {_fmt_pln(max_ow)}: {top['city']} za {_fmt_pln(top['total_price'])}{mega_suffix}"
        )
    elif mega_deals:
        top_m = mega_deals[0]
        subject = (
            f"💎 POZ Ułamek ceny (-{top_m['discount_pct']}%): {top_m['city']} za {_fmt_pln(top_m['price_pln'])} "
            f"({top_m['airline']})"
        )
    else:
        subject = f"POZ Łowca Lotów — brak nowych ofert poniżej {_fmt_pln(max_ow)} w 1 stronę"

    html_body = _render_email_html(
        cfg=cfg,
        meta=micro_res["meta"],
        micro_deals=micro_deals,
        other_deals=other_deals,
        oneway_deals=oneway_deals,
        mega_deals=mega_deals,
        multi_hits=multi_hits,
    )

    return {
        "subject": subject,
        "recipient": cfg.recipient,
        "html": html_body,
        "micro_count": len(micro_deals),
        "other_count": len(other_deals),
        "oneway_count": len(oneway_deals),
        "mega_count": len(mega_deals),
        "multi_hits_count": len(multi_hits),
        "total_count": len(micro_deals) + len(other_deals) + len(oneway_deals) + len(mega_deals) + len(multi_hits),
        "cheapest_micro": cheapest_micro,
        "cheapest_other": cheapest_other,
        "cheapest_oneway": cheapest_oneway,
        "cheapest_mega": cheapest_mega,
        "overall_cheapest": overall_cheapest,
        "micro_deals": micro_deals,
        "other_deals": other_deals,
        "oneway_deals": oneway_deals,
        "mega_deals": mega_deals,
        "multi_hits": multi_hits,
        "generated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    }


def _render_deal_row_html(deal: dict, *, highlight_micro: bool) -> str:
    is_mix = bool(deal.get("is_mix"))
    is_ryr = deal["airline"] == "Ryanair"
    air_bg = "#eef2ff" if is_mix else ("#edf3fc" if is_ryr else "#fceef7")
    air_fg = "#3730a3" if is_mix else ("#073590" if is_ryr else "#a20064")
    air_label = f"MIX · {deal['airline']}" if is_mix else deal["airline"]
    wdc_tag = (
        '<span style="display:inline-block;margin-left:4px;padding:2px 6px;border-radius:4px;'
        'background:#f3f4f6;color:#374151;font-size:10px;font-weight:700;">WDC</span>'
        if deal.get("wdc_applied")
        else ""
    )

    out_time = (
        f"{deal['outbound_dep_time']}–{deal['outbound_arr_time']}"
        if deal.get("outbound_dep_time") and deal.get("outbound_arr_time")
        else (f"wylot {deal['outbound_dep_time']}" if deal.get("outbound_dep_time") else "")
    )
    in_time = (
        f"{deal['inbound_dep_time']}–{deal['inbound_arr_time']}"
        if deal.get("inbound_dep_time") and deal.get("inbound_arr_time")
        else (f"wylot {deal['inbound_dep_time']}" if deal.get("inbound_dep_time") else "")
    )

    is_oneway = deal.get("mode") == "oneway"
    arrow = "→" if is_oneway else "⇄"
    nights = deal.get("nights") or 0
    is_one_night = (not is_oneway) and nights == 1
    nights_badge_bg = "#c44112" if (highlight_micro and is_one_night) else ("#fef0e6" if highlight_micro else "#f1f5f9")
    nights_badge_fg = "#ffffff" if (highlight_micro and is_one_night) else ("#b83b0e" if highlight_micro else "#475569")
    nights_label = (
        "Lot w 1 stronę"
        if is_oneway
        else (_fmt_nights(nights) if highlight_micro else _fmt_nights_short(nights))
    )

    out_air_note = f" ({deal['outbound_airline']})" if is_mix else ""
    in_air_note = f" ({deal['inbound_airline']})" if is_mix else ""

    return_html = (
        ""
        if is_oneway
        else f"""
        <div style="font-size:13px;color:#111822;line-height:1.45;margin-top:2px;">
          <strong>Powrót{_esc(in_air_note)}:</strong> {_esc(deal['inbound_label'])} <span style="color:#526071;font-family:monospace;font-size:12px;">{_esc(in_time)}</span>
        </div>
        """
    )

    price_sub = (
        "w 1 stronę"
        if is_oneway
        else f"{_fmt_pln(deal['outbound_price'])} + {_fmt_pln(deal['inbound_price'])}"
    )

    discount_html = (
        f'<div style="font-size:11px;font-weight:700;color:#0d7448;margin-top:2px;">-{deal["discount_pct"]}% vs mediana</div>'
        if (deal.get("discount_pct") or 0) >= 10
        else ""
    )
    price_color = "#c44112" if (highlight_micro or deal.get("deal_tier") == "extreme") else "#111822"
    row_bg = "#fff7f2" if (highlight_micro and is_one_night) else ("#fffcfa" if highlight_micro else "#ffffff")

    hours_val = deal.get("hours_in_city")
    hours_html = ""
    if hours_val is not None:
        h_int = int(round(float(hours_val)))
        if h_int >= 44:
            h_fg, h_bg, h_bd = "#991b1b", "#fee2e2", "#f87171"
        elif h_int >= 32:
            h_fg, h_bg, h_bd = "#dc2626", "#fef2f2", "#fca5a5"
        elif h_int >= 22:
            h_fg, h_bg, h_bd = "#ea580c", "#fff3eb", "#fdba74"
        elif h_int >= 14:
            h_fg, h_bg, h_bd = "#b45309", "#fffbeb", "#fcd34d"
        else:
            h_fg, h_bg, h_bd = "#64748b", "#f1f5f9", "#cbd5e1"
        hours_html = (
            f'<span style="display:inline-block;margin-left:6px;padding:3px 9px;border-radius:8px;'
            f'background:{h_bg};border:1px solid {h_bd};color:{h_fg};font-family:monospace;'
            f'font-size:15px;font-weight:800;vertical-align:middle;">{h_int}h w mieście</span>'
        )

    if is_mix and deal.get("return_booking_url"):
        buttons_html = (
            f'<a href="{_esc(deal["booking_url"])}" target="_blank" style="display:inline-block;padding:5px 9px;border-radius:6px;background:#0c4fb3;color:#ffffff;font-size:11px;font-weight:700;text-decoration:none;margin-right:4px;">Wylot ↗</a>'
            f'<a href="{_esc(deal["return_booking_url"])}" target="_blank" style="display:inline-block;padding:5px 9px;border-radius:6px;background:#a20064;color:#ffffff;font-size:11px;font-weight:700;text-decoration:none;">Powrót ↗</a>'
        )
    else:
        buttons_html = f'<a href="{_esc(deal["booking_url"])}" target="_blank" style="display:inline-block;padding:6px 12px;border-radius:7px;background:#0c4fb3;color:#ffffff;font-size:12px;font-weight:700;text-decoration:none;">Rezerwuj ↗</a>'

    return f"""
    <tr style="background:{row_bg};">
      <td style="padding:12px 14px;border-bottom:1px solid #e6e8e3;vertical-align:top;">
        <div style="font-size:15px;font-weight:800;color:#111822;line-height:1.25;">
          <a href="{_esc(deal['booking_url'])}" target="_blank" style="color:#111822;text-decoration:none;">{_esc(deal['city'])}</a> <span style="font-family:monospace;font-size:12px;font-weight:600;color:#64748b;">POZ {arrow} {_esc(deal['iata'])}</span>
        </div>
        <div style="margin-top:5px;">
          <span style="display:inline-block;padding:2px 7px;border-radius:5px;background:{air_bg};color:{air_fg};font-size:11px;font-weight:700;">{_esc(air_label)}</span>{wdc_tag}
          <span style="font-size:12px;color:#526071;margin-left:6px;">{_esc(deal['country'])}</span>
        </div>
      </td>
      <td style="padding:12px 14px;border-bottom:1px solid #e6e8e3;vertical-align:top;">
        <div style="font-size:13px;color:#111822;line-height:1.45;">
          <strong>Wylot{_esc(out_air_note)}:</strong> {_esc(deal['outbound_label'])} <span style="color:#526071;font-family:monospace;font-size:12px;">{_esc(out_time)}</span>
        </div>
        {return_html}
        <div style="margin-top:6px;">
          <span style="display:inline-block;padding:3px 8px;border-radius:999px;background:{nights_badge_bg};color:{nights_badge_fg};font-size:11px;font-weight:700;vertical-align:middle;">{_esc(nights_label)}</span>{hours_html}
        </div>
      </td>
      <td style="padding:12px 14px;border-bottom:1px solid #e6e8e3;vertical-align:middle;text-align:right;white-space:nowrap;">
        <div style="font-family:monospace;font-size:18px;font-weight:800;color:{price_color};">{_esc(_fmt_pln(deal['total_price']))}</div>
        <div style="font-size:11px;color:#64748b;font-family:monospace;">{_esc(price_sub)}</div>
        {discount_html}
        <div style="margin-top:7px;">{buttons_html}</div>
      </td>
    </tr>
    """


def _render_mega_row_html(deal: dict) -> str:
    disc = int(deal.get("discount_pct") or 0)
    typ = deal.get("typical_price_pln")
    typ_html = (
        f'<div style="font-size:11px;color:#64748b;text-decoration:line-through;font-family:monospace;">~{_esc(_fmt_pln(float(typ)))}</div>'
        if typ
        else ""
    )
    dates_str = (
        f"{deal.get('outbound_label', '')} → {deal.get('inbound_label', '')}"
        if deal.get("inbound_label")
        else str(deal.get("outbound_label") or "")
    )
    nights = deal.get("nights")
    nights_str = f" · {_fmt_nights_short(int(nights))}" if nights else ""
    note_str = deal.get("note") or deal.get("source") or ""
    return f"""
    <tr style="background:#f6fdf9;">
      <td style="padding:12px 14px;border-bottom:1px solid #d7ece1;vertical-align:top;">
        <div style="font-size:15px;font-weight:800;color:#111822;line-height:1.25;">
          <a href="{_esc(deal['booking_url'])}" target="_blank" style="color:#111822;text-decoration:none;">{_esc(deal['city'])}</a>
          <span style="font-family:monospace;font-size:12px;font-weight:600;color:#64748b;">POZ ⇄ {_esc(deal.get('iata', ''))}</span>
        </div>
        <div style="margin-top:5px;">
          <span style="display:inline-block;padding:2px 7px;border-radius:5px;background:#c44112;color:#ffffff;font-family:monospace;font-size:11px;font-weight:800;">🔥 -{disc}%</span>
          <span style="display:inline-block;margin-left:4px;padding:2px 7px;border-radius:5px;background:#eaf8f1;color:#0d7448;font-size:11px;font-weight:700;">{_esc(deal.get('airline', ''))}</span>
        </div>
      </td>
      <td style="padding:12px 14px;border-bottom:1px solid #d7ece1;vertical-align:top;">
        <div style="font-size:13px;color:#111822;font-weight:700;line-height:1.45;">
          {_esc(dates_str)}{_esc(nights_str)}
        </div>
        <div style="font-size:11.5px;color:#475569;margin-top:3px;">
          {_esc(deal.get('country', ''))}{f' · {_esc(note_str)}' if note_str else ''}
        </div>
      </td>
      <td style="padding:12px 14px;border-bottom:1px solid #d7ece1;vertical-align:middle;text-align:right;white-space:nowrap;">
        {typ_html}
        <div style="font-family:monospace;font-size:18px;font-weight:800;color:#c44112;">{_esc(_fmt_pln(float(deal['price_pln'])))}</div>
        <div style="margin-top:6px;">
          <a href="{_esc(deal['booking_url'])}" target="_blank" style="display:inline-block;padding:6px 11px;border-radius:7px;background:#0d7448;color:#ffffff;font-size:12px;font-weight:700;text-decoration:none;">Sprawdź ↗</a>
        </div>
      </td>
    </tr>
    """


def _render_multi_hit_row_html(deal: dict, rank: int) -> str:
    disc = int(deal.get("discount_pct") or 0)
    typ = deal.get("typical_price_pln")
    typ_html = (
        f'<div style="font-size:11px;color:#64748b;text-decoration:line-through;">~{_esc(_fmt_pln(float(typ)))}</div>'
        if typ
        else ""
    )
    badge = "🏆 ABSOLUTNY HIT #1" if rank == 0 else ("💸 NAJTAŃSZY RT" if rank == 1 else f"🔥 HIT #{rank + 1}")
    badge_bg = "#fbbf24" if rank == 0 else "#10b981"
    badge_fg = "#111822" if rank == 0 else "#ffffff"
    nights = int(deal.get("nights") or 0)
    nights_str = _fmt_nights_short(nights) if nights else ""
    disc_pill = (
        f'<span style="display:inline-block;margin-left:5px;padding:2px 6px;border-radius:4px;'
        f'background:#fef3c7;color:#92400e;font-family:monospace;font-size:10px;font-weight:800;">-{disc}%</span>'
        if disc >= 15
        else ""
    )
    return f"""
    <tr style="background:#fffdf7;">
      <td style="padding:12px 14px;border-bottom:1px solid #f3e2bc;vertical-align:top;">
        <div style="margin-bottom:4px;">
          <span style="display:inline-block;padding:2px 7px;border-radius:999px;background:{badge_bg};color:{badge_fg};font-size:10px;font-weight:800;">{badge}</span>
          <span style="display:inline-block;margin-left:5px;padding:2px 6px;border-radius:4px;background:#0f172a;color:#fde68a;font-family:monospace;font-size:10.5px;font-weight:800;">z {_esc(deal['origin_iata'])}</span>
          {disc_pill}
        </div>
        <div style="font-weight:800;font-size:15px;color:#111822;">
          {_esc(deal['origin_iata'])} ⇄ {_esc(deal['iata'])} · {_esc(deal['city'])}
        </div>
        <div style="font-size:11.5px;color:#475569;margin-top:2px;">
          {_esc(deal.get('origin_city', deal['origin_iata']))} → {_esc(deal.get('country', ''))} · {_esc(deal.get('airline', ''))}
        </div>
      </td>
      <td style="padding:12px 14px;border-bottom:1px solid #f3e2bc;vertical-align:top;font-size:13px;color:#111822;">
        <strong>{_esc(deal.get('outbound_label', ''))} → {_esc(deal.get('inbound_label', ''))}</strong>
        {f'<div style="font-size:11.5px;color:#64748b;margin-top:3px;">{nights_str}</div>' if nights_str else ''}
      </td>
      <td style="padding:12px 14px;border-bottom:1px solid #f3e2bc;vertical-align:middle;text-align:right;white-space:nowrap;">
        {typ_html}
        <div style="font-family:monospace;font-size:19px;font-weight:800;color:#c44112;">{_esc(_fmt_pln(float(deal['price_pln'])))}</div>
        <div style="margin-top:6px;">
          <a href="{_esc(deal['booking_url'])}" target="_blank" style="display:inline-block;padding:6px 11px;border-radius:7px;background:#0f172a;color:#fbbf24;font-size:12px;font-weight:800;text-decoration:none;">Rezerwuj ↗</a>
        </div>
      </td>
    </tr>
    """


def _render_email_html(
    *,
    cfg: AlertConfig,
    meta: dict,
    micro_deals: List[dict],
    other_deals: List[dict],
    oneway_deals: List[dict],
    mega_deals: Optional[List[dict]] = None,
    multi_hits: Optional[List[dict]] = None,
) -> str:
    mega_deals = mega_deals or []
    multi_hits = multi_hits or []
    now_pl = datetime.datetime.now().strftime("%d.%m.%Y, godz. %H:%M")
    ow_limit_str = _fmt_pln(cfg.max_one_way_price)

    if micro_deals:
        micro_rows = "".join(_render_deal_row_html(d, highlight_micro=True) for d in micro_deals)
        micro_section = f"""
        <div style="margin:20px 0 24px;border:2px solid #d9531e;border-radius:14px;overflow:hidden;background:#ffffff;">
          <div style="background:#c44112;color:#ffffff;padding:14px 18px;">
            <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9;">
              ⚡ Wyróżnione weekendy (Ryanair + Wizz Air + Mix) · każdy odcinek &lt; {_esc(ow_limit_str)}
            </div>
            <div style="font-size:18px;font-weight:800;margin-top:3px;">
              Wylot w Piątek lub Sobotę · powrót w Niedzielę lub Poniedziałek (1–3 noce)
            </div>
          </div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
            <thead>
              <tr style="background:#fff4ec;">
                <th align="left" style="padding:9px 14px;font-size:11px;text-transform:uppercase;letter-spacing:0.05em;color:#8c3210;border-bottom:1px solid #f5d5c3;">Kierunek</th>
                <th align="left" style="padding:9px 14px;font-size:11px;text-transform:uppercase;letter-spacing:0.05em;color:#8c3210;border-bottom:1px solid #f5d5c3;">Termin i długość</th>
                <th align="right" style="padding:9px 14px;font-size:11px;text-transform:uppercase;letter-spacing:0.05em;color:#8c3210;border-bottom:1px solid #f5d5c3;">Cena (tam i z powr.)</th>
              </tr>
            </thead>
            <tbody>
              {micro_rows}
            </tbody>
          </table>
        </div>
        """
    else:
        micro_section = ""

    if mega_deals:
        mega_rows = "".join(_render_mega_row_html(d) for d in mega_deals)
        mega_section = f"""
        <div style="margin:0 0 24px;border:2px solid #0d7448;border-radius:14px;overflow:hidden;background:#ffffff;">
          <div style="background:#14281d;color:#ffffff;padding:14px 18px;">
            <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#6ee7b7;">
              💎 Inni przewoźnicy i czartery z Poznania (POZ) · rabat min. -{cfg.mega_min_discount_pct}%
            </div>
            <div style="font-size:18px;font-weight:800;margin-top:3px;">
              Mega Oferty za ułamek ceny (LOT, LH, KLM, SAS, czartery, składaki)
            </div>
          </div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
            <thead>
              <tr style="background:#eaf8f1;">
                <th align="left" style="padding:9px 14px;font-size:11px;text-transform:uppercase;letter-spacing:0.05em;color:#0d7448;border-bottom:1px solid #b7e4cf;">Kierunek i przewoźnik</th>
                <th align="left" style="padding:9px 14px;font-size:11px;text-transform:uppercase;letter-spacing:0.05em;color:#0d7448;border-bottom:1px solid #b7e4cf;">Termin</th>
                <th align="right" style="padding:9px 14px;font-size:11px;text-transform:uppercase;letter-spacing:0.05em;color:#0d7448;border-bottom:1px solid #b7e4cf;">Cena mega</th>
              </tr>
            </thead>
            <tbody>
              {mega_rows}
            </tbody>
          </table>
        </div>
        """
    else:
        mega_section = ""

    if other_deals:
        other_rows = "".join(_render_deal_row_html(d, highlight_micro=False) for d in other_deals)
        other_section = f"""
        <div style="margin:0 0 24px;border:1px solid #dde2da;border-radius:14px;overflow:hidden;background:#ffffff;">
          <div style="background:#f8faf7;padding:13px 18px;border-bottom:1px solid #dde2da;">
            <div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#64748b;">
              🔥 Pozostałe city breaki ({cfg.other_min_days}–{cfg.other_max_days} nocy) · każdy odcinek &lt; {_esc(ow_limit_str)}
            </div>
            <div style="font-size:16px;font-weight:800;color:#111822;margin-top:2px;">
              Najtańsze połączenia w pozostałe dni tygodnia
            </div>
          </div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
            <thead>
              <tr style="background:#fbfcfa;">
                <th align="left" style="padding:9px 14px;font-size:11px;text-transform:uppercase;letter-spacing:0.05em;color:#64748b;border-bottom:1px solid #e6e8e3;">Kierunek</th>
                <th align="left" style="padding:9px 14px;font-size:11px;text-transform:uppercase;letter-spacing:0.05em;color:#64748b;border-bottom:1px solid #e6e8e3;">Termin</th>
                <th align="right" style="padding:9px 14px;font-size:11px;text-transform:uppercase;letter-spacing:0.05em;color:#64748b;border-bottom:1px solid #e6e8e3;">Cena</th>
              </tr>
            </thead>
            <tbody>
              {other_rows}
            </tbody>
          </table>
        </div>
        """
    else:
        other_section = ""

    if oneway_deals:
        ow_rows = "".join(_render_deal_row_html(d, highlight_micro=False) for d in oneway_deals)
        oneway_section = f"""
        <div style="margin:0 0 24px;border:1px solid #dde2da;border-radius:14px;overflow:hidden;background:#ffffff;">
          <div style="background:#f8faf7;padding:13px 18px;border-bottom:1px solid #dde2da;">
            <div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#64748b;">
              ✈️ Dodatkowe loty w 1 stronę &lt; {_esc(ow_limit_str)}
            </div>
            <div style="font-size:16px;font-weight:800;color:#111822;margin-top:2px;">
              Kierunki z tanim wylotem z Poznania
            </div>
          </div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
            <tbody>
              {ow_rows}
            </tbody>
          </table>
        </div>
        """
    else:
        oneway_section = ""

    if multi_hits:
        mh_rows = "".join(_render_multi_hit_row_html(d, i) for i, d in enumerate(multi_hits))
        multi_hits_section = f"""
        <div style="margin:0 0 24px;border:2px solid #d97706;border-radius:14px;overflow:hidden;background:#ffffff;">
          <div style="background:#0f172a;color:#ffffff;padding:15px 18px;border-bottom:2px solid #f59e0b;">
            <div style="font-size:11px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;color:#fbbf24;">
              🏆 RADAR 6 LOTNISK · POZ · BER · WRO · GDN · WAW · WMI (TAM I Z POWROTEM)
            </div>
            <div style="font-size:18px;font-weight:800;margin-top:3px;">
              Największy Hit Cenowy ze wszystkich 6 lotnisk
            </div>
          </div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
            <tbody>
              {mh_rows}
            </tbody>
          </table>
        </div>
        """
    else:
        multi_hits_section = ""

    mega_pill_html = (
        f'<span style="display:inline-block;background:#0d7448;color:#ffffff;padding:4px 10px;border-radius:999px;font-weight:700;margin-right:8px;">'
        f'💎 Inni przewoźnicy (-{cfg.mega_min_discount_pct}%+): {len(mega_deals)}'
        f'</span>'
        if mega_deals
        else ""
    )

    return f"""<!DOCTYPE html>
<html lang="pl">
<head><meta charset="UTF-8" /></head>
<body style="margin:0;padding:0;background:#f3f5f1;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111822;">
  <div style="max-width:680px;margin:0 auto;padding:24px 14px;">
    <div style="background:#111822;color:#ffffff;border-radius:14px;padding:18px 22px;">
      <div style="font-family:monospace;font-size:12px;font-weight:700;letter-spacing:0.08em;color:#93c5fd;">POZ · ŁOWCA LOTÓW · &lt; {_esc(ow_limit_str)}/STR. + MEGA -{cfg.mega_min_discount_pct}%+</div>
      <h1 style="margin:6px 0 4px;font-size:21px;font-weight:800;line-height:1.25;">Ekstremalnie tanie loty z Poznania (POZ)</h1>
      <div style="font-size:13px;color:#cbd5e1;">
        Przeskanowano {meta.get('ryanair_routes', 0)} tras Ryanair, {meta.get('wizzair_routes', 0)} tras Wizz Air oraz innych przewoźników i czartery · {now_pl}
      </div>
      <div style="margin-top:12px;font-size:13px;line-height:2;">
        <span style="display:inline-block;background:#c44112;color:#ffffff;padding:4px 10px;border-radius:999px;font-weight:700;margin-right:8px;">
          ⚡ Pt/Sob → Nd/Pn: {len(micro_deals)} okazji
        </span>
        {mega_pill_html}
        <span style="display:inline-block;background:#1e293b;color:#e2e8f0;padding:4px 10px;border-radius:999px;font-weight:600;">
          Pozostałe &lt; {_esc(ow_limit_str)}/str: {len(other_deals) + len(oneway_deals)}
        </span>
      </div>
    </div>

    {micro_section}
    {multi_hits_section}
    {mega_section}
    {other_section}
    {oneway_section}

    <div style="font-size:11.5px;color:#64748b;text-align:center;line-height:1.5;padding:4px 10px;">
      Alert wysyłany wyłącznie dla lotów Ryanair/Wizz Air poniżej {_esc(ow_limit_str)} w 1 stronę oraz mega ofert innych przewoźników (min. -{cfg.mega_min_discount_pct}%).<br/>
      <a href="https://kristopoznan-bit.github.io/poz-lowca-lotow/" target="_blank" style="color:#0c4fb3;">Otwórz pełny panel POZ Łowca Lotów ↗</a>
    </div>
  </div>
</body>
</html>"""


def deliver_email(
    *,
    recipient: str,
    subject: str,
    html_body: str,
    as_draft: bool = False,
) -> Tuple[bool, str, str]:
    """Send or draft HTML email via Gmail CLI (primary) or Gmail SMTP (fallback)."""
    recipient = recipient.strip()
    if not recipient or "@" not in recipient:
        return False, "none", "Podaj poprawny adres e-mail odbiorcy."

    gmail_bin = shutil.which("gmail")
    if gmail_bin:
        with tempfile.NamedTemporaryFile("w", suffix=".html", delete=False, encoding="utf-8") as tmp:
            tmp.write(html_body)
            tmp_path = tmp.name
        try:
            subcmd = "create-draft" if as_draft else "send"
            cmd = [
                gmail_bin,
                "mutate",
                subcmd,
                "--to",
                recipient,
                "--subject",
                subject,
                "--html",
                "--body-file",
                tmp_path,
            ]
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
            if proc.returncode == 0:
                action_label = "Zapisano szkic w Gmailu" if as_draft else f"Wysłano raport na {recipient}"
                return True, "gmail_cli", action_label
            err_text = (proc.stderr or proc.stdout or "").strip()
            if "403" in err_text or "insufficient" in err_text.lower() or "scope" in err_text.lower():
                return (
                    False,
                    "gmail_cli",
                    "Plugin Gmail jest podłączony w trybie tylko do odczytu (read-only). Odłącz i połącz go ponownie z pełnym dostępem.",
                )
            return False, "gmail_cli", f"Błąd Gmail CLI: {err_text[:240]}"
        except Exception as exc:
            return False, "gmail_cli", f"Błąd uruchamiania Gmail CLI: {exc}"
        finally:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass

    smtp_user = os.environ.get("POZ_SMTP_USER", "")
    smtp_pass = os.environ.get("POZ_SMTP_APP_PASSWORD", "")
    if smtp_user and smtp_pass:
        if as_draft:
            return False, "smtp", "Tworzenie szkiców wymaga pluginu Gmail CLI; SMTP obsługuje wyłącznie bezpośrednią wysyłkę."
        try:
            msg = MIMEMultipart("alternative")
            msg["Subject"] = subject
            msg["From"] = smtp_user
            msg["To"] = recipient
            msg.attach(MIMEText("Otwórz tę wiadomość w kliencie obsługującym HTML, aby zobaczyć oferty lotów z Poznania.", "plain", "utf-8"))
            msg.attach(MIMEText(html_body, "html", "utf-8"))
            with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=20) as srv:
                srv.login(smtp_user, smtp_pass)
                srv.sendmail(smtp_user, [recipient], msg.as_string())
            return True, "smtp", f"Wysłano raport przez Gmail SMTP na {recipient}"
        except Exception as exc:
            return False, "smtp", f"Błąd Gmail SMTP: {exc}"

    return (
        False,
        "none",
        "Brak skonfigurowanej wysyłki (ustaw sekrety POZ_SMTP_USER i POZ_SMTP_APP_PASSWORD w GitHub Secrets lub użyj Gmail CLI).",
    )


def send_alert_now(
    cfg: Optional[AlertConfig] = None,
    *,
    as_draft: bool = False,
    force_refresh: bool = False,
    respect_only_new: bool = False,
) -> dict:
    cfg = cfg or load_config()
    digest = build_alert_digest(
        cfg,
        force_refresh=force_refresh,
        respect_only_new=respect_only_new,
    )
    if digest["total_count"] == 0:
        return {
            "ok": False,
            "skipped": True,
            "channel": detect_delivery_channel()["channel"],
            "message": f"Brak nowych ofert poniżej {_fmt_pln(cfg.max_one_way_price)} w 1 stronę ani mega ofert (-{cfg.mega_min_discount_pct}%+) — nie wysłano maila.",
            "micro_count": 0,
            "other_count": 0,
            "oneway_count": 0,
            "mega_count": 0,
            "subject": digest["subject"],
        }

    ok, channel, msg = deliver_email(
        recipient=cfg.recipient,
        subject=digest["subject"],
        html_body=digest["html"],
        as_draft=as_draft,
    )

    if ok:
        state = load_state()
        now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
        sent_deals = state.get("sent_deals") or {}
        for d in digest["micro_deals"] + digest["other_deals"] + digest["oneway_deals"]:
            sent_deals[d["id"]] = d["total_price"]
        for md in digest.get("mega_deals") or []:
            sent_deals[md["id"]] = md["price_pln"]
        for mh in digest.get("multi_hits") or []:
            sent_deals[mh["id"]] = mh["price_pln"]
        state["sent_deals"] = sent_deals
        state["last_sent_at"] = now_iso
        if not as_draft:
            state["total_emails_sent"] = int(state.get("total_emails_sent") or 0) + 1
        save_state(state)

    return {
        "ok": ok,
        "skipped": False,
        "as_draft": as_draft,
        "channel": channel,
        "message": msg,
        "recipient": cfg.recipient,
        "subject": digest["subject"],
        "micro_count": digest["micro_count"],
        "other_count": digest["other_count"],
        "oneway_count": digest["oneway_count"],
        "mega_count": digest.get("mega_count", 0),
    }


class AlertScheduler:
    """Optional background daemon thread checking for new flight deals on schedule."""

    def __init__(self) -> None:
        self._started = False
        self._lock = threading.Lock()

    def start(self) -> None:
        with self._lock:
            if self._started:
                return
            self._started = True
            t = threading.Thread(target=self._loop, name="poz-alert-scheduler", daemon=True)
            t.start()

    def _loop(self) -> None:
        while True:
            time.sleep(900)
            try:
                cfg = load_config()
                if not cfg.auto_enabled:
                    continue
                state = load_state()
                last_iso = state.get("last_auto_check_at") or state.get("last_sent_at")
                due = True
                if last_iso:
                    last_dt = datetime.datetime.fromisoformat(last_iso)
                    elapsed_h = (datetime.datetime.now(datetime.timezone.utc) - last_dt).total_seconds() / 3600.0
                    due = elapsed_h >= max(1, cfg.interval_hours)
                if due:
                    state["last_auto_check_at"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
                    save_state(state)
                    send_alert_now(cfg, as_draft=False, force_refresh=True, respect_only_new=True)
            except Exception:
                pass


scheduler = AlertScheduler()
