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
      "rate-credit-plus-century-max": r.credit_plus_century_max_cents !== undefined ? formatMoney(r.credit_plus_century_max_cents) : "",
      "rate-business-credit-max": r.business_credit_max_cents !== undefined ? formatMoney(r.business_credit_max_cents) : "",
      "rate-business-cashline-max": r.business_cashline_max_cents !== undefined ? formatMoney(r.business_cashline_max_cents) : "",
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

  function initSiteUi() {
    const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const progress = document.getElementById("scroll-progress");
    const backTop = document.querySelector(".back-top");
    const updateScroll = () => {
      const doc = document.documentElement;
      const max = doc.scrollHeight - window.innerHeight;
      const part = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
      if (progress) progress.style.width = (part * 100).toFixed(2) + "%";
      if (backTop) backTop.classList.toggle("show", window.scrollY > 420);
    };
    window.addEventListener("scroll", updateScroll, { passive: true });
    window.addEventListener("resize", updateScroll, { passive: true });
    updateScroll();

    const prose = document.querySelector(".prose");
    if (prose) {
      const headings = Array.from(prose.querySelectorAll("h2, h3"));
      const used = new Set();
      for (const h of headings) {
        let id = (h.textContent || "section").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "section";
        let unique = id;
        let n = 2;
        while (used.has(unique)) unique = id + "-" + n++;
        used.add(unique);
        h.id = unique;
      }
      const mainHeads = headings.filter((h) => h.tagName === "H2");
      if (mainHeads.length >= 3) {
        const list = el("ul", { class: "toc-list" });
        const links = [];
        for (const h of mainHeads) {
          const link = el("a", { href: "#" + h.id, text: h.textContent });
          links.push({ link, h });
          list.append(el("li", {}, link));
        }
        const toc = el("details", { class: "box toc-box", open: true },
          el("summary", { class: "box-head", text: "On this page" }),
          el("div", { class: "box-body" }, list));
        const sidebar = document.querySelector(".sidebar");
        if (sidebar) sidebar.insertBefore(toc, sidebar.firstChild);
        else prose.parentNode.insertBefore(toc, prose);
        const spy = () => {
          let active = links[0];
          for (const item of links) {
            if (item.h.getBoundingClientRect().top <= 140) active = item;
          }
          for (const item of links) item.link.classList.toggle("active", item === active);
        };
        window.addEventListener("scroll", spy, { passive: true });
        spy();
      }
    }

    const targets = document.querySelectorAll(".tile, .service, .box, .noticebar, .rateboard .rb, .chart-card, .feature, .plan, .type-card, .prose > h2, .prose > table");
    if (reduceMotion || !("IntersectionObserver" in window)) {
      for (const node of targets) node.classList.add("in-view");
      return;
    }
    for (const node of targets) node.classList.add("reveal");
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add("in-view");
          observer.unobserve(entry.target);
        }
      }
    }, { rootMargin: "0px 0px -6% 0px", threshold: 0.06 });
    for (const node of targets) {
      const rect = node.getBoundingClientRect();
      if (rect.top < window.innerHeight * 0.95) node.classList.add("in-view");
      else observer.observe(node);
    }
  }

  initSiteUi();
  load();
})();
