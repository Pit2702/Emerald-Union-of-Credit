(function () {
  const { api, el, clear, formatMoney, formatDate } = EUC;

  function percent(bps) {
    return (bps / 100).toFixed(2) + "%";
  }

  function typeRow(tier, kind) {
    if (kind === "limits") {
      return el("tr", {},
        el("td", { text: tier.name }),
        el("td", { class: "num", text: formatMoney(tier.debit_daily_limit_cents) }),
        el("td", { class: "num", text: formatMoney(tier.transfer_limit_day_cents) }),
      );
    }
    if (kind === "types") {
      return el("tr", {},
        el("td", { text: tier.name }),
        el("td", { class: "num", text: formatMoney(tier.monthly_fee_cents) }),
        el("td", { class: "num", text: tier.savings_monthly_fee_cents > 0 ? formatMoney(tier.savings_monthly_fee_cents) : "Free" }),
        el("td", { class: "num", text: percent(tier.checking_apr_bps) }),
        el("td", { class: "num", text: percent(tier.savings_apr_bps) }),
      );
    }
    return el("tr", {},
      el("td", { text: tier.name }),
      el("td", { class: "num", text: formatMoney(tier.monthly_fee_cents) }),
      el("td", { class: "num", text: tier.savings_monthly_fee_cents > 0 ? formatMoney(tier.savings_monthly_fee_cents) : "Free" }),
      el("td", { class: "num", text: percent(tier.checking_apr_bps) }),
      el("td", { class: "num", text: percent(tier.savings_apr_bps) }),
      el("td", { class: "num", text: formatMoney(tier.debit_daily_limit_cents) }),
      el("td", { class: "num", text: formatMoney(tier.transfer_limit_day_cents) }),
    );
  }

  function fillTiers(tiers) {
    for (const table of document.querySelectorAll("[data-tier-table]")) {
      const tbody = table.querySelector("tbody");
      if (!tbody) continue;
      const kind = table.getAttribute("data-tier-table") || "full";
      clear(tbody);
      if (!tiers.length) continue;
      for (const tier of tiers) tbody.append(typeRow(tier, kind));
    }
  }

  function fillStats(stats) {
    const r = stats.rates || {};
    const values = {
      members: String(stats.members),
      accounts: String(stats.accounts),
      deposits: stats.deposits,
      notes: stats.notes_outstanding,
      credit: stats.credit_outstanding,
      updated: formatDate(stats.updated_at),
      "rate-savings": r.savings_apr_bps !== undefined ? percent(r.savings_apr_bps) : "",
      "rate-checking": r.checking_apr_bps !== undefined ? percent(r.checking_apr_bps) : "",
      "rate-transfer-fee": r.transfer_fee_bps !== undefined ? percent(r.transfer_fee_bps) : "",
      "rate-credit-apr": r.credit_apr_bps !== undefined ? percent(r.credit_apr_bps) : "",
      "rate-card-fee": r.card_fee_cents !== undefined ? formatMoney(r.card_fee_cents) : "",
      "rate-cash-advance-fee": r.cash_advance_fee_bps !== undefined ? percent(r.cash_advance_fee_bps) : "",
      "rate-cash-advance-min": r.cash_advance_min_fee_cents !== undefined ? formatMoney(r.cash_advance_min_fee_cents) : "",
      "rate-credit-late-fee": r.credit_late_fee_cents !== undefined ? formatMoney(r.credit_late_fee_cents) : "",
      "rate-credit-plus-fee": r.credit_plus_fee_cents !== undefined ? formatMoney(r.credit_plus_fee_cents) : "",
      "rate-credit-card-max": r.credit_card_max_cents !== undefined ? formatMoney(r.credit_card_max_cents) : "",
      "rate-credit-plus-max": r.credit_plus_max_cents !== undefined ? formatMoney(r.credit_plus_max_cents) : "",
      "rate-rush-cheque-fee": r.rush_cheque_fee_cents !== undefined ? formatMoney(r.rush_cheque_fee_cents) : "",
      "rate-returned-payment-fee": r.returned_payment_fee_cents !== undefined ? formatMoney(r.returned_payment_fee_cents) : "",
      "rate-note-denominations": r.note_denominations_cents
        ? r.note_denominations_cents.map((c) => formatMoney(c).replace(".00", "")).join(", ")
        : "",
    };
    for (const node of document.querySelectorAll("[data-stat]")) {
      const key = node.getAttribute("data-stat");
      if (values[key] !== undefined && values[key] !== "") {
        clear(node);
        node.append(values[key]);
      }
    }
    const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    function countUp(selector, target, format) {
      const node = document.querySelector(selector);
      if (!node || !Number.isFinite(target) || reduceMotion) return;
      const started = Date.now();
      function tick() {
        const part = Math.min(1, (Date.now() - started) / 850);
        const eased = 1 - Math.pow(1 - part, 3);
        node.textContent = format(target * eased);
        if (part < 1) window.requestAnimationFrame(tick);
      }
      window.requestAnimationFrame(tick);
    }
    countUp("[data-stat='members']", Number(stats.members || 0), (n) => String(Math.round(n)));
    countUp("[data-stat='accounts']", Number(stats.accounts || 0), (n) => String(Math.round(n)));
    countUp("[data-stat='deposits']", Number(stats.deposits_cents || 0), (n) => formatMoney(Math.round(n)));
    countUp("[data-stat='notes']", Number(stats.notes_outstanding_cents || 0), (n) => formatMoney(Math.round(n)));
    countUp("[data-stat='credit']", Number(stats.credit_outstanding_cents || 0), (n) => formatMoney(Math.round(n)));
    for (const node of document.querySelectorAll("[data-rate]")) {
      const key = "rate-" + node.getAttribute("data-rate");
      if (values[key]) {
        clear(node);
        node.append(values[key]);
      }
    }
    fillTiers(stats.account_types || stats.tiers || []);
    for (const note of document.querySelectorAll("[data-rates-note]")) {
      note.textContent = "Figures come from the live schedule in the Core. Page read: " + (values.updated || "just now") + ".";
    }
  }

  async function load() {
    if (!document.querySelector("[data-tier-table], [data-stat], [data-rate], [data-rates-note]")) return;
    try {
      const res = await api("/v1/public/stats");
      fillStats(res.stats);
    } catch (e) {
      for (const note of document.querySelectorAll("[data-rates-note]")) {
        note.textContent = "The rate schedule cannot load now. " + e.message;
      }
    }
  }

  load();
})();
