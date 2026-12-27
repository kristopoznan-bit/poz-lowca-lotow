#!/usr/bin/env python3
"""Standalone CLI to preview or send POZ Łowca Lotów Gmail alerts (< 120 zł one-way default)."""

from __future__ import annotations

import argparse
from pathlib import Path

from backend.alerts import AlertConfig, build_alert_digest, load_config, send_alert_now


def main() -> None:
    cfg = load_config()
    parser = argparse.ArgumentParser(
        description="POZ Łowca Lotów — alerty na Gmaila (tylko jeśli bilet < 120 zł w 1 stronę, z wyróżnieniem Pt/Sob 1-2 noce)."
    )
    parser.add_argument("--to", default=cfg.recipient, help="Adres e-mail odbiorcy")
    parser.add_argument("--months", type=int, default=cfg.months, help="Zakres miesięcy (1-6)")
    parser.add_argument("--max-one-way", type=float, default=cfg.max_one_way_price, help="Maks. cena PLN w 1 stronę (domyślnie 120)")
    parser.add_argument("--wdc", action="store_true", default=cfg.wdc, help="Uwzględnij ceny Wizz Discount Club")
    parser.add_argument("--schengen", action="store_true", default=cfg.schengen_only, help="Tylko kraje Schengen")
    parser.add_argument("--only-new", action="store_true", default=False, help="Pomiń oferty już wysłane wcześniej")
    parser.add_argument("--send", action="store_true", help="Wyślij e-mail od razu (jeśli są oferty poniżej progu)")
    parser.add_argument("--draft", action="store_true", help="Zapisz jako szkic w Gmailu")
    parser.add_argument("--preview-html", metavar="PATH", help="Zapisz podgląd HTML do pliku")
    args = parser.parse_args()

    run_cfg = AlertConfig(
        recipient=args.to,
        months=args.months,
        max_one_way_price=args.max_one_way,
        max_price_micro=args.max_one_way * 2,
        max_price_other=args.max_one_way * 2,
        wdc=args.wdc,
        schengen_only=args.schengen,
        only_new_deals=args.only_new,
    )

    if args.send or args.draft:
        res = send_alert_now(
            run_cfg,
            as_draft=bool(args.draft),
            force_refresh=True,
            respect_only_new=bool(args.only_new),
        )
        print(f"Status: {'OK' if res['ok'] else ('POMINIĘTO' if res.get('skipped') else 'BŁĄD')} ({res['channel']})")
        print(f"Temat: {res['subject']}")
        print(f"Pt/Sob → Nd/Pn: {res['micro_count']} | Mega (-50%+): {res.get('mega_count', 0)} | Pozostałe RT: {res['other_count']} | W 1 stronę: {res.get('oneway_count', 0)}")
        print(f"Komunikat: {res['message']}")
    else:
        digest = build_alert_digest(run_cfg, force_refresh=True, respect_only_new=bool(args.only_new))
        print(f"Temat: {digest['subject']}")
        print(f"Próg: < {args.max_one_way} zł w 1 stronę + Mega u innych przewoźników (-50%+)")
        print(f"Wyróżnione Pt/Sob → Nd/Pn: {digest['micro_count']} (od {digest['cheapest_micro']} zł)")
        print(f"Mega oferty (-50%+): {digest.get('mega_count', 0)} (od {digest.get('cheapest_mega')} zł)")
        print(f"Pozostałe city breaki: {digest['other_count']} (od {digest['cheapest_other']} zł)")
        print(f"Dodatkowe w 1 stronę: {digest['oneway_count']} (od {digest['cheapest_oneway']} zł)")
        if args.preview_html:
            Path(args.preview_html).write_text(digest["html"], encoding="utf-8")
            print(f"Zapisano podgląd HTML do: {args.preview_html}")


if __name__ == "__main__":
    main()
