(() => {
  "use strict";

  const STORAGE_KEY = "poz_lowca_saved_deals_v1";
  const WEEKDAY_PL = ["Pon", "Wt", "Śr", "Czw", "Pt", "Sob", "Nd"];
  const MONTH_PL = ["", "sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paź", "lis", "gru"];
  const REPO_URL = "https://github.com/kristopoznan-bit/poz-lowca-lotow";
  const COUNTRY_TZ_OFFSET = {
    GB: -1, IE: -1, PT: -1, IS: -1,
    GR: 1, BG: 1, RO: 1, CY: 1, FI: 1, EE: 1, LV: 1, LT: 1,
    TR: 2, GE: 3, AE: 3,
  };

  const state = {
    snapshot: null,
    activeSection: "lowcost", // "lowcost" | "mega"
    mode: "roundtrip",
    months: 3,
    minDays: 1,
    maxDays: 3,
    maxPrice: "",
    minHours: 0,
    airline: "all",
    includeMix: true,
    wdc: false,
    friSatMicroOnly: true, // Wylot Pt/Sob -> powrót Nd/Pn (1-3 noce)
    under120Only: false,
    extremeOnly: false,
    limitOverride: null,
    schengenOnly: false,
    city: "",
    autoAllDatesForCity: false,
    query: "",
    sort: "one_night_first",
    view: "per_route",
    activePreset: "frisat_micro",
    soonestMode: "micro", // "micro" (Pt/Sob->Nd/Pn) | "all" (dowolne 1-3 noce)
    selectedWeekend: "auto", // "auto" (1st upcoming with deals) | "soonest3" | "YYYY-MM-DD" (Friday ISO)
    filterListByWeekend: false,
    megaFilter: "fraction", // Domyślnie tylko -50%+ (ułamek ceny); dostępne też: "legacy" | "cieple" | "charter" | "all"
    megaCity: "",
    megaQuery: "",
    megaSort: "discount",
    hitsContinent: "all", // "all" | "europa" | "azja" | "ameryka_pln" | "ameryka_pld" | "afryka" | "oceania"
    hitsHohohoOnly: false,
    hitsDuration: "all", // "all" | "short" (1-3n) | "medium" (4-7n) | "long" (8+n)
    hitsOrigin: "ALL", // "ALL" | "POZ" | "BER" | "WRO" | "GDN" | "WAW" | "WMI"
    hitsQuery: "",
    hitsSort: "hit_score",
    deals: [],
    meta: null,
    savedMap: loadSavedDeals(),
  };

  const el = {
    statusDot: document.getElementById("statusDot"),
    statusText: document.getElementById("statusText"),
    openAlertsBtn: document.getElementById("openAlertsBtn"),
    sectionTabLowcost: document.getElementById("sectionTabLowcost"),
    sectionTabMega: document.getElementById("sectionTabMega"),
    sectionTabHits: document.getElementById("sectionTabHits"),
    megaNavBadge: document.getElementById("megaNavBadge"),
    hitsNavBadge: document.getElementById("hitsNavBadge"),
    lowcostSection: document.getElementById("lowcostSection"),
    megaSection: document.getElementById("megaSection"),
    hitsSection: document.getElementById("hitsSection"),
    hitsStatCheapest: document.getElementById("hitsStatCheapest"),
    hitsStatMaxDisc: document.getElementById("hitsStatMaxDisc"),
    hitsStatCount: document.getElementById("hitsStatCount"),
    hitsContinentBar: document.getElementById("hitsContinentBar"),
    hitsContinentBtns: Array.from(document.querySelectorAll(".hits-continent-btn")),
    hitsHohohoCheck: document.getElementById("hitsHohohoCheck"),
    hitsDurationBar: document.getElementById("hitsDurationBar"),
    hitsDurationBtns: Array.from(document.querySelectorAll(".hits-duration-btn")),
    hitsOriginBar: document.getElementById("hitsOriginBar"),
    hitsOriginBtns: Array.from(document.querySelectorAll(".hits-origin-btn")),
    hitsQueryInput: document.getElementById("hitsQueryInput"),
    hitsSortSelect: document.getElementById("hitsSortSelect"),
    hitsTrophyGrid: document.getElementById("hitsTrophyGrid"),
    hitsListTitle: document.getElementById("hitsListTitle"),
    hitsListCaption: document.getElementById("hitsListCaption"),
    hitsListGrid: document.getElementById("hitsListGrid"),
    megaTeaser: document.getElementById("megaTeaser"),
    megaTeaserItems: document.getElementById("megaTeaserItems"),
    megaTeaserBtn: document.getElementById("megaTeaserBtn"),
    spotlightTitle: document.getElementById("spotlightTitle"),
    spotlightSub: document.getElementById("spotlightSub"),
    weekendLockWrap: document.getElementById("weekendLockWrap"),
    filterByWeekendCheck: document.getElementById("filterByWeekendCheck"),
    soonestModeToggle: document.getElementById("soonestModeToggle"),
    weekendPickerBar: document.getElementById("weekendPickerBar"),
    soonestGrid: document.getElementById("soonestGrid"),
    soonestModeAll: document.getElementById("soonestModeAll"),
    soonestModeMicro: document.getElementById("soonestModeMicro"),
    megaStatFraction: document.getElementById("megaStatFraction"),
    megaStatTotal: document.getElementById("megaStatTotal"),
    megaStatMaxDisc: document.getElementById("megaStatMaxDisc"),
    megaFilterChips: Array.from(document.querySelectorAll(".mega-chip")),
    megaCitySelect: document.getElementById("megaCitySelect"),
    megaQueryInput: document.getElementById("megaQueryInput"),
    megaSortSelect: document.getElementById("megaSortSelect"),
    megaGrid: document.getElementById("megaGrid"),
    citySelect: document.getElementById("citySelect"),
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
    mixCheck: document.getElementById("mixCheck"),
    under120Check: document.getElementById("under120Check"),
    wdcCheck: document.getElementById("wdcCheck"),
    schengenCheck: document.getElementById("schengenCheck"),
    minHoursSelect: document.getElementById("minHoursSelect"),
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
    alertsDrawer: document.getElementById("alertsDrawer"),
    alertsCloseBtn: document.getElementById("alertsCloseBtn"),
    alertsDrawerBody: document.getElementById("alertsDrawerBody"),
    presetChips: Array.from(document.querySelectorAll(".preset-chip")),
    sortPills: Array.from(document.querySelectorAll(".sort-pill")),
  };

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
      // ignore
    }
    el.savedCount.textContent = String(Object.keys(state.savedMap).length);
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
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

  function parseIsoDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  }

  function addDaysIso(iso, days) {
    const dt = parseIsoDate(iso);
    dt.setUTCDate(dt.getUTCDate() + days);
    return dt.toISOString().slice(0, 10);
  }

  function daysUntil(iso) {
    const now = new Date();
    const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const targetUtc = parseIsoDate(iso).getTime();
    return Math.max(0, Math.round((targetUtc - todayUtc) / 86400000));
  }

  function formatDaysUntil(iso) {
    const d = daysUntil(iso);
    if (d === 0) return "dziś";
    if (d === 1) return "jutro";
    return `za ${d} dni`;
  }

  function getWeekdayMon0(iso) {
    const js = parseIsoDate(iso).getUTCDay();
    return (js + 6) % 7;
  }

  function formatDatePl(iso) {
    const wd = getWeekdayMon0(iso);
    const [, m, d] = iso.split("-").map(Number);
    return { label: `${WEEKDAY_PL[wd]} ${d} ${MONTH_PL[m]}`, weekday: wd };
  }

  function metroCity(r) {
    const c = (r.city || "").toLowerCase();
    const iata = (r.iata || "").toUpperCase();
    if (c.includes("londyn") || ["STN", "LTN", "LGW", "LHR"].includes(iata)) return "Londyn";
    if (c.includes("mediolan") || c.includes("bergamo") || ["BGY", "MXP", "LIN"].includes(iata)) return "Mediolan";
    if (c.includes("rzym") || ["CIA", "FCO"].includes(iata)) return "Rzym";
    if (c.includes("paryż") || ["BVA", "ORY", "CDG"].includes(iata)) return "Paryż";
    return r.city || iata;
  }

  function arrivalCityKey(r) {
    const c = (r.city || "").toLowerCase();
    const iata = (r.iata || "").toUpperCase();
    if (c.includes("londyn") || ["STN", "LTN", "LGW", "LHR"].includes(iata)) return "Londyn";
    return r.city || iata;
  }

  function populateCityFilters() {
    if (!state.snapshot) return;

    if (el.citySelect) {
      const byCity = new Map();
      for (const r of state.snapshot.routes || []) {
        const key = arrivalCityKey(r);
        if (!byCity.has(key)) {
          byCity.set(key, { key, country: r.country || "", iatas: new Set() });
        }
        if (r.iata) byCity.get(key).iatas.add(r.iata);
      }
      const entries = Array.from(byCity.values()).sort((a, b) => a.key.localeCompare(b.key, "pl"));
      const currentVal = state.city;
      el.citySelect.innerHTML = [
        `<option value="">Wszystkie miasta (${entries.length})</option>`,
        ...entries.map((entry) => {
          const iataStr = Array.from(entry.iatas).sort().join(", ");
          const label = entry.country ? `${entry.key} (${iataStr}) · ${entry.country}` : `${entry.key} (${iataStr})`;
          return `<option value="${esc(entry.key)}">${esc(label)}</option>`;
        }),
      ].join("");
      el.citySelect.value = entries.some((e) => e.key === currentVal) ? currentVal : "";
      state.city = el.citySelect.value;
    }

    if (el.megaCitySelect) {
      const byMegaCity = new Map();
      for (const d of state.snapshot.mega_deals?.deals || []) {
        if (!d.city) continue;
        if (!byMegaCity.has(d.city)) {
          byMegaCity.set(d.city, { city: d.city, country: d.country || "", iatas: new Set() });
        }
        if (d.iata) byMegaCity.get(d.city).iatas.add(d.iata);
      }
      const entries = Array.from(byMegaCity.values()).sort((a, b) => a.city.localeCompare(b.city, "pl"));
      const currentVal = state.megaCity;
      el.megaCitySelect.innerHTML = [
        `<option value="">Miasto przylotu: wszystkie (${entries.length})</option>`,
        ...entries.map((entry) => {
          const iataStr = Array.from(entry.iatas).sort().join(", ");
          const label = entry.country ? `${entry.city} (${iataStr}) · ${entry.country}` : `${entry.city} (${iataStr})`;
          return `<option value="${esc(entry.city)}">${esc(label)}</option>`;
        }),
      ].join("");
      el.megaCitySelect.value = entries.some((e) => e.city === currentVal) ? currentVal : "";
      state.megaCity = el.megaCitySelect.value;
    }
  }

  function parseHHMM(hhmm) {
    if (!hhmm || !hhmm.includes(":")) return null;
    const [h, m] = hhmm.split(":").map(Number);
    if (Number.isNaN(h) || Number.isNaN(m)) return null;
    return h * 60 + m;
  }

  function calcHoursInCity(outDate, outDep, outArr, inDate, inDep, distanceKm, countryCode) {
    const inMin = parseHHMM(inDep);
    if (inMin === null) return null;

    const outDayMs = parseIsoDate(outDate).getTime();
    const inDayMs = parseIsoDate(inDate).getTime();
    const inMs = inDayMs + inMin * 60000;

    const arrMin = parseHHMM(outArr);
    const depMin = parseHHMM(outDep);
    let arrMs;

    if (arrMin !== null) {
      let arrDayMs = outDayMs;
      if (depMin !== null && arrMin < depMin - 90) {
        arrDayMs += 86400000;
      }
      arrMs = arrDayMs + arrMin * 60000;
    } else if (depMin !== null) {
      const flightH = 0.45 + (distanceKm > 0 ? distanceKm / 760 : 1.8);
      const tzDelta = COUNTRY_TZ_OFFSET[(countryCode || "").toUpperCase()] || 0;
      arrMs = outDayMs + depMin * 60000 + (flightH + tzDelta) * 3600000;
    } else {
      return null;
    }

    const diffH = (inMs - arrMs) / 3600000;
    if (diffH <= 0) return null;
    return Math.round(diffH * 10) / 10;
  }

  function hoursColorVars(hours) {
    if (hours == null) return "";
    const h = Number(hours);
    if (h < 13) {
      return "--h-color:#64748b;--h-bg:#f1f5f9;--h-border:#cbd5e1;";
    }
    const t = Math.max(0, Math.min(1, (h - 13) / 39));
    const hue = Math.round(38 * (1 - t));
    const sat = Math.round(74 + 16 * t);
    const light = Math.round(44 - 8 * t);
    const bgLight = Math.round(97 - 5 * t);
    const bdLight = Math.round(82 - 14 * t);
    return `--h-color:hsl(${hue} ${sat}% ${light}%);--h-bg:hsl(${hue} ${Math.min(100, sat + 5)}% ${bgLight}%);--h-border:hsl(${hue} ${sat}% ${bdLight}%);`;
  }

  function renderHoursBadge(hours, compact = false) {
    if (hours == null) return "";
    const rounded = Math.round(hours);
    const exactLabel = `${hours.toLocaleString("pl-PL", { maximumFractionDigits: 1 })} godz. na miejscu`;
    return `
      <div class="hours-badge ${compact ? "is-compact" : ""}" style="${hoursColorVars(hours)}" title="${esc(exactLabel)}">
        <span class="hours-badge-num">${rounded}h</span>
        <span class="hours-badge-label">w mieście</span>
      </div>
    `;
  }

  function renderHoursInline(hours) {
    if (hours == null) return "";
    const rounded = Math.round(hours);
    return `<span class="hours-inline-pill" style="${hoursColorVars(hours)}" title="${hours} godz. w mieście">${rounded}h w mieście</span>`;
  }

  function buildBookingUrl(airline, iata, dateOut, dateIn) {
    if (airline === "Ryanair") {
      if (dateIn) {
        return `https://www.ryanair.com/pl/pl/trip/flights/select?adults=1&teens=0&children=0&infants=0&dateOut=${dateOut}&dateIn=${dateIn}&isConnectedFlight=false&discount=0&promoCode=&isReturn=true&originIata=POZ&destinationIata=${iata}`;
      }
      return `https://www.ryanair.com/pl/pl/trip/flights/select?adults=1&teens=0&children=0&infants=0&dateOut=${dateOut}&isConnectedFlight=false&discount=0&promoCode=&isReturn=false&originIata=POZ&destinationIata=${iata}`;
    }
    if (dateIn) {
      return `https://www.wizzair.com/pl-pl/booking/select-flight/POZ/${iata}/${dateOut}/${dateIn}/1/0/0/null`;
    }
    return `https://www.wizzair.com/pl-pl/booking/select-flight/POZ/${iata}/${dateOut}/null/1/0/0/null`;
  }

  function buildReturnOneWayUrl(airline, iata, dateIn) {
    if (airline === "Ryanair") {
      return `https://www.ryanair.com/pl/pl/trip/flights/select?adults=1&teens=0&children=0&infants=0&dateOut=${dateIn}&isConnectedFlight=false&discount=0&promoCode=&isReturn=false&originIata=${iata}&destinationIata=POZ`;
    }
    return `https://www.wizzair.com/pl-pl/booking/select-flight/${iata}/POZ/${dateIn}/null/1/0/0/null`;
  }

  function classifyDeal(totalPln, disc, mode) {
    if (mode === "oneway") {
      if (totalPln <= 85 || (totalPln <= 130 && disc >= 35)) return "extreme";
      if (totalPln <= 135 || (totalPln <= 185 && disc >= 22)) return "great";
      if (totalPln <= 200) return "good";
      return "normal";
    }
    if (totalPln <= 175 || (totalPln <= 260 && disc >= 35)) return "extreme";
    if (totalPln <= 265 || (totalPln <= 360 && disc >= 22)) return "great";
    if (totalPln <= 390) return "good";
    return "normal";
  }

  function effPrice(fareArr, wdc) {
    return wdc && fareArr[4] != null ? fareArr[4] : fareArr[3];
  }

  function makeComparator(sort) {
    if (sort === "weekend_first" || sort === "one_night_first") {
      return (a, b) => {
        const rankA = a.is_fri_sat_micro && a.nights === 1 ? 0 : a.is_fri_sat_micro ? 1 : 2;
        const rankB = b.is_fri_sat_micro && b.nights === 1 ? 0 : b.is_fri_sat_micro ? 1 : 2;
        return (
          rankA - rankB ||
          (a.nights ?? 99) - (b.nights ?? 99) ||
          a.total_price - b.total_price ||
          a.outbound_date.localeCompare(b.outbound_date)
        );
      };
    }
    if (sort === "hours_desc") {
      return (a, b) => (b.hours_in_city ?? 0) - (a.hours_in_city ?? 0) || a.total_price - b.total_price;
    }
    if (sort === "discount") {
      return (a, b) => b.discount_pct - a.discount_pct || a.total_price - b.total_price;
    }
    if (sort === "per_km") {
      return (a, b) => (a.pln_per_1000km ?? 999999) - (b.pln_per_1000km ?? 999999) || a.total_price - b.total_price;
    }
    if (sort === "date") {
      return (a, b) => a.outbound_date.localeCompare(b.outbound_date) || a.total_price - b.total_price;
    }
    return (a, b) => a.total_price - b.total_price || a.outbound_date.localeCompare(b.outbound_date);
  }

  function computeDeals(opts = {}) {
    const snap = state.snapshot;
    if (!snap) return { meta: null, deals: [] };

    const mode = opts.mode ?? state.mode;
    const months = opts.months ?? state.months;
    const friSatMicroOnly = opts.friSatMicroOnly ?? state.friSatMicroOnly;
    const minDays = friSatMicroOnly ? 1 : (opts.minDays ?? state.minDays);
    const maxDays = friSatMicroOnly ? 3 : Math.max(minDays, opts.maxDays ?? state.maxDays);
    const maxPriceRaw = opts.maxPrice !== undefined ? opts.maxPrice : state.maxPrice;
    const maxPrice = maxPriceRaw !== "" && maxPriceRaw !== null && Number(maxPriceRaw) > 0 ? Number(maxPriceRaw) : null;
    const minHours = opts.minHours !== undefined ? opts.minHours : state.minHours;
    const under120Only = opts.under120Only ?? state.under120Only;
    const extremeOnly = opts.extremeOnly ?? state.extremeOnly;
    const airline = opts.airline ?? state.airline;
    const includeMix = opts.includeMix !== undefined ? opts.includeMix : state.includeMix;
    const wdc = opts.wdc ?? state.wdc;
    const schengenOnly = opts.schengenOnly ?? state.schengenOnly;
    const city = opts.city !== undefined ? opts.city : state.city;
    const query = (opts.query ?? state.query).trim().toLowerCase();
    const sort = opts.sort ?? state.sort;
    const perRoute = opts.perRoute !== undefined ? opts.perRoute : state.view !== "all_dates";
    const limit = opts.limit ?? state.limitOverride ?? 300;
    const weekendFriday =
      opts.weekendFriday !== undefined
        ? opts.weekendFriday
        : state.filterListByWeekend && state.selectedWeekend && state.selectedWeekend !== "soonest3" && state.selectedWeekend !== "auto"
        ? state.selectedWeekend
        : null;
    const weekendSat = weekendFriday ? addDaysIso(weekendFriday, 1) : null;
    const cmp = makeComparator(sort);

    const todayIso = new Date().toISOString().slice(0, 10);
    const baseStart = snap.start_date > todayIso ? snap.start_date : todayIso;
    const cutoffIso = addDaysIso(baseStart, months * 31);

    const allDeals = [];

    // 1. Same-airline deals (Ryanair or Wizz Air)
    for (const r of snap.routes) {
      if (airline !== "all" && r.airline.toLowerCase() !== airline.toLowerCase()) continue;
      if (schengenOnly && !r.schengen) continue;
      if (city && arrivalCityKey(r) !== city) continue;
      if (query) {
        const hay = `${r.city} ${r.country} ${r.airport_name} ${r.iata} ${r.airline}`.toLowerCase();
        if (!hay.includes(query)) continue;
      }

      const outs = r.out.filter((f) => f[0] >= todayIso && f[0] <= cutoffIso);
      if (!outs.length) continue;

      if (mode === "oneway" && !friSatMicroOnly) {
        const med = r.median_ow;
        const routeMatches = [];
        for (const ob of outs) {
          const { label: outLabel, weekday: outWd } = formatDatePl(ob[0]);
          const pOut = Math.round(effPrice(ob, wdc) * 100) / 100;
          if (under120Only && pOut >= 120) continue;
          if (maxPrice !== null && pOut > maxPrice) continue;
          const disc = med && med > 0 ? Math.round((1 - pOut / med) * 100) : 0;
          const tier = classifyDeal(pOut, disc, "oneway");
          if (extremeOnly && tier !== "extreme") continue;
          const per1000 = r.distance_km > 0 ? Math.round((pOut / (r.distance_km / 1000)) * 10) / 10 : null;
          routeMatches.push({
            id: `${r.airline}:${r.iata}:${ob[0]}:OW`,
            mode: "oneway",
            airline: r.airline,
            is_mix: false,
            outbound_airline: r.airline,
            inbound_airline: null,
            iata: r.iata,
            outbound_iata: r.iata,
            inbound_iata: null,
            city: r.city,
            airport_name: r.airport_name,
            country: r.country,
            schengen: r.schengen,
            distance_km: r.distance_km,
            outbound_date: ob[0],
            outbound_label: outLabel,
            outbound_weekday: outWd,
            outbound_dep_time: ob[1],
            outbound_arr_time: ob[2],
            outbound_price: pOut,
            inbound_date: null,
            inbound_label: null,
            inbound_dep_time: "",
            inbound_arr_time: "",
            inbound_price: null,
            nights: null,
            hours_in_city: null,
            total_price: pOut,
            regular_price: ob[3],
            wdc_applied: Boolean(wdc && ob[4] != null && ob[4] < ob[3]),
            median_price: med,
            discount_pct: disc,
            pln_per_1000km: per1000,
            deal_tier: tier,
            is_fri_sat_micro: false,
            booking_url: buildBookingUrl(r.airline, r.iata, ob[0], null),
            return_booking_url: null,
          });
        }
        if (perRoute && routeMatches.length) {
          routeMatches.sort(cmp);
          const best = routeMatches[0];
          best.alternatives_count = routeMatches.length;
          allDeals.push(best);
        } else {
          for (const item of routeMatches) {
            item.alternatives_count = routeMatches.length;
            allDeals.push(item);
          }
        }
      } else {
        if (!r.in.length) continue;
        const inByDate = new Map();
        for (const ib of r.in) inByDate.set(ib[0], ib);
        const med = r.median_rt;
        const routeMatches = [];

        for (const ob of outs) {
          if (weekendFriday && ob[0] !== weekendFriday && ob[0] !== weekendSat) continue;
          const { label: outLabel, weekday: outWd } = formatDatePl(ob[0]);
          if (friSatMicroOnly && outWd !== 4 && outWd !== 5) continue; // Pt, Sob
          const pOut = Math.round(effPrice(ob, wdc) * 100) / 100;
          if (under120Only && pOut >= 120) continue;

          for (let nights = minDays; nights <= maxDays; nights++) {
            const retIso = addDaysIso(ob[0], nights);
            const ib = inByDate.get(retIso);
            if (!ib) continue;
            const { label: inLabel, weekday: inWd } = formatDatePl(ib[0]);
            if (friSatMicroOnly && inWd !== 6 && inWd !== 0) continue; // Nd, Pon
            const pIn = Math.round(effPrice(ib, wdc) * 100) / 100;
            if (under120Only && pIn >= 120) continue;
            const total = Math.round((pOut + pIn) * 100) / 100;
            if (maxPrice !== null && total > maxPrice) continue;
            const hoursInCity = calcHoursInCity(ob[0], ob[1], ob[2], ib[0], ib[1], r.distance_km, r.country_code);
            if (minHours > 0 && (hoursInCity == null || hoursInCity < minHours)) continue;
            const regTotal = Math.round((ob[3] + ib[3]) * 100) / 100;
            const disc = med && med > 0 ? Math.round((1 - total / med) * 100) : 0;
            const tier = classifyDeal(total, disc, "roundtrip");
            if (extremeOnly && tier !== "extreme") continue;
            const rtDist = r.distance_km * 2;
            const per1000 = rtDist > 0 ? Math.round((total / (rtDist / 1000)) * 10) / 10 : null;
            // Strict Pt/Sob -> Nd/Pn weekend rule (1-3 nights)
            const isMicro = (outWd === 4 || outWd === 5) && (inWd === 6 || inWd === 0) && nights >= 1 && nights <= 3;

            routeMatches.push({
              id: `${r.airline}:${r.iata}:${ob[0]}:${ib[0]}`,
              mode: "roundtrip",
              airline: r.airline,
              is_mix: false,
              outbound_airline: r.airline,
              inbound_airline: r.airline,
              iata: r.iata,
              outbound_iata: r.iata,
              inbound_iata: r.iata,
              city: r.city,
              airport_name: r.airport_name,
              country: r.country,
              schengen: r.schengen,
              distance_km: r.distance_km,
              outbound_date: ob[0],
              outbound_label: outLabel,
              outbound_weekday: outWd,
              outbound_dep_time: ob[1],
              outbound_arr_time: ob[2],
              outbound_price: pOut,
              inbound_date: ib[0],
              inbound_label: inLabel,
              inbound_weekday: inWd,
              inbound_dep_time: ib[1],
              inbound_arr_time: ib[2],
              inbound_price: pIn,
              nights,
              hours_in_city: hoursInCity,
              total_price: total,
              regular_price: regTotal,
              wdc_applied: Boolean(wdc && total < regTotal),
              median_price: med,
              discount_pct: disc,
              pln_per_1000km: per1000,
              deal_tier: tier,
              is_fri_sat_micro: isMicro,
              booking_url: buildBookingUrl(r.airline, r.iata, ob[0], ib[0]),
              return_booking_url: null,
            });
          }
        }

        if (perRoute && routeMatches.length) {
          routeMatches.sort(cmp);
          const best = routeMatches[0];
          best.alternatives_count = routeMatches.length;
          allDeals.push(best);
        } else {
          for (const item of routeMatches) {
            item.alternatives_count = routeMatches.length;
            allDeals.push(item);
          }
        }
      }
    }

    // 2. Cross-airline Ryanair + Wizz Air Mix deals (Londyn STN+LTN, Podgorica TGD, Tirana TIA, etc.)
    if (mode === "roundtrip" && airline === "all" && includeMix) {
      const byMetro = new Map();
      for (const r of snap.routes) {
        if (schengenOnly && !r.schengen) continue;
        const m = metroCity(r);
        if (!byMetro.has(m)) byMetro.set(m, []);
        byMetro.get(m).push(r);
      }

      for (const [metro, routes] of byMetro.entries()) {
        const airlinesSet = new Set(routes.map((x) => x.airline));
        if (airlinesSet.size < 2) continue;
        if (city && !routes.some((x) => arrivalCityKey(x) === city)) continue;
        if (query) {
          const hay = `${metro} ${routes.map((x) => `${x.city} ${x.country} ${x.iata}`).join(" ")} mix ryanair wizz air`.toLowerCase();
          if (!hay.includes(query)) continue;
        }

        const mixMatches = [];
        for (const r1 of routes) {
          const outs = r1.out.filter((f) => f[0] >= todayIso && f[0] <= cutoffIso);
          if (!outs.length) continue;
          for (const r2 of routes) {
            if (r1.airline === r2.airline || !r2.in.length) continue;
            const inByDate = new Map();
            for (const ib of r2.in) inByDate.set(ib[0], ib);
            const meds = [r1.median_rt, r2.median_rt].filter((x) => x && x > 0);
            const med = meds.length ? Math.round((meds.reduce((a, b) => a + b, 0) / meds.length) * 100) / 100 : null;

            for (const ob of outs) {
              if (weekendFriday && ob[0] !== weekendFriday && ob[0] !== weekendSat) continue;
              const { label: outLabel, weekday: outWd } = formatDatePl(ob[0]);
              if (friSatMicroOnly && outWd !== 4 && outWd !== 5) continue;
              const pOut = Math.round(effPrice(ob, wdc) * 100) / 100;
              if (under120Only && pOut >= 120) continue;

              for (let nights = minDays; nights <= maxDays; nights++) {
                const retIso = addDaysIso(ob[0], nights);
                const ib = inByDate.get(retIso);
                if (!ib) continue;
                const { label: inLabel, weekday: inWd } = formatDatePl(ib[0]);
                if (friSatMicroOnly && inWd !== 6 && inWd !== 0) continue;
                const pIn = Math.round(effPrice(ib, wdc) * 100) / 100;
                if (under120Only && pIn >= 120) continue;
                const total = Math.round((pOut + pIn) * 100) / 100;
                if (maxPrice !== null && total > maxPrice) continue;
                const hoursInCity = calcHoursInCity(ob[0], ob[1], ob[2], ib[0], ib[1], r1.distance_km, r1.country_code);
                if (minHours > 0 && (hoursInCity == null || hoursInCity < minHours)) continue;
                const regTotal = Math.round((ob[3] + ib[3]) * 100) / 100;
                const disc = med && med > 0 ? Math.round((1 - total / med) * 100) : 0;
                const tier = classifyDeal(total, disc, "roundtrip");
                if (extremeOnly && tier !== "extreme") continue;
                const rtDist = r1.distance_km + r2.distance_km;
                const per1000 = rtDist > 0 ? Math.round((total / (rtDist / 1000)) * 10) / 10 : null;
                const isMicro = (outWd === 4 || outWd === 5) && (inWd === 6 || inWd === 0) && nights >= 1 && nights <= 3;
                const pairIata = r1.iata === r2.iata ? r1.iata : `${r1.iata}/${r2.iata}`;

                mixMatches.push({
                  id: `MIX:${r1.airline}:${r1.iata}:${r2.airline}:${r2.iata}:${ob[0]}:${ib[0]}`,
                  mode: "roundtrip",
                  airline: `${r1.airline} + ${r2.airline}`,
                  is_mix: true,
                  outbound_airline: r1.airline,
                  inbound_airline: r2.airline,
                  iata: pairIata,
                  outbound_iata: r1.iata,
                  inbound_iata: r2.iata,
                  city: metro,
                  airport_name: `${r1.airport_name} / ${r2.airport_name}`,
                  country: r1.country,
                  schengen: r1.schengen,
                  distance_km: r1.distance_km,
                  outbound_date: ob[0],
                  outbound_label: outLabel,
                  outbound_weekday: outWd,
                  outbound_dep_time: ob[1],
                  outbound_arr_time: ob[2],
                  outbound_price: pOut,
                  inbound_date: ib[0],
                  inbound_label: inLabel,
                  inbound_weekday: inWd,
                  inbound_dep_time: ib[1],
                  inbound_arr_time: ib[2],
                  inbound_price: pIn,
                  nights,
                  hours_in_city: hoursInCity,
                  total_price: total,
                  regular_price: regTotal,
                  wdc_applied: Boolean(wdc && total < regTotal),
                  median_price: med,
                  discount_pct: disc,
                  pln_per_1000km: per1000,
                  deal_tier: tier,
                  is_fri_sat_micro: isMicro,
                  booking_url: buildBookingUrl(r1.airline, r1.iata, ob[0], null),
                  return_booking_url: buildReturnOneWayUrl(r2.airline, r2.iata, ib[0]),
                });
              }
            }
          }
        }

        if (perRoute && mixMatches.length) {
          mixMatches.sort(cmp);
          const best = mixMatches[0];
          best.alternatives_count = mixMatches.length;
          allDeals.push(best);
        } else {
          for (const item of mixMatches) {
            item.alternatives_count = mixMatches.length;
            allDeals.push(item);
          }
        }
      }
    }

    const filteredDeals = weekendFriday
      ? allDeals.filter((d) => d.outbound_date === weekendFriday || d.outbound_date === weekendSat)
      : allDeals;

    filteredDeals.sort(cmp);

    const sortedByPrice = [...filteredDeals].sort((a, b) => a.total_price - b.total_price);
    const top10 = sortedByPrice.slice(0, 10).map((d) => d.total_price);
    const uniqueDests = new Set(filteredDeals.map((d) => `${d.airline}:${d.iata}`)).size;

    return {
      meta: {
        total_routes_scanned: snap.total_routes_scanned,
        total_matches: filteredDeals.length,
        unique_destinations: uniqueDests,
        extreme_deals_count: filteredDeals.filter((d) => d.deal_tier === "extreme").length,
        cheapest_price: sortedByPrice.length ? sortedByPrice[0].total_price : null,
        avg_top10_price: top10.length ? Math.round((top10.reduce((s, x) => s + x, 0) / top10.length) * 100) / 100 : null,
      },
      deals: filteredDeals.slice(0, limit),
    };
  }

  function renderBookingButtons(d) {
    if (d.is_mix && d.return_booking_url) {
      const outShort = d.outbound_airline === "Ryanair" ? "RYR" : "WZZ";
      const inShort = d.inbound_airline === "Ryanair" ? "RYR" : "WZZ";
      return `
        <span class="mix-btn-group">
          <a href="${esc(d.booking_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-book" data-action="book" title="Zarezerwuj wylot (${esc(d.outbound_airline)})">Wylot ${outShort} ↗</a>
          <a href="${esc(d.return_booking_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-mix-ret btn-book" data-action="book" title="Zarezerwuj powrót (${esc(d.inbound_airline)})">Powrót ${inShort} ↗</a>
        </span>
      `;
    }
    return `<a href="${esc(d.booking_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-book" data-action="book">Rezerwuj ↗</a>`;
  }

  function renderAirlineBadge(d) {
    if (d.is_mix) {
      const outS = d.outbound_airline === "Ryanair" ? "RYR" : "WZZ";
      const inS = d.inbound_airline === "Ryanair" ? "RYR" : "WZZ";
      return `<span class="airline-pill is-mix">MIX · ${outS} + ${inS}</span>`;
    }
    const isRyr = d.airline === "Ryanair";
    return `<span class="airline-pill ${isRyr ? "is-ryr" : "is-wzz"}">${esc(d.airline)}</span>`;
  }

  function getUpcomingWeekends(count = 9) {
    const todayIso = new Date().toISOString().slice(0, 10);
    const todayWd = getWeekdayMon0(todayIso); // 0=Mon .. 4=Fri, 5=Sat, 6=Sun
    // Start from this weekend if Fri/Sat, otherwise next Friday
    let offsetToFri;
    if (todayWd <= 4) offsetToFri = 4 - todayWd;
    else if (todayWd === 5) offsetToFri = -1; // Sat: Friday was yesterday, Sat is still valid!
    else offsetToFri = 5; // Sun: jump to next Friday

    const list = [];
    for (let i = 0; i < count; i++) {
      const friIso = addDaysIso(todayIso, offsetToFri + i * 7);
      const satIso = addDaysIso(friIso, 1);
      const monIso = addDaysIso(friIso, 3);
      const [, fm, fd] = friIso.split("-").map(Number);
      const [, mm, md] = monIso.split("-").map(Number);
      const rangeLabel =
        fm === mm
          ? `${fd}–${md} ${MONTH_PL[fm]}`
          : `${fd} ${MONTH_PL[fm]}–${md} ${MONTH_PL[mm]}`;
      let tag = rangeLabel;
      if (i === 0) tag = `Najbliższy (${rangeLabel})`;
      else if (i === 1) tag = `Za tydzień (${rangeLabel})`;
      list.push({ friIso, satIso, monIso, rangeLabel, tag, index: i });
    }
    return list;
  }

  function scoreWeekendGem(d) {
    // Higher is better: reward ultra-low price, strong discount vs median, and great hours in city
    const priceScore = Math.max(0, 460 - d.total_price) * 1.15;
    const discScore = Math.max(0, d.discount_pct || 0) * 3.2;
    const h = d.hours_in_city ?? 20;
    const hoursBonus = h >= 20 && h <= 60 ? 35 + Math.min(30, (h - 20) * 0.8) : h >= 14 ? 12 : -25;
    const extremeBonus = d.deal_tier === "extreme" ? 45 : d.deal_tier === "great" ? 20 : 0;
    return priceScore + discScore + hoursBonus + extremeBonus;
  }

  function renderWeekendSpotlight() {
    if (!state.snapshot || !el.soonestGrid) return;

    const weekends = getUpcomingWeekends(9);
    // Compute weekend stats (cheapest price & unique destination count) across Pt/Sob->Nd/Pn deals
    const allMicroRes = computeDeals({
      mode: "roundtrip",
      months: 4,
      minDays: 1,
      maxDays: 3,
      friSatMicroOnly: true,
      under120Only: false,
      extremeOnly: false,
      maxPrice: "",
      minHours: state.minHours,
      airline: state.airline,
      includeMix: state.includeMix,
      wdc: state.wdc,
      schengenOnly: state.schengenOnly,
      city: state.city,
      query: "",
      sort: "price",
      perRoute: false,
      weekendFriday: null,
      limit: 5000,
    });

    const dealsByWeekend = new Map();
    for (const w of weekends) dealsByWeekend.set(w.friIso, []);
    for (const d of allMicroRes.deals) {
      for (const w of weekends) {
        if (d.outbound_date === w.friIso || d.outbound_date === w.satIso) {
          dealsByWeekend.get(w.friIso).push(d);
          break;
        }
      }
    }

    // Auto-select first upcoming weekend with deals on initial load
    if (state.selectedWeekend === "auto") {
      const firstWithDeals = weekends.find((w) => (dealsByWeekend.get(w.friIso) || []).length > 0);
      state.selectedWeekend = firstWithDeals ? firstWithDeals.friIso : "soonest3";
    }

    // Render weekend picker chips
    if (el.weekendPickerBar) {
      const soonestActive = state.selectedWeekend === "soonest3";
      const chipsHtml = [
        `<button type="button" class="weekend-chip ${soonestActive ? "is-active" : ""}" data-weekend="soonest3" role="tab" aria-selected="${soonestActive}">
          <span class="weekend-chip-label">🔥 Najbliższe 3</span>
          <span class="weekend-chip-meta">ekstremalne ceny</span>
        </button>`,
        ...weekends.map((w) => {
          const list = dealsByWeekend.get(w.friIso) || [];
          const active = state.selectedWeekend === w.friIso;
          const minPrice = list.length ? Math.min(...list.map((x) => x.total_price)) : null;
          const destCount = new Set(list.map((x) => metroCity({ city: x.city, iata: x.outbound_iata }))).size;
          const metaHtml =
            minPrice != null
              ? `<span class="weekend-chip-price">od ${formatPln(minPrice)}</span> · ${destCount} kier.`
              : `brak ofert`;
          return `
            <button type="button" class="weekend-chip ${active ? "is-active" : ""}" data-weekend="${esc(w.friIso)}" role="tab" aria-selected="${active}">
              <span class="weekend-chip-label">${esc(w.tag)}</span>
              <span class="weekend-chip-meta">${metaHtml}</span>
            </button>
          `;
        }),
      ].join("");
      el.weekendPickerBar.innerHTML = chipsHtml;
    }

    const isSoonest3 = state.selectedWeekend === "soonest3";
    if (el.soonestModeToggle) el.soonestModeToggle.hidden = !isSoonest3;
    if (el.weekendLockWrap) el.weekendLockWrap.hidden = isSoonest3;
    if (el.filterByWeekendCheck) el.filterByWeekendCheck.checked = !isSoonest3 && state.filterListByWeekend;

    if (isSoonest3) {
      const isMicro = state.soonestMode === "micro";
      if (el.soonestModeMicro) el.soonestModeMicro.classList.toggle("is-active", isMicro);
      if (el.soonestModeAll) el.soonestModeAll.classList.toggle("is-active", !isMicro);
      if (el.spotlightTitle) el.spotlightTitle.textContent = "🔥 Najbliższe 3 weekendowe wypady w ekstremalnej cenie";
      if (el.spotlightSub) el.spotlightSub.textContent = "Wylot Pt/Sob → powrót Nd/Pn (maks. 3 noce) · Ryanair + Wizz Air + Mix";

      const res = computeDeals({
        mode: "roundtrip",
        months: 4,
        minDays: 1,
        maxDays: 3,
        friSatMicroOnly: isMicro,
        under120Only: false,
        extremeOnly: true,
        maxPrice: 185,
        minHours: state.minHours,
        airline: state.airline,
        includeMix: state.includeMix,
        wdc: state.wdc,
        schengenOnly: state.schengenOnly,
        city: state.city,
        query: "",
        sort: "date",
        perRoute: !state.city,
        weekendFriday: null,
        limit: 3,
      });

      renderSpotlightCards(res.deals, false);
      return;
    }

    // Specific upcoming weekend selected -> highlight TOP 3 standout "Wspaniałe oferty"!
    const chosen = weekends.find((w) => w.friIso === state.selectedWeekend) || weekends[0];
    const pool = dealsByWeekend.get(chosen.friIso) || [];
    const citySuffix = state.city ? ` · ${state.city}` : "";
    if (el.spotlightTitle) {
      el.spotlightTitle.textContent = `⭐ Wspaniałe oferty na weekend ${chosen.rangeLabel}${citySuffix}`;
    }
    if (el.spotlightSub) {
      const uniq = new Set(pool.map((x) => metroCity({ city: x.city, iata: x.outbound_iata }))).size;
      el.spotlightSub.textContent = state.city
        ? pool.length
          ? `Najlepsze połączenia do: ${state.city} (Pt/Sob → Nd/Pn) · wybrane wg ceny, rabatu i godzin na miejscu`
          : `Brak bezpośrednich lotów do ${state.city} (Pt/Sob → Nd/Pn) w tym weekendzie — wybierz inny weekend obok`
        : uniq
        ? `TOP 3 perełki z ${uniq} dostępnych kierunków (Pt/Sob → Nd/Pn) · wybrane wg ceny, rabatu i godzin na miejscu`
        : `Brak bezpośrednich lotów Pt/Sob → Nd/Pn w tym weekendzie — wybierz inny weekend obok`;
    }

    // Pick best deal per distinct metro city (or top 3 options for the selected city)
    let topGems;
    if (state.city) {
      topGems = [...pool]
        .sort((a, b) => scoreWeekendGem(b) - scoreWeekendGem(a) || a.total_price - b.total_price)
        .slice(0, 3);
    } else {
      const bestByCity = new Map();
      for (const d of pool) {
        const key = metroCity({ city: d.city, iata: d.outbound_iata });
        const sc = scoreWeekendGem(d);
        const prev = bestByCity.get(key);
        if (!prev || sc > prev.score) {
          bestByCity.set(key, { deal: d, score: sc });
        }
      }
      topGems = Array.from(bestByCity.values())
        .sort((a, b) => b.score - a.score || a.deal.total_price - b.deal.total_price)
        .slice(0, 3)
        .map((x) => x.deal);
    }

    renderSpotlightCards(topGems, true);
  }

  function renderSpotlightCards(cards, isWeekendGemMode) {
    if (!el.soonestGrid) return;
    if (!cards.length) {
      el.soonestGrid.innerHTML = `<div class="empty-sub">Brak ofert w tym wybranym terminie (spróbuj wybrać kolejny weekend z paska powyżej lub obniżyć filtr min. godzin).</div>`;
      return;
    }

    const gemLabels = ["🏆 Hit weekendu", "⭐ Wspaniała oferta", "🔥 Super wybór"];

    el.soonestGrid.innerHTML = cards
      .map((d, idx) => {
        const microTag = d.is_fri_sat_micro
          ? `<span class="micro-badge" style="font-size:10px;padding:1px 6px;">⚡ Pt/Sob → Nd/Pn</span>`
          : "";
        const discTag =
          d.discount_pct >= 12
            ? `<span class="discount-tag" style="margin-left:4px;">-${d.discount_pct}% vs med.</span>`
            : "";
        const topPill = isWeekendGemMode
          ? `<span class="gem-tag ${idx === 0 ? "is-top" : ""}">${gemLabels[idx] || "⭐ Wspaniała oferta"}</span>`
          : `<span class="soonest-date-pill">📅 ${esc(d.outbound_label)} · ${esc(formatDaysUntil(d.outbound_date))}</span>`;

        return `
          <article class="soonest-card ${isWeekendGemMode ? "is-gem" : ""}" data-airline="${esc(d.outbound_airline)}" data-iata="${esc(d.outbound_iata)}">
            <div class="soonest-card-top">
              <div>
                ${topPill}
                <div class="soonest-city">${esc(d.city)} <span class="dest-iata">${esc(d.iata)}</span></div>
                <div class="soonest-dates-line">
                  ${esc(d.outbound_label)} → ${esc(d.inbound_label)} · ${formatNights(d.nights)}
                </div>
                <div class="dest-meta" style="margin-top:5px;">
                  ${microTag}
                  ${renderAirlineBadge(d)}
                </div>
              </div>
              ${renderHoursBadge(d.hours_in_city, true)}
            </div>
            <div class="soonest-card-foot">
              <div>
                <div class="soonest-price">${formatPln(d.total_price)}</div>
                <div style="font-size:11px;color:var(--ink-muted);" class="mono">${formatPln(d.outbound_price)} + ${formatPln(d.inbound_price)}${discTag}</div>
              </div>
              ${renderBookingButtons(d)}
            </div>
          </article>
        `;
      })
      .join("");
  }

  function switchSection(section) {
    state.activeSection = section === "mega" ? "mega" : section === "hits" ? "hits" : "lowcost";
    const isLow = state.activeSection === "lowcost";
    const isMega = state.activeSection === "mega";
    const isHits = state.activeSection === "hits";
    if (el.sectionTabLowcost) el.sectionTabLowcost.classList.toggle("is-active", isLow);
    if (el.sectionTabMega) el.sectionTabMega.classList.toggle("is-active", isMega);
    if (el.sectionTabHits) el.sectionTabHits.classList.toggle("is-active", isHits);
    if (el.lowcostSection) el.lowcostSection.hidden = !isLow;
    if (el.megaSection) el.megaSection.hidden = !isMega;
    if (el.hitsSection) el.hitsSection.hidden = !isHits;
    if (isMega) renderMegaDeals();
    if (isHits) renderMultiHits();
  }

  const CONTINENT_META = {
    all: { emoji: "🌍", label: "Cały świat" },
    europa: { emoji: "🇪🇺", label: "Europa" },
    azja: { emoji: "🌏", label: "Azja" },
    ameryka_pln: { emoji: "🗽", label: "Ameryka Płn." },
    ameryka_pld: { emoji: "🌴", label: "Ameryka Płd." },
    afryka: { emoji: "🦁", label: "Afryka" },
    oceania: { emoji: "🦘", label: "Oceania" },
  };

  function inferContinentFromCountry(country) {
    const c = (country || "").toLowerCase();
    if (/japonia|korea|tajlandia|wietnam|chiny|indie|indonezja|malezja|singapur|filipiny|sri lanka|malediwy|gruzja|armenia|emiraty|katar|oman|jordania|izrael|kazachstan|uzbekistan|hongkong|tajwan/.test(c)) return "azja";
    if (/stany zjednoczone|kanada|meksyk|kuba|dominikana|jamajka|kostaryka|panama|bahamy|portoryko/.test(c)) return "ameryka_pln";
    if (/brazylia|argentyna|kolumbia|peru|chile|ekwador|boliwia|urugwaj/.test(c)) return "ameryka_pld";
    if (/maroko|egipt|tunezja|algieria|zielonego przylądka|kenia|tanzania|południowej afryki|rpa|mauritius|seszele|senegal|gambia|etiopia|madagaskar|namibia/.test(c)) return "afryka";
    if (/australia|nowa zelandia|fidżi|polinezja/.test(c)) return "oceania";
    return "europa";
  }

  function getMultiHitsDeals() {
    const mh = state.snapshot?.multi_hits;
    if (mh && Array.isArray(mh.deals) && mh.deals.length) {
      return mh.deals.map((d) => ({
        ...d,
        continent: d.continent || inferContinentFromCountry(d.country),
        is_hohoho: d.is_hohoho !== undefined ? d.is_hohoho : (d.discount_pct >= 62 || d.price_pln <= 150 || (d.pln_per_1000km != null && d.pln_per_1000km <= 115)),
      }));
    }
    // Fallback before first GitHub Actions multi-airport scan: build from POZ mega_deals
    const fallback = (state.snapshot?.mega_deals?.deals || [])
      .filter((d) => d.inbound_date && d.nights >= 1)
      .map((d) => {
        const cont = inferContinentFromCountry(d.country);
        return {
          id: d.id,
          origin_iata: "POZ",
          origin_city: "Poznań",
          origin_short: "Poznań",
          iata: d.iata,
          city: d.city,
          country: d.country,
          continent: cont,
          continent_label: CONTINENT_META[cont]?.label || "Świat",
          airline: d.airline,
          is_lowcost: false,
          is_direct: Boolean(d.is_direct),
          stops: d.stops ?? (d.is_direct ? 0 : 1),
          distance_km: d.distance_km || 0,
          outbound_date: d.outbound_date,
          outbound_label: d.outbound_label,
          inbound_date: d.inbound_date,
          inbound_label: d.inbound_label,
          nights: d.nights,
          duration_bucket: d.nights <= 3 ? "short" : d.nights <= 7 ? "medium" : "long",
          price_pln: d.price_pln,
          typical_price_pln: d.typical_price_pln || 0,
          discount_pct: d.discount_pct || 0,
          pln_per_1000km: d.pln_per_1000km || null,
          hit_score: (d.discount_pct || 0) * 1.15,
          is_hohoho: (d.discount_pct || 0) >= 55,
          source: d.source || "POZ",
          booking_url: d.booking_url,
        };
      });
    return fallback;
  }

  function renderHitsNavBadge() {
    if (!el.hitsNavBadge) return;
    const all = getMultiHitsDeals();
    if (!all.length) {
      el.hitsNavBadge.textContent = "—";
      return;
    }
    const minP = Math.min(...all.map((d) => d.price_pln));
    el.hitsNavBadge.textContent = `od ${formatPln(minP)}`;
  }

  function renderTrophyTicketCard(d, theme, ribbonText) {
    const stopsLabel = d.is_direct ? "Bezpośredni" : `${d.stops || 1} przesiadka`;
    const nightsTxt = formatNights(d.nights || 0);
    const savePln = d.typical_price_pln && d.typical_price_pln > d.price_pln ? d.typical_price_pln - d.price_pln : 0;
    const discHtml = d.discount_pct >= 15 ? `<span class="discount-tag">-${d.discount_pct}%</span>` : "";
    const typicalHtml = d.typical_price_pln
      ? `<span class="mega-typical-strike">~${formatPln(d.typical_price_pln)}</span>`
      : "";
    const perKm = d.pln_per_1000km ? `${Math.round(d.pln_per_1000km)} zł / 1000 km` : "";
    const contInfo = CONTINENT_META[d.continent] || CONTINENT_META.europa;
    const hohohoBadge = d.is_hohoho ? `<span class="hohoho-pill">🔥 HOHOHO!</span>` : "";

    return `
      <article class="hit-ticket is-${theme}">
        <div class="hit-ticket-top">
          <div class="hit-ticket-ribbon">
            <span class="hit-ribbon-badge">${ribbonText}</span>
            <span style="display:inline-flex;align-items:center;gap:5px;">
              ${hohohoBadge}
              <span class="origin-pill is-${esc(d.origin_iata)}">z ${esc(d.origin_iata)}</span>
            </span>
          </div>

          <div class="hit-route-visual">
            <div class="hit-code-block">
              <span class="hit-iata-big">${esc(d.origin_iata)}</span>
              <span class="hit-city-small">${esc(d.origin_short || d.origin_city)}</span>
            </div>

            <div class="hit-arc-box">
              <svg viewBox="0 0 110 28" class="hit-arc-svg" aria-hidden="true">
                <path d="M6 22 Q55 -4 104 22" stroke="rgba(255,255,255,0.55)" stroke-width="1.8" stroke-dasharray="3 3" fill="none" />
                <circle cx="6" cy="22" r="2.8" fill="#ffffff" />
                <circle cx="104" cy="22" r="3.2" fill="#fbbf24" />
                <g transform="translate(55,8)">
                  <path d="M7 0 L-3 -4 L-1 0 L-3 4 Z" fill="#ffffff" />
                </g>
              </svg>
              <span class="hit-arc-meta">${d.distance_km ? `${d.distance_km} km · ` : ""}${esc(stopsLabel)}</span>
            </div>

            <div class="hit-code-block is-right">
              <span class="hit-iata-big">${esc(d.iata)}</span>
              <span class="hit-city-small">${esc(d.city)}</span>
            </div>
          </div>

          <div class="hit-dest-headline">
            <span>${esc(d.city)}</span>
            <span class="hit-dest-country">${contInfo.emoji} ${esc(d.country)}</span>
          </div>
        </div>

        <div class="hit-ticket-divider" aria-hidden="true">
          <div class="hit-ticket-dashes"></div>
        </div>

        <div class="hit-ticket-body">
          <div class="hit-ticket-meta">
            <span>📅 <strong>${esc(d.outbound_label)} → ${esc(d.inbound_label)}</strong></span>
            <span class="meta-tag">${esc(nightsTxt)}</span>
            <span class="meta-tag">${esc(d.airline)}</span>
            ${perKm ? `<span class="per-km-tag">${esc(perKm)}</span>` : ""}
          </div>

          <div class="hit-ticket-foot">
            <div>
              <div class="hit-price-big">${formatPln(d.price_pln)}</div>
              <div class="hit-price-sub">
                ${typicalHtml}
                ${discHtml}
                ${savePln > 40 ? `<span>oszczędzasz ~${formatPln(savePln)}</span>` : `<span>tam i z powrotem</span>`}
              </div>
            </div>
            <a href="${esc(d.booking_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-book">Rezerwuj ↗</a>
          </div>
        </div>
      </article>
    `;
  }

  function renderMultiHits() {
    if (!el.hitsTrophyGrid || !el.hitsListGrid) return;
    const all = getMultiHitsDeals();

    el.hitsContinentBtns.forEach((btn) => {
      const isAct = btn.dataset.continent === state.hitsContinent;
      btn.classList.toggle("is-active", isAct);
      btn.setAttribute("aria-selected", String(isAct));
    });
    if (el.hitsHohohoCheck) el.hitsHohohoCheck.checked = state.hitsHohohoOnly;
    el.hitsDurationBtns.forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.duration === state.hitsDuration);
    });
    el.hitsOriginBtns.forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.origin === state.hitsOrigin);
    });

    const q = (state.hitsQuery || "").trim().toLowerCase();

    // Base filter (without continent) so each continent pill shows live cheapest price!
    const baseList = all.filter((d) => {
      if (state.hitsOrigin !== "ALL" && d.origin_iata !== state.hitsOrigin) return false;
      if (state.hitsDuration === "short" && !(d.nights >= 1 && d.nights <= 3)) return false;
      if (state.hitsDuration === "medium" && !(d.nights >= 4 && d.nights <= 7)) return false;
      if (state.hitsDuration === "long" && !(d.nights >= 8)) return false;
      if (state.hitsHohohoOnly && !d.is_hohoho) return false;
      if (q) {
        const hay = `${d.origin_iata} ${d.origin_city} ${d.city} ${d.country} ${d.iata} ${d.airline} ${d.continent_label || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    // Update continent pills meta (cheapest price per continent)
    Object.keys(CONTINENT_META).forEach((cKey) => {
      const metaEl = document.querySelector(`[data-cont-meta="${cKey}"]`);
      if (!metaEl) return;
      const subset = cKey === "all" ? baseList : baseList.filter((d) => d.continent === cKey);
      if (!subset.length) {
        metaEl.textContent = "brak";
      } else {
        const minP = Math.min(...subset.map((d) => d.price_pln));
        metaEl.textContent = `od ${formatPln(minP)} (${subset.length})`;
      }
    });

    let list = state.hitsContinent === "all"
      ? baseList
      : baseList.filter((d) => d.continent === state.hitsContinent);

    const cheapestVal = list.length ? Math.min(...list.map((d) => d.price_pln)) : null;
    const maxDiscVal = list.length ? Math.max(...list.map((d) => d.discount_pct || 0)) : 0;
    if (el.hitsStatCheapest) el.hitsStatCheapest.textContent = cheapestVal != null ? formatPln(cheapestVal) : "—";
    if (el.hitsStatMaxDisc) el.hitsStatMaxDisc.textContent = maxDiscVal > 0 ? `-${maxDiscVal}%` : "—";
    if (el.hitsStatCount) el.hitsStatCount.textContent = String(list.length);

    if (!list.length) {
      el.hitsTrophyGrid.innerHTML = "";
      el.hitsListCaption.textContent = "0 ofert";
      el.hitsListGrid.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1;">
          <p class="empty-title">Brak hitów dla wybranych filtrów</p>
          <p class="empty-sub">Spróbuj zmienić długość wyjazdu lub wybrać „Wszystkie (6 lotnisk)” powyżej.</p>
        </div>
      `;
      return;
    }

    // Pick 3 distinct Trophy Showcase Cards: #1 Hit Score, #1 Cheapest RT, #1 Best per 1000 km
    const byHit = [...list].sort((a, b) => (b.hit_score || 0) - (a.hit_score || 0) || a.price_pln - b.price_pln);
    const byPrice = [...list].sort((a, b) => a.price_pln - b.price_pln || (b.discount_pct || 0) - (a.discount_pct || 0));
    const byKm = [...list].sort((a, b) => (a.pln_per_1000km ?? 999999) - (b.pln_per_1000km ?? 999999) || a.price_pln - b.price_pln);

    const card1 = byHit[0];
    const card2 = byPrice.find((x) => x.id !== card1.id) || byPrice[0];
    const usedIds = new Set([card1.id, card2.id]);
    const card3 = byKm.find((x) => !usedIds.has(x.id)) || byHit.find((x) => !usedIds.has(x.id)) || byKm[0];

    const trophyCards = [
      renderTrophyTicketCard(card1, "gold", "🏆 ABSOLUTNY HIT #1"),
      card2 && card2.id !== card1.id ? renderTrophyTicketCard(card2, "emerald", "💸 NAJTAŃSZY W OBIE STRONY") : "",
      card3 && !usedIds.has(card3.id) ? renderTrophyTicketCard(card3, "indigo", "🌍 KRÓL DYSTANSU (ZŁ/1000 KM)") : "",
    ].filter(Boolean);
    el.hitsTrophyGrid.innerHTML = trophyCards.join("");

    // Sort main ranked list according to user's sort dropdown
    const sorted = [...list];
    if (state.hitsSort === "price") {
      sorted.sort((a, b) => a.price_pln - b.price_pln || (b.discount_pct || 0) - (a.discount_pct || 0));
    } else if (state.hitsSort === "discount") {
      sorted.sort((a, b) => (b.discount_pct || 0) - (a.discount_pct || 0) || a.price_pln - b.price_pln);
    } else if (state.hitsSort === "per_km") {
      sorted.sort((a, b) => (a.pln_per_1000km ?? 999999) - (b.pln_per_1000km ?? 999999) || a.price_pln - b.price_pln);
    } else if (state.hitsSort === "date") {
      sorted.sort((a, b) => (a.outbound_date || "9999").localeCompare(b.outbound_date || "9999") || a.price_pln - b.price_pln);
    } else {
      sorted.sort((a, b) => (b.hit_score || 0) - (a.hit_score || 0) || a.price_pln - b.price_pln);
    }

    const durLabels = {
      all: "wszystkie długości",
      short: "1–3 noce",
      medium: "4–7 nocy",
      long: "8–14+ nocy",
    };
    const origLabel = state.hitsOrigin === "ALL" ? "6 lotnisk" : `wylot z ${state.hitsOrigin}`;
    const contLabel = CONTINENT_META[state.hitsContinent]?.label || "Cały świat";
    if (el.hitsListTitle) {
      el.hitsListTitle.textContent = `Ranking największych hitów · ${contLabel} (w obie strony)`;
    }
    if (el.hitsListCaption) {
      el.hitsListCaption.textContent = `Pokazano ${Math.min(sorted.length, 40)} z ${sorted.length} hitów (${contLabel} · ${origLabel} · ${durLabels[state.hitsDuration]})`;
    }

    el.hitsListGrid.innerHTML = sorted
      .slice(0, 40)
      .map((d, idx) => {
        const discTag = d.discount_pct >= 15 ? `<span class="discount-tag">-${d.discount_pct}%</span>` : "";
        const perKmTag = d.pln_per_1000km ? `<span class="per-km-tag">${Math.round(d.pln_per_1000km)} zł/1000 km</span>` : "";
        const directTag = d.is_direct ? `<span class="meta-tag" style="background:#eaf8f1;color:#0d7448;">Bezpośredni</span>` : `<span class="meta-tag">${d.stops || 1} przesiadka</span>`;
        const contInfo = CONTINENT_META[d.continent] || CONTINENT_META.europa;
        const hohohoTag = d.is_hohoho ? `<span class="hohoho-pill">🔥 HOHOHO!</span>` : "";
        return `
          <article class="hit-row-card">
            <div class="hit-row-left">
              <span class="hit-rank-num">#${idx + 1}</span>
              <div class="hit-row-info">
                <div class="hit-row-title">
                  <span class="origin-pill is-${esc(d.origin_iata)}">${esc(d.origin_iata)} ⇄ ${esc(d.iata)}</span>
                  <span>${esc(d.city)}</span>
                  <span class="continent-tag">${contInfo.emoji} ${esc(contInfo.label)}</span>
                  ${hohohoTag}
                  <span style="font-weight:500;color:var(--ink-muted);font-size:12.5px;">${esc(d.country)}</span>
                </div>
                <div class="hit-row-sub">
                  <span>📅 ${esc(d.outbound_label)} → ${esc(d.inbound_label)} · <strong>${formatNights(d.nights)}</strong></span>
                  <span>· ${esc(d.airline)}</span>
                  ${directTag}
                  ${perKmTag}
                </div>
              </div>
            </div>
            <div class="hit-row-right">
              <div style="display:flex;align-items:baseline;gap:6px;">
                ${discTag}
                <span class="hit-row-price">${formatPln(d.price_pln)}</span>
              </div>
              <a href="${esc(d.booking_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-book">Rezerwuj ↗</a>
            </div>
          </article>
        `;
      })
      .join("");
  }

  function renderMegaTeaser() {
    const md = state.snapshot?.mega_deals;
    const deals = md?.deals || [];
    const fracDeals = deals.filter((d) => d.tier === "fraction" && (d.discount_pct || 0) >= 50);
    if (el.megaNavBadge) {
      el.megaNavBadge.textContent = fracDeals.length ? `${fracDeals.length} (-50%+)` : String(deals.length);
    }
    if (!el.megaTeaser || !el.megaTeaserItems) return;
    const teaserList = fracDeals.length ? fracDeals : deals;
    if (!teaserList.length) {
      el.megaTeaser.hidden = true;
      return;
    }
    const highlights = teaserList.slice(0, 3);
    el.megaTeaserItems.innerHTML = highlights
      .map(
        (d) =>
          `<span class="mega-teaser-chip">${esc(d.city)} <strong>${formatPln(d.price_pln)}</strong> <span style="color:var(--good);font-family:var(--font-mono);font-size:11.5px;">(-${d.discount_pct}%)</span></span>`
      )
      .join(`<span style="color:var(--border-strong);">·</span>`);
    el.megaTeaser.hidden = false;
  }

  function renderMegaDeals() {
    const md = state.snapshot?.mega_deals;
    const allDeals = md?.deals || [];

    const fractionCount = allDeals.filter((d) => d.tier === "fraction").length;
    const maxDisc = allDeals.length ? Math.max(...allDeals.map((d) => d.discount_pct || 0)) : 0;
    if (el.megaStatFraction) el.megaStatFraction.textContent = String(fractionCount);
    if (el.megaStatTotal) el.megaStatTotal.textContent = String(allDeals.length);
    if (el.megaStatMaxDisc) el.megaStatMaxDisc.textContent = maxDisc > 0 ? `-${maxDisc}%` : "—";

    el.megaFilterChips.forEach((chip) => {
      chip.classList.toggle("is-active", chip.dataset.megaFilter === state.megaFilter);
    });

    if (el.megaCitySelect) {
      el.megaCitySelect.value = state.megaCity;
      el.megaCitySelect.classList.toggle("is-filtered", Boolean(state.megaCity));
    }

    const q = (state.megaQuery || "").trim().toLowerCase();
    let list = allDeals.filter((d) => {
      if (state.megaFilter === "fraction" && d.tier !== "fraction") return false;
      if (state.megaFilter === "legacy" && !d.is_legacy) return false;
      if (state.megaFilter === "cieple" && d.region_tag !== "cieple" && d.region_tag !== "dalekie") return false;
      if (state.megaFilter === "charter" && !d.is_charter && d.category !== "radar") return false;
      if (state.megaCity && d.city !== state.megaCity) return false;
      if (q) {
        const hay = `${d.city} ${d.country} ${d.iata} ${d.airline} ${d.source} ${d.note || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list = [...list];
    if (state.megaSort === "price") {
      list.sort((a, b) => a.price_pln - b.price_pln || b.discount_pct - a.discount_pct);
    } else if (state.megaSort === "per_km") {
      list.sort((a, b) => (a.pln_per_1000km ?? 99999) - (b.pln_per_1000km ?? 99999));
    } else if (state.megaSort === "date") {
      list.sort((a, b) => (a.outbound_date || "9999").localeCompare(b.outbound_date || "9999") || a.price_pln - b.price_pln);
    } else {
      list.sort((a, b) => (b.discount_pct || 0) - (a.discount_pct || 0) || a.price_pln - b.price_pln);
    }

    if (!el.megaGrid) return;
    if (!list.length) {
      el.megaGrid.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1;">
          <p class="empty-title">Brak mega ofert w tej kategorii teraz</p>
          <p class="empty-sub">Pokazujemy wyłącznie prawdziwe okazje za ułamek normalnej ceny (min. -36% taniej). Zmień zakładkę powyżej lub wróć po kolejnym auto-skanie za 3h.</p>
        </div>
      `;
      return;
    }

    el.megaGrid.innerHTML = list
      .map((d) => {
        const isFrac = d.tier === "fraction";
        const tierLabel = isFrac ? `🔥 UŁAMEK CENY -${d.discount_pct}%` : `💎 MEGA -${d.discount_pct}%`;
        const airlineCls = d.is_charter ? "is-charter" : d.is_legacy ? "" : "is-mix";
        const directPill = d.is_direct
          ? `<span class="meta-tag" style="background:#eaf8f1;color:#0d7448;">Bezpośredni z POZ</span>`
          : d.stops === 1
          ? `<span class="meta-tag">1 przesiadka</span>`
          : "";
        const datesText = d.inbound_label
          ? `${esc(d.outbound_label)} → ${esc(d.inbound_label)}${d.nights ? ` · ${formatNights(d.nights)}` : ""}`
          : esc(d.outbound_label || "Sprawdź terminy");
        const typicalHtml = d.typical_price_pln
          ? `<div class="mega-typical-row"><span>Normalnie:</span><span class="mega-typical-strike">~${formatPln(d.typical_price_pln)}</span><span class="discount-tag">oszczędzasz ~${formatPln(Math.max(0, d.typical_price_pln - d.price_pln))}</span></div>`
          : `<div class="mega-typical-row"><span>${esc(d.source)}</span></div>`;
        const perKmHtml = d.pln_per_1000km != null ? `<span class="mega-perkm">${Math.round(d.pln_per_1000km)} zł / 1000 km · ${d.distance_km} km</span>` : "";

        return `
          <article class="mega-card ${isFrac ? "is-fraction" : ""}">
            <div>
              <div class="mega-badges">
                <span class="mega-tier-pill ${isFrac ? "is-fraction" : "is-mega"}">${tierLabel}</span>
                <span class="mega-airline-pill ${airlineCls}">${esc(d.airline)}</span>
                ${directPill}
              </div>
              <div class="mega-city">${esc(d.city)} <span class="dest-iata">POZ ⇄ ${esc(d.iata)}</span></div>
              <div class="mega-sub">${esc(d.country)}${d.baggage ? ` · ${esc(d.baggage)}` : ""}</div>
            </div>

            <div class="mega-dates-row">
              <span>📅 ${datesText}</span>
              <span class="mega-dates-meta">${esc(d.note || d.source)}</span>
            </div>

            <div class="mega-card-foot">
              <div class="mega-price-wrap">
                ${typicalHtml}
                <div class="mega-price-now">${formatPln(d.price_pln)}</div>
                ${perKmHtml}
              </div>
              <a href="${esc(d.booking_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-book">Sprawdź ofertę ↗</a>
            </div>
          </article>
        `;
      })
      .join("");
  }

  function syncControlsFromState() {
    if (el.citySelect) {
      el.citySelect.value = state.city;
      el.citySelect.classList.toggle("is-filtered", Boolean(state.city));
    }
    if (el.modeSelect) el.modeSelect.value = state.mode;
    if (el.monthsSelect) el.monthsSelect.value = String(state.months);
    if (el.minDaysInput) el.minDaysInput.value = String(state.minDays);
    if (el.maxDaysInput) el.maxDaysInput.value = String(state.maxDays);
    if (el.maxPriceInput) el.maxPriceInput.value = state.maxPrice;
    if (el.airlineSelect) el.airlineSelect.value = state.airline;
    if (el.sortSelect) el.sortSelect.value = state.sort;
    if (el.queryInput) el.queryInput.value = state.query;
    if (el.friSatMicroCheck) el.friSatMicroCheck.checked = state.friSatMicroOnly;
    if (el.mixCheck) el.mixCheck.checked = state.includeMix;
    if (el.under120Check) el.under120Check.checked = state.under120Only;
    if (el.wdcCheck) el.wdcCheck.checked = state.wdc;
    if (el.schengenCheck) el.schengenCheck.checked = state.schengenOnly;
    if (el.minHoursSelect) el.minHoursSelect.value = String(state.minHours);

    if (el.daysField) el.daysField.classList.toggle("is-hidden", state.mode === "oneway" || state.friSatMicroOnly);
    el.presetChips.forEach((chip) => {
      chip.classList.toggle("is-active", chip.dataset.preset === state.activePreset);
    });
    el.sortPills.forEach((pill) => {
      pill.classList.toggle("is-active", pill.dataset.sort === state.sort);
    });

    if (el.tabPerRoute) {
      el.tabPerRoute.classList.toggle("is-active", state.view === "per_route");
      el.tabPerRoute.setAttribute("aria-selected", String(state.view === "per_route"));
    }
    if (el.tabAllDates) {
      el.tabAllDates.classList.toggle("is-active", state.view === "all_dates");
      el.tabAllDates.setAttribute("aria-selected", String(state.view === "all_dates"));
    }
    if (el.tabSaved) {
      el.tabSaved.classList.toggle("is-active", state.view === "saved");
      el.tabSaved.setAttribute("aria-selected", String(state.view === "saved"));
    }
  }

  function applyPreset(name) {
    state.activePreset = name;
    state.friSatMicroOnly = false;
    state.under120Only = false;
    state.extremeOnly = false;
    state.limitOverride = null;
    state.filterListByWeekend = false;

    if (name === "frisat_micro") {
      state.mode = "roundtrip";
      state.minDays = 1;
      state.maxDays = 3;
      state.maxPrice = "";
      state.friSatMicroOnly = true;
      state.sort = "one_night_first";
    } else if (name === "soonest3") {
      state.mode = "roundtrip";
      state.minDays = 1;
      state.maxDays = 3;
      state.maxPrice = "185";
      state.friSatMicroOnly = true;
      state.extremeOnly = true;
      state.limitOverride = 3;
      state.sort = "date";
      state.view = state.city ? "all_dates" : "per_route";
      state.selectedWeekend = "soonest3";
    } else if (name === "under120") {
      state.mode = "roundtrip";
      state.minDays = 1;
      state.maxDays = 3;
      state.maxPrice = "";
      state.friSatMicroOnly = true;
      state.under120Only = true;
      state.sort = "one_night_first";
    } else if (name === "citybreak") {
      state.mode = "roundtrip";
      state.minDays = 1;
      state.maxDays = 3;
      state.maxPrice = "";
      state.sort = "one_night_first";
    } else if (name === "vacation") {
      state.mode = "roundtrip";
      state.minDays = 4;
      state.maxDays = 7;
      state.maxPrice = "";
      state.sort = "price";
    } else if (name === "oneway") {
      state.mode = "oneway";
      state.maxPrice = "";
      state.sort = "price";
    }
    if (state.view === "saved") state.view = "per_route";
    syncControlsFromState();
    recomputeAndRender();
  }

  function tierBadgeHtml(tier) {
    if (tier === "extreme") return `<span class="signal-tag signal-extreme">Ekstremalna</span>`;
    if (tier === "great") return `<span class="signal-tag signal-great">Super okazja</span>`;
    if (tier === "good") return `<span class="signal-tag signal-good">Dobra cena</span>`;
    return "";
  }

  function recomputeAndRender() {
    if (!state.snapshot) return;
    renderMegaTeaser();
    renderHitsNavBadge();
    renderWeekendSpotlight();
    if (state.view !== "saved") {
      const res = computeDeals();
      state.meta = res.meta;
      state.deals = res.deals;
      el.metricCheapest.textContent = res.meta.cheapest_price != null ? formatPln(res.meta.cheapest_price) : "—";
      el.metricDestinations.textContent = `${res.meta.unique_destinations} / ${res.meta.total_routes_scanned}`;
      el.metricExtreme.textContent = String(res.meta.extreme_deals_count);
      el.metricAvgTop10.textContent = res.meta.avg_top10_price != null ? formatPln(res.meta.avg_top10_price) : "—";
    }
    renderDeals();
    if (state.activeSection === "mega") renderMegaDeals();
    if (state.activeSection === "hits") renderMultiHits();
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
        state.limitOverride === 3
          ? `Najbliższe ${shown} weekendy (z ${total})`
          : shown === total
          ? `Znaleziono ${total} ${state.view === "per_route" ? "kierunków" : "kombinacji"}`
          : `Wyświetlono ${shown} z ${total} kombinacji`;
    }

    if (!list.length) {
      const msg =
        state.view === "saved"
          ? { title: "Brak obserwowanych okazji", sub: "Kliknij gwiazdkę ★ przy wybranym locie, aby dodać go do swojej listy." }
          : { title: "Brak lotów spełniających te kryteria", sub: "Spróbuj zwiększyć limit ceny, rozszerzyć zakres miesięcy lub obniżyć filtr min. godzin." };
      el.dealsContainer.innerHTML = `<div class="empty-state"><p class="empty-title">${msg.title}</p><p class="empty-sub">${msg.sub}</p></div>`;
      return;
    }

    el.dealsContainer.innerHTML = list
      .map((d) => {
        const isSaved = Boolean(state.savedMap[d.id]);
        const isMicro = Boolean(d.is_fri_sat_micro);
        const arrow = d.mode === "oneway" ? "→" : "⇄";
        const outTime = d.outbound_dep_time ? (d.outbound_arr_time ? `${d.outbound_dep_time}–${d.outbound_arr_time}` : `wylot ${d.outbound_dep_time}`) : "";
        const inTime = d.inbound_dep_time ? (d.inbound_arr_time ? `${d.inbound_dep_time}–${d.inbound_arr_time}` : `wylot ${d.inbound_dep_time}`) : "";
        const outLegDir = d.is_mix ? `POZ → ${d.outbound_iata}` : `POZ → ${d.iata}`;
        const inLegDir = d.is_mix ? `${d.inbound_iata} → POZ` : `${d.iata} → POZ`;
        const outAirMini = d.is_mix ? ` · ${d.outbound_airline === "Ryanair" ? "RYR" : "WZZ"}` : "";
        const inAirMini = d.is_mix ? ` · ${d.inbound_airline === "Ryanair" ? "RYR" : "WZZ"}` : "";

        const returnLegHtml =
          d.mode === "roundtrip" && d.inbound_label
            ? `<div class="leg-line"><span class="leg-dir">${esc(inLegDir)}</span><span class="leg-date">${esc(d.inbound_label)}</span><span class="leg-time">${esc(inTime + inAirMini)}</span><span class="leg-price">${formatPln(d.inbound_price)}</span></div>`
            : "";
        const discountHtml = d.discount_pct >= 10 ? `<span class="discount-tag">-${d.discount_pct}% vs mediana</span>` : "";
        const perKmHtml = d.pln_per_1000km != null ? `<span class="per-km-tag">${Math.round(d.pln_per_1000km)} zł / 1000 km</span>` : "";
        const wdcTag = d.wdc_applied ? `<span class="meta-tag">WDC</span>` : "";
        const microTag = isMicro ? `<span class="micro-badge">⚡ ${formatNights(d.nights)} · Pt/Sob→Nd/Pn</span>` : "";
        const altsHtml = d.alternatives_count > 1 && state.view !== "all_dates" ? `<span class="alts-pill">${formatMoreDates(d.alternatives_count - 1)}</span>` : "";

        return `
          <article class="deal-row tier-${esc(d.deal_tier)} ${isMicro ? "is-micro" : ""}" data-airline="${esc(d.outbound_airline)}" data-iata="${esc(d.outbound_iata)}" data-deal-id="${esc(d.id)}">
            <div class="deal-dest">
              <div class="dest-top">
                <span class="dest-city">${esc(d.city)}</span>
                <span class="dest-iata">POZ ${arrow} ${esc(d.iata)}</span>
              </div>
              <div class="dest-meta">
                ${microTag}
                ${renderAirlineBadge(d)}
                ${wdcTag}
                <span>${esc(d.country)}</span>
                ${d.distance_km ? `<span>${d.distance_km} km</span>` : ""}
                ${d.schengen ? `<span class="meta-tag">Schengen</span>` : `<span class="meta-tag">Poza Schengen</span>`}
              </div>
            </div>
            <div class="deal-itinerary">
              <div class="leg-line">
                <span class="leg-dir">${esc(outLegDir)}</span>
                <span class="leg-date">${esc(d.outbound_label)}</span>
                <span class="leg-time">${esc(outTime + outAirMini)}</span>
                <span class="leg-price">${formatPln(d.outbound_price)}</span>
              </div>
              ${returnLegHtml}
              <div class="itinerary-foot">
                ${d.nights != null ? `<span>${formatNights(d.nights)} · ${formatDaysUntil(d.outbound_date)}</span>` : `<span>Lot w jedną stronę · ${formatDaysUntil(d.outbound_date)}</span>`}
                ${d.median_price ? `<span>· Mediana: ${formatPln(d.median_price)}</span>` : ""}
                ${altsHtml}
              </div>
            </div>
            <div class="deal-hours-col">
              ${renderHoursBadge(d.hours_in_city, false)}
            </div>
            <div class="deal-pricing">
              <div class="price-block">
                <div class="price-main">${formatPln(d.total_price)}</div>
                <div class="price-badges">${tierBadgeHtml(d.deal_tier)}${discountHtml}</div>
                ${perKmHtml}
              </div>
              <div class="deal-actions">
                <button type="button" class="star-btn ${isSaved ? "is-saved" : ""}" data-action="save" data-id="${esc(d.id)}" title="${isSaved ? "Usuń z obserwowanych" : "Dodaj do obserwowanych"}" aria-label="Obserwuj okazję">${isSaved ? "★" : "☆"}</button>
                ${renderBookingButtons(d)}
              </div>
            </div>
          </article>
        `;
      })
      .join("");
  }

  /* Drawers */
  function closeAllDrawers() {
    el.drawerBackdrop.hidden = true;
    el.routeDrawer.classList.remove("is-open");
    el.routeDrawer.setAttribute("aria-hidden", "true");
    el.alertsDrawer.classList.remove("is-open");
    el.alertsDrawer.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
  }

  function renderPriceBars(items, title) {
    if (!items.length) {
      return `<div class="chart-block"><div class="chart-head"><span>${esc(title)}</span><span>Brak lotów</span></div></div>`;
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
        return `<div class="bar-col" title="${esc(tooltip)}"><div class="bar-fill ${cls}" style="height:${pct.toFixed(1)}%"></div><span class="bar-day">${esc(shortDay)}</span></div>`;
      })
      .join("");
    return `<div class="chart-block"><div class="chart-head"><span>${esc(title)}</span><span class="mono">od ${formatPln(minP)}</span></div><div class="chart-bars">${bars}</div></div>`;
  }

  function openRouteDetail(airline, iata) {
    if (!state.snapshot) return;
    const r = state.snapshot.routes.find((x) => x.airline === airline && x.iata === iata);
    if (!r) return;

    const todayIso = new Date().toISOString().slice(0, 10);
    const cutoffIso = addDaysIso(state.snapshot.start_date > todayIso ? state.snapshot.start_date : todayIso, state.months * 31 + 14);
    const outs = r.out
      .filter((f) => f[0] >= todayIso && f[0] <= cutoffIso)
      .map((f) => ({ date: f[0], label: formatDatePl(f[0]).label, dep_time: f[1], price_pln: Math.round(effPrice(f, state.wdc) * 100) / 100 }));
    const ins = r.in
      .filter((f) => f[0] >= todayIso && f[0] <= cutoffIso)
      .map((f) => ({ date: f[0], label: formatDatePl(f[0]).label, dep_time: f[1], price_pln: Math.round(effPrice(f, state.wdc) * 100) / 100 }));

    const metro = metroCity(r);
    const combosRes = computeDeals({
      mode: "roundtrip",
      airline: "all",
      includeMix: state.includeMix,
      city: "",
      query: metro,
      perRoute: false,
      extremeOnly: false,
      limit: 500,
      sort: state.sort === "date" ? "date" : "one_night_first",
    });
    const combos = combosRes.deals.filter((d) => d.city === metro || d.outbound_iata === r.iata).slice(0, 24);

    const wdcSuffix = state.wdc && r.airline === "Wizz Air" ? " (WDC)" : "";
    el.drawerKicker.textContent = `POZ ⇄ ${r.iata} · ${r.airline}${wdcSuffix} · ${r.country} · ${r.distance_km} km`;
    el.drawerTitle.textContent = r.city;

    const combosHtml = combos.length
      ? combos
          .map(
            (c) => `
          <div class="combo-row">
            <div>
              <div class="combo-dates">
                ${c.is_mix ? `<span class="airline-pill is-mix" style="margin-right:5px;">MIX</span>` : ""}
                ${c.is_fri_sat_micro ? `<span class="micro-badge" style="margin-right:6px;">⚡ Pt/Sob→Nd/Pn</span>` : ""}
                ${esc(c.outbound_label)} → ${esc(c.inbound_label)} · ${formatNights(c.nights)}
                ${renderHoursInline(c.hours_in_city)}
              </div>
              <div class="combo-sub mono">
                Tam (${esc(c.outbound_airline)}): ${formatPln(c.outbound_price)} ${c.outbound_dep_time ? `(${c.outbound_dep_time})` : ""} ·
                Powrót (${esc(c.inbound_airline)}): ${formatPln(c.inbound_price)} ${c.inbound_dep_time ? `(${c.inbound_dep_time})` : ""}
              </div>
            </div>
            <div class="combo-right">
              <strong class="combo-price">${formatPln(c.total_price)}</strong>
              ${renderBookingButtons(c)}
            </div>
          </div>`
          )
          .join("")
      : `<p class="empty-sub">Brak pasujących par dla obecnych filtrów.</p>`;

    el.drawerBody.innerHTML = `
      <div class="drawer-stats">
        <div class="dstat"><span>Mediana tam i z powrotem</span><strong>${r.median_rt ? formatPln(r.median_rt) : "—"}</strong></div>
        <div class="dstat"><span>Mediana w jedną stronę</span><strong>${r.median_ow ? formatPln(r.median_ow) : "—"}</strong></div>
        <div class="dstat"><span>Dni z lotami (tam / powrót)</span><strong>${outs.length} / ${ins.length}</strong></div>
      </div>
      <div>
        <h3 class="drawer-section-title">Rozkład cen dziennych (najedź na słupek, aby zobaczyć cenę)</h3>
        <div style="display:flex;flex-direction:column;gap:12px;">
          ${renderPriceBars(outs, `Wylot: POZ → ${r.iata}`)}
          ${renderPriceBars(ins, `Powrót: ${r.iata} → POZ`)}
        </div>
      </div>
      <div>
        <h3 class="drawer-section-title">Najtańsze terminy (1 nocleg u góry, w tym Mix RYR+WZZ)</h3>
        <div class="combo-list">${combosHtml}</div>
      </div>
    `;

    el.alertsDrawer.classList.remove("is-open");
    el.drawerBackdrop.hidden = false;
    el.routeDrawer.classList.add("is-open");
    el.routeDrawer.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
  }

  function openAlertsDrawer() {
    const micro = computeDeals({ mode: "roundtrip", friSatMicroOnly: true, under120Only: true, extremeOnly: false, includeMix: true, minHours: 0, perRoute: true, sort: "one_night_first", city: "", query: "", airline: "all", maxPrice: "", weekendFriday: null, limit: 30 }).deals.slice(0, 15);
    const other = computeDeals({ mode: "roundtrip", minDays: 1, maxDays: 3, friSatMicroOnly: false, under120Only: true, extremeOnly: false, includeMix: true, minHours: 0, perRoute: true, sort: "one_night_first", city: "", query: "", airline: "all", maxPrice: "", weekendFriday: null, limit: 30 }).deals
      .filter((d) => !d.is_fri_sat_micro)
      .slice(0, 10);
    const megaFrac = (state.snapshot?.mega_deals?.deals || [])
      .filter((d) => (d.discount_pct || 0) >= 50)
      .slice(0, 8);
    const topMultiHits = getMultiHitsDeals()
      .slice()
      .sort((a, b) => (b.hit_score || 0) - (a.hit_score || 0) || a.price_pln - b.price_pln)
      .slice(0, 3);

    const microRows = micro.length
      ? micro
          .map(
            (d) => `
          <div class="combo-row">
            <div>
              <div class="combo-dates">
                <span class="micro-badge" style="margin-right:6px;">⚡ ${formatNights(d.nights)}</span>${esc(d.city)} (${esc(d.iata)})
                ${d.is_mix ? `<span class="airline-pill is-mix" style="margin-left:4px;">MIX</span>` : ""}
                ${renderHoursInline(d.hours_in_city)}
              </div>
              <div class="combo-sub mono">${esc(d.outbound_label)} (${formatPln(d.outbound_price)}) → ${esc(d.inbound_label)} (${formatPln(d.inbound_price)}) · ${esc(d.airline)}</div>
            </div>
            <div class="combo-right">
              <strong class="combo-price" style="color:var(--hot);">${formatPln(d.total_price)}</strong>
              ${renderBookingButtons(d)}
            </div>
          </div>`
          )
          .join("")
      : `<p class="empty-sub">Aktualnie brak ofert Pt/Sob → Nd/Pn poniżej 120 zł w 1 stronę.</p>`;

    const megaRows = megaFrac.length
      ? megaFrac
          .map(
            (d) => `
          <div class="combo-row" style="border-color:#b7e4cf;background:#f6fdf9;">
            <div>
              <div class="combo-dates">
                <span class="mega-tier-pill is-fraction" style="margin-right:6px;">🔥 -${d.discount_pct}%</span>${esc(d.city)} (${esc(d.iata)})
              </div>
              <div class="combo-sub mono">${esc(d.outbound_label)}${d.inbound_label ? ` → ${esc(d.inbound_label)}` : ""} · ${esc(d.airline)}${d.typical_price_pln ? ` · zamiast ~${formatPln(d.typical_price_pln)}` : ""}</div>
            </div>
            <div class="combo-right">
              <strong class="combo-price" style="color:var(--hot);">${formatPln(d.price_pln)}</strong>
              <a href="${esc(d.booking_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-book">Sprawdź ↗</a>
            </div>
          </div>`
          )
          .join("")
      : `<p class="empty-sub">Brak obecnie mega ofert innych przewoźników z rabatem -50%+.</p>`;

    const multiHitsRows = topMultiHits.length
      ? topMultiHits
          .map(
            (d, i) => `
          <div class="combo-row" style="border-color:#f3d49b;background:#fffdf7;">
            <div>
              <div class="combo-dates">
                <span class="origin-pill is-${esc(d.origin_iata)}" style="margin-right:5px;">z ${esc(d.origin_iata)}</span>
                ${i === 0 ? `<span class="micro-badge" style="margin-right:5px;background:#fef3c7;color:#92400e;">🏆 HIT #1</span>` : ""}
                ${esc(d.city)} (${esc(d.iata)})
                ${d.discount_pct >= 15 ? `<span class="discount-tag" style="margin-left:5px;">-${d.discount_pct}%</span>` : ""}
              </div>
              <div class="combo-sub mono">${esc(d.outbound_label)} → ${esc(d.inbound_label)} · ${formatNights(d.nights)} · ${esc(d.airline)}</div>
            </div>
            <div class="combo-right">
              <strong class="combo-price" style="color:var(--hot);">${formatPln(d.price_pln)}</strong>
              <a href="${esc(d.booking_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-book">Rezerwuj ↗</a>
            </div>
          </div>`
          )
          .join("")
      : `<p class="empty-sub">Dane z 6 lotnisk pojawią się po najbliższym automatycznym skanie GitHub Actions.</p>`;

    el.alertsDrawerBody.innerHTML = `
      <div class="alerts-note">
        <strong>Reguła alertów Gmail:</strong> workflow <strong>GitHub Actions</strong> co 3 godziny skanuje wszystkie trasy z Poznania (Ryanair + Wizz Air + Mix), innych przewoźników/czartery oraz <strong>6 lotnisk (POZ · BER · WRO · GDN · WAW · WMI)</strong> i wysyła maila na <strong>kristopoznan@gmail.com</strong> dla lotów <strong>poniżej 120 zł w 1 stronę</strong>, <strong>Mega Ofert (-50%+)</strong> oraz <strong>🏆 Największego Hitu Cenowego z 6 lotnisk</strong>.
      </div>
      <div class="alerts-form">
        <div style="font-size:13.5px;font-weight:700;color:var(--ink);">Aktywacja automatycznej wysyłki z GitHub Actions (1 minuta):</div>
        <ol style="margin:0;padding-left:18px;font-size:13px;color:var(--ink-secondary);line-height:1.6;">
          <li>Utwórz Hasło aplikacji w koncie Google (<a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener noreferrer">myaccount.google.com/apppasswords</a>).</li>
          <li>Dodaj 2 sekrety w repozytorium: <code>POZ_SMTP_USER</code> (<code>kristopoznan@gmail.com</code>) oraz <code>POZ_SMTP_APP_PASSWORD</code>.</li>
          <li>Gotowe — GitHub co 3h odświeży ten panel i wyśle maila, gdy pojawi się nowa okazja &lt; 120 zł/str. lub mega oferta -50%+.</li>
        </ol>
        <div class="alerts-actions" style="justify-content:flex-start;">
          <a href="${REPO_URL}/settings/secrets/actions" target="_blank" rel="noopener noreferrer" class="btn btn-primary">Dodaj sekrety w GitHub ↗</a>
          <a href="${REPO_URL}/actions/workflows/update-flights.yml" target="_blank" rel="noopener noreferrer" class="btn btn-secondary">Uruchom skan teraz ↗</a>
        </div>
      </div>
      <div>
        <h3 class="drawer-section-title">⚡ Aktualnie kwalifikujące się Pt/Sob → Nd/Pn (&lt; 120 zł/str.): ${micro.length}</h3>
        <div class="combo-list">${microRows}</div>
      </div>
      <div>
        <h3 class="drawer-section-title" style="color:#92400e;">🏆 Blok w mailu · Największy Hit z 6 lotnisk (POZ/BER/WRO/GDN/WAW/WMI): ${topMultiHits.length}</h3>
        <div class="combo-list">${multiHitsRows}</div>
      </div>
      <div>
        <h3 class="drawer-section-title" style="color:#0d7448;">💎 Blok w mailu · Inni przewoźnicy za ułamek ceny (-50%+): ${megaFrac.length}</h3>
        <div class="combo-list">${megaRows}</div>
      </div>
      <div class="empty-sub">Ponadto ${other.length} kierunków w pozostałe dni tygodnia (1–3 noce) ma oba odcinki poniżej 120 zł.</div>
    `;

    el.routeDrawer.classList.remove("is-open");
    el.drawerBackdrop.hidden = false;
    el.alertsDrawer.classList.add("is-open");
    el.alertsDrawer.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
  }

  function exportCsv() {
    const list = state.view === "saved" ? Object.values(state.savedMap) : state.deals;
    const header = ["Linia", "Miasto", "Kraj", "IATA", "Pt/Sob -> Nd/Pn", "Wylot", "Powrót", "Noce", "Godziny w mieście", "Cena łączna (PLN)", "Wylot (PLN)", "Powrót (PLN)", "Link wylot", "Link powrót"];
    const rows = [header, ...list.map((d) => [d.airline, d.city, d.country, d.iata, d.is_fri_sat_micro ? "TAK" : "", d.outbound_date, d.inbound_date || "", d.nights ?? "", d.hours_in_city ?? "", d.total_price, d.outbound_price, d.inbound_price ?? "", d.booking_url, d.return_booking_url || ""])];
    const csv = "\uFEFF" + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "poz-tanie-loty.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  /* Events */
  if (el.sectionTabLowcost) el.sectionTabLowcost.addEventListener("click", () => switchSection("lowcost"));
  if (el.sectionTabMega) el.sectionTabMega.addEventListener("click", () => switchSection("mega"));
  if (el.sectionTabHits) el.sectionTabHits.addEventListener("click", () => switchSection("hits"));
  if (el.megaTeaserBtn) el.megaTeaserBtn.addEventListener("click", () => switchSection("mega"));

  if (el.hitsContinentBar) {
    el.hitsContinentBar.addEventListener("click", (ev) => {
      const btn = ev.target.closest(".hits-continent-btn");
      if (!btn) return;
      state.hitsContinent = btn.dataset.continent || "all";
      renderMultiHits();
    });
  }

  if (el.hitsHohohoCheck) {
    el.hitsHohohoCheck.addEventListener("change", () => {
      state.hitsHohohoOnly = el.hitsHohohoCheck.checked;
      renderMultiHits();
    });
  }

  if (el.hitsDurationBar) {
    el.hitsDurationBar.addEventListener("click", (ev) => {
      const btn = ev.target.closest(".hits-duration-btn");
      if (!btn) return;
      state.hitsDuration = btn.dataset.duration || "all";
      renderMultiHits();
    });
  }

  if (el.hitsOriginBar) {
    el.hitsOriginBar.addEventListener("click", (ev) => {
      const btn = ev.target.closest(".hits-origin-btn");
      if (!btn) return;
      state.hitsOrigin = btn.dataset.origin || "ALL";
      renderMultiHits();
    });
  }

  if (el.hitsQueryInput) {
    el.hitsQueryInput.addEventListener("input", () => {
      state.hitsQuery = el.hitsQueryInput.value;
      renderMultiHits();
    });
  }

  if (el.hitsSortSelect) {
    el.hitsSortSelect.addEventListener("change", () => {
      state.hitsSort = el.hitsSortSelect.value;
      renderMultiHits();
    });
  }

  if (el.weekendPickerBar) {
    el.weekendPickerBar.addEventListener("click", (ev) => {
      const chip = ev.target.closest(".weekend-chip");
      if (!chip) return;
      state.selectedWeekend = chip.dataset.weekend || "soonest3";
      if (state.selectedWeekend === "soonest3") {
        state.filterListByWeekend = false;
      }
      recomputeAndRender();
    });
  }

  if (el.filterByWeekendCheck) {
    el.filterByWeekendCheck.addEventListener("change", () => {
      state.filterListByWeekend = el.filterByWeekendCheck.checked;
      recomputeAndRender();
    });
  }

  el.megaFilterChips.forEach((chip) => {
    chip.addEventListener("click", () => {
      state.megaFilter = chip.dataset.megaFilter || "all";
      renderMegaDeals();
    });
  });

  if (el.megaCitySelect) {
    el.megaCitySelect.addEventListener("change", () => {
      state.megaCity = el.megaCitySelect.value;
      renderMegaDeals();
    });
  }

  if (el.megaQueryInput) {
    el.megaQueryInput.addEventListener("input", () => {
      state.megaQuery = el.megaQueryInput.value;
      renderMegaDeals();
    });
  }

  if (el.megaSortSelect) {
    el.megaSortSelect.addEventListener("change", () => {
      state.megaSort = el.megaSortSelect.value;
      renderMegaDeals();
    });
  }

  el.presetChips.forEach((chip) => chip.addEventListener("click", () => applyPreset(chip.dataset.preset)));

  el.sortPills.forEach((pill) => {
    pill.addEventListener("click", () => {
      state.sort = pill.dataset.sort;
      syncControlsFromState();
      recomputeAndRender();
    });
  });

  if (el.soonestModeMicro) el.soonestModeMicro.addEventListener("click", () => { state.soonestMode = "micro"; renderWeekendSpotlight(); });
  if (el.soonestModeAll) el.soonestModeAll.addEventListener("click", () => { state.soonestMode = "all"; renderWeekendSpotlight(); });

  el.soonestGrid.addEventListener("click", (ev) => {
    if (ev.target.closest('[data-action="book"]')) return;
    const card = ev.target.closest(".soonest-card");
    if (card) openRouteDetail(card.dataset.airline, card.dataset.iata);
  });

  function onFilterChange() {
    state.activePreset = "";
    state.extremeOnly = false;
    state.limitOverride = null;
    state.mode = el.modeSelect.value;
    state.months = Number(el.monthsSelect.value) || 3;
    state.minDays = Math.max(1, Number(el.minDaysInput.value) || 1);
    state.maxDays = Math.max(state.minDays, Number(el.maxDaysInput.value) || state.minDays);
    state.maxPrice = el.maxPriceInput.value.trim();
    state.minHours = Number(el.minHoursSelect.value) || 0;
    state.airline = el.airlineSelect.value;
    state.includeMix = el.mixCheck.checked;
    state.sort = el.sortSelect.value;
    state.query = el.queryInput.value;
    state.friSatMicroOnly = el.friSatMicroCheck.checked;
    state.under120Only = el.under120Check.checked;
    if (state.friSatMicroOnly) {
      state.mode = "roundtrip";
      state.minDays = 1;
      state.maxDays = 3;
    }
    state.wdc = el.wdcCheck.checked;
    state.schengenOnly = el.schengenCheck.checked;
    syncControlsFromState();
    recomputeAndRender();
  }

  if (el.citySelect) {
    el.citySelect.addEventListener("change", () => {
      const nextCity = el.citySelect.value;
      state.city = nextCity;
      if (nextCity && state.view === "per_route") {
        state.view = "all_dates";
        state.autoAllDatesForCity = true;
      } else if (!nextCity && state.autoAllDatesForCity) {
        state.view = "per_route";
        state.autoAllDatesForCity = false;
      }
      syncControlsFromState();
      recomputeAndRender();
    });
  }

  [el.modeSelect, el.monthsSelect, el.airlineSelect, el.sortSelect, el.friSatMicroCheck, el.mixCheck, el.under120Check, el.wdcCheck, el.schengenCheck, el.minHoursSelect]
    .filter(Boolean)
    .forEach((node) => node.addEventListener("change", onFilterChange));
  [el.minDaysInput, el.maxDaysInput, el.maxPriceInput, el.queryInput]
    .filter(Boolean)
    .forEach((node) => node.addEventListener("input", onFilterChange));

  el.tabPerRoute.addEventListener("click", () => { state.view = "per_route"; state.autoAllDatesForCity = false; syncControlsFromState(); recomputeAndRender(); });
  el.tabAllDates.addEventListener("click", () => { state.view = "all_dates"; state.autoAllDatesForCity = false; syncControlsFromState(); recomputeAndRender(); });
  el.tabSaved.addEventListener("click", () => { state.view = "saved"; state.autoAllDatesForCity = false; syncControlsFromState(); renderDeals(); });
  el.exportCsvBtn.addEventListener("click", exportCsv);
  el.openAlertsBtn.addEventListener("click", openAlertsDrawer);

  el.dealsContainer.addEventListener("click", (ev) => {
    if (ev.target.closest('[data-action="book"]')) return;
    const saveBtn = ev.target.closest('[data-action="save"]');
    if (saveBtn) {
      ev.stopPropagation();
      const id = saveBtn.dataset.id;
      if (state.savedMap[id]) delete state.savedMap[id];
      else {
        const found = state.deals.find((d) => d.id === id);
        if (found) state.savedMap[id] = found;
      }
      persistSavedDeals();
      renderDeals();
      return;
    }
    const row = ev.target.closest(".deal-row");
    if (row) openRouteDetail(row.dataset.airline, row.dataset.iata);
  });

  el.drawerCloseBtn.addEventListener("click", closeAllDrawers);
  el.alertsCloseBtn.addEventListener("click", closeAllDrawers);
  el.drawerBackdrop.addEventListener("click", closeAllDrawers);
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") closeAllDrawers(); });

  async function boot() {
    persistSavedDeals();
    syncControlsFromState();
    try {
      const resp = await fetch(`./data/snapshot.json?v=${Math.floor(Date.now() / 60000)}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      state.snapshot = await resp.json();
      const dt = new Date(state.snapshot.fetched_at);
      const timeStr = dt.toLocaleString("pl-PL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
      const megaCount = state.snapshot.mega_deals?.total_count || 0;
      el.statusDot.className = "status-dot";
      el.statusText.textContent = `Auto-skan · ${state.snapshot.ryanair_routes} RYR + ${state.snapshot.wizzair_routes} WZZ + ${megaCount} mega · ${timeStr}`;
      populateCityFilters();
      syncControlsFromState();
      recomputeAndRender();
    } catch (err) {
      el.statusDot.className = "status-dot is-error";
      el.statusText.textContent = "Błąd wczytywania danych";
      el.dealsContainer.innerHTML = `<div class="empty-state"><p class="empty-title">Nie udało się wczytać pliku snapshot.json</p><p class="empty-sub">${esc(err.message)}</p></div>`;
    }
  }

  boot();
})();
