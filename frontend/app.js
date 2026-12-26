(() => {
  "use strict";

  const STORAGE_KEY = "poz_lowca_saved_deals_v1";

  const state = {
    mode: "roundtrip",
    months: 3,
    minDays: 1,
    maxDays: 2,
    maxPrice: "",
    airline: "all",
    wdc: false,
    weekendOnly: false,
    friSatMicroOnly: true,
    schengenOnly: false,
    query: "",
    sort: "one_night_first",
    view: "per_route", // "per_route" | "all_dates" | "saved"
    activePreset: "frisat_micro",
    deals: [],
    meta: null,
    savedMap: loadSavedDeals(),
    loading: false,
  };

  // DOM refs
  const el = {
    statusDot: document.getElementById("statusDot"),
    statusText: document.getElementById("statusText"),
    openAlertsBtn: document.getElementById("openAlertsBtn"),
    refreshBtn: document.getElementById("refreshBtn"),
    modeSelect: document.getElementById("modeSelect"),
    monthsSelect: document.getElementById("monthsSelect"),
    daysField: document.getElementById("daysField"),
    minDaysInput: document.getElementById("minDaysInput"),
    maxDaysInput: document.getElementById("maxDaysInput"),
    maxPriceInput: document.getElementById("maxPriceInput"),
    airlineSelect: document.getElementById("airlineSelect"),
    sortSelect: document.getElementById("sortSelect"),
    queryInput: document.getElementById("queryInput"),
    friSatMicroCheck: document.getElementById("friSatMicroCheck"),
    weekendCheck: document.getElementById("weekendCheck"),
    wdcCheck: document.getElementById("wdcCheck"),
    schengenCheck: document.getElementById("schengenCheck"),
    metricCheapest: document.getElementById("metricCheapest"),
    metricDestinations: document.getElementById("metricDestinations"),
    metricExtreme: document.getElementById("metricExtreme"),
    metricAvgTop10: document.getElementById("metricAvgTop10"),
    tabPerRoute: document.getElementById("tabPerRoute"),
    tabAllDates: document.getElementById("tabAllDates"),
    tabSaved: document.getElementById("tabSaved"),
    savedCount: document.getElementById("savedCount"),
    resultsCaption: document.getElementById("resultsCaption"),
    exportCsvBtn: document.getElementById("exportCsvBtn"),
    dealsContainer: document.getElementById("dealsContainer"),
    drawerBackdrop: document.getElementById("drawerBackdrop"),
    routeDrawer: document.getElementById("routeDrawer"),
    drawerKicker: document.getElementById("drawerKicker"),
    drawerTitle: document.getElementById("drawerTitle"),
    drawerBody: document.getElementById("drawerBody"),
    drawerCloseBtn: document.getElementById("drawerCloseBtn"),
    presetChips: Array.from(document.querySelectorAll(".preset-chip")),
    // Gmail Alerts drawer
    alertsDrawer: document.getElementById("alertsDrawer"),
    alertsCloseBtn: document.getElementById("alertsCloseBtn"),
    alertsChannelBadge: document.getElementById("alertsChannelBadge"),
    alertRecipient: document.getElementById("alertRecipient"),
    alertMaxMicro: document.getElementById("alertMaxMicro"),
    alertMaxOther: document.getElementById("alertMaxOther"),
    alertMonths: document.getElementById("alertMonths"),
    alertInterval: document.getElementById("alertInterval"),
    alertWdc: document.getElementById("alertWdc"),
    alertSchengen: document.getElementById("alertSchengen"),
    alertOnlyNew: document.getElementById("alertOnlyNew"),
    alertAutoEnabled: document.getElementById("alertAutoEnabled"),
    alertPreviewBtn: document.getElementById("alertPreviewBtn"),
    alertDraftBtn: document.getElementById("alertDraftBtn"),
    alertSendBtn: document.getElementById("alertSendBtn"),
    alertsFeedback: document.getElementById("alertsFeedback"),
    previewCounts: document.getElementById("previewCounts"),
    previewSubject: document.getElementById("previewSubject"),
    alertPreviewFrame: document.getElementById("alertPreviewFrame"),
  };

  let fetchTimer = null;
  let activeController = null;

  function loadSavedDeals() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function persistSavedDeals() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.savedMap));
    } catch {
      // Ignore storage quota errors
    }
    el.savedCount.textContent = String(Object.keys(state.savedMap).length);
  }

  function formatPln(val) {
    if (val === null || val === undefined || Number.isNaN(Number(val))) return "—";
    const num = Number(val);
    const hasFraction = Math.abs(num - Math.round(num)) >= 0.01;
    return `${num.toLocaleString("pl-PL", {
      minimumFractionDigits: hasFraction ? 2 : 0,
      maximumFractionDigits: hasFraction ? 2 : 0,
    })} zł`;
  }

  function formatNights(n) {
    if (n === 1) return "1 noc";
    if (n >= 2 && n <= 4) return `${n} noce`;
    return `${n} nocy`;
  }

  function formatMoreDates(n) {
    if (n === 1) return "+1 inny termin";
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)) {
      return `+${n} inne terminy`;
    }
    return `+${n} innych terminów`;
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function buildParams(extra = {}) {
    const p = new URLSearchParams();
    p.set("mode", state.mode);
    p.set("months", String(state.months));
    p.set("min_days", String(state.minDays));
    p.set("max_days", String(state.maxDays));
    if (state.maxPrice !== "" && Number(state.maxPrice) > 0) {
      p.set("max_price", String(state.maxPrice));
    }
    p.set("airline", state.airline);
    p.set("wdc", String(state.wdc));
    p.set("weekend_only", String(state.weekendOnly));
    p.set("fri_sat_micro_only", String(state.friSatMicroOnly));
    p.set("schengen_only", String(state.schengenOnly));
    if (state.query.trim()) p.set("query", state.query.trim());
    p.set("sort", state.sort);
    p.set("per_route", String(state.view !== "all_dates"));
    for (const [k, v] of Object.entries(extra)) {
      p.set(k, String(v));
    }
    return p;
  }

  function syncControlsFromState() {
    el.modeSelect.value = state.mode;
    el.monthsSelect.value = String(state.months);
    el.minDaysInput.value = String(state.minDays);
    el.maxDaysInput.value = String(state.maxDays);
    el.maxPriceInput.value = state.maxPrice;
    el.airlineSelect.value = state.airline;
    el.sortSelect.value = state.sort;
    el.queryInput.value = state.query;
    el.friSatMicroCheck.checked = state.friSatMicroOnly;
    el.weekendCheck.checked = state.weekendOnly;
    el.wdcCheck.checked = state.wdc;
    el.schengenCheck.checked = state.schengenOnly;

    el.daysField.classList.toggle("is-hidden", state.mode === "oneway" || state.friSatMicroOnly);

    el.presetChips.forEach((chip) => {
      chip.classList.toggle("is-active", chip.dataset.preset === state.activePreset);
    });

    el.tabPerRoute.classList.toggle("is-active", state.view === "per_route");
    el.tabAllDates.classList.toggle("is-active", state.view === "all_dates");
    el.tabSaved.classList.toggle("is-active", state.view === "saved");
    el.tabPerRoute.setAttribute("aria-selected", String(state.view === "per_route"));
    el.tabAllDates.setAttribute("aria-selected", String(state.view === "all_dates"));
    el.tabSaved.setAttribute("aria-selected", String(state.view === "saved"));

    el.exportCsvBtn.href = `/api/export.csv?${buildParams().toString()}`;
  }

  function applyPreset(name) {
    state.activePreset = name;
    state.friSatMicroOnly = false;
    if (name === "frisat_micro") {
      state.mode = "roundtrip";
      state.minDays = 1;
      state.maxDays = 2;
      state.maxPrice = "";
      state.weekendOnly = false;
      state.friSatMicroOnly = true;
      state.sort = "one_night_first";
    } else if (name === "citybreak") {
      state.mode = "roundtrip";
      state.minDays = 2;
      state.maxDays = 5;
      state.maxPrice = "";
      state.weekendOnly = false;
      state.sort = "price";
    } else if (name === "weekend") {
      state.mode = "roundtrip";
      state.minDays = 2;
      state.maxDays = 4;
      state.maxPrice = "";
      state.weekendOnly = true;
      state.sort = "one_night_first";
    } else if (name === "extreme") {
      state.mode = "roundtrip";
      state.minDays = 1;
      state.maxDays = 7;
      state.maxPrice = "180";
      state.weekendOnly = false;
      state.sort = "one_night_first";
    } else if (name === "vacation") {
      state.mode = "roundtrip";
      state.minDays = 6;
      state.maxDays = 10;
      state.maxPrice = "";
      state.weekendOnly = false;
      state.sort = "price";
    } else if (name === "oneway") {
      state.mode = "oneway";
      state.maxPrice = "";
      state.weekendOnly = false;
      state.sort = "price";
    }
    if (state.view === "saved") state.view = "per_route";
    syncControlsFromState();
    fetchDeals();
  }

  function setStatus(mode, text) {
    el.statusDot.className = "status-dot" + (mode ? ` is-${mode}` : "");
    el.statusText.textContent = text;
  }

  function scheduleFetch(delayMs = 120) {
    clearTimeout(fetchTimer);
    fetchTimer = setTimeout(() => fetchDeals(), delayMs);
  }

  async function fetchDeals(forceRefresh = false) {
    if (state.view === "saved") {
      renderDeals();
      return;
    }
    if (activeController) activeController.abort();
    activeController = new AbortController();

    state.loading = true;
    el.refreshBtn.disabled = true;
    setStatus("loading", forceRefresh ? "Odświeżanie cen na żywo…" : "Wyszukiwanie okazji z POZ…");

    if (!state.deals.length || forceRefresh) {
      el.dealsContainer.innerHTML = `
        <div class="loading-state">
          <div class="spinner" aria-hidden="true"></div>
          <p class="loading-title">Skanuję na żywo połączenia Ryanair i Wizz Air z Poznania…</p>
          <p class="loading-sub">Sprawdzam kalendarze cen dla wszystkich bezpośrednich tras z POZ.</p>
        </div>
      `;
    }

    try {
      const params = buildParams(forceRefresh ? { force_refresh: "true" } : {});
      const resp = await fetch(`/api/deals?${params.toString()}`, {
        signal: activeController.signal,
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();

      state.meta = data.meta;
      state.deals = data.deals || [];
      updateSummary(data.meta);

      const dt = new Date(data.meta.fetched_at);
      const timeStr = dt.toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" });
      setStatus(
        "",
        `Live · ${data.meta.ryanair_routes} Ryanair + ${data.meta.wizzair_routes} Wizz Air · godz. ${timeStr}`
      );
      renderDeals();
    } catch (err) {
      if (err.name === "AbortError") return;
      setStatus("error", "Błąd pobierania danych");
      el.metricCheapest.textContent = "—";
      el.metricDestinations.textContent = "—";
      el.metricExtreme.textContent = "—";
      el.metricAvgTop10.textContent = "—";
      el.resultsCaption.textContent = "Błąd połączenia";
      el.dealsContainer.innerHTML = `
        <div class="empty-state">
          <p class="empty-title">Nie udało się pobrać cen z przewoźników</p>
          <p class="empty-sub">Sprawdź połączenie sieciowe i kliknij „Odśwież na żywo”. (${esc(err.message)})</p>
        </div>
      `;
    } finally {
      state.loading = false;
      el.refreshBtn.disabled = false;
    }
  }

  function updateSummary(meta) {
    if (!meta) return;
    el.metricCheapest.textContent = meta.cheapest_price != null ? formatPln(meta.cheapest_price) : "—";
    el.metricDestinations.textContent = `${meta.unique_destinations} / ${meta.total_routes_scanned}`;
    el.metricExtreme.textContent = String(meta.extreme_deals_count);
    el.metricAvgTop10.textContent = meta.avg_top10_price != null ? formatPln(meta.avg_top10_price) : "—";
  }

  function tierBadgeHtml(tier) {
    if (tier === "extreme") return `<span class="signal-tag signal-extreme">Ekstremalna</span>`;
    if (tier === "great") return `<span class="signal-tag signal-great">Super okazja</span>`;
    if (tier === "good") return `<span class="signal-tag signal-good">Dobra cena</span>`;
    return "";
  }

  function renderDeals() {
    const list =
      state.view === "saved"
        ? Object.values(state.savedMap).sort((a, b) => a.total_price - b.total_price)
        : state.deals;

    if (state.view === "saved") {
      el.resultsCaption.textContent = `Zapisanych okazji: ${list.length}`;
    } else if (state.meta) {
      const shown = list.length;
      const total = state.meta.total_matches;
      el.resultsCaption.textContent =
        shown === total
          ? `Znaleziono ${total} ${state.view === "per_route" ? "kierunków" : "kombinacji"}`
          : `Wyświetlono ${shown} z ${total} kombinacji`;
    }

    if (!list.length) {
      const msg =
        state.view === "saved"
          ? {
              title: "Brak obserwowanych okazji",
              sub: "Kliknij gwiazdkę ★ przy wybranym locie, aby dodać go do swojej listy.",
            }
          : {
              title: "Brak lotów spełniających te kryteria",
              sub: "Spróbuj zwiększyć limit ceny, rozszerzyć zakres miesięcy lub wyłączyć filtr weekendowy.",
            };
      el.dealsContainer.innerHTML = `
        <div class="empty-state">
          <p class="empty-title">${msg.title}</p>
          <p class="empty-sub">${msg.sub}</p>
        </div>
      `;
      return;
    }

    const html = list
      .map((d) => {
        const isRyr = d.airline === "Ryanair";
        const isSaved = Boolean(state.savedMap[d.id]);
        const isMicro = Boolean(d.is_fri_sat_micro);
        const arrow = d.mode === "oneway" ? "→" : "⇄";

        const outTime = d.outbound_dep_time
          ? d.outbound_arr_time
            ? `${d.outbound_dep_time}–${d.outbound_arr_time}`
            : `wylot ${d.outbound_dep_time}`
          : "";
        const inTime = d.inbound_dep_time
          ? d.inbound_arr_time
            ? `${d.inbound_dep_time}–${d.inbound_arr_time}`
            : `wylot ${d.inbound_dep_time}`
          : "";

        const returnLegHtml =
          d.mode === "roundtrip" && d.inbound_label
            ? `
            <div class="leg-line">
              <span class="leg-dir">${esc(d.iata)} → POZ</span>
              <span class="leg-date">${esc(d.inbound_label)}</span>
              <span class="leg-time">${esc(inTime)}</span>
              <span class="leg-price">${formatPln(d.inbound_price)}</span>
            </div>
          `
            : "";

        const discountHtml =
          d.discount_pct >= 10
            ? `<span class="discount-tag">-${d.discount_pct}% vs mediana</span>`
            : "";

        const perKmHtml =
          d.pln_per_1000km != null
            ? `<span class="per-km-tag">${Math.round(d.pln_per_1000km)} zł / 1000 km</span>`
            : "";

        const wdcTag = d.wdc_applied ? `<span class="meta-tag">WDC</span>` : "";
        const microTag = isMicro
          ? `<span class="micro-badge">⚡ Pt/Sob · ${formatNights(d.nights)}</span>`
          : "";
        const altsHtml =
          d.alternatives_count > 1 && state.view !== "all_dates"
            ? `<span class="alts-pill">${formatMoreDates(d.alternatives_count - 1)}</span>`
            : "";

        return `
          <article class="deal-row tier-${esc(d.deal_tier)} ${isMicro ? "is-micro" : ""}" data-airline="${esc(d.airline)}" data-iata="${esc(d.iata)}" data-deal-id="${esc(d.id)}">
            <div class="deal-dest">
              <div class="dest-top">
                <span class="dest-city">${esc(d.city)}</span>
                <span class="dest-iata">POZ ${arrow} ${esc(d.iata)}</span>
              </div>
              <div class="dest-meta">
                ${microTag}
                <span class="airline-pill ${isRyr ? "is-ryr" : "is-wzz"}">${esc(d.airline)}</span>
                ${wdcTag}
                <span>${esc(d.country)}</span>
                ${d.distance_km ? `<span>· ${d.distance_km} km</span>` : ""}
                ${d.schengen ? `<span class="meta-tag">Schengen</span>` : `<span class="meta-tag">Poza Schengen</span>`}
              </div>
            </div>

            <div class="deal-itinerary">
              <div class="leg-line">
                <span class="leg-dir">POZ → ${esc(d.iata)}</span>
                <span class="leg-date">${esc(d.outbound_label)}</span>
                <span class="leg-time">${esc(outTime)}</span>
                <span class="leg-price">${formatPln(d.outbound_price)}</span>
              </div>
              ${returnLegHtml}
              <div class="itinerary-foot">
                ${d.nights != null ? `<span>${formatNights(d.nights)}</span>` : `<span>Lot w jedną stronę</span>`}
                ${d.median_price ? `<span>· Mediana trasy: ${formatPln(d.median_price)}</span>` : ""}
                ${altsHtml}
              </div>
            </div>

            <div class="deal-pricing">
              <div class="price-block">
                <div class="price-main">${formatPln(d.total_price)}</div>
                <div class="price-badges">
                  ${tierBadgeHtml(d.deal_tier)}
                  ${discountHtml}
                </div>
                ${perKmHtml}
              </div>

              <div class="deal-actions">
                <button type="button" class="star-btn ${isSaved ? "is-saved" : ""}" data-action="save" data-id="${esc(d.id)}" title="${isSaved ? "Usuń z obserwowanych" : "Dodaj do obserwowanych"}" aria-label="Obserwuj okazję">${isSaved ? "★" : "☆"}</button>
                <a href="${esc(d.booking_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-book" data-action="book">Rezerwuj ↗</a>
              </div>
            </div>
          </article>
        `;
      })
      .join("");

    el.dealsContainer.innerHTML = html;
  }

  /* Drawers management */
  function closeAllDrawers() {
    el.drawerBackdrop.hidden = true;
    el.routeDrawer.classList.remove("is-open");
    el.routeDrawer.setAttribute("aria-hidden", "true");
    el.alertsDrawer.classList.remove("is-open");
    el.alertsDrawer.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
  }

  function openRouteDrawer() {
    el.alertsDrawer.classList.remove("is-open");
    el.alertsDrawer.setAttribute("aria-hidden", "true");
    el.drawerBackdrop.hidden = false;
    el.routeDrawer.classList.add("is-open");
    el.routeDrawer.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
  }

  function openAlertsDrawer() {
    el.routeDrawer.classList.remove("is-open");
    el.routeDrawer.setAttribute("aria-hidden", "true");
    el.drawerBackdrop.hidden = false;
    el.alertsDrawer.classList.add("is-open");
    el.alertsDrawer.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
    loadAlertConfigAndPreview();
  }

  function renderPriceBars(items, title) {
    if (!items || !items.length) {
      return `
        <div class="chart-block">
          <div class="chart-head"><span>${esc(title)}</span><span>Brak lotów</span></div>
        </div>
      `;
    }
    const prices = items.map((x) => x.price_pln);
    const minP = Math.min(...prices);
    const maxP = Math.max(...prices);
    const sorted = [...prices].sort((a, b) => a - b);
    const q25 = sorted[Math.floor(sorted.length * 0.25)];

    const bars = items
      .map((item) => {
        const pct = maxP > minP ? 18 + ((item.price_pln - minP) / (maxP - minP)) * 82 : 60;
        let cls = "";
        if (item.price_pln <= minP + 0.5) cls = "is-cheapest";
        else if (item.price_pln <= q25) cls = "is-cheap";
        const shortDay = item.date.slice(8, 10) + "." + item.date.slice(5, 7);
        const tooltip = `${item.label} (${item.dep_time || "—"}): ${formatPln(item.price_pln)}`;
        return `
          <div class="bar-col" title="${esc(tooltip)}">
            <div class="bar-fill ${cls}" style="height: ${pct.toFixed(1)}%"></div>
            <span class="bar-day">${esc(shortDay)}</span>
          </div>
        `;
      })
      .join("");

    return `
      <div class="chart-block">
        <div class="chart-head">
          <span>${esc(title)}</span>
          <span class="mono">od ${formatPln(minP)}</span>
        </div>
        <div class="chart-bars">${bars}</div>
      </div>
    `;
  }

  async function loadRouteDetail(airline, iata) {
    el.drawerKicker.textContent = `POZ ⇄ ${iata} · ${airline}`;
    el.drawerTitle.textContent = "Ładowanie kalendarza…";
    el.drawerBody.innerHTML = `
      <div class="loading-state" style="border:none;padding:36px 12px;">
        <div class="spinner" aria-hidden="true"></div>
        <p class="loading-sub">Pobieram pełny kalendarz cen dla tej trasy…</p>
      </div>
    `;
    openRouteDrawer();

    try {
      const params = new URLSearchParams({
        months: String(state.months),
        min_days: String(state.minDays),
        max_days: String(state.maxDays),
        wdc: String(state.wdc),
        weekend_only: String(state.weekendOnly),
        fri_sat_micro_only: String(state.friSatMicroOnly),
      });
      const resp = await fetch(`/api/route/${encodeURIComponent(airline)}/${encodeURIComponent(iata)}?${params}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();

      const r = data.route;
      const wdcSuffix = state.wdc && r.airline === "Wizz Air" ? " (WDC)" : "";
      el.drawerKicker.textContent = `POZ ⇄ ${r.iata} · ${r.airline}${wdcSuffix} · ${r.country} · ${r.distance_km} km`;
      el.drawerTitle.textContent = r.city;

      const combosHtml =
        data.top_combinations && data.top_combinations.length
          ? data.top_combinations
              .map(
                (c) => `
              <div class="combo-row">
                <div>
                  <div class="combo-dates">
                    ${c.is_fri_sat_micro ? `<span class="micro-badge" style="margin-right:6px;">⚡ Pt/Sob</span>` : ""}
                    ${esc(c.outbound_label)} → ${esc(c.inbound_label)} · ${formatNights(c.nights)}
                  </div>
                  <div class="combo-sub mono">
                    Tam: ${formatPln(c.outbound_price)} ${c.outbound_dep_time ? `(${c.outbound_dep_time})` : ""} ·
                    Powrót: ${formatPln(c.inbound_price)} ${c.inbound_dep_time ? `(${c.inbound_dep_time})` : ""}
                    ${c.discount_pct >= 10 ? ` · -${c.discount_pct}%` : ""}
                  </div>
                </div>
                <div class="combo-right">
                  <strong class="combo-price">${formatPln(c.total_price)}</strong>
                  <a href="${esc(c.booking_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-book">Rezerwuj ↗</a>
                </div>
              </div>
            `
              )
              .join("")
          : `<p class="empty-sub">Brak pasujących par tam i z powrotem dla aktualnego zakresu dni (${state.minDays}–${state.maxDays} nocy).</p>`;

      el.drawerBody.innerHTML = `
        <div class="drawer-stats">
          <div class="dstat">
            <span>Mediana tam i z powrotem</span>
            <strong>${data.median_rt ? formatPln(data.median_rt) : "—"}</strong>
          </div>
          <div class="dstat">
            <span>Mediana w jedną stronę</span>
            <strong>${data.median_ow ? formatPln(data.median_ow) : "—"}</strong>
          </div>
          <div class="dstat">
            <span>Dni z lotami (tam / powrót)</span>
            <strong>${data.outbound_calendar.length} / ${data.inbound_calendar.length}</strong>
          </div>
        </div>

        <div>
          <h3 class="drawer-section-title">Rozkład cen dziennych (najedź na słupek, aby zobaczyć cenę)</h3>
          <div style="display:flex;flex-direction:column;gap:12px;">
            ${renderPriceBars(data.outbound_calendar, `Wylot: POZ → ${r.iata}`)}
            ${renderPriceBars(data.inbound_calendar, `Powrót: ${r.iata} → POZ`)}
          </div>
        </div>

        <div>
          <h3 class="drawer-section-title">Najtańsze terminy (${state.friSatMicroOnly ? "Pt/Sob · 1–2 noce" : `${state.minDays}–${state.maxDays} nocy${state.weekendOnly ? ", weekendy" : ""}`})</h3>
          <div class="combo-list">${combosHtml}</div>
        </div>
      `;
    } catch (err) {
      el.drawerBody.innerHTML = `
        <div class="empty-state">
          <p class="empty-title">Nie udało się załadować szczegółów trasy</p>
          <p class="empty-sub">${esc(err.message)}</p>
        </div>
      `;
    }
  }

  /* Gmail Alerts Drawer Logic */
  function readAlertPayload() {
    return {
      recipient: el.alertRecipient.value.trim(),
      months: Number(el.alertMonths.value) || 3,
      max_price_micro: Number(el.alertMaxMicro.value) || 250,
      max_price_other: Number(el.alertMaxOther.value) || 180,
      other_min_days: 2,
      other_max_days: 5,
      airline: state.airline || "all",
      wdc: el.alertWdc.checked,
      schengen_only: el.alertSchengen.checked,
      per_route_micro: true,
      max_micro_items: 15,
      max_other_items: 12,
      only_new_deals: el.alertOnlyNew.checked,
      auto_enabled: el.alertAutoEnabled.checked,
      interval_hours: Number(el.alertInterval.value) || 12,
    };
  }

  function showAlertFeedback(ok, message) {
    el.alertsFeedback.hidden = false;
    el.alertsFeedback.className = `alerts-feedback ${ok ? "is-ok" : "is-err"}`;
    el.alertsFeedback.textContent = message;
  }

  async function loadAlertConfigAndPreview() {
    el.alertsFeedback.hidden = true;
    try {
      const resp = await fetch("/api/alerts/config");
      if (resp.ok) {
        const data = await resp.json();
        const c = data.config;
        el.alertRecipient.value = c.recipient || "kristopoznan@gmail.com";
        el.alertMaxMicro.value = String(c.max_price_micro ?? 250);
        el.alertMaxOther.value = String(c.max_price_other ?? 180);
        el.alertMonths.value = String(c.months ?? 3);
        el.alertInterval.value = String(c.interval_hours ?? 12);
        el.alertWdc.checked = Boolean(c.wdc);
        el.alertSchengen.checked = Boolean(c.schengen_only);
        el.alertOnlyNew.checked = Boolean(c.only_new_deals);
        el.alertAutoEnabled.checked = Boolean(c.auto_enabled);
        el.alertsChannelBadge.textContent = `GMAIL · ${data.delivery.label.toUpperCase()}`;
      }
    } catch {
      // keep defaults
    }
    await refreshAlertPreview();
  }

  async function refreshAlertPreview() {
    el.previewSubject.textContent = "Generuję podgląd raportu na żywo…";
    el.previewCounts.textContent = "…";
    try {
      const payload = readAlertPayload();
      // Persist config quietly
      fetch("/api/alerts/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).catch(() => {});

      const resp = await fetch("/api/alerts/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      el.previewSubject.textContent = `Temat: ${data.subject}`;
      el.previewCounts.textContent = `⚡ Pt/Sob: ${data.micro_count} · Inne: ${data.other_count}`;
      el.alertPreviewFrame.srcdoc = data.html;
    } catch (err) {
      el.previewSubject.textContent = `Błąd generowania podglądu: ${err.message}`;
    }
  }

  async function triggerAlertSend(asDraft) {
    el.alertSendBtn.disabled = true;
    el.alertDraftBtn.disabled = true;
    el.alertsFeedback.hidden = true;
    try {
      const payload = { ...readAlertPayload(), as_draft: asDraft, force_refresh: false };
      const resp = await fetch("/api/alerts/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      showAlertFeedback(Boolean(data.ok), data.message || (data.ok ? "Gotowe!" : "Nie udało się wysłać."));
    } catch (err) {
      showAlertFeedback(false, `Błąd połączenia: ${err.message}`);
    } finally {
      el.alertSendBtn.disabled = false;
      el.alertDraftBtn.disabled = false;
    }
  }

  /* Event Listeners */
  el.presetChips.forEach((chip) => {
    chip.addEventListener("click", () => applyPreset(chip.dataset.preset));
  });

  function onFilterChange(debounce = false) {
    state.activePreset = "";
    state.mode = el.modeSelect.value;
    state.months = Number(el.monthsSelect.value) || 3;
    state.minDays = Math.max(1, Number(el.minDaysInput.value) || 1);
    state.maxDays = Math.max(state.minDays, Number(el.maxDaysInput.value) || state.minDays);
    state.maxPrice = el.maxPriceInput.value.trim();
    state.airline = el.airlineSelect.value;
    state.sort = el.sortSelect.value;
    state.query = el.queryInput.value;
    state.friSatMicroOnly = el.friSatMicroCheck.checked;
    state.weekendOnly = el.weekendCheck.checked;
    if (state.friSatMicroOnly) {
      state.mode = "roundtrip";
      state.minDays = 1;
      state.maxDays = 2;
      state.weekendOnly = false;
    }
    state.wdc = el.wdcCheck.checked;
    state.schengenOnly = el.schengenCheck.checked;

    syncControlsFromState();
    if (debounce) scheduleFetch(220);
    else fetchDeals();
  }

  [
    el.modeSelect,
    el.monthsSelect,
    el.airlineSelect,
    el.sortSelect,
    el.friSatMicroCheck,
    el.weekendCheck,
    el.wdcCheck,
    el.schengenCheck,
  ].forEach((node) => node.addEventListener("change", () => onFilterChange(false)));

  [el.minDaysInput, el.maxDaysInput, el.maxPriceInput, el.queryInput].forEach((node) =>
    node.addEventListener("input", () => onFilterChange(true))
  );

  el.refreshBtn.addEventListener("click", () => fetchDeals(true));
  el.openAlertsBtn.addEventListener("click", openAlertsDrawer);

  el.tabPerRoute.addEventListener("click", () => {
    state.view = "per_route";
    syncControlsFromState();
    fetchDeals();
  });
  el.tabAllDates.addEventListener("click", () => {
    state.view = "all_dates";
    syncControlsFromState();
    fetchDeals();
  });
  el.tabSaved.addEventListener("click", () => {
    state.view = "saved";
    syncControlsFromState();
    renderDeals();
  });

  el.dealsContainer.addEventListener("click", (ev) => {
    const bookLink = ev.target.closest('[data-action="book"]');
    if (bookLink) return;

    const saveBtn = ev.target.closest('[data-action="save"]');
    if (saveBtn) {
      ev.stopPropagation();
      const id = saveBtn.dataset.id;
      if (state.savedMap[id]) {
        delete state.savedMap[id];
      } else {
        const found = state.deals.find((d) => d.id === id);
        if (found) state.savedMap[id] = found;
      }
      persistSavedDeals();
      renderDeals();
      return;
    }

    const row = ev.target.closest(".deal-row");
    if (row) {
      loadRouteDetail(row.dataset.airline, row.dataset.iata);
    }
  });

  el.drawerCloseBtn.addEventListener("click", closeAllDrawers);
  el.alertsCloseBtn.addEventListener("click", closeAllDrawers);
  el.drawerBackdrop.addEventListener("click", closeAllDrawers);
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") closeAllDrawers();
  });

  el.alertPreviewBtn.addEventListener("click", refreshAlertPreview);
  el.alertDraftBtn.addEventListener("click", () => triggerAlertSend(true));
  el.alertSendBtn.addEventListener("click", () => triggerAlertSend(false));

  // Boot
  persistSavedDeals();
  syncControlsFromState();
  fetchDeals();
})();
