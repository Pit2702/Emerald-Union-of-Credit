(function () {
  const { api, el, clear, formatMoney, formatDate } = EUC;

  function percent(bps) {
    return (bps / 100).toFixed(2) + "%";
  }

  function tierRow(tier, kind) {
    const auto = tier.auto ? formatMoney(tier.min_deposit_cents) : "Staff only";
    if (kind === "credit") {
      return el("tr", {},
        el("td", { text: tier.name }),
        el("td", { class: "num", text: formatMoney(tier.credit_limit_cents) }),
        el("td", { class: "num", text: percent(tier.credit_apr_bps) }),
      );
    }
    if (kind === "limits") {
      return el("tr", {},
        el("td", { text: tier.name }),
        el("td", { class: "num", text: formatMoney(tier.debit_daily_limit_cents) }),
        el("td", { class: "num", text: formatMoney(tier.transfer_limit_day_cents) }),
      );
    }
    if (kind === "bonus") {
      return el("tr", {},
        el("td", { text: tier.name }),
        el("td", { class: "num", text: formatMoney(tier.monthly_fee_cents) }),
        el("td", { class: "num", text: "+" + percent(tier.savings_bonus_bps) }),
        el("td", { class: "num", text: auto }),
      );
    }
    return el("tr", {},
      el("td", { text: tier.name }),
      el("td", { class: "num", text: formatMoney(tier.monthly_fee_cents) }),
      el("td", { class: "num", text: "+" + percent(tier.savings_bonus_bps) }),
      el("td", { class: "num", text: formatMoney(tier.transfer_limit_day_cents) }),
      el("td", { class: "num", text: formatMoney(tier.debit_daily_limit_cents) }),
      el("td", { class: "num", text: formatMoney(tier.credit_limit_cents) }),
      el("td", { class: "num", text: percent(tier.credit_apr_bps) }),
      el("td", { class: "num", text: auto }),
    );
  }

  function fillTiers(tiers) {
    for (const table of document.querySelectorAll("[data-tier-table]")) {
      const tbody = table.querySelector("tbody");
      if (!tbody) continue;
      const kind = table.getAttribute("data-tier-table") || "full";
      clear(tbody);
      if (!tiers.length) continue;
      for (const tier of tiers) tbody.append(tierRow(tier, kind));
    }
  }

  function fillStats(stats) {
    const values = {
      members: String(stats.members),
      accounts: String(stats.accounts),
      deposits: stats.deposits,
      notes: stats.notes_outstanding,
      credit: stats.credit_outstanding,
      updated: formatDate(stats.updated_at),
      "rate-savings": stats.rates ? percent(stats.rates.savings_apr_bps) : "",
      "rate-checking": stats.rates ? percent(stats.rates.checking_apr_bps) : "",
      "rate-transfer-fee": stats.rates ? percent(stats.rates.transfer_fee_bps) : "",
      "rate-note-denominations": stats.rates && stats.rates.note_denominations_cents
        ? stats.rates.note_denominations_cents.map((c) => formatMoney(c).replace(".00", "")).join(", ")
        : "",
    };
    for (const node of document.querySelectorAll("[data-stat]")) {
      const key = node.getAttribute("data-stat");
      if (values[key] !== undefined && values[key] !== "") {
        clear(node);
        node.append(values[key]);
      }
    }
    for (const node of document.querySelectorAll("[data-rate]")) {
      const key = "rate-" + node.getAttribute("data-rate");
      if (values[key]) {
        clear(node);
        node.append(values[key]);
      }
    }
    fillTiers(stats.tiers || []);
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
