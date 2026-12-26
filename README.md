# POZ Łowca Lotów

Automatyczna wyszukiwarka **ekstremalnie tanich lotów bezpośrednich** z lotniska **Poznań-Ławica (POZ)** liniami **Ryanair** i **Wizz Air** — hostowana w 100% na **GitHub Pages + GitHub Actions**, ze szczególnym wyróżnieniem szybkich wypadów **Piątek/Sobota → powrót następnego dnia lub 2 dni później (1–2 noce)** oraz alertami na Gmaila **tylko przy cenie poniżej 120 zł w 1 stronę**.

## Panel online (GitHub Pages)

➡️ **https://kristopoznan-bit.github.io/poz-lowca-lotow/**

Dane cenowe dla wszystkich tras z Poznania (ok. 42 tras Ryanair + 5 tras Wizz Air na 4 miesiące do przodu) są odświeżane automatycznie co 3 godziny przez **GitHub Actions** (możesz też kliknąć *Run workflow* w zakładce **Actions**, aby odświeżyć od razu).

## Główne funkcje

- **⚡ Wyróżnienie szybkich weekendów (Pt/Sob · 1–2 noce)** — osobny preset, kolorowa odznaka oraz wyróżniona sekcja na samej górze każdego maila.
- **🔥 Filtr `< 120 zł w 1 stronę`** — alerty e-mail wysyłane są **wyłącznie**, gdy cena biletu spadnie poniżej 120 zł za odcinek (bez spamu — zapamiętuje już wysłane okazje w `alerts_state.json` i powiadamia ponownie tylko o nowych ofertach lub dalszej obniżce ≥ 10 zł).
- **Wizz Discount Club (WDC), Schengen, mediana trasy i `zł / 1000 km`** — natychmiastowe filtrowanie po stronie przeglądarki.
- **Interaktywny kalendarz cen** — kliknięcie dowolnego kierunku otwiera wykresy cen dziennych (wylot i powrót) oraz listę najtańszych terminów z bezpośrednimi linkami **`Rezerwuj ↗`**.
- **Obserwowane i eksport CSV** — zapis ulubionych okazji lokalnie i eksport do Excela / Arkuszy Google.

## Automatyczne alerty na Gmaila (GitHub Actions)

Aby workflow co 3 godziny wysyłał maile na Twojego Gmaila, gdy tylko pojawi się lot **< 120 zł w 1 stronę**:

1. Utwórz **Hasło aplikacji** w swoim koncie Google: https://myaccount.google.com/apppasswords
2. W tym repozytorium wejdź w **Settings → Secrets and variables → Actions → New repository secret** i dodaj:
   - `POZ_SMTP_USER` — Twój adres Gmail (np. `kristopoznan@gmail.com`)
   - `POZ_SMTP_APP_PASSWORD` — 16-znakowe hasło aplikacji Google
   - *(opcjonalnie)* `POZ_ALERT_RECIPIENT` — inny adres odbiorcy, jeśli różny od `POZ_SMTP_USER`

Od tego momentu GitHub Actions sam skanuje ceny co 3h, aktualizuje stronę i wysyła powiadomienie tylko wtedy, gdy znajdzie nowe okazje poniżej 120 zł w jedną stronę.

## Uruchomienie lokalne (opcjonalnie)

```bash
pip install -r requirements.txt
python3 run.py
```

Albo jednorazowy raport z terminala:

```bash
python3 send_alert.py --to kristopoznan@gmail.com --max-one-way 120 --send
```
