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
    mode: "roundtrip",
    months: 3,
    minDays: 1,
    maxDays: 2,
    maxPrice: "",
    airline: "all",
    wdc: false,
    weekendOnly: false,
    friSatMicroOnly: true,
    under120Only: false,
    extremeOnly: false,
    limitOverride: null,
    schengenOnly: false,
    query: "",
    sort: "one_night_first",
    view: "per_route",
    activePreset: "frisat_micro",
    soonestMode: "all", // "all" | "micro"
    deals: [],
    meta: null,
    savedMap: loadSavedDeals(),
  };

  const el = {
    statusDot: document.getElementById("statusDot"),
    statusText: document.getElementById("statusText"),
    openAlertsBtn: document.getElementById("openAlertsBtn"),
    soonestGrid: document.getElementById("soonestGrid"),
    soonestModeAll: document.getElementById("soonestModeAll"),
    soonestModeMicro: document.getElementById("soonestModeMicro"),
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
    under120Check: document.getElementById("under120Check"),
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
      // Handle landing past midnight (e.g. 23:15 -> 00:55)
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

  /**
   * Dynamic redness ramp: the more hours spent in the city, the redder the number!
   * Ranges smoothly from cool slate (<12h) -> warm amber (15-22h) -> vivid orange-red (24-34h) -> intense red (40-60h+).
   */
  function hoursColorVars(hours) {
    if (hours == null) return "";
    const h = Number(hours);
    if (h < 13) {
      return "--h-color:#64748b;--h-bg:#f1f5f9;--h-border:#cbd5e1;";
    }
    // t in [0..1] from 13h to 52h
    const t = Math.max(0, Math.min(1, (h - 13) / 39));
    // Hue slides smoothly from 38 deg (amber) down to 0 deg (pure crimson red)
    const hue = Math.round(38 * (1 - t));
    const sat = Math.round(74 + 16 * t); // 74% -> 90%
    const light = Math.round(44 - 8 * t); // 44% -> 36% (richer & darker crimson as hours climb)
    const bgLight = Math.round(97 - 5 * t); // 97% -> 92%
    const bdLight = Math.round(82 - 14 * t); // 82% -> 68%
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

  function computeDeals(opts = {}) {
    const snap = state.snapshot;
    if (!snap) return { meta: null, deals: [] };

    const mode = opts.mode ?? state.mode;
    const months = opts.months ?? state.months;
    const friSatMicroOnly = opts.friSatMicroOnly ?? state.friSatMicroOnly;
    const minDays = friSatMicroOnly ? 1 : (opts.minDays ?? state.minDays);
    const maxDays = friSatMicroOnly ? 2 : Math.max(minDays, opts.maxDays ?? state.maxDays);
    const maxPriceRaw = opts.maxPrice !== undefined ? opts.maxPrice : state.maxPrice;
    const maxPrice = maxPriceRaw !== "" && maxPriceRaw !== null && Number(maxPriceRaw) > 0 ? Number(maxPriceRaw) : null;
    const under120Only = opts.under120Only ?? state.under120Only;
    const extremeOnly = opts.extremeOnly ?? state.extremeOnly;
    const airline = opts.airline ?? state.airline;
    const wdc = opts.wdc ?? state.wdc;
    const weekendOnly = friSatMicroOnly ? false : (opts.weekendOnly ?? state.weekendOnly);
    const schengenOnly = opts.schengenOnly ?? state.schengenOnly;
    const query = (opts.query ?? state.query).trim().toLowerCase();
    const sort = opts.sort ?? state.sort;
    const perRoute = opts.perRoute !== undefined ? opts.perRoute : state.view !== "all_dates";
    const limit = opts.limit ?? state.limitOverride ?? 300;

    const todayIso = new Date().toISOString().slice(0, 10);
    const baseStart = snap.start_date > todayIso ? snap.start_date : todayIso;
    const cutoffIso = addDaysIso(baseStart, months * 31);

    const cmpOneNightFirst = (a, b) => {
      const rankA = a.is_fri_sat_micro && a.nights === 1 ? 0 : a.is_fri_sat_micro ? 1 : 2;
      const rankB = b.is_fri_sat_micro && b.nights === 1 ? 0 : b.is_fri_sat_micro ? 1 : 2;
      return (
        rankA - rankB ||
        (a.nights ?? 99) - (b.nights ?? 99) ||
        a.total_price - b.total_price ||
        a.outbound_date.localeCompare(b.outbound_date)
      );
    };

    const allDeals = [];

    for (const r of snap.routes) {
      if (airline !== "all" && r.airline.toLowerCase() !== airline.toLowerCase()) continue;
      if (schengenOnly && !r.schengen) continue;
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
          if (weekendOnly && ![3, 4, 5].includes(outWd)) continue;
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
            iata: r.iata,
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
          });
        }
        if (perRoute && routeMatches.length) {
          if (sort === "date") {
            routeMatches.sort((a, b) => a.outbound_date.localeCompare(b.outbound_date) || a.total_price - b.total_price);
          } else {
            routeMatches.sort((a, b) => a.total_price - b.total_price || a.outbound_date.localeCompare(b.outbound_date));
          }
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
          const { label: outLabel, weekday: outWd } = formatDatePl(ob[0]);
          if (friSatMicroOnly && outWd !== 4 && outWd !== 5) continue;
          if (weekendOnly && ![3, 4, 5].includes(outWd)) continue;
          const pOut = Math.round(effPrice(ob, wdc) * 100) / 100;
          if (under120Only && pOut >= 120) continue;

          for (let nights = minDays; nights <= maxDays; nights++) {
            const retIso = addDaysIso(ob[0], nights);
            const ib = inByDate.get(retIso);
            if (!ib) continue;
            const { label: inLabel, weekday: inWd } = formatDatePl(ib[0]);
            if (weekendOnly && inWd !== 6 && inWd !== 0) continue;
            const pIn = Math.round(effPrice(ib, wdc) * 100) / 100;
            if (under120Only && pIn >= 120) continue;
            const total = Math.round((pOut + pIn) * 100) / 100;
            if (maxPrice !== null && total > maxPrice) continue;
            const regTotal = Math.round((ob[3] + ib[3]) * 100) / 100;
            const disc = med && med > 0 ? Math.round((1 - total / med) * 100) : 0;
            const tier = classifyDeal(total, disc, "roundtrip");
            if (extremeOnly && tier !== "extreme") continue;
            const rtDist = r.distance_km * 2;
            const per1000 = rtDist > 0 ? Math.round((total / (rtDist / 1000)) * 10) / 10 : null;
            const isMicro = (outWd === 4 || outWd === 5) && (nights === 1 || nights === 2);
            const hoursInCity = calcHoursInCity(ob[0], ob[1], ob[2], ib[0], ib[1], r.distance_km, r.country_code);

            routeMatches.push({
              id: `${r.airline}:${r.iata}:${ob[0]}:${ib[0]}`,
              mode: "roundtrip",
              airline: r.airline,
              iata: r.iata,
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
            });
          }
        }

        if (perRoute && routeMatches.length) {
          if (sort === "weekend_first" || sort === "one_night_first") {
            routeMatches.sort(cmpOneNightFirst);
          } else if (sort === "hours_desc") {
            routeMatches.sort((a, b) => (b.hours_in_city ?? 0) - (a.hours_in_city ?? 0) || a.total_price - b.total_price);
          } else if (sort === "date") {
            routeMatches.sort((a, b) => a.outbound_date.localeCompare(b.outbound_date) || a.total_price - b.total_price);
          } else {
            routeMatches.sort((a, b) => a.total_price - b.total_price || a.outbound_date.localeCompare(b.outbound_date));
          }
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

    if (sort === "weekend_first" || sort === "one_night_first") {
      allDeals.sort(cmpOneNightFirst);
    } else if (sort === "hours_desc") {
      allDeals.sort((a, b) => (b.hours_in_city ?? 0) - (a.hours_in_city ?? 0) || a.total_price - b.total_price);
    } else if (sort === "discount") {
      allDeals.sort((a, b) => b.discount_pct - a.discount_pct || a.total_price - b.total_price);
    } else if (sort === "per_km") {
      allDeals.sort((a, b) => (a.pln_per_1000km ?? 999999) - (b.pln_per_1000km ?? 999999) || a.total_price - b.total_price);
    } else if (sort === "date") {
      allDeals.sort((a, b) => a.outbound_date.localeCompare(b.outbound_date) || a.total_price - b.total_price);
    } else {
      allDeals.sort((a, b) => a.total_price - b.total_price || a.outbound_date.localeCompare(b.outbound_date));
    }

    const sortedByPrice = [...allDeals].sort((a, b) => a.total_price - b.total_price);
    const top10 = sortedByPrice.slice(0, 10).map((d) => d.total_price);
    const uniqueDests = new Set(allDeals.map((d) => `${d.airline}:${d.iata}`)).size;

    return {
      meta: {
        total_routes_scanned: snap.total_routes_scanned,
        total_matches: allDeals.length,
        unique_destinations: uniqueDests,
        extreme_deals_count: allDeals.filter((d) => d.deal_tier === "extreme").length,
        cheapest_price: sortedByPrice.length ? sortedByPrice[0].total_price : null,
        avg_top10_price: top10.length ? Math.round((top10.reduce((s, x) => s + x, 0) / top10.length) * 100) / 100 : null,
      },
      deals: allDeals.slice(0, limit),
    };
  }

  function renderSoonest3() {
    if (!state.snapshot || !el.soonestGrid) return;
    const isMicro = state.soonestMode === "micro";
    el.soonestModeAll.classList.toggle("is-active", !isMicro);
    el.soonestModeMicro.classList.toggle("is-active", isMicro);

    const res = computeDeals({
      mode: "roundtrip",
      months: 4,
      minDays: 1,
      maxDays: isMicro ? 2 : 3,
      friSatMicroOnly: isMicro,
      under120Only: false,
      extremeOnly: true,
      maxPrice: 185,
      airline: state.airline,
      wdc: state.wdc,
      schengenOnly: state.schengenOnly,
      query: "",
      sort: "date",
      perRoute: true,
      limit: 3,
    });

    const top3 = res.deals;
    if (!top3.length) {
      el.soonestGrid.innerHTML = `<div class="empty-sub">Brak ekstremalnych wylotów (maks. 3 noce) w tym trybie.</div>`;
      return;
    }

    el.soonestGrid.innerHTML = top3
      .map((d) => {
        const isRyr = d.airline === "Ryanair";
        const microTag = d.is_fri_sat_micro
          ? `<span class="micro-badge" style="font-size:10px;padding:1px 6px;">⚡ Pt/Sob</span>`
          : "";
        return `
          <article class="soonest-card" data-airline="${esc(d.airline)}" data-iata="${esc(d.iata)}">
            <div class="soonest-card-top">
              <div>
                <span class="soonest-date-pill">📅 ${esc(d.outbound_label)} · ${esc(formatDaysUntil(d.outbound_date))}</span>
                <div class="soonest-city">${esc(d.city)} <span class="dest-iata">${esc(d.iata)}</span></div>
                <div class="soonest-dates-line">
                  ${esc(d.outbound_label)} → ${esc(d.inbound_label)} · ${formatNights(d.nights)}
                </div>
                <div class="dest-meta" style="margin-top:5px;">
                  ${microTag}
                  <span class="airline-pill ${isRyr ? "is-ryr" : "is-wzz"}">${esc(d.airline)}</span>
                </div>
              </div>
              ${renderHoursBadge(d.hours_in_city, true)}
            </div>
            <div class="soonest-card-foot">
              <div>
                <div class="soonest-price">${formatPln(d.total_price)}</div>
                <div style="font-size:11px;color:var(--ink-muted);" class="mono">${formatPln(d.outbound_price)} + ${formatPln(d.inbound_price)}</div>
              </div>
              <a href="${esc(d.booking_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-book" data-action="book">Rezerwuj ↗</a>
            </div>
          </article>
        `;
      })
      .join("");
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
    el.under120Check.checked = state.under120Only;
    el.weekendCheck.checked = state.weekendOnly;
    el.wdcCheck.checked = state.wdc;
    el.schengenCheck.checked = state.schengenOnly;

    el.daysField.classList.toggle("is-hidden", state.mode === "oneway" || state.friSatMicroOnly);
    el.presetChips.forEach((chip) => {
      chip.classList.toggle("is-active", chip.dataset.preset === state.activePreset);
    });
    el.sortPills.forEach((pill) => {
      pill.classList.toggle("is-active", pill.dataset.sort === state.sort);
    });

    el.tabPerRoute.classList.toggle("is-active", state.view === "per_route");
    el.tabAllDates.classList.toggle("is-active", state.view === "all_dates");
    el.tabSaved.classList.toggle("is-active", state.view === "saved");
    el.tabPerRoute.setAttribute("aria-selected", String(state.view === "per_route"));
    el.tabAllDates.setAttribute("aria-selected", String(state.view === "all_dates"));
    el.tabSaved.setAttribute("aria-selected", String(state.view === "saved"));
  }

  function applyPreset(name) {
    state.activePreset = name;
    state.friSatMicroOnly = false;
    state.under120Only = false;
    state.extremeOnly = false;
    state.limitOverride = null;

    if (name === "frisat_micro") {
      state.mode = "roundtrip";
      state.minDays = 1;
      state.maxDays = 2;
      state.maxPrice = "";
      state.weekendOnly = false;
      state.friSatMicroOnly = true;
      state.sort = "one_night_first";
    } else if (name === "soonest3") {
      state.mode = "roundtrip";
      state.minDays = 1;
      state.maxDays = 3;
      state.maxPrice = "185";
      state.weekendOnly = false;
      state.extremeOnly = true;
      state.limitOverride = 3;
      state.sort = "date";
      state.view = "per_route";
    } else if (name === "under120") {
      state.mode = "roundtrip";
      state.minDays = 1;
      state.maxDays = 3;
      state.maxPrice = "";
      state.weekendOnly = false;
      state.under120Only = true;
      state.sort = "one_night_first";
    } else if (name === "citybreak") {
      state.mode = "roundtrip";
      state.minDays = 1;
      state.maxDays = 3;
      state.maxPrice = "";
      state.weekendOnly = false;
      state.sort = "one_night_first";
    } else if (name === "weekend") {
      state.mode = "roundtrip";
      state.minDays = 1;
      state.maxDays = 3;
      state.maxPrice = "";
      state.weekendOnly = true;
      state.sort = "one_night_first";
    } else if (name === "vacation") {
      state.mode = "roundtrip";
      state.minDays = 4;
      state.maxDays = 7;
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
    renderSoonest3();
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
          ? `Najbliższe ${shown} ekstremalne wyloty (z ${total})`
          : shown === total
          ? `Znaleziono ${total} ${state.view === "per_route" ? "kierunków" : "kombinacji"}`
          : `Wyświetlono ${shown} z ${total} kombinacji`;
    }

    if (!list.length) {
      const msg =
        state.view === "saved"
          ? { title: "Brak obserwowanych okazji", sub: "Kliknij gwiazdkę ★ przy wybranym locie, aby dodać go do swojej listy." }
          : { title: "Brak lotów spełniających te kryteria", sub: "Spróbuj zwiększyć limit ceny, rozszerzyć zakres miesięcy lub zmienić filtry." };
      el.dealsContainer.innerHTML = `<div class="empty-state"><p class="empty-title">${msg.title}</p><p class="empty-sub">${msg.sub}</p></div>`;
      return;
    }

    el.dealsContainer.innerHTML = list
      .map((d) => {
        const isRyr = d.airline === "Ryanair";
        const isSaved = Boolean(state.savedMap[d.id]);
        const isMicro = Boolean(d.is_fri_sat_micro);
        const arrow = d.mode === "oneway" ? "→" : "⇄";
        const outTime = d.outbound_dep_time ? (d.outbound_arr_time ? `${d.outbound_dep_time}–${d.outbound_arr_time}` : `wylot ${d.outbound_dep_time}`) : "";
        const inTime = d.inbound_dep_time ? (d.inbound_arr_time ? `${d.inbound_dep_time}–${d.inbound_arr_time}` : `wylot ${d.inbound_dep_time}`) : "";
        const returnLegHtml =
          d.mode === "roundtrip" && d.inbound_label
            ? `<div class="leg-line"><span class="leg-dir">${esc(d.iata)} → POZ</span><span class="leg-date">${esc(d.inbound_label)}</span><span class="leg-time">${esc(inTime)}</span><span class="leg-price">${formatPln(d.inbound_price)}</span></div>`
            : "";
        const discountHtml = d.discount_pct >= 10 ? `<span class="discount-tag">-${d.discount_pct}% vs mediana</span>` : "";
        const perKmHtml = d.pln_per_1000km != null ? `<span class="per-km-tag">${Math.round(d.pln_per_1000km)} zł / 1000 km</span>` : "";
        const wdcTag = d.wdc_applied ? `<span class="meta-tag">WDC</span>` : "";
        const microTag = isMicro ? `<span class="micro-badge">⚡ Pt/Sob · ${formatNights(d.nights)}</span>` : "";
        const altsHtml = d.alternatives_count > 1 && state.view !== "all_dates" ? `<span class="alts-pill">${formatMoreDates(d.alternatives_count - 1)}</span>` : "";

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
                <a href="${esc(d.booking_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-book" data-action="book">Rezerwuj ↗</a>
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

    const combosRes = computeDeals({
      mode: "roundtrip",
      airline: r.airline,
      query: r.iata,
      perRoute: false,
      extremeOnly: false,
      limit: 400,
      sort: state.sort === "date" ? "date" : "one_night_first",
    });
    const combos = combosRes.deals.filter((d) => d.iata === r.iata && d.airline === r.airline).slice(0, 24);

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
                ${c.is_fri_sat_micro ? `<span class="micro-badge" style="margin-right:6px;">⚡ Pt/Sob</span>` : ""}
                ${esc(c.outbound_label)} → ${esc(c.inbound_label)} · ${formatNights(c.nights)}
                ${renderHoursInline(c.hours_in_city)}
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
        <h3 class="drawer-section-title">Najtańsze terminy (1 nocleg u góry)</h3>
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
    const micro = computeDeals({ mode: "roundtrip", friSatMicroOnly: true, under120Only: true, extremeOnly: false, perRoute: true, sort: "one_night_first", query: "", airline: "all", maxPrice: "", limit: 30 }).deals.slice(0, 15);
    const other = computeDeals({ mode: "roundtrip", minDays: 1, maxDays: 3, friSatMicroOnly: false, under120Only: true, extremeOnly: false, perRoute: true, sort: "one_night_first", query: "", airline: "all", maxPrice: "", limit: 30 }).deals
      .filter((d) => !d.is_fri_sat_micro)
      .slice(0, 10);

    const microRows = micro.length
      ? micro
          .map(
            (d) => `
          <div class="combo-row">
            <div>
              <div class="combo-dates">
                <span class="micro-badge" style="margin-right:6px;">⚡ ${formatNights(d.nights)}</span>${esc(d.city)} (${esc(d.iata)})
                ${renderHoursInline(d.hours_in_city)}
              </div>
              <div class="combo-sub mono">${esc(d.outbound_label)} (${formatPln(d.outbound_price)}) → ${esc(d.inbound_label)} (${formatPln(d.inbound_price)}) · ${esc(d.airline)}</div>
            </div>
            <div class="combo-right">
              <strong class="combo-price" style="color:var(--hot);">${formatPln(d.total_price)}</strong>
              <a href="${esc(d.booking_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-book">Rezerwuj ↗</a>
            </div>
          </div>`
          )
          .join("")
      : `<p class="empty-sub">Aktualnie brak ofert Pt/Sob (1–2 noce) poniżej 120 zł w 1 stronę.</p>`;

    el.alertsDrawerBody.innerHTML = `
      <div class="alerts-note">
        <strong>Reguła alertów Gmail:</strong> workflow <strong>GitHub Actions</strong> co 3 godziny skanuje wszystkie 47 tras z Poznania i wysyła maila na <strong>kristopoznan@gmail.com</strong> <strong>tylko wtedy, gdy cena biletu spadnie poniżej 120 zł w 1 stronę</strong> — na samej górze z <strong>1 noclegiem od najniższej ceny</strong> i liczbą godzin w mieście.
      </div>
      <div class="alerts-form">
        <div style="font-size:13.5px;font-weight:700;color:var(--ink);">Aktywacja automatycznej wysyłki z GitHub Actions (1 minuta):</div>
        <ol style="margin:0;padding-left:18px;font-size:13px;color:var(--ink-secondary);line-height:1.6;">
          <li>Utwórz Hasło aplikacji w koncie Google (<a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener noreferrer">myaccount.google.com/apppasswords</a>).</li>
          <li>Dodaj 2 sekrety w repozytorium: <code>POZ_SMTP_USER</code> (<code>kristopoznan@gmail.com</code>) oraz <code>POZ_SMTP_APP_PASSWORD</code>.</li>
          <li>Gotowe — GitHub co 3h odświeży ten panel i wyśle maila, gdy pojawi się nowa okazja &lt; 120 zł/str.</li>
        </ol>
        <div class="alerts-actions" style="justify-content:flex-start;">
          <a href="${REPO_URL}/settings/secrets/actions" target="_blank" rel="noopener noreferrer" class="btn btn-primary">Dodaj sekrety w GitHub ↗</a>
          <a href="${REPO_URL}/actions/workflows/update-flights.yml" target="_blank" rel="noopener noreferrer" class="btn btn-secondary">Uruchom skan teraz ↗</a>
        </div>
      </div>
      <div>
        <h3 class="drawer-section-title">⚡ Aktualnie kwalifikujące się Pt/Sob (1 noc najpierw, &lt; 120 zł/str.): ${micro.length}</h3>
        <div class="combo-list">${microRows}</div>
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
    const header = ["Linia", "Miasto", "Kraj", "IATA", "Pt/Sob 1-2 noce", "Wylot", "Powrót", "Noce", "Godziny w mieście", "Cena łączna (PLN)", "Wylot (PLN)", "Powrót (PLN)", "Link"];
    const rows = [header, ...list.map((d) => [d.airline, d.city, d.country, d.iata, d.is_fri_sat_micro ? "TAK" : "", d.outbound_date, d.inbound_date || "", d.nights ?? "", d.hours_in_city ?? "", d.total_price, d.outbound_price, d.inbound_price ?? "", d.booking_url])];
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
  el.presetChips.forEach((chip) => chip.addEventListener("click", () => applyPreset(chip.dataset.preset)));

  el.sortPills.forEach((pill) => {
    pill.addEventListener("click", () => {
      state.sort = pill.dataset.sort;
      syncControlsFromState();
      recomputeAndRender();
    });
  });

  el.soonestModeAll.addEventListener("click", () => { state.soonestMode = "all"; renderSoonest3(); });
  el.soonestModeMicro.addEventListener("click", () => { state.soonestMode = "micro"; renderSoonest3(); });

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
    state.airline = el.airlineSelect.value;
    state.sort = el.sortSelect.value;
    state.query = el.queryInput.value;
    state.friSatMicroOnly = el.friSatMicroCheck.checked;
    state.under120Only = el.under120Check.checked;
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
    recomputeAndRender();
  }

  [el.modeSelect, el.monthsSelect, el.airlineSelect, el.sortSelect, el.friSatMicroCheck, el.under120Check, el.weekendCheck, el.wdcCheck, el.schengenCheck].forEach(
    (node) => node.addEventListener("change", onFilterChange)
  );
  [el.minDaysInput, el.maxDaysInput, el.maxPriceInput, el.queryInput].forEach((node) => node.addEventListener("input", onFilterChange));

  el.tabPerRoute.addEventListener("click", () => { state.view = "per_route"; syncControlsFromState(); recomputeAndRender(); });
  el.tabAllDates.addEventListener("click", () => { state.view = "all_dates"; syncControlsFromState(); recomputeAndRender(); });
  el.tabSaved.addEventListener("click", () => { state.view = "saved"; syncControlsFromState(); renderDeals(); });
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
      el.statusDot.className = "status-dot";
      el.statusText.textContent = `Auto-skan · ${state.snapshot.ryanair_routes} Ryanair + ${state.snapshot.wizzair_routes} Wizz Air · ${timeStr}`;
      recomputeAndRender();
    } catch (err) {
      el.statusDot.className = "status-dot is-error";
      el.statusText.textContent = "Błąd wczytywania danych";
      el.dealsContainer.innerHTML = `<div class="empty-state"><p class="empty-title">Nie udało się wczytać pliku snapshot.json</p><p class="empty-sub">${esc(err.message)}</p></div>`;
    }
  }

  boot();
})();
